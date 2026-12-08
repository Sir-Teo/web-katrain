import { createWithEqualityFn as create } from 'zustand/traditional';
import { DEFAULT_BOARD_SIZE, type GameState, type Player, type GameNode, type Move, type GameSettings } from '../types';
import { findMistakeNavigationTarget } from '../utils/mistakeNavigation';
import {
  applyCapturesInPlace,
  applySelfCaptureInPlace,
  boardsEqual,
  getLiberties,
  isValidMove,
} from '../utils/gameLogic';
import { playStoneSound, playCaptureSound, playPassSound, playNewGameSound } from '../utils/sound';
import {
  extractKaTrainUserNoteFromSgfComment,
  formatSgfDate,
  SGF_TRUNCATED_WARNING,
  type ParsedSgf,
} from '../utils/sgf';
import { ENGINE_MAX_VISITS } from '../engine/katago/limits';
import { reviewPassBudget } from '../utils/progressiveReview';
import { getEffectiveMistakeThreshold } from '../utils/studentLevel';
import { decodeKaTrainKt, kaTrainAnalysisToAnalysisResult } from '../utils/katrainSgfAnalysis';
import { decodeKayaKa } from '../utils/kayaSgfAnalysis';
import { createEmptyBoard, getMaxHandicap, normalizeBoardSize } from '../utils/boardSize';
import { revealReadFirstNode } from '../utils/readFirst';
import { analysisQueue } from '../utils/analysisQueue';
import {
  findBranchTargetByIndex,
  findCurrentLineMoveTarget,
  findSiblingBranchTarget,
  getActiveChild,
  getCurrentLineNodes,
  getCurrentLineMoveNumber,
  rememberActiveBranchPath,
} from '../utils/branchNavigation';
import {
  ensurePinGameId,
  getNodePath,
  getPinGameId,
  resolvePinnedVariation,
  restorePinnedVariations,
  writeStoredPinnedVariations,
  type PinnedVariation,
} from '../utils/pinnedVariations';
import {
  countMoveTreeDescendants,
  expandAllMoveTreeBranches,
  getMoveTreeCollapseTarget,
  isNodeDescendantOf,
} from '../utils/moveTreeCollapse';
import { formatBoardMoveLabel, formatGtpMove, parseGtpMove } from '../lib/gtp';
import { isSuicideLegal, rulesLabel, rulesOf, suicideAllowingRulesLabel } from '../utils/goRules';
import { readRecordedResult, toSgfResult } from '../utils/manualScore';
import { koReferenceBoard } from '../utils/positionHistory';
import { superkoRejectionMessage } from '../utils/superko';
import { lineViolatesSuperko } from '../utils/treeSuperko';
import { getResignResult } from '../utils/resign';
import {
  getBoardSizeFromBoard,
  applyHandicapStones,
  rulesToSgfRu,
  parseSgfRu,
  isPassMove,
  createNode,
  createRootNodeId,
  findNodeById,
  ROOT_MOVE_NODE_PROPERTIES,
  cloneBoard,
  applySetupPropsToNode,
  applySgfPlayerToMoveToNode,
  clearAnalysisInSubtree,
  getAnalysisCacheSize,
  cloneGameState,
  applyKomiToSubtree,
  formatKomiProperty,
  parseHandicapProperty,
  applyRootHandicap,
  syncRootSetupPropertiesFromBoard,
  rootSetupPropertiesMatchBoard,
  replayChildMove,
  rebuildDescendants,
  createChildForMove,
} from './gameTree';
import { saveStoredSettings } from './settingsPersistence';
import { appendMove, EMPTY_MOVE_HISTORY } from '../utils/moveHistory';
import type { GameStore, StoreNotification } from './slices/types';
import { initialGameState, initialRoot } from './slices/shared/initialState';
import { runTokens, playerMove, scheduleAnalysis } from './slices/shared/runState';
import { cancelAiMoveWork, isAwaitingAiReply, refuseWhileAwaitingAi } from './slices/shared/aiMoveWork';
import {
  clearEditHistory,
  pushEditHistory,
  repathPins,
  captureEditHistory,
  commitEditHistory,
} from './slices/shared/editHistory';
import { restorePersistedEvaluations } from './slices/shared/persistedEvaluations';
import {
  reviewEngineOf,
  reviewPassSatisfied,
  reviewedLineNodes,
  gameReviewHasWork,
  shouldOfferGameReview,
} from './slices/shared/gameReview';
import { guidedReviewTeardown } from './slices/shared/guidedReviewTeardown';
import { createUiSlice, queueNotifications } from './slices/uiSlice';
import { createAnalysisSlice, trackAnalysisCacheSize } from './slices/analysisSlice';
import { createGameAnalysisSlice } from './slices/gameAnalysisSlice';
import { createAiSlice, watchForStrandedAi } from './slices/aiSlice';
import { createStudySlice, finishGuidedReviewAfterAnalysis } from './slices/studySlice';
import { createEditSlice } from './slices/editSlice';

export type { GameStore } from './slices/types';
export { isAnalysisCanceled } from './slices/shared/analysisJobs';
export { gameReviewHasWork, REVIEW_OFFER_MIN_MOVES, storeGameNodeAnalysis } from './slices/shared/gameReview';
export { setNotificationHeld } from './slices/uiSlice';
export { heuristicLegalMoves } from './slices/aiSlice';

/**
 * Both players have passed, so the game is over.
 *
 * The only sign of this was a small "Game ended" chip in the game strip, which
 * assumes the reader already knows that Go ends on two passes and that someone
 * now has to count. Say it, and name the control that does the counting.
 */
const announceGameEnd = (set: (partial: { notification: StoreNotification }) => void) => {
  set({
    notification: {
      message: 'Both players passed, so the game is over. Choose Score to count the territory.',
      type: 'info',
    },
  });
};

export const useGameStore = create<GameStore>((set, get, api) => ({
  ...createUiSlice(set, get, api),
  ...createAnalysisSlice(set, get, api),
  ...createGameAnalysisSlice(set, get, api),
  ...createAiSlice(set, get, api),
  ...createStudySlice(set, get, api),
  ...createEditSlice(set, get, api),
  // Flat properties (mirrored from currentNode.gameState for easy access)
  board: initialGameState.board,
  currentPlayer: initialGameState.currentPlayer,
  moveHistory: initialGameState.moveHistory,
  capturedBlack: initialGameState.capturedBlack,
  capturedWhite: initialGameState.capturedWhite,
  komi: initialGameState.komi,

  // Tree State
  rootNode: initialRoot,
  currentNode: initialRoot,
  treeVersion: 0,
  activeBranchChildIds: {},
  pinnedVariations: [],

  isTeachMode: false,
  sgfLoadWarning: null,

  timerPaused: true,
  timerMainTimeUsedSeconds: 0,
  timerPeriodsUsed: { black: 0, white: 0 },

  toggleTeachMode: () => set((state) => {
      const newMode = !state.isTeachMode;
      if (newMode) {
           // Teach mode implies analysis
           scheduleAnalysis(() => void get().runAnalysis({ ifIdle: true }), 0);
      }
      return {
          isTeachMode: newMode,
          // If turning on Teach Mode, ensure Analysis Mode is also on (usually)
          isAnalysisMode: newMode ? true : state.isAnalysisMode
      };
  }),

  toggleTimerPaused: () => set((state) => ({ timerPaused: !state.timerPaused })),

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
    if (reviewed) for (const node of nodes) reviewedLineNodes.add(node);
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
      const handicapLabel = nextHandicap > 0 ? `Handicap set to ${nextHandicap}.` : 'Handicap removed.';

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
              message: `${handicapLabel} ${pruned} ${pruned === 1 ? 'node' : 'nodes'} no longer fit the stones and ${pruned === 1 ? 'was' : 'were'} removed.`,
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
      state.rootNode.properties = state.rootNode.properties ?? {};
      if (!trimmed) {
        delete state.rootNode.properties[key];
      } else {
        state.rootNode.properties[key] = [trimmed];
      }
      return { ...history, rootNode: state.rootNode, treeVersion: state.treeVersion + 1 };
    });
  },

  playMove: (x: number, y: number, isLoad = false) => {
    const state = get();
    if (!isLoad && isAwaitingAiReply(state)) {
      refuseWhileAwaitingAi(set, get);
      return;
    }

    // Check if we are loading or playing normally.
    // First, check if move exists in children (Navigation)
    const existingChild = state.currentNode.children.find(child =>
        child.move && child.move.x === x && child.move.y === y && child.move.player === state.currentPlayer
    );

    if (existingChild && !isLoad) {
       // Navigate to existing child. The AI and analysis still have to be
       // woken as for a new move: after an undo (or a teaching undo) the
       // same point replayed used to leave the game stalled on the human's
       // clock, because only the new-move path scheduled the reply.
       get().jumpToNode(existingChild);
       // Read-first: a move played from a position is what lets its hints show.
       if (state.readFirst) set({ readFirst: revealReadFirstNode(state.readFirst, state.currentNode.id) });
       playerMove.lastPlayedNodeId = existingChild.id;
       const after = get();
       if (after.isAiPlaying && after.currentPlayer === after.aiColor) {
         get().scheduleAiMove(500);
       }
       if (after.isAnalysisMode && !after.isSelfplayToEnd) {
         scheduleAnalysis(() => void get().runAnalysis({ ifIdle: true }), 500);
       }
       return;
    }

    // New Move Logic
    // Validate against the same simple-ko/no-suicide rules used by the engine presets exposed in the UI.
    if (
      !isValidMove(state.board, x, y, state.currentPlayer, koReferenceBoard(state.currentNode), {
        multiStoneSuicideLegal: isSuicideLegal(state.settings.gameRules),
      })
    )
      return;

	    const tentativeBoard = state.board.map((row) => [...row]);
	    tentativeBoard[y][x] = state.currentPlayer;

	    const captured = applyCapturesInPlace(tentativeBoard, x, y, state.currentPlayer);
	    const newBoard = tentativeBoard;

    // Suicide check. Rulesets that allow it still only allow it for a group of
    // more than one stone, matching isValidMove above, and the group it kills
    // comes off the board as the opponent's prisoners.
    let selfCaptured = 0;
    if (captured.length === 0) {
      const { liberties, group } = getLiberties(newBoard, x, y);
      if (liberties === 0) {
        if (!isSuicideLegal(state.settings.gameRules) || group.length <= 1) return;
        selfCaptured = applySelfCaptureInPlace(newBoard, x, y).length;
      }
    }

    // Simple ko: the position before the last move must not come straight back.
    const koBoard = koReferenceBoard(state.currentNode);
    if (koBoard && boardsEqual(newBoard, koBoard)) {
        return;
    }

    // Superko, where the ruleset asks for it: walk this line's history and
    // refuse anything that repeats a position we have already been in.
    const koRule = rulesOf(state.settings.gameRules).ko;
    {
      const nextPlayerToMove: Player = state.currentPlayer === 'black' ? 'white' : 'black';
      if (lineViolatesSuperko(state.currentNode, newBoard, nextPlayerToMove, koRule)) {
        set({ notification: { message: superkoRejectionMessage(koRule), type: 'error' } });
        return;
      }
    }

    if (!isLoad) {
      if (state.settings.soundEnabled) {
          playStoneSound();
          if (captured.length > 0) {
              setTimeout(() => playCaptureSound(captured.length), 100);
          }
      }
    }

    const newCapturedBlack =
      state.capturedBlack +
      (state.currentPlayer === 'white' ? captured.length : 0) +
      (state.currentPlayer === 'black' ? selfCaptured : 0);
    const newCapturedWhite =
      state.capturedWhite +
      (state.currentPlayer === 'black' ? captured.length : 0) +
      (state.currentPlayer === 'white' ? selfCaptured : 0);
    const nextPlayer: Player = state.currentPlayer === 'black' ? 'white' : 'black';

    const move: Move = { x, y, player: state.currentPlayer };

    const newGameState: GameState = {
        board: newBoard,
        currentPlayer: nextPlayer,
        moveHistory: appendMove(state.moveHistory, move),
        capturedBlack: newCapturedBlack,
        capturedWhite: newCapturedWhite,
        komi: state.komi,
    };

    const newNode = createNode(state.currentNode, move, newGameState);
    playerMove.lastPlayedNodeId = newNode.id;
    state.currentNode.children.push(newNode);

    set({
      // "Undo edit" restores a whole-tree snapshot, so one taken before this
      // move would take the move away with the edit -- and a later edit would
      // clear the redo that could bring it back. Playing on starts afresh.
      ...clearEditHistory(),
      currentNode: newNode,
      board: newGameState.board,
      currentPlayer: newGameState.currentPlayer,
      moveHistory: newGameState.moveHistory,
      capturedBlack: newGameState.capturedBlack,
      capturedWhite: newGameState.capturedWhite,
      analysisData: null, // Clear old analysis
      activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, newNode),
      treeVersion: state.treeVersion + 1,
      // Read-first: a move played from a position is what lets its hints show.
      ...(state.readFirst && !isLoad ? { readFirst: revealReadFirstNode(state.readFirst, state.currentNode.id) } : {}),
    });

    if (!isLoad) {
      const newState = get();
      if (newState.isAiPlaying && newState.currentPlayer === newState.aiColor) {
        get().scheduleAiMove(500);
      }
	      if (newState.isAnalysisMode && !newState.isSelfplayToEnd) {
	          scheduleAnalysis(() => void get().runAnalysis({ ifIdle: true }), 500);
	      }
	    }
	  },

  undoMove: () => get().navigateBack(),

  navigateBack: () => set((state) => {
    if (state.isInsertMode && state.currentNode.parent && state.insertAfterNodeId) {
      const insertAfter = findNodeById(state.rootNode, state.insertAfterNodeId);
      if (insertAfter) {
        const above = new Set<string>();
        let n: GameNode | null = insertAfter;
        while (n) {
          above.add(n.id);
          n = n.parent;
        }
	        if (!above.has(state.currentNode.id)) {
	          const node = state.currentNode;
	          const parent = node.parent!;
	          const idx = parent.children.findIndex((c) => c.id === node.id);
	          if (idx >= 0) parent.children.splice(idx, 1);
	          return {
	            currentNode: parent,
            board: parent.gameState.board,
            currentPlayer: parent.gameState.currentPlayer,
            moveHistory: parent.gameState.moveHistory,
            capturedBlack: parent.gameState.capturedBlack,
            capturedWhite: parent.gameState.capturedWhite,
            analysisData: parent.analysis || null,
            treeVersion: state.treeVersion + 1,
          };
        }
      }
    }
    if (!state.currentNode.parent) return {};
    const prevNode = state.currentNode.parent;
    return {
        currentNode: prevNode,
        board: prevNode.gameState.board,
        currentPlayer: prevNode.gameState.currentPlayer,
        moveHistory: prevNode.gameState.moveHistory,
        capturedBlack: prevNode.gameState.capturedBlack,
        capturedWhite: prevNode.gameState.capturedWhite,
        analysisData: prevNode.analysis || null,
        // Preserve settings
        isAiPlaying: state.isAiPlaying,
        aiColor: state.aiColor
    };
  }),

  navigateForward: () => set((state) => {
      const nextNode = getActiveChild(state.currentNode, state.activeBranchChildIds);
      if (!nextNode) return {};
      return {
          currentNode: nextNode,
          board: nextNode.gameState.board,
          currentPlayer: nextNode.gameState.currentPlayer,
          moveHistory: nextNode.gameState.moveHistory,
          capturedBlack: nextNode.gameState.capturedBlack,
          capturedWhite: nextNode.gameState.capturedWhite,
          analysisData: nextNode.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, nextNode),
      };
  }),

  navigateStart: () => set((state) => {
      let node = state.currentNode;
      while (node.parent) {
          node = node.parent;
      }
      return {
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: node.analysis || null,
      };
  }),

  navigateEnd: () => set((state) => {
      let node = state.currentNode;
      // Remember the path once, at the end: it records every ancestor, and
      // doing it at each step copied the map per move (27 s on 10,000 moves).
      for (let child = getActiveChild(node, state.activeBranchChildIds); child; child = getActiveChild(node, state.activeBranchChildIds)) {
          node = child;
      }
      const activeBranchChildIds = node === state.currentNode
          ? state.activeBranchChildIds
          : rememberActiveBranchPath(state.activeBranchChildIds, node);
      return {
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: node.analysis || null,
          activeBranchChildIds,
      };
  }),

  switchBranch: (direction) => set((state) => {
      const next = findSiblingBranchTarget(state.currentNode, direction);
      if (!next) return {};

      return {
          currentNode: next,
          board: next.gameState.board,
          currentPlayer: next.gameState.currentPlayer,
          moveHistory: next.gameState.moveHistory,
          capturedBlack: next.gameState.capturedBlack,
          capturedWhite: next.gameState.capturedWhite,
          analysisData: next.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, next),
      };
  }),

  switchToBranchIndex: (index) => set((state) => {
      const next = findBranchTargetByIndex(state.currentNode, index);
      if (!next) return { notification: { message: 'Branch number unavailable.', type: 'info' } };

      return {
          currentNode: next,
          board: next.gameState.board,
          currentPlayer: next.gameState.currentPlayer,
          moveHistory: next.gameState.moveHistory,
          capturedBlack: next.gameState.capturedBlack,
          capturedWhite: next.gameState.capturedWhite,
          analysisData: next.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, next),
      };
  }),

  navigateToMove: (moveNumber) => set((state) => {
      const target = findCurrentLineMoveTarget(state.currentNode, moveNumber, state.activeBranchChildIds);
      if (!target || target.id === state.currentNode.id) return {};

      return {
          currentNode: target,
          board: target.gameState.board,
          currentPlayer: target.gameState.currentPlayer,
          moveHistory: target.gameState.moveHistory,
          capturedBlack: target.gameState.capturedBlack,
          capturedWhite: target.gameState.capturedWhite,
          analysisData: target.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, target),
      };
  }),

  undoToBranchPoint: () => set((state) => {
      let node = state.currentNode;
      while (node.parent) {
          node = node.parent;
          if (node.children.length > 1) break;
      }
      if (node.id === state.currentNode.id) return {};
      return {
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: node.analysis || null,
      };
  }),

  undoToMainBranch: () => set((state) => {
      let node = state.currentNode;
      let lastBranchingNode = node;
      while (node.parent) {
          const prev = node;
          node = node.parent;
          if (node.children.length > 1 && node.children[0] !== prev) {
              lastBranchingNode = node;
          }
      }
      if (lastBranchingNode.id === state.currentNode.id) return {};
      return {
          currentNode: lastBranchingNode,
          board: lastBranchingNode.gameState.board,
          currentPlayer: lastBranchingNode.gameState.currentPlayer,
          moveHistory: lastBranchingNode.gameState.moveHistory,
          capturedBlack: lastBranchingNode.gameState.capturedBlack,
          capturedWhite: lastBranchingNode.gameState.capturedWhite,
          analysisData: lastBranchingNode.analysis || null,
      };
  }),

  makeCurrentNodeMainBranch: () => set((state) => {
      const selected = state.currentNode;
      let hasChange = false;
      let cursor: GameNode | null = selected;
      while (cursor && cursor.parent) {
          const parent: GameNode = cursor.parent;
          const cursorId = cursor.id;
          const idx = parent.children.findIndex((c: GameNode) => c.id === cursorId);
          if (idx > 0) {
              hasChange = true;
              break;
          }
          cursor = parent;
      }
      if (!hasChange) return { notification: { message: 'Current line is already the main branch.', type: 'info' } };
      const history = pushEditHistory(state);
      let node: GameNode | null = selected;
      while (node && node.parent) {
          const parent: GameNode = node.parent;
          const nodeId = node.id;
          const idx = parent.children.findIndex((c: GameNode) => c.id === nodeId);
          if (idx > 0) {
              parent.children.splice(idx, 1);
              parent.children.unshift(node);
          }
          node = parent;
      }
      return { ...history, ...repathPins(state.rootNode, state.pinnedVariations), treeVersion: state.treeVersion + 1 };
  }),

  // KaTrain's 'c': fold the run of moves back to the previous branch point away,
  // leaving its head as the handle. View-only, so no edit-history entry.
  toggleBranchCollapse: (nodeId?: string) => set((state) => {
    const from = nodeId ? findNodeById(state.rootNode, nodeId) : state.currentNode;
    if (!from) return {};
    const target = getMoveTreeCollapseTarget(from);
    if (!target) {
      return { notification: { message: 'No branch to collapse here.', type: 'info' as const } };
    }
    const collapsing = target.collapsed !== true;
    target.collapsed = collapsing;
    const hidden = countMoveTreeDescendants(target);
    const patch: Partial<GameStore> = {
      treeVersion: state.treeVersion + 1,
      notification: {
        message: collapsing
          ? `Collapsed ${hidden} move${hidden === 1 ? '' : 's'} into one branch.`
          : `Expanded ${hidden} move${hidden === 1 ? '' : 's'}.`,
        type: 'info' as const,
      },
    };
    // Standing inside the run we just folded away: step out to its head so the
    // tree and the board agree about where we are.
    if (collapsing && isNodeDescendantOf(state.currentNode, target)) {
      return {
        ...patch,
        currentNode: target,
        board: target.gameState.board,
        currentPlayer: target.gameState.currentPlayer,
        moveHistory: target.gameState.moveHistory,
        capturedBlack: target.gameState.capturedBlack,
        capturedWhite: target.gameState.capturedWhite,
        analysisData: target.analysis || null,
        activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, target),
      };
    }
    return patch;
  }),

  // KaTrain's middle-click on a candidate: drop the variation you are previewing
  // into the tree, only as far as you have scrolled through it.
  addPvVariation: (pv: string[], upToMove?: number) => set((state) => {
    const limit = typeof upToMove === 'number' ? Math.floor(upToMove) : pv.length;
    const moves = pv.slice(0, Math.max(0, Math.min(pv.length, limit)));
    if (moves.length === 0) {
      return { notification: { message: 'Nothing to add from this variation.', type: 'info' as const } };
    }
    const boardSize = normalizeBoardSize(state.board.length, DEFAULT_BOARD_SIZE);
    // Snapshot now, record only if a node is added: recording up front wiped
    // redo for a line that was unplayable or already in the tree.
    const snapshot = captureEditHistory(state);

    let parent = state.currentNode;
    let created = 0;
    let reused = 0;
    let activeBranchChildIds = state.activeBranchChildIds;

    for (const gtp of moves) {
      const parsed = parseGtpMove(gtp, boardSize);
      if (!parsed) break;
      const player = parent.gameState.currentPlayer;
      const move: Move = parsed.kind === 'pass'
        ? { x: -1, y: -1, player }
        : { x: parsed.x, y: parsed.y, player };
      // Re-adding a variation should extend the existing line, not fork a twin.
      const existing = parent.children.find(
        (child) => child.move && child.move.x === move.x && child.move.y === move.y && child.move.player === move.player
      );
      const next = existing ?? createChildForMove(parent, move, isSuicideLegal(state.settings.gameRules), rulesOf(state.settings.gameRules).ko);
      if (!next) break;
      if (existing) reused += 1;
      else created += 1;
      activeBranchChildIds = { ...activeBranchChildIds, [parent.id]: next.id };
      parent = next;
    }

    if (created === 0 && reused === 0) {
      return { notification: { message: 'That variation is not playable from here.', type: 'error' as const } };
    }
    const total = created + reused;
    return {
      ...(created > 0 ? commitEditHistory(snapshot) : {}),
      activeBranchChildIds,
      treeVersion: state.treeVersion + 1,
      notification: {
        message: created === 0
          ? `That variation is already in the tree (${total} move${total === 1 ? '' : 's'}).`
          : `Added ${created} move${created === 1 ? '' : 's'} from this variation to the tree.`,
        type: 'info' as const,
      },
    };
  }),

  expandAllBranches: () => set((state) => {
    if (!expandAllMoveTreeBranches(state.rootNode)) {
      return { notification: { message: 'No collapsed branches.', type: 'info' as const } };
    }
    return {
      treeVersion: state.treeVersion + 1,
      notification: { message: 'Expanded all branches.', type: 'info' as const },
    };
  }),

  shiftCurrentVariation: (direction) => set((state) => {
      const node = state.currentNode;
      const parent = node.parent;
      if (!parent) return { notification: { message: 'Select a variation to reorder.', type: 'info' } };

      const idx = parent.children.findIndex((child) => child.id === node.id);
      const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
      if (idx < 0 || targetIdx < 0 || targetIdx >= parent.children.length) {
          return { notification: { message: 'Variation is already at that edge.', type: 'info' } };
      }

      const history = pushEditHistory(state);
      const swap = parent.children[targetIdx]!;
      parent.children[targetIdx] = node;
      parent.children[idx] = swap;

      return {
          ...history,
          ...repathPins(state.rootNode, state.pinnedVariations),
          treeVersion: state.treeVersion + 1,
          notification: {
              message: direction === 'left' ? 'Moved variation earlier.' : 'Moved variation later.',
              type: 'success',
          },
      };
  }),

  findMistake: (direction) => set((state) => {
      const node = findMistakeNavigationTarget({
          currentNode: state.currentNode,
          direction,
          activeBranchChildIds: state.activeBranchChildIds,
          threshold: getEffectiveMistakeThreshold(state.settings),
      });
      if (!node) return {};
      return {
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: node.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, node),
      };
  }),

  jumpToNode: (node: GameNode) => set((state) => {
      // Just set current node and sync state
      return {
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: node.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, node),
      };
  }),

  pinCurrentVariation: () => set((state) => {
    const node = state.currentNode;
    if (!node.parent) {
      return { notification: { message: 'Play or navigate to a move before pinning a line.', type: 'info' } };
    }
    const path = getNodePath(node);
    const moveNumber = getCurrentLineMoveNumber(node);
    const coord = node.move
      ? formatGtpMove(node.move.x, node.move.y, node.gameState.board.length)
      : 'setup';
    const side = node.move ? (node.move.player === 'black' ? 'B' : 'W') : '';
    const label = `Move ${moveNumber}${side ? ` ${side} ${coord}` : ''}`;
    const pin: PinnedVariation = {
      // The path alone is not an identity: reordering variations moves
      // another line onto a pinned one's old path, and pinning it then read
      // "already pinned".
      id: `pin_${moveNumber}_${path.join('-')}_${node.id}`,
      label,
      path,
      moveNumber,
      createdAt: state.treeVersion,
      nodeId: node.id,
    };
    const pathKey = path.join('-');
    if (state.pinnedVariations.some((p) => (p.nodeId ? p.nodeId === node.id : p.path.join('-') === pathKey))) {
      return { notification: { message: 'This line is already pinned.', type: 'info' } };
    }
    // Assigning the WKID root property makes pins recoverable after reloads;
    // bump treeVersion so auto-save picks up the new property.
    const gameId = ensurePinGameId(state.rootNode);
    const pins = [...state.pinnedVariations, pin];
    writeStoredPinnedVariations(gameId, pins);
    return {
      pinnedVariations: pins,
      treeVersion: state.treeVersion + 1,
      notification: { message: `Pinned ${label}.`, type: 'success' },
    };
  }),

  recallVariation: (id: string) => {
    const state = get();
    const pin = state.pinnedVariations.find((p) => p.id === id);
    if (!pin) return;
    const node = resolvePinnedVariation(state.rootNode, pin);
    if (!node) {
      set({ notification: { message: 'That pinned line no longer exists in this game.', type: 'error' } });
      return;
    }
    get().jumpToNode(node);
  },

  unpinVariation: (id: string) => set((state) => {
    const pins = state.pinnedVariations.filter((p) => p.id !== id);
    writeStoredPinnedVariations(getPinGameId(state.rootNode), pins);
    return { pinnedVariations: pins };
  }),

  clearPinnedVariations: () => set((state) => {
    writeStoredPinnedVariations(getPinGameId(state.rootNode), []);
    return { pinnedVariations: [] };
  }),

  navigateNextMistake: () => {
      get().findMistake('redo');
  },

  navigatePrevMistake: () => {
      get().findMistake('undo');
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
    const rules = parseSgfRu(sgfProps?.['RU']?.[0]) ?? state.settings.gameRules;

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
      node.analysis = analysis;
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
      node.analysis = analysis;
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
      const player = move.player === 'black' ? 'Black' : 'White';
      rejected.firstLabel = `Move ${moveNumber} (${player} ${formatBoardMoveLabel(move, boardSize)})`;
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
          ? `${rejected.moves} moves across ${rejected.lines} lines were not loaded.`
          : rejected.moves > 1
            ? `It and the ${rejected.moves === 2 ? 'move' : `${rejected.moves - 1} moves`} after it were not loaded.`
            : 'It was not loaded.';
      // Only multi-stone suicide depends on the ruleset. Blaming the ruleset
      // for the other three sent the reader off to change a setting that would
      // not have helped: an occupied point, a ko and a one-stone suicide are
      // illegal under every ruleset here.
      const cause =
        rejected.firstReason === 'occupied'
          ? 'plays on a point that already holds a stone'
          : rejected.firstReason === 'ko'
            ? 'repeats the position before it, which the ko rule forbids'
            : rejected.firstReason === 'suicide-single'
              ? 'is a single-stone suicide, which no ruleset allows'
              : `is a multi-stone suicide, which ${rulesLabel(rules)} rules forbid. ${suicideAllowingRulesLabel()} rules allow it`;
      return `${rejected.firstLabel} ${cause}. ${detail}`;
    };

    set((state) => ({
      // A drill describes positions in the tree being replaced, so it cannot
      // survive the replacement; nor can a guided review.
      mistakeDrill: null,
      ...guidedReviewTeardown(get()),
      sgfLoadWarning: [sgf.truncated ? SGF_TRUNCATED_WARNING : null, describeRejected()].filter(Boolean).join(' ') || null,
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

  passTurn: () => {
      const state = get();
      if (isAwaitingAiReply(state)) {
        refuseWhileAwaitingAi(set, get);
        return;
      }
      if (state.settings.soundEnabled) {
        playPassSound();
      }
      const move: Move = { x: -1, y: -1, player: state.currentPlayer };

      // Check for existing pass child
      const existingChild = state.currentNode.children.find(child =>
        child.move && child.move.x === -1 && child.move.y === -1 && child.move.player === state.currentPlayer
      );

      if (existingChild) {
           get().jumpToNode(existingChild);
           const after = get();
           const ended = isPassMove(after.currentNode.move) && isPassMove(after.currentNode.parent?.move);
           if (ended) announceGameEnd(set);
           if (!ended && after.isAiPlaying && after.aiColor && after.currentPlayer === after.aiColor) {
             after.scheduleAiMove(500);
           }
           if (after.isAnalysisMode && !after.isSelfplayToEnd) {
             scheduleAnalysis(() => void after.runAnalysis({ ifIdle: true }), 0);
           }
           return;
      }

      const nextPlayer = state.currentPlayer === 'black' ? 'white' : 'black';
      const newGameState: GameState = {
        board: state.board, // No change
        currentPlayer: nextPlayer,
        moveHistory: appendMove(state.moveHistory, move),
        capturedBlack: state.capturedBlack,
        capturedWhite: state.capturedWhite,
        komi: state.komi
      };

      const newNode = createNode(state.currentNode, move, newGameState);
      playerMove.lastPlayedNodeId = newNode.id;
      state.currentNode.children.push(newNode);

      set({
          ...clearEditHistory(), // as playMove: an older snapshot would take the pass away
          currentNode: newNode,
          currentPlayer: newGameState.currentPlayer,
          moveHistory: newGameState.moveHistory,
          // board doesn't change
          analysisData: null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, newNode),
          treeVersion: state.treeVersion + 1,
      });

      const after = get();
      const ended = isPassMove(after.currentNode.move) && isPassMove(after.currentNode.parent?.move);
      if (ended) announceGameEnd(set);
      if (!ended && after.isAiPlaying && after.aiColor && after.currentPlayer === after.aiColor) {
        after.scheduleAiMove(500);
      }
      if (after.isAnalysisMode && !after.isSelfplayToEnd) scheduleAnalysis(() => void after.runAnalysis({ ifIdle: true }), 0);
  },

  resign: (player) => {
    cancelAiMoveWork();
    const state = get();
    const endState = getResignResult(player ?? state.currentPlayer);
    state.currentNode.endState = endState;

    if (!state.rootNode.properties) state.rootNode.properties = {};
    // As recordCountedResult: never overwrite the result the game carries.
    if (!readRecordedResult(state.rootNode.properties.RE?.[0])) state.rootNode.properties.RE = [endState];

    get().stopSelfplayToEnd();

    set((s) => ({
      isAiPlaying: false,
      isAiThinking: false,
      aiColor: null,
      treeVersion: s.treeVersion + 1,
    }));
  },

  /**
   * Record the result of a game that was played out and counted.
   *
   * Resigning wrote `RE`; counting did not, so the ordinary way to finish a Go
   * game -- two passes and a count -- was the one that lost its result. The
   * panel showed W+7.0, and the exported SGF carried no result at all, which
   * also left the library and any reopened copy with nothing.
   *
   * Only for a position that really is the end. Scoring can be opened mid-game
   * to estimate, and an estimate is not a result.
   */
  recordCountedResult: (result: string) => {
    const state = get();
    const node = state.currentNode;
    const bothPassed = isPassMove(node.move) && isPassMove(node.parent?.move);
    if (!bothPassed) return false;
    // Never overwrite a result the game already carries: a loaded SGF's RE is
    // what the players agreed, and a count here is only this app's arithmetic.
    if (node.endState) return false;

    node.endState = result;
    if (!state.rootNode.properties) state.rootNode.properties = {};
    if (!state.rootNode.properties.RE?.[0]) state.rootNode.properties.RE = [toSgfResult(result)];

    set((s) => ({ treeVersion: s.treeVersion + 1 }));
    return true;
  },

}));

watchForStrandedAi(useGameStore);

finishGuidedReviewAfterAnalysis(useGameStore);

queueNotifications(useGameStore);

trackAnalysisCacheSize(useGameStore);

