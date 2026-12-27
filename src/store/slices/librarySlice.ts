/**
 * The game record as a whole, and what is kept of it: opening a game (an SGF
 * from a file, the library or recovery), putting back the review stored for
 * it, starting a new game or resetting, and the game info on its root (komi,
 * handicap, players and the rest). Each of these replaces or rewrites the
 * tree, so they end every session and search that belonged to the old one.
 */
import { markImportedAnalysis } from '../../utils/importedAnalysis';
import type { StateCreator } from 'zustand';
import {
  DEFAULT_BOARD_SIZE,
  type GameRules,
  type GameState,
  type Player,
  type GameNode,
  type Move,
  type GameSettings,
  type BoardSize,
} from '../../types';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties } from '../../utils/gameLogic';
import { playNewGameSound } from '../../utils/sound';
import {
  extractKaTrainUserNoteFromSgfComment,
  formatSgfDate,
  type ParsedSgf,
} from '../../utils/sgf';
import { ENGINE_MAX_VISITS } from '../../engine/katago/limits';
import { reviewKeyMoveBudget, reviewPassBudget } from '../../utils/progressiveReview';
import { decodeKaTrainKt, kaTrainAnalysisToAnalysisResult } from '../../utils/katrainSgfAnalysis';
import { decodeKayaKa } from '../../utils/kayaSgfAnalysis';
import { createEmptyBoard, getMaxHandicap, normalizeBoardSize } from '../../utils/boardSize';
import { analysisQueue } from '../../utils/analysisQueue';
import { getCurrentLineNodes, rememberActiveBranchPath } from '../../utils/branchNavigation';
import { restorePinnedVariations } from '../../utils/pinnedVariations';
import { formatBoardMoveLabel } from '../../lib/gtp';
import { isSuicideLegal, rulesLabel, suicideAllowingRulesLabels } from '../../utils/goRules';
import { currentTranslator } from '../../i18n/useT';
import { koReferenceBoard } from '../../utils/positionHistory';
import { saveStoredSettings } from '../settingsPersistence';
import { appendMove, EMPTY_MOVE_HISTORY } from '../../utils/moveHistory';
import {
  getAnalysisCacheSize,
  formatKomiProperty,
  applyKomiToSubtree,
  clearAnalysisInSubtree,
  getBoardSizeFromBoard,
  parseHandicapProperty,
  rootSetupPropertiesMatchBoard,
  syncRootSetupPropertiesFromBoard,
  applyRootHandicap,
  rebuildDescendants,
  findNodeById,
  parseSgfRu,
  rulesToSgfRu,
  applyHandicapStones,
  createNode,
  createRootNodeId,
  cloneBoard,
  ROOT_MOVE_NODE_PROPERTIES,
  cloneGameState,
  replayChildMove,
  applySetupPropsToNode,
  applySgfPlayerToMoveToNode,
} from '../gameTree';
import { cancelAiMoveWork } from './shared/aiMoveWork';
import { pushEditHistory, clearEditHistory } from './shared/editHistory';
import {
  reviewEngineOf,
  reviewPassSatisfied,
  reviewKeySatisfied,
  reviewedLineNodes,
  gameReviewHasWork,
  shouldOfferGameReview,
} from './shared/gameReview';
import { guidedReviewTeardown } from './shared/guidedReviewTeardown';
import { restorePersistedEvaluations } from './shared/persistedEvaluations';
import { runTokens } from './shared/runState';
import type { GameStore } from './types';

export interface LibrarySlice {
  /**
   * Set by `loadGame` when an SGF held a move this ruleset rejects.
   *
   * A rejected move takes the rest of its line with it, so a long record can
   * come in as a handful of moves. That is worth saying out loud: it is not a
   * parse failure, nothing throws, and the game simply looks shorter than the
   * file. It is separate from `notification` because every caller of
   * `loadGame` toasts its own success message straight afterwards, which would
   * overwrite a notification set here.
   */
  sgfLoadWarning: string | null;
  resetGame: () => void;
  loadGame: (sgf: ParsedSgf) => void;
  /**
   * Fills the open line from stored evaluations without searching, as Batch
   * review left them. With `reviewed`, a line it fills completely counts as
   * reviewed, and "Review game" is not offered for it again.
   */
  restorePersistedReview: (opts?: { reviewed?: boolean }) => Promise<number>;
  setKomi: (komi: number) => void;
  setHandicap: (handicap: number) => void;
  setRootProperty: (key: string, value: string) => void;
  startNewGame: (opts: { komi: number; rules: GameRules; boardSize: BoardSize; handicap: number }) => void;
}

export const createLibrarySlice: StateCreator<GameStore, [], [], LibrarySlice> = (set, get) => ({
  sgfLoadWarning: null,

  restorePersistedReview: async (opts) => {
    const start = get();
    const rootId = start.rootNode.id;
    const nodes = getCurrentLineNodes(start.rootNode, start.activeBranchChildIds);
    if (nodes.length <= 1) return 0;
    const restored = await restorePersistedEvaluations(get, nodes);
    const state = get();
    if (state.rootNode.id !== rootId) return restored;
    const passVisits = reviewPassBudget(state.settings, reviewEngineOf(state)).visits;
    const reviewed = opts?.reviewed === true && nodes.every((node) => reviewPassSatisfied(node, passVisits));
    if (reviewed) {
      const keyVisits = reviewKeyMoveBudget(state.settings, reviewEngineOf(state)).visits;
      for (const node of nodes) {
        if ((node.analysisVisitsRequested ?? 0) <= passVisits || reviewKeySatisfied(node, keyVisits)) {
          reviewedLineNodes.add(node);
        }
      }
    }
    if (restored > 0 || reviewed) {
      set((cur) => ({
        treeVersion: cur.treeVersion + 1,
        analysisCacheSize: getAnalysisCacheSize(cur.rootNode),
        analysisData: cur.currentNode.analysis ?? cur.analysisData,
        ...(cur.reviewOffer === rootId && !gameReviewHasWork(cur) ? { reviewOffer: null } : {}),
      }));
    }
    return restored;
  },

  setKomi: (komi) => {
    if (!Number.isFinite(komi)) return;
    const nextKomi = Number(komi.toFixed(2));
    const nextKomiText = formatKomiProperty(nextKomi);
    const current = get();
    const currentKomiText = current.rootNode.properties?.KM?.[0] ?? '';
    const sameKomi = Math.abs(current.komi - nextKomi) < 0.0001;
    if (sameKomi) {
      if (currentKomiText === nextKomiText) return;
      set((state) => {
        const history = pushEditHistory(state);
        state.rootNode.properties = state.rootNode.properties ?? {};
        state.rootNode.properties.KM = [nextKomiText];
        return { ...history, treeVersion: state.treeVersion + 1 };
      });
      return;
    }

    runTokens.continuous++;
    runTokens.selfplay++;
    runTokens.gameAnalysis++;
    analysisQueue.cancelWhere(() => true, 'Komi changed');
    analysisQueue.clearCache();

    set((state) => {
      const history = pushEditHistory(state);
      state.rootNode.properties = state.rootNode.properties ?? {};
      state.rootNode.properties.KM = [nextKomiText];
      applyKomiToSubtree(state.rootNode, nextKomi);
      clearAnalysisInSubtree(state.rootNode);

      return {
        komi: nextKomi,
        board: state.currentNode.gameState.board,
        currentPlayer: state.currentNode.gameState.currentPlayer,
        moveHistory: state.currentNode.gameState.moveHistory,
        capturedBlack: state.currentNode.gameState.capturedBlack,
        capturedWhite: state.currentNode.gameState.capturedWhite,
        analysisData: null,
        analysisCacheSize: 0,
        isContinuousAnalysis: false,
        isSelfplayToEnd: false,
        setupPositionProgress: null,
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        engineStatus: 'idle',
        engineError: null,
        ...history,
        treeVersion: state.treeVersion + 1,
      };
    });
  },

  setHandicap: (handicap) => {
    if (!Number.isFinite(handicap)) return;
    const current = get();
    const boardSize = getBoardSizeFromBoard(current.rootNode.gameState.board);
    const nextHandicap = Math.max(0, Math.min(Math.floor(handicap), getMaxHandicap(boardSize)));
    const currentHandicap = parseHandicapProperty(current.rootNode.properties, boardSize);
    const currentHandicapText = current.rootNode.properties?.HA?.[0] ?? '';
    const nextHandicapText = nextHandicap > 0 ? String(nextHandicap) : '';
    if (currentHandicap === nextHandicap) {
      const hasHandicapPlayer = current.rootNode.properties?.PL?.[0] === 'W';
      const setupMatchesBoard = rootSetupPropertiesMatchBoard(
        current.rootNode.properties,
        current.rootNode.gameState.board,
        boardSize,
        nextHandicap
      );
      if (
        currentHandicapText === nextHandicapText &&
        (nextHandicap > 0 ? hasHandicapPlayer : !hasHandicapPlayer) &&
        setupMatchesBoard
      ) {
        return;
      }
      set((state) => {
        const history = pushEditHistory(state);
        state.rootNode.properties = state.rootNode.properties ?? {};
        if (nextHandicap > 0) {
          state.rootNode.properties.HA = [nextHandicapText];
          state.rootNode.properties.PL = ['W'];
        } else {
          delete state.rootNode.properties.HA;
          if (state.rootNode.properties.PL?.[0] === 'W') delete state.rootNode.properties.PL;
        }
        const rootBoardSize = getBoardSizeFromBoard(state.rootNode.gameState.board);
        syncRootSetupPropertiesFromBoard(
          state.rootNode.properties,
          state.rootNode.gameState.board,
          rootBoardSize,
          nextHandicap
        );
        return { ...history, rootNode: state.rootNode, treeVersion: state.treeVersion + 1 };
      });
      return;
    }

    runTokens.continuous++;
    runTokens.selfplay++;
    runTokens.gameAnalysis++;
    analysisQueue.cancelWhere(() => true, 'Handicap changed');
    analysisQueue.clearCache();

    set((state) => {
      const history = pushEditHistory(state);
      const root = state.rootNode;
      const rootBoardSize = getBoardSizeFromBoard(root.gameState.board);
      const oldHandicap = parseHandicapProperty(root.properties, rootBoardSize);
      const nextBoard = applyRootHandicap(root.gameState.board, rootBoardSize, oldHandicap, nextHandicap);
      const nextPlayer: Player = nextHandicap > 0 ? 'white' : 'black';
      root.properties = root.properties ?? {};
      if (nextHandicap > 0) {
        root.properties.HA = [String(nextHandicap)];
        root.properties.PL = ['W'];
      } else {
        delete root.properties.HA;
        if (root.properties.PL?.[0] === 'W') delete root.properties.PL;
      }
      root.gameState = {
        ...root.gameState,
        board: nextBoard,
        currentPlayer: nextPlayer,
        moveHistory: EMPTY_MOVE_HISTORY,
        capturedBlack: 0,
        capturedWhite: 0,
      };
      syncRootSetupPropertiesFromBoard(root.properties, nextBoard, rootBoardSize, nextHandicap);
      clearAnalysisInSubtree(root);
      // Moves on a new handicap point cannot be replayed and go, with their
      // lines. That happened silently, the cursor dropping to the root, where
      // every other edit that prunes says so and offers Undo.
      const pruned = rebuildDescendants(root, isSuicideLegal(get().settings.gameRules));
      const currentNode = findNodeById(root, state.currentNode.id) ?? root;
      const t = currentTranslator();
      const handicapLabel = nextHandicap > 0 ? t('store.handicap.set', { stones: nextHandicap }) : t('store.handicap.removed');

      return {
        currentNode,
        board: currentNode.gameState.board,
        currentPlayer: currentNode.gameState.currentPlayer,
        moveHistory: currentNode.gameState.moveHistory,
        capturedBlack: currentNode.gameState.capturedBlack,
        capturedWhite: currentNode.gameState.capturedWhite,
        analysisData: null,
        analysisCacheSize: 0,
        isContinuousAnalysis: false,
        isSelfplayToEnd: false,
        setupPositionProgress: null,
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        engineStatus: 'idle',
        engineError: null,
        ...history,
        treeVersion: state.treeVersion + 1,
        ...(pruned > 0
          ? {
            notification: {
              message: t.sentences(handicapLabel, t.plural('store.handicap.pruned', pruned, { count: pruned })),
              type: 'info' as const,
              undoable: true,
            },
          }
          : {}),
      };
    });
  },

  setRootProperty: (key, value) => {
    const normalizedKey = key.toUpperCase();
    if (normalizedKey === 'KM') {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) get().setKomi(parsed);
      return;
    }
    if (normalizedKey === 'RU') {
      const parsed = parseSgfRu(value.trim());
      if (parsed) {
        const current = get();
        const canonical = rulesToSgfRu(parsed);
        if (parsed === current.settings.gameRules) {
          set((state) => {
            const currentRulesText = state.rootNode.properties?.RU?.[0] ?? '';
            if (currentRulesText === canonical) return {};
            const history = pushEditHistory(state);
            state.rootNode.properties = state.rootNode.properties ?? {};
            state.rootNode.properties.RU = [canonical];
            return { ...history, rootNode: state.rootNode, treeVersion: state.treeVersion + 1 };
          });
        } else {
          current.updateSettings({ gameRules: parsed });
        }
        return;
      }
    }
    if (normalizedKey === 'HA') {
      const trimmed = value.trim();
      if (!trimmed) {
        get().setHandicap(0);
        return;
      }
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isFinite(parsed)) get().setHandicap(parsed);
      return;
    }

    set((state) => {
      const trimmed = value.trim();
      const currentValue = state.rootNode.properties?.[key]?.[0] ?? '';
      if (currentValue === trimmed) return {};
      const history = pushEditHistory(state);
      // A correction in Game Info supersedes the count or resignation on
      // the finishing node, even if we navigated away before editing RE.
      if (key === 'RE') {
        const stack = [state.rootNode];
        while (stack.length) {
          const node = stack.pop()!;
          node.endState = null;
          for (const child of node.children) stack.push(child);
        }
      }
      state.rootNode.properties = state.rootNode.properties ?? {};
      if (!trimmed) {
        delete state.rootNode.properties[key];
      } else {
        state.rootNode.properties[key] = [trimmed];
      }
      return { ...history, rootNode: state.rootNode, treeVersion: state.treeVersion + 1 };
    });
  },

  startNewGame: ({ komi, rules, boardSize, handicap }) => {
    cancelAiMoveWork();
    const state = get();
    get().stopSelfplayToEnd();
    get().stopGameAnalysis();
    analysisQueue.cancelWhere(() => true, 'Started new game');
    analysisQueue.clearCache();
    if (state.settings.soundEnabled) {
      playNewGameSound();
    }
    const normalizedBoardSize = normalizeBoardSize(boardSize, state.settings.defaultBoardSize ?? DEFAULT_BOARD_SIZE);
    const maxHandicap = getMaxHandicap(normalizedBoardSize);
    const safeHandicap = Math.max(0, Math.min(Math.floor(handicap), maxHandicap));
    const nextSettings: GameSettings = {
      ...state.settings,
      gameRules: rules,
      defaultBoardSize: normalizedBoardSize,
      defaultHandicap: safeHandicap,
    };
    saveStoredSettings(nextSettings);

    const board = createEmptyBoard(normalizedBoardSize);
    if (safeHandicap > 0) {
      applyHandicapStones(board, normalizedBoardSize, safeHandicap);
    }

    const rootState: GameState = {
      board,
      currentPlayer: safeHandicap > 0 ? 'white' : 'black',
      moveHistory: EMPTY_MOVE_HISTORY,
      capturedBlack: 0,
      capturedWhite: 0,
      komi,
    };
    const newRoot = createNode(null, null, rootState, createRootNodeId());
    newRoot.properties = { RU: [rulesToSgfRu(rules)], SZ: [String(normalizedBoardSize)], DT: [formatSgfDate()] };
    if (safeHandicap > 0) {
      newRoot.properties.HA = [String(safeHandicap)];
      newRoot.properties.PL = ['W'];
    }
    syncRootSetupPropertiesFromBoard(newRoot.properties, board, normalizedBoardSize, safeHandicap);

    set({
      settings: nextSettings,
      board: rootState.board,
      currentPlayer: rootState.currentPlayer,
      moveHistory: rootState.moveHistory,
      capturedBlack: rootState.capturedBlack,
      capturedWhite: rootState.capturedWhite,
      komi: rootState.komi,
      boardRotation: 0,
      regionOfInterest: null,
      isSelectingRegionOfInterest: false,
      isInsertMode: false,
      insertAfterNodeId: null,
      insertAnchorNodeId: null,
      isEditMode: false,
      editTool: 'setup-black',
      isSelfplayToEnd: false,
      setupPositionProgress: null,
      isAiPlaying: false,
      isAiThinking: false,
      aiColor: null,
      analysisData: null,
      analysisCacheSize: 0,
      timerPaused: true,
      timerMainTimeUsedSeconds: 0,
      timerPeriodsUsed: { black: 0, white: 0 },
      ...clearEditHistory(),

      // A drill describes positions in the tree being replaced, so it cannot
      // survive the replacement; nor can a guided review.
      mistakeDrill: null,
      ...guidedReviewTeardown(get()),
      rootNode: newRoot,
      currentNode: newRoot,
      activeBranchChildIds: {},
      pinnedVariations: [],
      treeVersion: state.treeVersion + 1,
    });
  },

  resetGame: () => {
    cancelAiMoveWork();
    const state = get();
    get().stopSelfplayToEnd();
    get().stopGameAnalysis();
    analysisQueue.cancelWhere(() => true, 'Reset game');
    analysisQueue.clearCache();
    if (state.settings.soundEnabled) {
        playNewGameSound();
    }
    const boardSize = getBoardSizeFromBoard(state.board);
    const rootState: GameState = {
      board: createEmptyBoard(boardSize),
      currentPlayer: 'black',
      moveHistory: EMPTY_MOVE_HISTORY,
      capturedBlack: 0,
      capturedWhite: 0,
      komi: 6.5,
    };
    const newRoot = createNode(null, null, rootState, createRootNodeId());
    newRoot.properties = { RU: [rulesToSgfRu(state.settings.gameRules)], SZ: [String(boardSize)] };
    set({
      board: rootState.board,
      currentPlayer: rootState.currentPlayer,
      moveHistory: rootState.moveHistory,
      capturedBlack: rootState.capturedBlack,
      capturedWhite: rootState.capturedWhite,
      komi: rootState.komi,
      boardRotation: 0,
      regionOfInterest: null,
      isSelectingRegionOfInterest: false,
      isInsertMode: false,
      insertAfterNodeId: null,
      insertAnchorNodeId: null,
      isEditMode: false,
      editTool: 'setup-black',
      isSelfplayToEnd: false,
      setupPositionProgress: null,
      isAiPlaying: false,
      isAiThinking: false,
      aiColor: null,
      analysisData: null,
      analysisCacheSize: 0,
      timerPaused: true,
      timerMainTimeUsedSeconds: 0,
      timerPeriodsUsed: { black: 0, white: 0 },
      ...clearEditHistory(),

      // A drill describes positions in the tree being replaced, so it cannot
      // survive the replacement; nor can a guided review.
      mistakeDrill: null,
      ...guidedReviewTeardown(get()),

      // Reset Tree
      rootNode: newRoot,
      currentNode: newRoot,
      activeBranchChildIds: {},
      pinnedVariations: [],
      treeVersion: state.treeVersion + 1,
    });
  },

  loadGame: (sgf: ParsedSgf) => {
    // Reset first
    get().resetGame();

    const state = get();
    let currentBoard = sgf.initialBoard
      ? sgf.initialBoard
      : createEmptyBoard(state.settings.defaultBoardSize ?? DEFAULT_BOARD_SIZE);
    const boardSize = getBoardSizeFromBoard(currentBoard);

    const sgfProps = sgf.tree.props;
    const hasExplicitRootSetup = !!(sgfProps['AB']?.length || sgfProps['AW']?.length || sgfProps['AE']?.length);
    const plRaw = sgfProps['PL']?.[0]?.toUpperCase();
    const pl: Player | null = plRaw === 'B' ? 'black' : plRaw === 'W' ? 'white' : null;
    const firstMovePlayer = sgf.moves[0]?.player;
    const ha = parseInt(sgfProps['HA']?.[0] ?? '0', 10);
    const safeHandicap = Number.isFinite(ha) ? Math.max(0, Math.min(ha, getMaxHandicap(boardSize))) : 0;
    // Only a declared handicap of two or more places stones, and only when the
    // file does not place them itself -- in the root or, as Tygem and other
    // servers write it, in the first node after it. HA[1] put a stone on Q16,
    // the commonest first move, so B[pd] met an occupied point and the whole
    // game was dropped; stones in the first node were placed twice over, and
    // White's first move usually landed on one of them. KaTrain applies the
    // same two conditions.
    const firstChildProps = sgf.tree.children[0]?.props;
    const firstChildPlacesStones = !!(firstChildProps?.['AB']?.length || firstChildProps?.['AW']?.length);
    const placesHandicapStones = safeHandicap >= 2 && !hasExplicitRootSetup && !firstChildPlacesStones;
    if (placesHandicapStones) {
      currentBoard = cloneBoard(currentBoard);
      applyHandicapStones(currentBoard, boardSize, safeHandicap);
    }
    const rootPlayer: Player = pl ?? firstMovePlayer ?? (safeHandicap > 0 ? 'white' : 'black');
    const declaredRules = sgfProps?.['RU']?.[0]?.trim();
    const parsedRules = parseSgfRu(declaredRules);
    const rules = parsedRules ?? state.settings.gameRules;

    const rootState: GameState = {
      board: currentBoard,
      currentPlayer: rootPlayer,
      moveHistory: EMPTY_MOVE_HISTORY,
      capturedBlack: 0,
      capturedWhite: 0,
      komi: sgf.komi ?? 6.5,
    };

    const newRoot = createNode(null, null, rootState, createRootNodeId());
    newRoot.properties = { RU: [rulesToSgfRu(rules)], SZ: [String(boardSize)] };
    if (safeHandicap > 0) {
      newRoot.properties.HA = [String(safeHandicap)];
      if (safeHandicap >= 2 && !firstChildPlacesStones) newRoot.properties.PL = ['W'];
      if (placesHandicapStones) syncRootSetupPropertiesFromBoard(newRoot.properties, rootState.board, boardSize, safeHandicap);
    }

    const applyKtAnalysis = (node: GameNode, kt: string[]) => {
      // The ownership and policy buffers are sized by the board: read as
      // 19x19, a 9x9 game's came back empty and the next save wrote zeros.
      const decoded = decodeKaTrainKt({ kt, boardSize });
      if (!decoded) return;
      const analysis = kaTrainAnalysisToAnalysisResult({
        analysis: decoded,
        currentPlayer: node.gameState.currentPlayer,
        boardSize,
      });
      if (!analysis) return;
      node.analysis = markImportedAnalysis(analysis);
      const rootInfo = decoded.root as { visits?: unknown } | null;
      const visitsRaw = rootInfo?.visits;
      const visits = typeof visitsRaw === 'number' && Number.isFinite(visitsRaw) ? Math.max(0, Math.floor(visitsRaw)) : 0;
      if (visits > 0) node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, Math.min(visits, ENGINE_MAX_VISITS));
    };

    const applyKaAnalysis = (node: GameNode, ka: string[]) => {
      const analysis = decodeKayaKa({
        ka,
        currentPlayer: node.gameState.currentPlayer,
        boardSize,
      });
      if (!analysis) return;
      node.analysis = markImportedAnalysis(analysis);
      const visits = typeof analysis.rootVisits === 'number' && Number.isFinite(analysis.rootVisits)
        ? Math.max(0, Math.floor(analysis.rootVisits))
        : 0;
      if (visits > 0) node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, Math.min(visits, ENGINE_MAX_VISITS));
    };

    const cloneProps = (props: Record<string, string[]> | undefined): Record<string, string[]> => {
      const out: Record<string, string[]> = {};
      if (!props) return out;
      for (const [k, v] of Object.entries(props)) out[k] = [...v];
      return out;
    };

    const sgfCoordToXy = (coord: string): { x: number; y: number } => {
      if (!coord || coord.length < 2) return { x: -1, y: -1 };
      if (coord === 'tt') return { x: -1, y: -1 };
      const aCode = 'a'.charCodeAt(0);
      const x = coord.charCodeAt(0) - aCode;
      const y = coord.charCodeAt(1) - aCode;
      if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return { x: -1, y: -1 };
      return { x, y };
    };

    const extractMove = (props: Record<string, string[]>): Move | null => {
      const b = props['B']?.[0];
      if (typeof b === 'string') {
        const { x, y } = sgfCoordToXy(b);
        return { x, y, player: 'black' };
      }
      const w = props['W']?.[0];
      if (typeof w === 'string') {
        const { x, y } = sgfCoordToXy(w);
        return { x, y, player: 'white' };
      }
      return null;
    };

    /**
     * `applyMoveToNode` returns null for a move this ruleset will not play --
     * an occupied point, a suicide, or a repeat of the grandparent position --
     * and the builder then skips that node *and everything under it*, because
     * there is no parent to hang the rest of the line on. A file whose eighth
     * move is illegal therefore loads as a seven-move game, which used to
     * happen in complete silence: no throw, no toast, just a short game. The
     * counts here are what turns that into a sentence.
     */
    /**
     * Why a move could not be replayed. Three of these four are illegal under
     * every ruleset this app offers; only `suicide-multi` depends on which one
     * is in force, and it is the only case where naming the ruleset tells the
     * reader something they can act on.
     */
    type RejectReason = 'occupied' | 'ko' | 'suicide-single' | 'suicide-multi';
    let lastRejectReason: RejectReason = 'occupied';
    const t = currentTranslator();
    const rejected = { moves: 0, lines: 0, firstLabel: '', firstReason: 'occupied' as RejectReason };
    const countMovesIn = (node: NonNullable<ParsedSgf['tree']>): number => {
      let total = 0;
      const stack = [node];
      while (stack.length > 0) {
        const next = stack.pop()!;
        if (extractMove(next.props)) total += 1;
        for (const child of next.children) stack.push(child);
      }
      return total;
    };
    const noteRejectedMove = (parent: GameNode, move: Move, movesLost: number) => {
      rejected.moves += Math.max(1, movesLost);
      rejected.lines += 1;
      if (rejected.firstLabel) return;
      // The parent chain includes the root, so its length is the move number
      // the rejected move would have had.
      let moveNumber = 0;
      for (let node: GameNode | null = parent; node; node = node.parent) moveNumber += 1;
      rejected.firstLabel = t(move.player === 'black' ? 'store.sgf.move.black' : 'store.sgf.move.white', {
        number: moveNumber,
        point: formatBoardMoveLabel(move, boardSize),
      });
      rejected.firstReason = lastRejectReason;
    };

    const applyMoveToNode = (parent: GameNode, move: Move): GameNode | null => {
      const parentState = parent.gameState;
      const nextPlayer: Player = move.player === 'black' ? 'white' : 'black';

      if (move.x < 0 || move.y < 0) {
        const passMove: Move = { x: -1, y: -1, player: move.player };
        const newGameState: GameState = {
          board: parentState.board,
          currentPlayer: nextPlayer,
          moveHistory: appendMove(parentState.moveHistory, passMove),
          capturedBlack: parentState.capturedBlack,
          capturedWhite: parentState.capturedWhite,
          komi: parentState.komi,
        };
        return createNode(parent, passMove, newGameState);
      }

      if (parentState.board[move.y]?.[move.x] !== null) {
        lastRejectReason = 'occupied';
        return null;
      }

	      const tentativeBoard = parentState.board.map((row) => [...row]);
	      tentativeBoard[move.y]![move.x] = move.player;
	      const captured = applyCapturesInPlace(tentativeBoard, move.x, move.y, move.player);
	      const newBoard = tentativeBoard;

      let selfCaptured = 0;
      if (captured.length === 0) {
        const { liberties, group } = getLiberties(newBoard, move.x, move.y);
        if (liberties === 0) {
          if (!isSuicideLegal(rules) || group.length <= 1) {
            lastRejectReason = group.length <= 1 ? 'suicide-single' : 'suicide-multi';
            return null;
          }
          selfCaptured = applySelfCaptureInPlace(newBoard, move.x, move.y).length;
        }
      }

      const koBoard = koReferenceBoard(parent);
      if (koBoard && boardsEqual(newBoard, koBoard)) {
        lastRejectReason = 'ko';
        return null;
      }

      const newCapturedBlack =
        parentState.capturedBlack + (move.player === 'white' ? captured.length : 0) + (move.player === 'black' ? selfCaptured : 0);
      const newCapturedWhite =
        parentState.capturedWhite + (move.player === 'black' ? captured.length : 0) + (move.player === 'white' ? selfCaptured : 0);

      const newMove: Move = { x: move.x, y: move.y, player: move.player };
      const newGameState: GameState = {
        board: newBoard,
        currentPlayer: nextPlayer,
        moveHistory: appendMove(parentState.moveHistory, newMove),
        capturedBlack: newCapturedBlack,
        capturedWhite: newCapturedWhite,
        komi: parentState.komi,
      };
      return createNode(parent, newMove, newGameState);
    };

    const rootPropsCopy = cloneProps(sgf.tree.props);
    const rootMoveProps: Record<string, string[]> = {};
    if (extractMove(sgf.tree.props)) {
      for (const key of Object.keys(rootPropsCopy)) {
        if (!ROOT_MOVE_NODE_PROPERTIES.has(key)) continue;
        rootMoveProps[key] = rootPropsCopy[key]!;
        delete rootPropsCopy[key];
      }
    }
    delete rootPropsCopy.B;
    delete rootPropsCopy.W;
    const rootNote = extractKaTrainUserNoteFromSgfComment(rootPropsCopy['C']);
    if (rootNote) newRoot.note = rootNote;
    delete rootPropsCopy['C'];
    if (!rootPropsCopy['RU']?.length) rootPropsCopy['RU'] = [rulesToSgfRu(rules)];
    if (!rootPropsCopy['SZ']?.length) rootPropsCopy['SZ'] = [String(boardSize)];
    if (safeHandicap > 0) {
      rootPropsCopy['HA'] = [String(safeHandicap)];
      if (!rootPropsCopy['PL']?.length && safeHandicap >= 2 && !firstChildPlacesStones) rootPropsCopy['PL'] = ['W'];
      if (placesHandicapStones) syncRootSetupPropertiesFromBoard(rootPropsCopy, rootState.board, boardSize, safeHandicap);
    }
    newRoot.properties = rootPropsCopy;
    const rootMove = extractMove(sgf.tree.props);
    if (!rootMove && sgf.tree.props['KT'] && !newRoot.analysis) {
      applyKtAnalysis(newRoot, sgf.tree.props['KT']);
    }
    if (!rootMove && sgf.tree.props['KA'] && !newRoot.analysis) {
      applyKaAnalysis(newRoot, sgf.tree.props['KA']);
    }

    // Depth-first with an explicit stack. Recursing here spent one frame per
    // SGF node, and a game is a chain one node deep per move, so a long
    // record overflowed the stack during import — the same ceiling the SGF
    // parser's own walks had. Children are pushed in reverse so siblings are
    // still built left to right, which is the order variations are shown in.
    type SgfBuildTask = { parent: GameNode; node: NonNullable<ParsedSgf['tree']> };
    const pushChildren = (stack: SgfBuildTask[], parent: GameNode, node: NonNullable<ParsedSgf['tree']>) => {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ parent, node: node.children[i]! });
      }
    };

    const buildFromSgfNodes = (tasks: SgfBuildTask[]) => {
      const stack = [...tasks].reverse();
      while (stack.length > 0) {
        const { parent, node } = stack.pop()!;
        const move = extractMove(node.props);
        if (!move) {
          const note = extractKaTrainUserNoteFromSgfComment(node.props['C']);
          const propsNoComments = cloneProps(node.props);
          delete propsNoComments['C'];
          const hasAnalysis = !!(node.props['KT']?.length || node.props['KA']?.length);
          const hasContent = Object.keys(propsNoComments).length > 0 || !!note || hasAnalysis;
          if (!hasContent) {
            pushChildren(stack, parent, node);
            continue;
          }

          const childNode = createNode(parent, null, cloneGameState(parent.gameState));
          childNode.properties = propsNoComments;
          if (note) childNode.note = note;
          const rebuiltState = replayChildMove(parent, childNode, isSuicideLegal(rules));
          childNode.gameState = rebuiltState ?? childNode.gameState;
          if (node.props['KT'] && !childNode.analysis) {
            applyKtAnalysis(childNode, node.props['KT']);
          }
          if (node.props['KA'] && !childNode.analysis) {
            applyKaAnalysis(childNode, node.props['KA']);
          }
          parent.children.push(childNode);
          pushChildren(stack, childNode, node);
          continue;
        }

        const childNode = applyMoveToNode(parent, move);
        if (!childNode) {
          noteRejectedMove(parent, move, countMovesIn(node));
          continue;
        }
        childNode.properties = cloneProps(node.props);
        applySetupPropsToNode(childNode, childNode.properties, boardSize);
        applySgfPlayerToMoveToNode(childNode, childNode.properties);
        const nodeNote = extractKaTrainUserNoteFromSgfComment(childNode.properties['C']);
        if (nodeNote) childNode.note = nodeNote;
        delete childNode.properties['C'];
        if (node.props['KT'] && !childNode.analysis) {
          applyKtAnalysis(childNode, node.props['KT']);
        }
        if (node.props['KA'] && !childNode.analysis) {
          applyKaAnalysis(childNode, node.props['KA']);
        }
        parent.children.push(childNode);

        pushChildren(stack, childNode, node);
      }
    };

    if (rootMove) {
      const first = applyMoveToNode(newRoot, rootMove);
      if (!first) {
        noteRejectedMove(newRoot, rootMove, 1 + sgf.tree.children.reduce((n, child) => n + countMovesIn(child), 0));
      }
      if (first) {
        first.properties = rootMoveProps;
        if (sgf.tree.props['KT'] && !first.analysis) {
          applyKtAnalysis(first, sgf.tree.props['KT']);
        }
        if (sgf.tree.props['KA'] && !first.analysis) {
          applyKaAnalysis(first, sgf.tree.props['KA']);
        }
        newRoot.children.push(first);
        buildFromSgfNodes(sgf.tree.children.map((child) => ({ parent: first, node: child })));
      }
    } else {
      buildFromSgfNodes(sgf.tree.children.map((child) => ({ parent: newRoot, node: child })));
    }

    const rootPropsForNavigation = newRoot.properties ?? {};
    const hasMarkersAtRoot = !!(
      rootPropsForNavigation.MA?.length ||
      rootPropsForNavigation.TR?.length ||
      rootPropsForNavigation.CR?.length ||
      rootPropsForNavigation.SQ?.length ||
      rootPropsForNavigation.LB?.length
    );
    const isProblemCollection = newRoot.children.length > 3 && !newRoot.move && !hasMarkersAtRoot;
    const rewind = get().settings.loadSgfRewind;
    let current = newRoot;
    if (isProblemCollection) {
      current = newRoot.children[0]!;
    } else if (!rewind) {
      while (current.children.length > 0) current = current.children[0]!;
    }

    const describeRejected = (): string | null => {
      if (!rejected.firstLabel) return null;
      const detail =
        rejected.lines > 1
          ? t('store.sgf.notLoadedLines', { moves: rejected.moves, lines: rejected.lines })
          : rejected.moves > 1
            ? t.plural('store.sgf.notLoadedAfter', rejected.moves - 1, { count: rejected.moves - 1 })
            : t('store.sgf.notLoaded');
      const move = rejected.firstLabel;
      // Only multi-stone suicide depends on the ruleset. Blaming the ruleset
      // for the other three sent the reader off to change a setting that would
      // not have helped: an occupied point, a ko and a one-stone suicide are
      // illegal under every ruleset here.
      const cause =
        rejected.firstReason === 'occupied'
          ? t('store.sgf.occupied', { move })
          : rejected.firstReason === 'ko'
            ? t('store.sgf.ko', { move })
            : rejected.firstReason === 'suicide-single'
              ? t('store.sgf.suicideSingle', { move })
              : t('store.sgf.suicideMulti', { move, rules: rulesLabel(rules), allowed: t.list(suicideAllowingRulesLabels()) });
      return t.sentences(cause, detail);
    };

    set((state) => ({
      // A drill describes positions in the tree being replaced, so it cannot
      // survive the replacement; nor can a guided review.
      mistakeDrill: null,
      ...guidedReviewTeardown(get()),
      sgfLoadWarning: t.sentences(
        sgf.truncated && t('store.sgf.truncated'),
        !!declaredRules && !parsedRules && t('store.sgf.ruleFallback', {
          declared: declaredRules.slice(0, 80), applied: t(`rules.label.${rules}`),
        }),
        describeRejected()
      ) || null,
      rootNode: newRoot,
      currentNode: current,
      pinnedVariations: restorePinnedVariations(newRoot),
      activeBranchChildIds: rememberActiveBranchPath({}, current),
      board: current.gameState.board,
      currentPlayer: current.gameState.currentPlayer,
      moveHistory: current.gameState.moveHistory,
      capturedBlack: current.gameState.capturedBlack,
      capturedWhite: current.gameState.capturedWhite,
      komi: rootState.komi,
      boardRotation: 0,
      isEditMode: false,
      editTool: state.editTool,
      analysisData: current.analysis || null,
      analysisCacheSize: getAnalysisCacheSize(newRoot),
	      treeVersion: state.treeVersion + 1,
	      // Rules follow the file, because a loaded game has to be scored under
	      // the rules it was played with. The *new game* defaults do not: those
	      // are the reader's own settings, and a file is not a preference.
	      // Writing them here laundered a property of someone else's game into
	      // a persisted setting -- open a 9-stone handicap game, press Quick
	      // new game, and you got nine stones you never asked for, on a control
	      // whose warning names only the board size. `startNewGame` then saved
	      // it, so every later new game had them too.
	      settings: { ...state.settings, gameRules: rules },
		    }));

		    // KaTrain-like: optionally start fast background analysis of the whole mainline so graphs populate fast.
		    if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && get().settings.loadSgfFastAnalysis) {
		      setTimeout(() => get().startFastGameAnalysis(), 0);
		    }
		    // Offer "Review game" on the board for a whole game that has not had one.
		    const loaded = get();
		    set({ reviewOffer: shouldOfferGameReview(loaded) ? loaded.rootNode.id : null });
		  },
});
