/**
 * The engine as a player: the AI opponent and its replies (with the heuristic
 * bot as a fallback), a one-off "AI move", play-to-end, generating a set-up
 * position, the human-style bot's ladder, and the watchdog that restarts a
 * reply nothing is searching for. Moves it plays go through `asEngineMove`,
 * so they are not refused as the player's move on the AI's turn.
 */
import { gameEndedByPasses } from '../../utils/button';
import { analysisDetails } from '../../utils/analysisDetails';
import { territoryBalance } from '../../utils/territoryBalance';
import type { StateCreator, StoreApi } from 'zustand';
import type { FloatArray, Player, AnalysisResult, GameNode, Move, CandidateMove } from '../../types';
import {
  applyCapturesInPlace,
  applySelfCaptureInPlace,
  getLiberties,
  getLegalMoves,
  isEye,
  isValidMove,
} from '../../utils/gameLogic';
import { getKataGoEngineClient } from '../../engine/katago/client';
import type { KataGoAnalysisPayload } from '../../engine/katago/types';
import { ENGINE_MAX_TIME_MS } from '../../engine/katago/limits';
import { clampAnalysisVisits } from '../../utils/visitPresets';
import { aiMoveBudget, allocateAiTime } from '../../utils/aiMoveBudget';
import { analysisQueue } from '../../utils/analysisQueue';
import { rememberActiveBranchPath } from '../../utils/branchNavigation';
import { describeHumanBotPick, pickHumanBotMove } from '../../utils/humanBotMove';
import { komiWithHandicapBonus } from '../../utils/handicap';
import { humanBotPresets } from '../../engine/katago/chosenMove';
import { countMoveTreeDescendants, isNodeDescendantOf } from '../../utils/moveTreeCollapse';
import { generateNativeMove, type GeneratedMove } from '../../engine/katago/embeddedGtp';
import { EMBEDDED_BACKEND } from '../../engine/katago/embeddedConfig';
import { formatGtpMove, parseGtpMove } from '../../lib/gtp';
import { isSuicideLegal, rulesOf } from '../../utils/goRules';
import { engineSetupForNode, engineHistoryBoards, koReferenceBoard } from '../../utils/positionHistory';
import { resolveModelUrlForFetch } from '../../utils/modelUrl';
import { lineViolatesSuperko, repetitionHistoryForNode } from '../../utils/treeSuperko';
import { chooseAntiMirrorMove, isOpponentMirroring } from '../../utils/antiMirrorAi';
import { countRootHandicapStones, handicapPlayoutDoublingAdvantage } from '../../utils/handicapAi';
import { adaptedProfile, winnerOf } from '../../utils/adaptiveOpponent';
import { describeHumanProfile } from '../../utils/humanProfileLabel';
import { currentTranslator } from '../../i18n/useT';
import type { Translator } from '../../i18n/translate';
import {
  nodeAnalysisPositionKey,
  parentAnalysisPositionKey,
  findNodeById,
  getBoardSizeFromBoard,
  ownershipToTerritoryGrid,
  nodeAnalysisVisitCount,
} from '../gameTree';
import {
  asEngineMove,
  cancelAiMoveWork,
  aiMoveWork,
  scheduleAiMoveTask,
  isAwaitingAiReply,
  scheduledAiMoveTimers,
} from './shared/aiMoveWork';
import { ANALYSIS_QUEUE_PRIORITY, analysisCacheKey, sleep, isAnalysisCanceled } from './shared/analysisJobs';
import { runTokens } from './shared/runState';
import type { GameStore } from './types';

/**
 * One fast engine read of the current position, used by the play-to-end and
 * set-up-position generators. Both walk the game forward move by move, so they
 * always analyze wherever the board currently is.
 */
const analyzeForPlayout = (
  s: GameStore,
  opts: { group: string; label: string; id: string; wideRootNoise?: number }
): Promise<KataGoAnalysisPayload> => {
  const node = s.currentNode;
  const { previousBoard: parentBoard, previousPreviousBoard: grandparentBoard } = engineHistoryBoards(node);
  const modelUrl = resolveModelUrlForFetch(s.settings.katagoModelUrl);
  const rules = s.settings.gameRules;
  const visits = clampAnalysisVisits(s.settings.katagoFastVisits);
  const maxTimeMs = Math.max(250, Math.min(s.settings.katagoMaxTimeMs, ENGINE_MAX_TIME_MS));
  const wideRootNoise = opts.wideRootNoise ?? 0.0;
  return analysisQueue.enqueue<KataGoAnalysisPayload>({
    id: opts.id,
    label: opts.label,
    group: opts.group,
    priority: ANALYSIS_QUEUE_PRIORITY.selfplay,
    cacheKey: analysisCacheKey(
      opts.group,
      node.id,
      nodeAnalysisPositionKey(node, rules),
      modelUrl,
      s.settings.katagoBackend,
      rules,
      visits,
      maxTimeMs,
      s.settings.katagoBatchSize,
      s.settings.katagoMaxChildren,
      s.settings.katagoConservativePass,
      s.settings.katagoTuning,
      wideRootNoise
    ),
    run: (ctx) => getKataGoEngineClient().analyze({
      signal: ctx.signal,
      positionId: node.id,
      parentPositionId: node.parent?.id,
      positionKey: nodeAnalysisPositionKey(node, rules),
      parentPositionKey: parentAnalysisPositionKey(node, rules),
      modelUrl,
      backend: s.settings.katagoBackend,
      board: s.board,
      previousBoard: parentBoard,
      previousPreviousBoard: grandparentBoard,
      currentPlayer: s.currentPlayer,
      moveHistory: s.moveHistory,
      setup: engineSetupForNode(node),
      territoryBalance: territoryBalance(node.gameState, rules),
      repetitionHistory: repetitionHistoryForNode(node, rules),
      komi: komiWithHandicapBonus(s.rootNode.gameState.board, rules, s.komi),
      rules,
      topK: Math.max(1, Math.min(s.settings.katagoTopK, 10)),
      analysisPvLen: Math.max(0, Math.min(s.settings.katagoAnalysisPvLen, 30)),
      includeMovesOwnership: false,
      wideRootNoise,
      tuning: s.settings.katagoTuning,
      rootPolicyTemperature: 1.0,
      fillDameBeforePass: s.settings.katagoFillDameBeforePass,
      nnRandomize: false,
      conservativePass: s.settings.katagoConservativePass,
      visits,
      maxTimeMs,
      batchSize: s.settings.katagoBatchSize,
      maxChildren: s.settings.katagoMaxChildren,
      // Play-to-end and set-up walk forward one move at a time, so the next
      // position is a child of this one and its subtree is already searched.
      reuseTree: true,
      ownershipMode: 'none',
      analysisGroup: 'background',
    }),
  });
};

/** Black-positive score lead as "B+3.5" / "W+3.5" / "even". */
const formatScoreLead = (t: Translator, score: number): string => {
  if (Math.abs(score) < 0.05) return t('store.setupPosition.even');
  return `${score > 0 ? 'B' : 'W'}+${Math.abs(score).toFixed(1)}`;
};

/** Pick one entry with probability proportional to its weight. */
const weightedPick = <T,>(entries: Array<{ move: T; weight: number }>): T | null => {
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.weight), 0);
  if (!(total > 0)) return entries[0]?.move ?? null;
  let roll = Math.random() * total;
  for (const entry of entries) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry.move;
  }
  return entries[entries.length - 1]?.move ?? null;
};

let setupPositionToken = 0;

// Where the current play-to-end began, so the finished line can be folded away.
let selfplayStartNodeId: string | null = null;

/**
 * The first node the playout itself added. It can walk into moves the game
 * already has -- the engine's choice is often the game's next move -- and
 * folding the start's child then hid the real game, with the real moves it
 * walked through counted as played out. Only what the playout made is folded.
 */
let selfplayHeadNodeId: string | null = null;

/**
 * Fold a finished play-to-end line into a collapsed branch and step back to
 * where it started, the way KaTrain adds the playout as a shortcut.
 */
const collapseFinishedSelfplay = (
  state: GameStore
): Partial<GameStore> => {
  const startId = selfplayStartNodeId;
  const headId = selfplayHeadNodeId;
  selfplayStartNodeId = null;
  selfplayHeadNodeId = null;
  if (!startId || !headId) return {};
  const start = findNodeById(state.rootNode, startId);
  if (!start || !isNodeDescendantOf(state.currentNode, start)) return {};
  const head = findNodeById(start, headId);
  if (!head || !(head === state.currentNode || isNodeDescendantOf(state.currentNode, head))) return {};
  if (head.children.length === 0) return {};
  head.collapsed = true;
  const hidden = countMoveTreeDescendants(head);
  return {
    currentNode: start,
    board: start.gameState.board,
    currentPlayer: start.gameState.currentPlayer,
    moveHistory: start.gameState.moveHistory,
    capturedBlack: start.gameState.capturedBlack,
    capturedWhite: start.gameState.capturedWhite,
    analysisData: start.analysis || null,
    activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, start),
    treeVersion: state.treeVersion + 1,
    notification: {
      message: currentTranslator().plural('store.selfplay.folded', hidden + 1, { count: hidden + 1 }),
      type: 'info' as const,
    },
  };
};

/**
 * The moves the fallback bot may choose from: legal under the game's rules,
 * superko included. Exported for tests.
 */
export const heuristicLegalMoves = (store: Pick<GameStore, 'board' | 'currentPlayer' | 'currentNode' | 'settings'>): Array<{ x: number; y: number }> => {
    const { board, currentPlayer, currentNode } = store;
    const parentBoard = koReferenceBoard(currentNode);
    const rules = store.settings.gameRules;
    const koRule = rulesOf(rules).ko;
    const nextPlayer: Player = currentPlayer === 'black' ? 'white' : 'black';
    return getLegalMoves(board, currentPlayer, parentBoard, { multiStoneSuicideLegal: isSuicideLegal(rules) }).filter((m) => {
        if (koRule === 'simple') return true;
        const tentative = board.map((row) => [...row]);
        tentative[m.y]![m.x] = currentPlayer;
        const captured = applyCapturesInPlace(tentative, m.x, m.y, currentPlayer);
        // Superko judges the position after a legal suicide comes off, as
        // playMove does; testing it with the group still on offered a move
        // playMove then refused, and the bot made none.
        if (captured.length === 0 && getLiberties(tentative, m.x, m.y).liberties === 0) {
          applySelfCaptureInPlace(tentative, m.x, m.y);
        }
        return !lineViolatesSuperko(currentNode, tentative, nextPlayer, koRule, rules);
    });
};

const makeHeuristicMove = (store: GameStore) => {
    const { board, currentPlayer } = store;
    const boardSize = getBoardSizeFromBoard(board);
    const center = (boardSize - 1) / 2;
    const line3 = 2;
    const line4 = 3;
    const line3Far = boardSize - 3;
    const line4Far = boardSize - 4;

    // 1. Get all legal moves, under the same rules playMove will apply: the
    // fallback used to offer a move playMove then refused, and the AI passed
    // on nothing.
    const legalMoves = heuristicLegalMoves(store);

    if (legalMoves.length === 0) {
        asEngineMove(() => store.passTurn());
        return;
    }

    // Heuristics
    // Score each move
    let bestMove = legalMoves[0];
    let bestScore = -Infinity;

    // Helper: simulate move
	    const simulate = (x: number, y: number) => {
	        const tentativeBoard = board.map(row => [...row]);
	        tentativeBoard[y][x] = currentPlayer;
	        const captured = applyCapturesInPlace(tentativeBoard, x, y, currentPlayer);
	        return { captured, newBoard: tentativeBoard };
	    };

    for (const move of legalMoves) {
        let score = Math.random() * 5; // Base random score to break ties
        const { x, y } = move;

        // A. Don't fill own eyes
        if (isEye(board, x, y, currentPlayer)) {
            score -= 1000;
        }

        const { captured, newBoard } = simulate(x, y);

        // B. Capture Groups (Atari)
        if (captured.length > 0) {
            score += 100 * captured.length;
        }

        // C. Avoid Self-Atari (unless capturing)
        const { liberties } = getLiberties(newBoard, x, y);
        if (liberties === 1) {
            // Is it a snapback? Or just dumb?
            // If we captured something, maybe okay. If not, bad.
            if (captured.length === 0) {
                score -= 50;
            }
        }

        // D. Save own stones in Atari
        // Check neighbors
        const neighbors = [
            {x: x+1, y}, {x: x-1, y}, {x, y: y+1}, {x, y: y-1}
        ];
        for (const n of neighbors) {
            if (n.x >= 0 && n.x < boardSize && n.y >= 0 && n.y < boardSize) {
                if (board[n.y][n.x] === currentPlayer) {
                    const groupLiberties = getLiberties(board, n.x, n.y).liberties;
                    if (groupLiberties === 1) {
                        // Playing here saves it?
                         const newLibs = getLiberties(newBoard, x, y).liberties;
                         if (newLibs > 1) {
                             score += 80; // Saving throw
                         }
                    }
                }
            }
        }

        // E. Opening Heuristics (Corners > Edges > Center)
        if (store.moveHistory.length < 30) {
             const distToCenter = Math.abs(x - center) + Math.abs(y - center); // Used indirectly
             // Prefer lines 3 and 4
             const onLine3or4 = (
               x === line3 ||
               x === line4 ||
               x === line3Far ||
               x === line4Far ||
               y === line3 ||
               y === line4 ||
               y === line3Far ||
               y === line4Far
             );

             if (onLine3or4) score += 5;

             // Avoid 1-1, 2-2 early on
             if (x <= 1 || x >= boardSize - 2 || y <= 1 || y >= boardSize - 2) score -= 5;

             // Add small bias for center if not on line 3/4
             if (!onLine3or4 && distToCenter < 6) score += 1;
        }

        // F. Proximity to last move (Local response)
        const lastMove = store.moveHistory.at(-1) ?? null;
        if (lastMove && lastMove.x !== -1) {
            const dist = Math.abs(lastMove.x - x) + Math.abs(lastMove.y - y);
            if (dist <= 3) score += 5;
        }

        if (score > bestScore) {
            bestScore = score;
            bestMove = move;
        }
    }

    asEngineMove(() => {
      if (bestScore < -500) {
          // If best move is terrible (e.g. filling eye), pass.
          store.passTurn();
      } else {
          store.playMove(bestMove.x, bestMove.y);
      }
    });
};

export interface AiSlice {
  isSelfplayToEnd: boolean;
  /** Progress of a KaTrain-style "set up position" generation, or null when idle. */
  setupPositionProgress: { move: number; untilMove: number } | null;
  isAiPlaying: boolean;
  aiColor: Player | null;
  /** True while an AI move request is in flight, so the UI can say so. */
  isAiThinking: boolean;
  toggleAi: (color: Player) => void;
  makeAiMove: (opts?: { force?: boolean }) => void;
  scheduleAiMove: (delayMs?: number) => void;
  /**
   * After a finished game against the human-style bot, move it one rank
   * toward the player when the ladder is on. Returns a sentence saying so, or
   * null when nothing changed.
   */
  adaptHumanBotToResult: (result: string, aiColor: Player | null) => string | null;
  selfplayToEnd: () => void;
  stopSelfplayToEnd: () => void;
  generateSetupPosition: (opts: { untilMove: number; targetAdvantage: number }) => void;
  stopSetupPositionGeneration: () => void;
}

export const createAiSlice: StateCreator<GameStore, [], [], AiSlice> = (set, get) => ({
  isSelfplayToEnd: false,
  setupPositionProgress: null,
  isAiPlaying: false,
  aiColor: null,
  isAiThinking: false,

  toggleAi: (color) => {
    const s = get();
    const nextOn = !(s.isAiPlaying && s.aiColor === color);
    cancelAiMoveWork();
    set({ isAiPlaying: nextOn, isAiThinking: false, aiColor: nextOn ? color : null });
    const after = get();
    if (after.isAiPlaying && after.aiColor === after.currentPlayer) {
      after.scheduleAiMove();
    }
  },

  selfplayToEnd: () => {
    const token = ++runTokens.selfplay;
    analysisQueue.cancelGroup('selfplay');
    // KaTrain folds the playout away when it finishes and puts you back where
    // you started, so a 200-move "what if" never buries the real game.
    selfplayStartNodeId = get().currentNode.id;
    selfplayHeadNodeId = null;
    set({ isSelfplayToEnd: true });
    // Notes the first node a step of the playout created, rather than walked into.
    const noteCreated = (from: GameNode, existing: ReadonlySet<string>) => {
      if (selfplayHeadNodeId) return;
      const now = get().currentNode;
      if (now.parent === from && !existing.has(now.id)) selfplayHeadNodeId = now.id;
    };

    void (async () => {
      let safety = 0;
      while (true) {
        const s = get();
        if (token !== runTokens.selfplay) return;
        if (!s.isSelfplayToEnd) return;

        if (gameEndedByPasses(s.moveHistory, s.settings.gameRules)) {
          set((cur) => ({ isSelfplayToEnd: false, ...collapseFinishedSelfplay(cur) }));
          return;
        }
        if (safety++ > 2000) {
          const notification = { message: currentTranslator()('store.selfplay.moveLimit'), type: 'error' as const };
          set((cur) => ({ ...collapseFinishedSelfplay(cur), isSelfplayToEnd: false, notification }));
          return;
        }

        try {
          const analysis = await analyzeForPlayout(s, {
            group: 'selfplay',
            label: 'Selfplay move',
            id: `selfplay:${token}:${s.currentNode.id}:${safety}`,
          });
          // The read was for the position we started from; if the user has
          // moved elsewhere meanwhile, do not play its answer there.
          if (get().currentNode.id !== s.currentNode.id) {
            await sleep(50);
            continue;
          }

          const best = analysis.moves[0] ?? null;
          const existing = new Set(s.currentNode.children.map((child) => child.id));
          asEngineMove(() => {
            if (!best || best.x < 0 || best.y < 0) s.passTurn();
            else s.playMove(best.x, best.y);
          });
          noteCreated(s.currentNode, existing);
        } catch (err) {
          if (isAnalysisCanceled(err)) {
            await sleep(25);
            continue;
          }
          // Fall back to heuristics if engine fails.
          const from = get().currentNode;
          const existing = new Set(from.children.map((child) => child.id));
          makeHeuristicMove(get());
          noteCreated(from, existing);
        }

        await sleep(50);
      }
    })();
  },

  /**
   * KaTrain's "Set up Position": let the engine play both sides toward a chosen
   * score at a chosen move number, so you can practise from a realistic
   * middlegame instead of an empty board.
   *
   * Each move is sampled from the candidates whose score lands near a target
   * that ramps linearly from today's score to the requested advantage, skipping
   * anything that throws away more than a few points. When the position drifts
   * far from the ramp it plays the move that closes the gap fastest.
   */
  generateSetupPosition: ({ untilMove, targetAdvantage }) => {
    const token = ++setupPositionToken;
    analysisQueue.cancelGroup('setup-position');
    const startDepth = get().currentNode.gameState.moveHistory.length;
    const target = Math.max(startDepth + 1, Math.floor(untilMove));
    let startScore: number | null = null;

    set({ setupPositionProgress: { move: startDepth, untilMove: target } });

    const finish = (message: string, type: 'info' | 'error' = 'info') => {
      if (token !== setupPositionToken) return;
      analysisQueue.cancelGroup('setup-position');
      set((state) => ({
        setupPositionProgress: null,
        treeVersion: state.treeVersion + 1,
        notification: { message, type },
      }));
      // The opponent waited while the position was built; its turn now.
      get().scheduleAiMove(500);
    };

    void (async () => {
      const MAX_POINTS_LOST = 5;
      while (true) {
        const s = get();
        if (token !== setupPositionToken) return;
        if (!s.setupPositionProgress) return;

        const depth = s.currentNode.gameState.moveHistory.length;
        if (depth >= target) {
          const score = s.currentNode.analysis?.rootScoreLead;
          const t = currentTranslator();
          finish(typeof score === 'number'
            ? t('store.setupPosition.done', { move: depth, lead: formatScoreLead(t, score) })
            : t('store.setupPosition.doneAbout', { move: depth, lead: formatScoreLead(t, targetAdvantage) }));
          return;
        }

        try {
          const analysis = await analyzeForPlayout(s, {
            group: 'setup-position',
            label: 'Set up position',
            id: `setup-position:${token}:${s.currentNode.id}:${depth}`,
            // A little root noise keeps generated games from repeating.
            wideRootNoise: 0.03,
          });
          // The read was for the position we started from; if the user has
          // moved elsewhere meanwhile, do not play its answer there.
          if (get().currentNode.id !== s.currentNode.id) {
            await sleep(50);
            continue;
          }
          if (token !== setupPositionToken) return;

          const candidates = analysis.moves.filter((move) => move.x >= 0 && move.y >= 0);
          if (candidates.length === 0) {
            finish(currentTranslator()('store.setupPosition.donePass', { move: depth }));
            return;
          }
          if (startScore === null) startScore = analysis.rootScoreLead;

          // Straight line from the score we started at to the score asked for.
          const remaining = Math.max(1, target - startDepth);
          const targetScore = startScore + ((depth - startDepth + 1) * (targetAdvantage - startScore)) / remaining;
          const stddev = Math.min(3, 0.5 + (target - depth) * 0.15);

          let chosen: CandidateMove;
          if (Math.abs(analysis.rootScoreLead - targetScore) < 3 * stddev) {
            const weighted = candidates
              .filter((move, index) => move.pointsLost < MAX_POINTS_LOST || index === 0)
              .map((move) => ({
                move,
                weight: Math.exp(-0.5 * ((move.scoreLead - targetScore) / stddev) ** 2),
              }));
            chosen = weightedPick(weighted) ?? candidates[0]!;
          } else {
            // Too far off the ramp to be picky: close the gap.
            chosen = candidates.reduce((best, move) =>
              Math.abs(move.scoreLead - targetScore) < Math.abs(best.scoreLead - targetScore) ? move : best
            );
          }

          asEngineMove(() => s.playMove(chosen.x, chosen.y));
          const played = get().currentNode.gameState.moveHistory.length;
          set({ setupPositionProgress: { move: played, untilMove: target } });
          if (played === depth) {
            finish(currentTranslator()('store.setupPosition.stuck'), 'error');
            return;
          }
        } catch (err) {
          if (isAnalysisCanceled(err)) {
            if (token !== setupPositionToken) return;
            await sleep(25);
            continue;
          }
          finish(currentTranslator()('store.setupPosition.engineStopped'), 'error');
          return;
        }

        await sleep(20);
      }
    })();
  },

  stopSetupPositionGeneration: () => {
    setupPositionToken++;
    analysisQueue.cancelGroup('setup-position');
    const depth = get().currentNode.gameState.moveHistory.length;
    const wasGenerating = !!get().setupPositionProgress;
    set((state) =>
      state.setupPositionProgress
        ? {
            setupPositionProgress: null,
            notification: { message: currentTranslator()('store.setupPosition.stopped', { move: depth }), type: 'info' as const },
          }
        : {}
    );
    // Only a generation that was running held the opponent back; Stop with
    // nothing generating must not start an AI move it was meant to cancel.
    if (wasGenerating) get().scheduleAiMove(500);
  },

  stopSelfplayToEnd: () => {
    runTokens.selfplay++;
    analysisQueue.cancelGroup('selfplay');
    set((cur) => ({ isSelfplayToEnd: false, ...collapseFinishedSelfplay(cur) }));
  },

  scheduleAiMove: (delayMs = 0) => {
    const state = get();
    if (!state.isAiPlaying || state.currentPlayer !== state.aiColor) return;
    aiMoveWork.isOnDemand = false;
    scheduleAiMoveTask(get, () => get().makeAiMove(), delayMs);
  },

	  makeAiMove: (opts) => {
	      const force = opts?.force ?? false;
	      const state = get();
	      // `force` lets the on-demand "AI move" buttons play one engine move for
	      // the side to move even outside an AI game or on the human's turn.
	      if (!force) {
	        if (!state.isAiPlaying || !state.aiColor) return;
	        if (state.currentPlayer !== state.aiColor) return;
	        // While the engine is playing both sides -- generating a set-up
	        // position, or playing to the end -- the opponent waits: it answered
	        // every move the generator made, so half the position came from a
	        // full-strength opponent instead of the score-steered generator.
	        if (state.setupPositionProgress || state.isSelfplayToEnd) return;
	      }

	      const node = state.currentNode;
	      const nodeId = node.id;
	      const playerAtStart = state.currentPlayer;
        cancelAiMoveWork();
        aiMoveWork.isOnDemand = force && !(state.isAiPlaying && state.aiColor === playerAtStart);
        const generation = aiMoveWork.generation;
        const position = node.gameState;
        const revision = runTokens.analysisRevision;
        const ownsPosition = (): boolean => {
          const latest = get();
          return generation === aiMoveWork.generation && latest.currentNode.id === nodeId
            && latest.currentNode.gameState === position && latest.currentPlayer === playerAtStart
            && (force || (latest.isAiPlaying && latest.aiColor === playerAtStart));
        };

	      const { previousBoard: parentBoard, previousPreviousBoard: grandparentBoard } = engineHistoryBoards(node);
	      const modelUrl = resolveModelUrlForFetch(state.settings.katagoModelUrl);
        const rules = state.settings.gameRules;
        const analysisPvLen = state.settings.katagoAnalysisPvLen;
        const wideRootNoise = 0;
        const rootPolicyTemperature = 1;
        const fillDameBeforePass = state.settings.katagoFillDameBeforePass;
        const nnRandomize = false;
        const conservativePass = state.settings.katagoConservativePass;
        const aiNeedsMovesOwnership = state.settings.aiStrategy === 'simple' || state.settings.aiStrategy === 'settle';
        const aiWantsHumanPolicy = state.settings.aiStrategy === 'human' && !!state.settings.humanSlModelUrl;
        // KataHandicap: read the position as if one side had more search, which
        // is what makes a strong bot keep pressing in a handicap game instead of
        // trading down into a quiet, already-decided endgame.
        const handicapPda =
          state.settings.aiStrategy === 'handicap'
            ? handicapPlayoutDoublingAdvantage({
                automatic: state.settings.aiHandicapAutomatic !== false,
                manualPda: state.settings.aiHandicapPda ?? 0,
                handicapStones: countRootHandicapStones(state.rootNode),
                komi: state.komi,
              })
            : 0;
        const aiOwnershipMode = aiNeedsMovesOwnership ? 'tree' : state.settings.katagoOwnershipMode;
        const topK =
          state.settings.aiStrategy === 'default'
            ? state.settings.katagoTopK
            : Math.max(state.settings.katagoTopK, 30);
        // Its own budget, not the analysis one: a policy bot needs one
        // evaluation, a searching bot the AI think time (utils/aiMoveBudget).
        const budget = aiMoveBudget(state.settings, { engineSource: state.settings.engineSource, backend: state.engineBackend });
        const visits = budget.visits;
        const maxTimeMs = budget.policyOnly ? budget.maxTimeMs : allocateAiTime({
          node, budgetMs: budget.maxTimeMs, gameSeconds: state.settings.katagoTuning?.aiGameTimeSeconds,
        });
        let startedAt: number | undefined;
        const batchSize = state.settings.katagoBatchSize;
        const maxChildren = state.settings.katagoMaxChildren;
        const positionKey = nodeAnalysisPositionKey(node, rules);
        const parentPositionKeyValue = parentAnalysisPositionKey(node, rules);

      // An AI move can take many seconds. Without this the engine pill kept
      // reading "KataGo ready" the whole time, so a thinking AI was
      // indistinguishable from a hung one.
      set({ isAiThinking: true });
      // The canceled branch below reschedules itself; keep the indicator lit
      // across that hand-off instead of flickering off for 100ms.
      let retryScheduled = false;

      const genmove = state.settings.engineSource === 'embedded' && state.settings.embeddedPlay
        && ['default', 'human', 'antimirror', 'handicap'].includes(state.settings.aiStrategy);
      void analysisQueue
        .enqueue<KataGoAnalysisPayload | GeneratedMove>({
          id: `ai-move:${nodeId}`,
          label: 'AI move',
          group: 'ai-move',
          priority: ANALYSIS_QUEUE_PRIORITY.aiMove,
          staleKey: `ai-move:${playerAtStart}`,
          cacheKey: genmove ? undefined : analysisCacheKey(
            'ai-move',
            state.settings.katagoTuning,
            state.settings.aiStrategy,
            nodeId,
            positionKey,
            modelUrl,
            state.settings.katagoBackend,
            rules,
            topK,
            aiNeedsMovesOwnership,
            analysisPvLen,
            conservativePass,
            visits,
            maxTimeMs,
            batchSize,
            maxChildren,
            state.settings.katagoReuseTree,
            aiOwnershipMode,
            state.settings.aiStrategy,
            aiWantsHumanPolicy ? state.settings.humanSlProfile : '',
            aiWantsHumanPolicy ? state.settings.humanSlModelUrl : '',
            aiWantsHumanPolicy ? state.settings.humanSlBotStyle : '',
            handicapPda
          ),
          preempt: true,
          run: (ctx) => {
            if (genmove) {
              return generateNativeMove({
                board: state.board, currentPlayer: playerAtStart, moveHistory: state.moveHistory,
                setup: engineSetupForNode(node), previousBoard: parentBoard, previousPreviousBoard: grandparentBoard,
                territoryBalance: territoryBalance(node.gameState, rules),
                komi: komiWithHandicapBonus(state.rootNode.gameState.board, rules, state.komi),
                rules, visits, maxTimeMs: budget.maxTimeMs, tuning: state.settings.katagoTuning,
                conservativePass, fillDameBeforePass,
                playoutDoublingAdvantage: handicapPda, playoutDoublingAdvantagePla: 'black',
                humanModelUrl: aiWantsHumanPolicy ? state.settings.humanSlModelUrl : undefined,
                humanSlProfile: aiWantsHumanPolicy ? state.settings.humanSlProfile : undefined,
                humanSlRootExploreProb: aiWantsHumanPolicy
                  ? humanBotPresets[state.settings.humanSlBotStyle].rootExploreProbWeightless : undefined,
              }, node, state.settings, ctx.signal);
            }
            startedAt = performance.now();
            return getKataGoEngineClient().analyze({
	          signal: ctx.signal,
	          positionId: nodeId,
	          parentPositionId: node.parent?.id,
            positionKey,
            parentPositionKey: parentPositionKeyValue,
	          modelUrl,
            backend: state.settings.katagoBackend,
	          board: state.board,
	          previousBoard: parentBoard,
	          previousPreviousBoard: grandparentBoard,
	          currentPlayer: state.currentPlayer,
	          moveHistory: state.moveHistory,
	          setup: engineSetupForNode(node),
	          territoryBalance: territoryBalance(node.gameState, rules),
	          repetitionHistory: repetitionHistoryForNode(node, rules),
	          komi: komiWithHandicapBonus(state.rootNode.gameState.board, rules, state.komi),
            rules,
	          topK,
            includeMovesOwnership: aiNeedsMovesOwnership,
            analysisPvLen,
            wideRootNoise,
            rootPolicyTemperature,
            fillDameBeforePass,
            tuning: state.settings.katagoTuning,
            antiMirror: state.settings.aiStrategy === 'antimirror',
            playoutDoublingAdvantage: handicapPda,
            playoutDoublingAdvantagePla: 'black',
            nnRandomize,
            conservativePass,
            humanModelUrl: aiWantsHumanPolicy ? state.settings.humanSlModelUrl : undefined,
            humanSlProfile: aiWantsHumanPolicy ? state.settings.humanSlProfile : undefined,
            humanSlRootExploreProb:
              state.settings.aiStrategy === 'human'
                ? humanBotPresets[state.settings.humanSlBotStyle].rootExploreProbWeightless
                : undefined,
          visits,
          maxTimeMs,
          batchSize,
          maxChildren,
          reuseTree: state.settings.katagoReuseTree,
          ownershipMode: aiOwnershipMode,
          analysisGroup: 'background',
          // As KataGo's genmove: the net sees the moves that led here.
          ignorePreRootHistory: false,
            });
          },
        })
        .then((analysis) => {
          const elapsedMs = startedAt === undefined ? 0 : performance.now() - startedAt;
          if (!ownsPosition()) return;
          // Settings changed under the search (model, rules, visits): its
          // answer is for the old ones. Dropped, it left the AI to move with
          // nothing searching; ask again under the new ones.
          if (revision !== runTokens.analysisRevision) {
            retryScheduled = true;
            scheduleAiMoveTask(get, () => {
              if (ownsPosition()) get().makeAiMove(force ? { force: true } : undefined);
              else set({ isAiThinking: false });
            }, 100, () => set({ isAiThinking: false }));
            return;
          }
          if ('kind' in analysis) {
            set({ engineBackend: EMBEDDED_BACKEND, engineBackendNote: null, engineError: null });
            if (analysis.vertex.toLowerCase() === 'resign') {
              get().resign(playerAtStart);
              return;
            }
            const move = parseGtpMove(analysis.vertex, getBoardSizeFromBoard(state.board));
            if (!move) throw new Error('Unexpected KataGo genmove response: ' + analysis.vertex);
            asEngineMove(() => {
              if (move.kind === 'pass') get().passTurn();
              else get().playMove(move.x, move.y);
            });
            const next = get().currentNode;
            if (next.parent !== node) throw new Error('The board rejected the KataGo move ' + analysis.vertex);
            next.aiTimeUsedMs = analysis.elapsedMs;
            next.aiThoughts = 'KataGo genmove · ' + analysis.vertex;
            set((s) => ({ treeVersion: s.treeVersion + 1 }));
            return;
          }
          const engineInfo = getKataGoEngineClient().getEngineInfo();
          set({ engineBackend: engineInfo.backend, engineModelName: engineInfo.modelName, engineBackendNote: engineInfo.backendNote });

          const latest = get();
          const settings = latest.settings;
          const boardSize = getBoardSizeFromBoard(latest.board);

          const analysisWithTerritory: AnalysisResult = {
            rootWinRate: analysis.rootWinRate,
            rootScoreLead: analysis.rootScoreLead,
            rootScoreSelfplay: analysis.rootScoreSelfplay,
            rootScoreStdev: analysis.rootScoreStdev,
            ...analysisDetails(analysis),
            rootVisits: analysis.rootVisits,
            moves: analysis.moves,
            territory: ownershipToTerritoryGrid(analysis.ownership, boardSize),
            policy: analysis.policy,
            humanPolicy: analysis.humanPolicy,
            ownershipStdev: analysis.ownershipStdev,
            ownershipMode: analysis.ownershipMode ?? aiOwnershipMode,
          };

          // Cache analysis on the node we analyzed -- unless the search was
          // biased for choosing a move (Handicap's playout-doubling advantage,
          // Human's root exploration), which is not the position's evaluation:
          // stored, it became the player's points lost and graph, and was
          // never re-read. Nor over a deeper result already there.
          const aiSearchIsBiased = handicapPda !== 0 || state.settings.aiStrategy === 'human';
          if (!aiSearchIsBiased && !(node.analysis && analysis.rootVisits < nodeAnalysisVisitCount(node))) {
            node.analysis = analysisWithTerritory;
          }

          type PolicyMove = { prob: number; x: number; y: number; isPass: boolean };
          const policyRanking = (policy: FloatArray): PolicyMove[] => {
            const out: PolicyMove[] = [];
            for (let y = 0; y < boardSize; y++) {
              for (let x = 0; x < boardSize; x++) {
                const p = policy[y * boardSize + x] ?? -1;
                if (p > 0) out.push({ prob: p, x, y, isPass: false });
              }
            }
            const pass = policy[boardSize * boardSize] ?? -1;
            if (pass > 0) out.push({ prob: pass, x: -1, y: -1, isPass: true });
            out.sort((a, b) => b.prob - a.prob);
            return out;
          };

          const pickOneWeighted = <T,>(items: Array<{ weight: number; value: T }>): T | null => {
            let total = 0;
            for (const it of items) {
              if (it.weight > 0 && Number.isFinite(it.weight)) total += it.weight;
            }
            if (!(total > 0)) return null;
            let r = Math.random() * total;
            for (const it of items) {
              const w = it.weight;
              if (!(w > 0) || !Number.isFinite(w)) continue;
              if (r < w) return it.value;
              r -= w;
            }
            return items.length > 0 ? items[items.length - 1]!.value : null;
          };

          const weightedSampleWithoutReplacement = <T,>(
            items: T[],
            n: number,
            weightFn: (item: T) => number
          ): T[] => {
            const scored = items.map((item) => {
              const w = Math.max(1e-18, weightFn(item));
              const u = Math.random();
              const key = Math.log(Math.max(1e-18, u)) / w;
              return { key, item };
            });
            scored.sort((a, b) => b.key - a.key);
            return scored.slice(0, Math.min(Math.max(0, n), scored.length)).map((s) => s.item);
          };

          const chooseByStrategy = (): { x: number; y: number; thoughts: string } | null => {
            const strategy = settings.aiStrategy;
            const candidates = analysisWithTerritory.moves ?? [];

            const best =
              candidates.find((m) => m.order === 0) ?? candidates[0] ?? null;
            const bestLabel = best ? formatGtpMove(best.x, best.y, boardSize) : 'pass';

            if (strategy === 'default') {
              if (!best) return null;
              return {
                x: best.x,
                y: best.y,
                thoughts: `Default strategy chose top move ${bestLabel}.`,
              };
            }

            if (strategy === 'human') {
              const humanPolicy = analysisWithTerritory.humanPolicy;
              if (humanPolicy) {
                const pick = pickHumanBotMove({
                  humanPolicy,
                  boardSize,
                  engineBest: best,
                  candidates,
                  playerToMove: playerAtStart,
                  turnNumber: latest.moveHistory.length,
                  params: {
                    ...humanBotPresets[settings.humanSlBotStyle],
                    chosenMoveProp: settings.katagoTuning?.humanSLChosenMoveProp ?? humanBotPresets[settings.humanSlBotStyle].chosenMoveProp,
                  },
                  isLegal: (x, y) => isValidMove(latest.board, x, y, playerAtStart, koReferenceBoard(node)),
                });
                if (pick) {
                  return {
                    x: pick.x,
                    y: pick.y,
                    thoughts: describeHumanBotPick(pick, settings.humanSlProfile, boardSize),
                  };
                }
              }
              // Without the human net there is nothing human to imitate, so fall back
              // to the engine's own move rather than playing something random.
              if (!best) return null;
              return {
                x: best.x,
                y: best.y,
                thoughts: `Human profile unavailable, played the engine's move ${bestLabel}.`,
              };
            }

            if (strategy === 'antimirror') {
              if (!best) return null;
              const mirroring = isOpponentMirroring({
                moveHistory: latest.moveHistory,
                boardSize,
                rootPlayer: playerAtStart,
              });
              if (!mirroring) {
                return {
                  x: best.x,
                  y: best.y,
                  thoughts: `AntiMirror: opponent is not mirroring, played top move ${bestLabel}.`,
                };
              }
              const choice = chooseAntiMirrorMove({
                candidates,
                board: latest.board,
                boardSize,
                opponent: playerAtStart === 'black' ? 'white' : 'black',
              });
              if (!choice) {
                return {
                  x: best.x,
                  y: best.y,
                  thoughts: `AntiMirror: mirror detected, but no center move was affordable — played ${bestLabel}.`,
                };
              }
              const label = formatGtpMove(choice.move.x, choice.move.y, boardSize);
              return {
                x: choice.move.x,
                y: choice.move.y,
                thoughts: `AntiMirror: mirror detected, ${choice.reason} with ${label} (pointsLost ${choice.move.pointsLost.toFixed(1)}).`,
              };
            }

            // KaTrain passes before applying these strategies when the top
            // move is a pass -- "don't play suicidal to balance score". Jigo
            // otherwise filled its own territory to close the gap at the end.
            if ((strategy === 'scoreloss' || strategy === 'jigo') && best && (best.x < 0 || best.y < 0)) {
              return { x: best.x, y: best.y, thoughts: `${strategy === 'jigo' ? 'Jigo' : 'ScoreLoss'}: top move is pass, so passing regardless of strategy.` };
            }

            if (strategy === 'scoreloss') {
              if (candidates.length === 0) return null;
              const c = Math.max(0, settings.aiScoreLossStrength);
              const weighted = candidates.map((m) => ({
                weight: Math.exp(Math.min(200, -c * Math.max(0, m.pointsLost))),
                value: m,
              }));
              const picked = pickOneWeighted(weighted);
              if (!picked) return null;
              const label = formatGtpMove(picked.x, picked.y, boardSize);
              return {
                x: picked.x,
                y: picked.y,
                thoughts: `ScoreLoss picked ${label} (pointsLost ${picked.pointsLost.toFixed(1)}, strength ${c}).`,
              };
            }

            if (strategy === 'jigo') {
              if (candidates.length === 0) return null;
              const target = settings.aiJigoTargetScore;
              const sign = playerAtStart === 'black' ? 1 : -1;

              let bestCand = candidates[0]!;
              let bestDiff = Math.abs(sign * bestCand.scoreLead - target);
              for (const m of candidates) {
                const diff = Math.abs(sign * m.scoreLead - target);
                if (diff < bestDiff) {
                  bestDiff = diff;
                  bestCand = m;
                }
              }
              const label = formatGtpMove(bestCand.x, bestCand.y, boardSize);
              return {
                x: bestCand.x,
                y: bestCand.y,
                thoughts: `Jigo picked ${label} (target ${target}, diff ${bestDiff.toFixed(1)}).`,
              };
            }

            if (strategy === 'simple' || strategy === 'settle') {
              const modeName = strategy === 'simple' ? 'ai:simple' : 'ai:settle';

              if (candidates.length === 0) return null;
              const topCand = candidates[0]!;
              if (topCand.x < 0 || topCand.y < 0) {
                return { x: topCand.x, y: topCand.y, thoughts: `${modeName}: top move is pass.` };
              }

              const nextPlayer = playerAtStart;
              const lastMovePlayer = latest.currentNode.move?.player ?? null;

              const inBounds = (x: number, y: number) => x >= 0 && x < boardSize && y >= 0 && y < boardSize;

              const isAttachment = (x: number, y: number): boolean => {
                if (x < 0 || y < 0) return false;
                // KaTrain: self.cn.player is last mover; if none, no attachment penalty.
                if (!lastMovePlayer) return false;

                const opp = lastMovePlayer;
                let attachOpp = 0;
                const dirs: Array<[number, number]> = [
                  [1, 0],
                  [-1, 0],
                  [0, 1],
                  [0, -1],
                ];
                for (const [dx, dy] of dirs) {
                  const nx = x + dx;
                  const ny = y + dy;
                  if (!inBounds(nx, ny)) continue;
                  if (latest.board[ny]?.[nx] === opp) attachOpp++;
                }

                let nearbyOwn = 0;
                // NOTE: Mirrors KaTrain upstream exactly (including its odd ranges).
                const dxs = [-2, 0, 1, 2];
                const dys = [-3, 0, 1, 2];
                for (const dx of dxs) {
                  for (const dy of dys) {
                    if (Math.abs(dx) + Math.abs(dy) > 2) continue;
                    const nx = x + dx;
                    const ny = y + dy;
                    if (!inBounds(nx, ny)) continue;
                    if (latest.board[ny]?.[nx] === nextPlayer) nearbyOwn++;
                  }
                }

                return attachOpp >= 1 && nearbyOwn === 0;
              };

              const isTenuki = (x: number, y: number): boolean => {
                if (x < 0 || y < 0) return false;
                const a = latest.currentNode;
                const b = latest.currentNode.parent;
                if (!a || !a.move || a.move.x < 0 || a.move.y < 0) return false;
                if (!b || !b.move || b.move.x < 0 || b.move.y < 0) return false;

              const cheb = (m: Move) => Math.max(Math.abs(m.x - x), Math.abs(m.y - y));
              return cheb(a.move) >= 5 && cheb(b.move) >= 5;
            };

              const settledness = (ownership: FloatArray, player: Player): number => {
                if (strategy === 'simple') {
                  const sign = player === 'black' ? 1 : -1;
                  let sum = 0;
                  for (const o of ownership) {
                    if (sign * o > 0) sum += Math.abs(o);
                  }
                  return sum;
                }

                // settle: sum |ownership| for existing stones of the player
                let sum = 0;
                for (let yy = 0; yy < boardSize; yy++) {
                  for (let xx = 0; xx < boardSize; xx++) {
                    if (latest.board[yy]?.[xx] !== player) continue;
                    const v = ownership[yy * boardSize + xx] ?? 0;
                    sum += Math.abs(v);
                  }
                }
                return sum;
              };

              const maxPointsLost = settings.aiOwnershipMaxPointsLost;
              const settledWeight = settings.aiOwnershipSettledWeight;
              const opponentFac = settings.aiOwnershipOpponentFac;
              const minVisits = settings.aiOwnershipMinVisits;
              const attachPenalty = settings.aiOwnershipAttachPenalty;
              const tenukiPenalty = settings.aiOwnershipTenukiPenalty;

              type Scored = {
                move: CandidateMove;
                ownSettled: number;
                oppSettled: number;
                attach: boolean;
                tenuki: boolean;
                score: number;
              };
              const scored: Scored[] = [];

              for (const m of candidates) {
                if (m.pointsLost >= maxPointsLost) continue;
                if (!m.ownership || m.ownership.length < boardSize * boardSize) continue;
                if (!(m.order <= 1 || m.visits >= minVisits)) continue;
                const isPass = m.x < 0 || m.y < 0;
                if (isPass && m.pointsLost > 0.75) continue;

                const ownSettled = settledness(m.ownership, nextPlayer);
                const oppSettled =
                  strategy === 'settle'
                    ? lastMovePlayer
                      ? settledness(m.ownership, lastMovePlayer)
                      : 0
                    : settledness(m.ownership, nextPlayer === 'black' ? 'white' : 'black');
                const attach = isAttachment(m.x, m.y);
                const tenuki = isTenuki(m.x, m.y);
                const score =
                  m.pointsLost +
                  attachPenalty * (attach ? 1 : 0) +
                  tenukiPenalty * (tenuki ? 1 : 0) -
                  settledWeight * (ownSettled + opponentFac * oppSettled);

                scored.push({ move: m, ownSettled, oppSettled, attach, tenuki, score });
              }

              scored.sort((a, b) => a.score - b.score);
              const best = scored[0]?.move ?? candidates[0]!;
              if (scored.length === 0) {
                return { x: best.x, y: best.y, thoughts: `${modeName}: no moves with ownership; playing top move.` };
              }

              const top5 = scored.slice(0, 5).map((s) => {
                const mv = s.move;
                const label = formatGtpMove(mv.x, mv.y, boardSize);
                return `${label} (${mv.pointsLost.toFixed(1)} pt lost, ${mv.visits} visits, ${s.ownSettled.toFixed(1)} settledness, ${s.oppSettled.toFixed(1)} opponent settledness${s.attach ? ', attachment' : ''}${s.tenuki ? ', tenuki' : ''})`;
              });

              return {
                x: scored[0]!.move.x,
                y: scored[0]!.move.y,
                thoughts: `${modeName} strategy. Top 5 Candidates ${top5.join(', ')} `,
              };
            }

            const policy = analysisWithTerritory.policy;
            const policyMoves = policy ? policyRanking(policy) : [];
            if (policyMoves.length === 0) {
              if (!best) return null;
              return {
                x: best.x,
                y: best.y,
                thoughts: `No policy available; fell back to top move ${bestLabel}.`,
              };
            }

            const top5Pass = policyMoves.slice(0, 5).some((m) => m.isPass);

            const shouldPlayTopMove = (override: number, overridetwo = 1.0): { move: PolicyMove; thoughts: string } | null => {
              const top = policyMoves[0]!;
              if (top5Pass) return { move: top, thoughts: 'Playing top policy move because pass is in top 5.' };
              if (top.prob > override) return { move: top, thoughts: `Top policy move prob > ${override}.` };
              const second = policyMoves[1];
              if (second && top.prob + second.prob > overridetwo) {
                return { move: top, thoughts: `Top 2 policy moves prob sum > ${overridetwo}.` };
              }
              return null;
            };

            const passProb = policy?.[boardSize * boardSize] ?? -1;
            const legalPolicyMoves = policyMoves.filter((m) => !m.isPass && m.prob > 0);

            type WeightedCoord = { score: number; weight: number; x: number; y: number };

            const pickFromWeightedCoords = (
              weightedCoords: WeightedCoord[],
              nMoves: number,
              strategyName: string
            ): { x: number; y: number; thoughts: string } => {
              const picked = weightedSampleWithoutReplacement(weightedCoords, nMoves, (c) => c.weight);

              if (picked.length === 0) {
                const top = policyMoves[0]!;
                return { x: top.x, y: top.y, thoughts: `${strategyName}: no moves selected; playing top policy move.` };
              }

              picked.sort((a, b) => (b.score - a.score) || (b.weight - a.weight));
              const topPicked = picked[0]!;

              if (passProb > 0 && topPicked.score < passProb) {
                const top = policyMoves[0]!;
                return {
                  x: top.x,
                  y: top.y,
                  thoughts: `${strategyName}: pass prob ${(passProb * 100).toFixed(2)}% > picked ${(topPicked.score * 100).toFixed(2)}%; playing top policy move.`,
                };
              }

              return {
                x: topPicked.x,
                y: topPicked.y,
                thoughts: `${strategyName}: picked from ${Math.min(nMoves, weightedCoords.length)} sampled moves.`,
              };
            };

            const getPickNMoves = (pickFrac: number, pickN: number, legalCount: number): number =>
              Math.max(1, Math.floor(Math.max(0, pickFrac) * legalCount + Math.max(0, pickN)));

            const fallbackWeightedPolicy = (reason: string): { x: number; y: number; thoughts: string } => {
              const weakenFac = 1.0;
              const lowerBound = 0.02;
              const override = 0.9;

              const forced = shouldPlayTopMove(override);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: `${reason}: ${forced.thoughts}` };

              const weighted = policyMoves
                .filter((m) => !m.isPass && m.prob > lowerBound)
                .map((m) => ({ weight: Math.pow(m.prob, 1 / weakenFac), value: m }));
              const picked = pickOneWeighted(weighted) ?? policyMoves[0]!;
              return {
                x: picked.x,
                y: picked.y,
                thoughts: `${reason}: fallback weighted policy (lower_bound ${lowerBound}, weaken_fac ${weakenFac}).`,
              };
            };

            if (strategy === 'pick') {
              const override = Math.max(0, settings.aiPickPickOverride);
              const forced = shouldPlayTopMove(override);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };

              const nMoves = getPickNMoves(settings.aiPickPickFrac, settings.aiPickPickN, legalPolicyMoves.length);
              const weightedCoords: WeightedCoord[] = legalPolicyMoves.map((m) => ({
                score: m.prob,
                weight: 1,
                x: m.x,
                y: m.y,
              }));
              return pickFromWeightedCoords(weightedCoords, nMoves, 'Pick');
            }

            if (strategy === 'local' || strategy === 'tenuki') {
              const lastMove = latest.currentNode.move;
              if (!lastMove || lastMove.x < 0 || lastMove.y < 0) {
                return fallbackWeightedPolicy(strategy === 'local' ? 'Local: no previous move' : 'Tenuki: no previous move');
              }

              const override = Math.max(0, strategy === 'local' ? settings.aiLocalPickOverride : settings.aiTenukiPickOverride);
              const forced = shouldPlayTopMove(override);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };

              const boardSquares = boardSize * boardSize;
              const depth = latest.moveHistory.length;
              const endgame = Math.max(0, strategy === 'local' ? settings.aiLocalEndgame : settings.aiTenukiEndgame);
              const pickFrac = strategy === 'local' ? settings.aiLocalPickFrac : settings.aiTenukiPickFrac;
              const pickN = strategy === 'local' ? settings.aiLocalPickN : settings.aiTenukiPickN;

              if (depth > endgame * boardSquares) {
                const baseN = getPickNMoves(pickFrac, pickN, legalPolicyMoves.length);
                const nMoves = Math.floor(Math.max(baseN, Math.floor(legalPolicyMoves.length / 2)));
                const endCoords: WeightedCoord[] = legalPolicyMoves.map((m) => ({
                  score: m.prob,
                  weight: 1,
                  x: m.x,
                  y: m.y,
                }));
                return pickFromWeightedCoords(endCoords, nMoves, strategy === 'local' ? 'Local endgame' : 'Tenuki endgame');
              }

              const stddev = Math.max(0, strategy === 'local' ? settings.aiLocalStddev : settings.aiTenukiStddev);
              const var_ = stddev * stddev;
              if (!(var_ > 0)) {
                return fallbackWeightedPolicy(strategy === 'local' ? 'Local: stddev <= 0' : 'Tenuki: stddev <= 0');
              }

              const weightedCoords: WeightedCoord[] = legalPolicyMoves.map((m) => {
                const dx = m.x - lastMove.x;
                const dy = m.y - lastMove.y;
                const gaussian = Math.exp(-0.5 * (dx * dx + dy * dy) / var_);
                const w = strategy === 'tenuki' ? 1 - gaussian : gaussian;
                return {
                  score: m.prob,
                  weight: Number.isFinite(w) ? Math.max(0, w) : 0,
                  x: m.x,
                  y: m.y,
                };
              });

              const nMoves = getPickNMoves(pickFrac, pickN, legalPolicyMoves.length);
              return pickFromWeightedCoords(weightedCoords, nMoves, strategy === 'local' ? 'Local' : 'Tenuki');
            }

            if (strategy === 'influence' || strategy === 'territory') {
              const override = Math.max(0, strategy === 'influence' ? settings.aiInfluencePickOverride : settings.aiTerritoryPickOverride);
              const forced = shouldPlayTopMove(override);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };

              const boardSquares = boardSize * boardSize;
              const depth = latest.moveHistory.length;
              const endgame = Math.max(0, strategy === 'influence' ? settings.aiInfluenceEndgame : settings.aiTerritoryEndgame);
              const pickFrac = strategy === 'influence' ? settings.aiInfluencePickFrac : settings.aiTerritoryPickFrac;
              const pickN = strategy === 'influence' ? settings.aiInfluencePickN : settings.aiTerritoryPickN;

              if (depth > endgame * boardSquares) {
                const baseN = getPickNMoves(pickFrac, pickN, legalPolicyMoves.length);
                const nMoves = Math.floor(Math.max(baseN, Math.floor(legalPolicyMoves.length / 2)));
                const endCoords: WeightedCoord[] = legalPolicyMoves.map((m) => ({
                  score: m.prob,
                  weight: 1,
                  x: m.x,
                  y: m.y,
                }));
                return pickFromWeightedCoords(endCoords, nMoves, strategy === 'influence' ? 'Influence endgame' : 'Territory endgame');
              }

              const threshold = Math.max(0, strategy === 'influence' ? settings.aiInfluenceThreshold : settings.aiTerritoryThreshold);
              const lineWeightRaw = strategy === 'influence' ? settings.aiInfluenceLineWeight : settings.aiTerritoryLineWeight;
              const lineWeight = Math.max(1, lineWeightRaw);
              const thrLine = threshold - 1;

              const weightedCoords: WeightedCoord[] = legalPolicyMoves.map((m) => {
                const distX = Math.min(boardSize - 1 - m.x, m.x);
                const distY = Math.min(boardSize - 1 - m.y, m.y);

                let exponent = 0;
                if (strategy === 'influence') {
                  exponent = Math.max(0, thrLine - distX) + Math.max(0, thrLine - distY);
                } else {
                  const distMin = Math.min(distX, distY);
                  exponent = Math.max(0, distMin - thrLine);
                }

                const w = Math.pow(1 / lineWeight, exponent);
                // Ranked by policy times the style's line weight, as KaTrain's
                // generate_influence_territory_weights does; by raw policy the
                // style only shaped the sample, and with few moves sampled an
                // influence bot happily played the 1-1 point.
                const weight = Number.isFinite(w) ? Math.max(0, w) : 0;
                return {
                  score: m.prob * weight,
                  weight,
                  x: m.x,
                  y: m.y,
                };
              });

              const nMoves = getPickNMoves(pickFrac, pickN, legalPolicyMoves.length);
              return pickFromWeightedCoords(weightedCoords, nMoves, strategy === 'influence' ? 'Influence' : 'Territory');
            }

            if (strategy === 'rank') {
              const kyuRank = settings.aiRankKyu;
              const boardSquares = boardSize * boardSize;
              const legalPolicyMoves = policyMoves.filter((m) => !m.isPass && m.prob > 0);
              const normLegMoves = legalPolicyMoves.length / boardSquares;

              const origCalibAveModRank =
                0.063015 + (0.7624 * boardSquares) / Math.pow(10, -0.05737 * kyuRank + 1.9482);

              const exponentTerm =
                3.002 * normLegMoves * normLegMoves - normLegMoves - 0.034889 * kyuRank - 0.5097;

              const modifiedCalibAveModRank =
                (0.3931 +
                  0.6559 * normLegMoves * Math.exp(-1 * exponentTerm * exponentTerm) -
                  0.01093 * kyuRank) *
                origCalibAveModRank;

              const denominator = 1.31165 * (modifiedCalibAveModRank + 1) - 0.082653;
              const nMoves = Math.max(1, Math.round((boardSquares * normLegMoves) / denominator));

              const ratio = (boardSquares - legalPolicyMoves.length) / boardSquares;
              const override = 0.8 * (1 - 0.5 * ratio);
              const overridetwo = 0.85 + Math.max(0, 0.02 * (kyuRank - 8));

              const forced = shouldPlayTopMove(override, overridetwo);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };

              const sampled = weightedSampleWithoutReplacement(legalPolicyMoves, nMoves, () => 1);
              sampled.sort((a, b) => b.prob - a.prob);
              const picked = sampled[0] ?? null;

              if (!picked) {
                const top = policyMoves[0]!;
                return { x: top.x, y: top.y, thoughts: 'Rank: no legal policy moves; playing top policy move.' };
              }

              if (passProb > picked.prob) {
                const top = policyMoves[0]!;
                return {
                  x: top.x,
                  y: top.y,
                  thoughts: `Rank: pass prob ${(passProb * 100).toFixed(1)}% > picked ${(picked.prob * 100).toFixed(1)}%; playing top policy move.`,
                };
              }

              return {
                x: picked.x,
                y: picked.y,
                thoughts: `Rank picked from ${Math.min(nMoves, legalPolicyMoves.length)} sampled moves (kyu ${kyuRank}).`,
              };
            }

            if (strategy === 'policy') {
              const openingMoves = Math.max(0, settings.aiPolicyOpeningMoves);
              const depth = latest.moveHistory.length;
              if (depth <= openingMoves) {
                const weakenFac = 1.0;
                const lowerBound = 0.02;
                const override = 0.9;
                const forced = shouldPlayTopMove(override);
                if (forced) {
                  return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };
                }
                const weighted = policyMoves
                  .filter((m) => !m.isPass && m.prob > lowerBound)
                  .map((m) => ({ weight: Math.pow(m.prob, 1 / weakenFac), value: m }));
                const picked = pickOneWeighted(weighted) ?? policyMoves[0]!;
                return {
                  x: picked.x,
                  y: picked.y,
                  thoughts: `Policy opening: picked weighted policy move (depth ${depth} ≤ ${openingMoves}).`,
                };
              }
              const top = policyMoves[0]!;
              return {
                x: top.x,
                y: top.y,
                thoughts: top5Pass ? 'Playing top policy move because pass is in top 5.' : 'Playing top policy move.',
              };
            }

            if (strategy === 'weighted') {
              const weakenFac = Math.max(0.01, settings.aiWeightedWeakenFac);
              const lowerBound = Math.max(0, settings.aiWeightedLowerBound);
              const override = Math.max(0, settings.aiWeightedPickOverride);

              const forced = shouldPlayTopMove(override);
              if (forced) return { x: forced.move.x, y: forced.move.y, thoughts: forced.thoughts };

              const weighted = policyMoves
                .filter((m) => !m.isPass && m.prob > lowerBound)
                .map((m) => ({ weight: Math.pow(m.prob, 1 / weakenFac), value: m }));
              const picked = pickOneWeighted(weighted);
              const move = picked ?? policyMoves[0]!;
              return {
                x: move.x,
                y: move.y,
                thoughts:
                  picked
                    ? `Weighted picked random policy move (lower_bound ${lowerBound}, weaken_fac ${weakenFac}).`
                    : 'Weighted fallback to top policy move.',
              };
            }

            if (!best) return null;
            return { x: best.x, y: best.y, thoughts: `Fallback to top move ${bestLabel}.` };
          };

          const chosen = chooseByStrategy();
          if (!chosen) {
            makeHeuristicMove(get());
            return;
          }
          asEngineMove(() => {
            if (chosen.x === -1 || chosen.y === -1) get().passTurn();
            else get().playMove(chosen.x, chosen.y);
          });

          const after = get();
          if (after.currentNode.parent === node) after.currentNode.aiTimeUsedMs = elapsedMs;
          after.currentNode.aiThoughts = chosen.thoughts;
          set((s) => ({ treeVersion: s.treeVersion + 1 }));
        })
        .catch((err) => {
          if (!ownsPosition()) return;
          if (isAnalysisCanceled(err)) {
            // Preemption and model changes may need a fresh search, but only
            // while this caller still owns this position. Stop and replacement
            // requests invalidate ownership before the rejection arrives.
            retryScheduled = true;
            scheduleAiMoveTask(get, () => {
              if (ownsPosition()) get().makeAiMove(force ? { force: true } : undefined);
              else set({ isAiThinking: false });
            }, 100, () => set({ isAiThinking: false }));
            return;
          }
          if (revision === runTokens.analysisRevision && state.settings.engineSource === 'embedded') {
            const message = err instanceof Error ? err.message : String(err);
            set({ engineStatus: 'error', engineError: message, notification: { type: 'error', message },
              isAiPlaying: false, aiColor: null });
          } else if (revision === runTokens.analysisRevision) makeHeuristicMove(get());
          else {
            retryScheduled = true;
            scheduleAiMoveTask(get, () => {
              if (ownsPosition()) get().makeAiMove(force ? { force: true } : undefined);
              else set({ isAiThinking: false });
            }, 100, () => set({ isAiThinking: false }));
          }
        })
        .finally(() => {
          if (generation === aiMoveWork.generation && !retryScheduled) set({ isAiThinking: false });
        });
  },

  adaptHumanBotToResult: (result, aiColor) => {
    const { settings } = get();
    if (!settings.humanSlAdaptive || settings.aiStrategy !== 'human') return null;
    const next = adaptedProfile(settings.humanSlProfile, result, aiColor);
    if (!next) return null;
    get().updateSettings({ humanSlProfile: next });
    const stronger = winnerOf(result) !== aiColor;
    const t = currentTranslator();
    // adaptedProfile only moves along plain ranks (rank_5k, rank_1d).
    const rank = /^rank_(\d{1,2})([kd])$/.exec(next);
    const label = rank
      ? t(rank[2] === 'k' ? 'level.kyu' : 'level.dan', { count: Number(rank[1]) })
      : describeHumanProfile(next);
    return t(stronger ? 'store.ladder.up' : 'store.ladder.down', { rank: label });
  },
});

/**
 * A watchdog for the AI opponent's turn.
 *
 * Every path that hands the AI the move is meant to schedule its reply, and
 * every path that cancels its search is meant to start it again. Each one
 * that forgot -- Escape's Stop, clearing the cache, a settings change landing
 * mid-search, Undo to the root, Redo onto its turn -- left a game waiting on
 * a move that never came, with nothing on screen saying why. Whatever the
 * cause, a position that settles with the AI to move at the end of the line
 * and nothing searching gets its search started.
 */
const AI_WATCHDOG_DELAY_MS = 1500;
let aiWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
const aiIsStranded = (state: GameStore): boolean =>
  isAwaitingAiReply(state)
  && !state.isAiThinking
  && scheduledAiMoveTimers.size === 0
  && !state.setupPositionProgress
  && !state.isSelfplayToEnd
  && !state.isGameAnalysisRunning
  && !state.isEditMode
  && !state.isInsertMode
  && !state.mistakeDrill;

/** Starts the watchdog on the composed store; once. */
export const watchForStrandedAi = (store: StoreApi<GameStore>): void => {
  // Re-armed on every change rather than held while pending, so a timer that
  // never fires (a discarded one) cannot switch the watchdog off.
  store.subscribe((state) => {
    if (aiWatchdogTimer !== null) clearTimeout(aiWatchdogTimer);
    aiWatchdogTimer = null;
    if (!aiIsStranded(state)) return;
    aiWatchdogTimer = setTimeout(() => {
      aiWatchdogTimer = null;
      const latest = store.getState();
      if (aiIsStranded(latest)) latest.scheduleAiMove(0);
    }, AI_WATCHDOG_DELAY_MS);
  });
};
