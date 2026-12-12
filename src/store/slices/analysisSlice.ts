/**
 * Analysis and the engine: live analysis of the position on the board (one
 * search, or continuous), what it found, the engine's status, the region the
 * search is held to, and the play-elsewhere check.
 *
 * Stop and clearing the cache end every kind of search, so they also reach
 * the AI's, game analysis' and the drill's work through the shared run state.
 */
import { getActiveChild } from '../../utils/branchNavigation';
import { analysisDetails } from '../../utils/analysisDetails';
import { territoryBalance } from '../../utils/territoryBalance';
import type { StateCreator, StoreApi } from 'zustand';
import type { Player, AnalysisResult, Move, RegionOfInterest } from '../../types';
import { getKataGoEngineClient } from '../../engine/katago/client';
import type { KataGoAnalysisPayload } from '../../engine/katago/types';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from '../../engine/katago/limits';
import { clampAnalysisVisits } from '../../utils/visitPresets';
import { clearPersistedEvaluations } from '../../utils/analysisPersistence';
import { getEffectiveEvalThresholds } from '../../utils/studentLevel';
import { computeNodeScoreLoss } from '../../utils/nodeAnalysis';
import { makeAnalysisPositionKey } from '../../utils/analysisPositionKey';
import { computeTenukiValue, opponentFollowUp, type TenukiAnalysisState } from '../../utils/tenukiValue';
import { analysisQueue } from '../../utils/analysisQueue';
import { komiWithHandicapBonus } from '../../utils/handicap';
import { formatBoardMoveLabel, formatGtpMove } from '../../lib/gtp';
import { currentTranslator } from '../../i18n/useT';
import { engineSetupForNode, engineHistoryBoards, koReferenceBoard } from '../../utils/positionHistory';
import { resolveModelUrlForFetch } from '../../utils/modelUrl';
import { situationalKey } from '../../utils/superko';
import { repetitionHistoryForNode } from '../../utils/treeSuperko';
import { getAnimationNow } from '../../utils/animationFrame';
import { appendMove } from '../../utils/moveHistory';
import {
  getAnalysisCacheSize,
  nodeAnalysisVisitCount,
  getBoardSizeFromBoard,
  createEmptyTerritory,
  clearAnalysisInSubtree,
  normalizeRegionOfInterest,
  ownershipToTerritoryGrid,
  isMoveInRegion,
  nodeAnalysisPositionKey,
  parentAnalysisPositionKey,
  countAnalyzedNodes,
} from '../gameTree';
import { aiMoveWork, cancelAiMoveWork } from './shared/aiMoveWork';
import { sleep, ANALYSIS_QUEUE_PRIORITY, analysisCacheKey, isAnalysisCanceled } from './shared/analysisJobs';
import { initialRoot } from './shared/initialState';
import { discardPendingEvaluations } from './shared/persistedEvaluations';
import { scheduleAnalysis, runTokens, cancelScheduledAnalysis, playerMove } from './shared/runState';
import type { GameStore } from './types';

// KaTrain-style report cadence (seconds -> ms).
const REPORT_DURING_SEARCH_EVERY_MS = 1000;

const CONTINUOUS_REPORT_DURING_SEARCH_MS = 250;

// Throttle UI updates during progress reports to reduce main-thread churn.
const PROGRESS_APPLY_MIN_MS = 500;

let runningInteractiveAnalysis: {
  id: string;
  contextKey: string;
  cacheKey: string;
  requestKey: string;
  promise: Promise<void>;
} | null = null;

export interface AnalysisSlice {
  regionOfInterest: RegionOfInterest | null;
  isSelectingRegionOfInterest: boolean;
  isAnalysisMode: boolean;
  isContinuousAnalysis: boolean;
  analysisData: AnalysisResult | null;
  /**
   * "What do I lose by playing elsewhere?", answered by evaluating the position
   * again after the side to move passes. Kept off the game tree: it describes a
   * position that was never played, and attaching it to a node would put it in
   * exported SGF as if it had been. Carries the node id it belongs to rather
   * than being cleared on navigation -- consumers check it still matches.
   */
  tenukiAnalysis: TenukiAnalysisState | null;
  analysisCacheSize: number;
  engineStatus: 'idle' | 'loading' | 'ready' | 'error';
  engineError: string | null;
  engineBackend: string | null;
  /** Why the engine is not on the backend it was asked for, when it is not. */
  engineBackendNote: string | null;
  engineModelName: string | null;
  toggleAnalysisMode: () => void;
  toggleContinuousAnalysis: (quiet?: boolean) => void;
  stopAnalysis: () => void;
  /** Evaluate the position after the side to move passes; see `tenukiAnalysis`. */
  analyzeTenuki: () => void;
  clearTenukiAnalysis: () => void;
  clearAnalysisCache: () => void;
  runAnalysis: (opts?: {
    force?: boolean;
    /** Automatic triggers may await current work with the same position and search settings,
     * even when its visit/time budget differs. Explicit deepening/restarts omit this. */
    ifIdle?: boolean;
    visits?: number;
    maxTimeMs?: number;
    batchSize?: number;
    maxChildren?: number;
    topK?: number;
    analysisPvLen?: number;
    wideRootNoise?: number;
    nnRandomize?: boolean;
    conservativePass?: boolean;
    reuseTree?: boolean;
    ownershipRefreshIntervalMs?: number;
    reportEveryMs?: number;
    focus?: import('../../engine/katago/tuning').SearchFocus;
    /** Moves the search may not play at the root (KataGo avoidMoves). */
    avoidMoves?: Array<{ x: number; y: number }>;
  }) => Promise<void>;
  analyzeExtra: (mode: 'extra' | 'equalize' | 'sweep' | 'alternative' | 'without-top' | 'focus' | 'stop') => void;
  resetCurrentAnalysis: () => void;
  startSelectRegionOfInterest: () => void;
  cancelSelectRegionOfInterest: () => void;
  setRegionOfInterest: (roi: RegionOfInterest | null) => void;
}

export const createAnalysisSlice: StateCreator<GameStore, [], [], AnalysisSlice> = (set, get) => ({
  regionOfInterest: null,
  isSelectingRegionOfInterest: false,
  isAnalysisMode: false,
  isContinuousAnalysis: false,
  analysisData: null,
  tenukiAnalysis: null,
  analysisCacheSize: getAnalysisCacheSize(initialRoot),
  engineStatus: 'idle',
  engineError: null,
  engineBackend: null,
  engineBackendNote: null,
  engineModelName: null,

  toggleAnalysisMode: () => set((state) => {
      const newMode = !state.isAnalysisMode;
      if (newMode) {
          scheduleAnalysis(() => void get().runAnalysis({ ifIdle: true }), 0);
      } else {
          analysisQueue.cancelGroup('interactive');
      }
      return {
        isAnalysisMode: newMode,
        isContinuousAnalysis: newMode ? state.isContinuousAnalysis : false,
        analysisData: state.currentNode.analysis || null,
        engineStatus: newMode ? state.engineStatus : 'idle',
        engineError: newMode ? state.engineError : null,
        settings: newMode && !state.settings.analysisShowHints
          ? { ...state.settings, analysisShowHints: true }
          : state.settings,
      };
  }),

  toggleContinuousAnalysis: (quiet = false) => {
      const next = !get().isContinuousAnalysis;
      set((state) => ({ isContinuousAnalysis: next, isAnalysisMode: next ? true : state.isAnalysisMode }));
      if (next) {
          // Live analysis should never run with a blank board, but an overlay
          // setup the user already chose is theirs to keep — only fill in top
          // move hints when nothing at all would be drawn.
          const s = get().settings;
          const anyOverlayVisible =
            s.analysisShowChildren ||
            s.analysisShowEval ||
            s.analysisShowHints ||
            s.analysisShowPolicy ||
            s.analysisShowOwnership;
          if (!anyOverlayVisible) get().updateSettings({ analysisShowHints: true });
      }
      if (!quiet) {
          const notification = {
            message: currentTranslator()(next ? 'store.analysis.continuousOn' : 'store.analysis.continuousOff'),
            type: 'info' as const,
          };
          set({ notification });
      }
      if (!next) {
          runTokens.continuous++;
          return;
      }

      const token = ++runTokens.continuous;
      let errorBackoffMs = 1000;
      void (async () => {
          while (true) {
              const state = get();
              if (token !== runTokens.continuous) return;
              if (!state.isContinuousAnalysis) return;
              if (!state.isAnalysisMode) return;

              // Clamped, or the loop below never settles. `runAnalysis` caps
              // what it will actually request at ENGINE_MAX_VISITS, so a target
              // above that leaves `normalizedVisits < target` true forever and
              // re-runs a full search every 50ms for as long as the tab is open.
              const target = clampAnalysisVisits(state.settings.katagoVisits);
              const rawFast = state.settings.katagoFastVisits;
              const fast = Number.isFinite(rawFast) ? rawFast : 25;
              const initialVisits = Math.max(16, Math.min(target, Math.floor(fast)));
              const node = state.currentNode;
              const normalizedVisits = nodeAnalysisVisitCount(node);

              let nextVisits: number;
              if (normalizedVisits < 1) {
                  nextVisits = initialVisits;
              } else if (normalizedVisits < target) {
                  const bumped = Math.max(normalizedVisits + 1, normalizedVisits * 2);
                  nextVisits = Math.min(target, Math.max(initialVisits, bumped));
              } else {
                  await sleep(500);
                  continue;
              }

              await get().runAnalysis({
                force: true,
                ifIdle: true,
                visits: nextVisits,
                reuseTree: true,
                ownershipRefreshIntervalMs: state.settings.katagoOwnershipMode === 'tree' ? 500 : undefined,
              });
              if (get().engineStatus === 'error') {
                  // A dead engine rejects at once; retrying every 50ms raised
                  // an identical error toast as fast as one could be dismissed.
                  errorBackoffMs = Math.min(30_000, errorBackoffMs * 2);
                  await sleep(errorBackoffMs);
                  continue;
              }
              errorBackoffMs = 1000;
              await sleep(50);
          }
      })();
  },

  stopAnalysis: () => {
      // Stop is for analysis -- pondering, a review, play-to-end -- and it is
      // what Escape does, so it runs whenever a dialog is closed that way. It
      // still stops a one-off "AI move" the player asked for. It used to
      // cancel the AI opponent's reply as well, with nothing to start it
      // again: Escape on the AI's turn left the game waiting for a move that
      // never came. The opponent is stopped by turning it off.
      if (aiMoveWork.isOnDemand) {
        cancelAiMoveWork();
        set({ isAiThinking: false });
      }
      runTokens.continuous++;
      cancelScheduledAnalysis();
      analysisQueue.cancelGroup('interactive');
      analysisQueue.cancelGroup('tenuki');
      // A guess being checked is a search like any other, and Stop means all of
      // them; the drill hands the position back to the player to answer again.
      get().cancelGuessEvaluation('drill');
      get().cancelGuessEvaluation('practice');
      // Clear the readout immediately, without waiting for the cancellation
      // promise chain. Its token also prevents a late rejection from replacing
      // a new play-elsewhere request made after Stop.
      runTokens.tenuki++;
      set({ isContinuousAnalysis: false, engineStatus: 'idle', engineError: null, tenukiAnalysis: null });
  },

  clearTenukiAnalysis: () => set({ tenukiAnalysis: null }),

  /**
   * Ask what the move here is worth, by evaluating the same position after the
   * side to move passes. The engine then reports what the opponent does with
   * the point, and the gap between the two leads prices it.
   *
   * Deliberately not routed through `runAnalysis`: that writes onto the current
   * node, and this describes a position that was never played. It would end up
   * in exported SGF as though it had been, and it would overwrite the live
   * analysis the board is drawing.
   */
  analyzeTenuki: () => {
    const state = get();
    const node = state.currentNode;
    const current = node.analysis;

    if (!current || !Number.isFinite(current.rootScoreLead)) {
      set({ notification: { message: currentTranslator()('store.analysis.tenukiNeedsAnalysis'), type: 'error' } });
      return;
    }

    const sideToMove = state.currentPlayer;
    const opponent: Player = sideToMove === 'black' ? 'white' : 'black';
    const passMove: Move = { x: -1, y: -1, player: sideToMove };
    const rules = state.settings.gameRules;
    const boardSize = getBoardSizeFromBoard(state.board);
    const komi = komiWithHandicapBonus(state.rootNode.gameState.board, rules, state.komi);
    const modelUrl = resolveModelUrlForFetch(state.settings.katagoModelUrl);
    const visits = clampAnalysisVisits(state.settings.katagoVisits);
    const maxTimeMs = Math.max(25, Math.min(state.settings.katagoMaxTimeMs, ENGINE_MAX_TIME_MS));

    // A pass leaves the stones alone, so the post-pass position sees the same
    // board with the turn handed over and one more entry in the history.
    const moveHistory = appendMove(state.moveHistory, passMove);
    const beforePassHistory = repetitionHistoryForNode(node, rules);
    const repetitionHistory = beforePassHistory
      ? [...new Set([...beforePassHistory, situationalKey(state.board, opponent)])].sort()
      : undefined;
    const positionKey = makeAnalysisPositionKey({
      board: state.board,
      currentPlayer: opponent,
      moveHistory,
      territoryBalance: territoryBalance(node.gameState, rules),
      repetitionHistory,
      komi,
      rules,
    });

    // A second press supersedes the first through `staleKey`, and the loser
    // rejects *after* the winner may already have resolved. Both handlers below
    // check this token so a late rejection cannot clobber a newer answer.
    const requestToken = ++runTokens.tenuki;
    const ownsResult = (s: GameStore) =>
      requestToken === runTokens.tenuki && s.tenukiAnalysis?.nodeId === node.id;

    set({
      tenukiAnalysis: {
        nodeId: node.id,
        status: 'running',
        sideToMove,
        value: null,
        followUp: null,
        afterPass: null,
      },
    });

    void analysisQueue
      .enqueue<KataGoAnalysisPayload>({
        id: `tenuki:${node.id}`,
        label: 'Play elsewhere',
        group: 'tenuki',
        priority: ANALYSIS_QUEUE_PRIORITY.tenuki,
        staleKey: 'tenuki-analysis',
        cacheKey: analysisCacheKey('tenuki', positionKey, modelUrl, state.settings.katagoBackend, state.settings.katagoTuning, visits),
        run: (ctx) =>
          getKataGoEngineClient().analyze({
            signal: ctx.signal,
            // A distinct position id, and `reuseTree` off: the worker keeps a
            // search tree per position, and letting it re-root the live tree
            // onto a position the player never entered would slow or skew the
            // next interactive pass.
            positionId: `${node.id}:pass`,
            positionKey,
            modelUrl,
            backend: state.settings.katagoBackend,
            board: state.board,
            previousBoard: state.board,
            previousPreviousBoard: koReferenceBoard(node),
            currentPlayer: opponent,
            moveHistory,
            setup: engineSetupForNode(node),
            territoryBalance: territoryBalance(node.gameState, rules),
            repetitionHistory,
            komi,
            rules,
            tuning: state.settings.katagoTuning,
            topK: Math.max(1, Math.min(state.settings.katagoTopK, 50)),
            analysisPvLen: state.settings.katagoAnalysisPvLen,
            visits,
            maxTimeMs,
            batchSize: Math.max(1, Math.min(state.settings.katagoBatchSize, 64)),
            maxChildren: Math.max(4, Math.min(state.settings.katagoMaxChildren, boardSize * boardSize)),
            reuseTree: false,
            ownershipMode: 'none',
            // Background, not interactive: this must not supersede the live
            // analysis the board is drawing.
            analysisGroup: 'background',
            conservativePass: state.settings.katagoConservativePass,
            rootPolicyTemperature: state.settings.katagoRootPolicyTemperature,
            fillDameBeforePass: state.settings.katagoFillDameBeforePass,
          }),
      })
      .then((payload) => {
        // The player may have moved on while this ran; the readout belongs to
        // the node it was asked about, not to wherever they are now.
        const afterPass: AnalysisResult = {
          rootWinRate: payload.rootWinRate,
          rootScoreLead: payload.rootScoreLead,
          rootVisits: payload.rootVisits,
          moves: payload.moves,
          territory: createEmptyTerritory(boardSize),
        };
        const value = computeTenukiValue({
          sideToMove,
          scoreLeadNow: current.rootScoreLead,
          scoreLeadAfterPass: payload.rootScoreLead,
        });
        set((s) =>
          ownsResult(s)
            ? {
                tenukiAnalysis: {
                  nodeId: node.id,
                  status: 'ready',
                  sideToMove,
                  value,
                  followUp: opponentFollowUp(afterPass),
                  afterPass,
                },
              }
            : {}
        );
      })
      .catch((err: unknown) => {
        // `isAnalysisCanceled` covers all three: the engine cancelling, the
        // queue cancelling, and the queue superseding this job with a newer
        // press. Only the KataGo case was handled at first, so a second press
        // rejected the first as a *failure* and could overwrite the answer the
        // second had already produced.
        if (isAnalysisCanceled(err)) {
          set((s) => (ownsResult(s) ? { tenukiAnalysis: null } : {}));
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        set((s) =>
          ownsResult(s)
            ? {
                tenukiAnalysis: {
                  nodeId: node.id,
                  status: 'error',
                  sideToMove,
                  value: null,
                  followUp: null,
                  afterPass: null,
                  error: message,
                },
              }
            : {}
        );
      });
  },

  clearAnalysisCache: () => {
      cancelAiMoveWork();
      runTokens.analysisRevision++;
      cancelScheduledAnalysis();
      const removed = getAnalysisCacheSize(get().rootNode);
      const notification = {
        message: removed > 0
          ? currentTranslator().plural('store.analysis.cacheCleared', removed, { count: removed })
          : currentTranslator()('store.analysis.cacheEmpty'),
        type: 'info' as const,
      };
      runTokens.continuous++;
      runTokens.selfplay++;
      runTokens.gameAnalysis++;
      discardPendingEvaluations();
      void clearPersistedEvaluations();
      if (get().settings.engineSource !== 'browser') {
        const client = getKataGoEngineClient();
        void client.clearCache?.().catch((error: unknown) => {
          set({ notification: { type: 'error', message: String(error) } });
        });
      }
      analysisQueue.cancelWhere(() => true, 'Cleared analysis cache');
      analysisQueue.clearCache();
      set((state) => {
        clearAnalysisInSubtree(state.rootNode);
        return {
          analysisData: null,
          analysisCacheSize: 0,
          isAiThinking: false,
          isContinuousAnalysis: false,
          isSelfplayToEnd: false,
          setupPositionProgress: null,
          isGameAnalysisRunning: false,
          gameAnalysisType: null,
          gameAnalysisPhase: null,
          engineStatus: 'idle',
          engineError: null,
          treeVersion: state.treeVersion + 1,
          notification,
        };
      });
      // Clearing cancels the AI's search along with everything else; on its
      // turn it has to start again, or it never moves.
      get().scheduleAiMove(100);
  },

  startSelectRegionOfInterest: () =>
    set(() => ({
      isSelectingRegionOfInterest: true,
    })),

  cancelSelectRegionOfInterest: () =>
    set(() => ({
      isSelectingRegionOfInterest: false,
    })),

  setRegionOfInterest: (roi) => {
    const normalized = normalizeRegionOfInterest(roi, getBoardSizeFromBoard(get().board));
    set((state) => ({
      regionOfInterest: normalized,
      isSelectingRegionOfInterest: false,
      treeVersion: state.treeVersion + 1,
    }));
    if (get().isAnalysisMode) scheduleAnalysis(() => void get().runAnalysis({ force: true }), 0);
  },

  resetCurrentAnalysis: () => {
    const s = get();
    s.currentNode.analysis = null;
    s.currentNode.analysisVisitsRequested = 0;
    set((state) => ({ analysisData: null, treeVersion: state.treeVersion + 1 }));
    if (get().isAnalysisMode) scheduleAnalysis(() => void get().runAnalysis({ force: true }), 0);
  },

  analyzeExtra: (mode) => {
    const s = get();
    if (mode === 'stop') {
      s.stopAnalysis();
      s.stopSelfplayToEnd();
      s.stopSetupPositionGeneration();
      s.stopGameAnalysis();
      return;
    }

    if (!s.isAnalysisMode) set({ isAnalysisMode: true });

    const longTimeMs = Math.min(ENGINE_MAX_TIME_MS, 60_000);

    const t = currentTranslator();
    const toast = (message: string) => {
      const notification = { message, type: 'info' as const };
      set({ notification });
    };

    if (mode === 'extra') {
      const base = clampAnalysisVisits(s.settings.katagoVisits);
      const prev = Math.max(0, Math.min(s.currentNode.analysisVisitsRequested ?? base, ENGINE_MAX_VISITS));
      const visits = clampAnalysisVisits(prev + base);
      toast(t.plural('store.extra.deeper', visits, { count: visits }));
      void s.runAnalysis({ force: true, visits, maxTimeMs: longTimeMs });
      return;
    }

    if (mode === 'equalize') {
      const analysis = s.currentNode.analysis;
      if (!analysis || analysis.moves.length === 0) {
        toast(t('store.extra.equalizeWait'));
        return;
      }
      const maxMoveVisits = analysis.moves.reduce((acc, cur) => Math.max(acc, cur.visits), 1);
      const target = Math.max(maxMoveVisits * analysis.moves.length, s.currentNode.analysisVisitsRequested ?? s.settings.katagoVisits);
      const visits = clampAnalysisVisits(target);
      toast(t.plural('store.extra.equalize', visits, { count: visits }));
      void s.runAnalysis({ force: true, visits, maxTimeMs: longTimeMs });
      return;
    }

    if (mode === 'sweep') {
      const visits = clampAnalysisVisits(s.settings.katagoFastVisits);
      const boardSize = getBoardSizeFromBoard(s.board);
      const maxChildren = boardSize * boardSize;
      toast(t.plural('store.extra.sweep', visits, { count: visits, maxChildren }));
      void s.runAnalysis({
        force: true,
        visits,
        maxChildren,
        topK: Math.max(s.settings.katagoTopK, 20),
        reuseTree: false,
        maxTimeMs: longTimeMs,
      });
      return;
    }

    if (mode === 'focus') {
      const played = getActiveChild(s.currentNode, s.activeBranchChildIds)?.move;
      if (!played || played.player !== s.currentPlayer) {
        set({ notification: { message: t('store.extra.focusNeedsMove'), type: 'info' } });
        return;
      }
      const move = formatGtpMove(played.x, played.y, s.board.length);
      toast(t('store.extra.focus', { move }));
      void s.runAnalysis({ force: true, reuseTree: false, maxTimeMs: longTimeMs,
        focus: { moves: [played], probability: 0.5 } });
      return;
    }

    if (mode === 'without-top') {
      const candidates = s.currentNode.analysis?.moves ?? [];
      const top = candidates.find((m) => m.order === 0) ?? candidates[0] ?? null;
      if (!top || top.x < 0 || top.y < 0) {
        set({ notification: { message: t('store.extra.withoutTopNeedsAnalysis'), type: 'error' } });
        return;
      }
      const label = formatGtpMove(top.x, top.y, s.board.length);
      const visits = clampAnalysisVisits(s.settings.katagoVisits);
      toast(t.plural('store.extra.withoutTop', visits, { count: visits, move: label }));
      void s.runAnalysis({
        force: true,
        visits,
        reuseTree: false,
        maxTimeMs: longTimeMs,
        avoidMoves: [{ x: top.x, y: top.y }],
      });
      return;
    }

    if (mode === 'alternative') {
      const visits = clampAnalysisVisits(s.settings.katagoFastVisits);
      const wideRootNoise = Math.max(s.settings.katagoWideRootNoise, 0.12);
      toast(t.plural('store.extra.alternative', visits, { count: visits, noise: wideRootNoise.toFixed(2) }));
      void s.runAnalysis({
        force: true,
        visits,
        wideRootNoise,
        reuseTree: false,
        maxTimeMs: longTimeMs,
      });
    }
  },

  runAnalysis: async (opts) => {
      const state = get();
      if (!state.isAnalysisMode) return;

      // Check if current node already has analysis
      const desiredVisits = clampAnalysisVisits(opts?.visits ?? state.settings.katagoVisits);
      const avoidMoves = opts?.avoidMoves && opts.avoidMoves.length > 0 ? opts.avoidMoves : undefined;
      if (!opts?.force && !avoidMoves && state.currentNode.analysis) {
        const existing = state.currentNode.analysis;
        const existingOwnershipMode = existing.ownershipMode ?? 'root';
        const requiredOwnershipMode = state.settings.katagoOwnershipMode;
        const ownershipOk =
          requiredOwnershipMode === 'tree'
            ? existingOwnershipMode === 'tree'
            : requiredOwnershipMode === 'root'
              ? existingOwnershipMode === 'root' || existingOwnershipMode === 'tree'
              : true;
        const needsPolicy = state.settings.analysisShowPolicy;
        const policyOk = !needsPolicy || !!existing.policy;
        if (nodeAnalysisVisitCount(state.currentNode) >= desiredVisits && ownershipOk && policyOk) {
          set({ analysisData: existing });
          return;
        }
      }

		      const node = state.currentNode;
		      const { previousBoard: parentBoard, previousPreviousBoard: grandparentBoard } = engineHistoryBoards(node);
		      const modelUrl = resolveModelUrlForFetch(state.settings.katagoModelUrl);
          const rules = state.settings.gameRules;
          const analysisPvLen = opts?.analysisPvLen ?? state.settings.katagoAnalysisPvLen;
          const wideRootNoise = opts?.wideRootNoise ?? state.settings.katagoWideRootNoise;
          const rootPolicyTemperature = state.settings.katagoRootPolicyTemperature;
          const fillDameBeforePass = state.settings.katagoFillDameBeforePass;
          const nnRandomize = opts?.nnRandomize ?? state.settings.katagoNnRandomize;
          const conservativePass = opts?.conservativePass ?? state.settings.katagoConservativePass;
          const visits = clampAnalysisVisits(opts?.visits ?? state.settings.katagoVisits);
          const maxTimeMs = Math.max(25, Math.min(opts?.maxTimeMs ?? state.settings.katagoMaxTimeMs, ENGINE_MAX_TIME_MS));
          const batchSize = Math.max(1, Math.min(opts?.batchSize ?? state.settings.katagoBatchSize, 64));
          const boardSize = getBoardSizeFromBoard(state.board);
          const maxChildren = Math.max(4, Math.min(opts?.maxChildren ?? state.settings.katagoMaxChildren, boardSize * boardSize));
          const topK = Math.max(1, Math.min(opts?.topK ?? state.settings.katagoTopK, 50));
          const reuseTree = opts?.reuseTree ?? state.settings.katagoReuseTree;
          const ownershipRefreshIntervalMs = opts?.ownershipRefreshIntervalMs;
          const reportEveryMsRaw = opts?.reportEveryMs;
          const reportEveryMs =
            typeof reportEveryMsRaw === 'number' && Number.isFinite(reportEveryMsRaw)
              ? Math.max(0, reportEveryMsRaw)
              : (state.isContinuousAnalysis ? CONTINUOUS_REPORT_DURING_SEARCH_MS : REPORT_DURING_SEARCH_EVERY_MS);
          const reportDuringSearchEveryMs = reportEveryMs > 0 ? reportEveryMs : undefined;
          const progressApplyMinMs = reportEveryMs > 0 ? Math.max(reportEveryMs, PROGRESS_APPLY_MIN_MS) : 0;
          let lastProgressVisits = -1;
          let lastProgressApplyAt = 0;
          let lastTerritoryUpdateAt = 0;

          const buildAnalysisResult = (
            analysis: KataGoAnalysisPayload,
            opts: { includeTerritory: boolean; fallbackTerritory: number[][] }
          ): AnalysisResult => {
            let analysisWithTerritory: AnalysisResult = {
              rootWinRate: analysis.rootWinRate,
              rootScoreLead: analysis.rootScoreLead,
              rootScoreSelfplay: analysis.rootScoreSelfplay,
              rootScoreStdev: analysis.rootScoreStdev,
              ...analysisDetails(analysis),
              rootVisits: analysis.rootVisits,
              moves: analysis.moves,
              territory: opts.includeTerritory ? ownershipToTerritoryGrid(analysis.ownership, boardSize) : opts.fallbackTerritory,
              policy: analysis.policy,
              humanPolicy: analysis.humanPolicy,
              ownershipStdev: analysis.ownershipStdev,
              ownershipMode: analysis.ownershipMode ?? state.settings.katagoOwnershipMode,
            };

            const roi = get().regionOfInterest;
            if (roi) {
              analysisWithTerritory = {
                ...analysisWithTerritory,
                moves: analysisWithTerritory.moves.filter((m) => isMoveInRegion(m, roi)),
                policy: analysisWithTerritory.policy
                  ? (() => {
                      const p = analysisWithTerritory.policy.slice();
                      for (let y = 0; y < boardSize; y++) {
                        for (let x = 0; x < boardSize; x++) {
                          if (x >= roi.xMin && x <= roi.xMax && y >= roi.yMin && y <= roi.yMax) continue;
                          p[y * boardSize + x] = -1;
                        }
                      }
                      return p;
                    })()
                  : analysisWithTerritory.policy,
              };
            }

            return analysisWithTerritory;
          };

          const applyAnalysis = (analysis: KataGoAnalysisPayload, isFinal: boolean, now = getAnimationNow()) => {
            if (nodeAnalysisPositionKey(node, rules) !== requestPositionKey) return;
            const showOwnership = get().settings.analysisShowOwnership;
            const shouldUpdateTerritory =
              isFinal || (showOwnership && progressApplyMinMs > 0 && now - lastTerritoryUpdateAt >= progressApplyMinMs);
            if (shouldUpdateTerritory) lastTerritoryUpdateAt = now;
            const fallbackTerritory = node.analysis?.territory ?? createEmptyTerritory(boardSize);
            const analysisWithTerritory = buildAnalysisResult(analysis, {
              includeTerritory: shouldUpdateTerritory,
              fallbackTerritory,
            });
            // A search that has not yet caught up with what the node already
            // holds (a review's or a loaded file's result) leaves it alone:
            // its first progress report replaced 500 visits with 12, and
            // stepping on before it finished kept the 12.
            // Focus allocates visits to a specific move. Show it live without
            // replacing the ordinary search used to grade this position.
            const focused = !!opts?.focus;
            const keepStored = focused || (!!node.analysis && analysis.rootVisits < nodeAnalysisVisitCount(node));
            if (keepStored && !focused && !isFinal) return;
            if (!keepStored) node.analysis = analysisWithTerritory;
            if (isFinal && !focused) node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, visits);

            const latest = get();
            const isCurrent = latest.currentNode.id === node.id;
            // Progress reaches the screen through analysisData, which the
            // board, the graph and the analysis surfaces read. The tree's
            // version moves when the search settles: bumping it with every
            // report re-rendered the move tree and the panels, and re-ran the
            // autosave, twice a second for figures still being refined.
            const shouldBumpTree = isFinal;

            if (!isCurrent && !isFinal) return;

            // A valid progress result proves the model is loaded. Waiting for
            // completion left “Loading model” beside live evaluations for the
            // entire first deep search, and hid the active fallback backend.
            const engineInfo = getKataGoEngineClient().getEngineInfo();
            set((s) => {
              const next: Partial<GameStore> = {
                engineStatus: 'ready',
                engineError: null,
                engineBackend: engineInfo.backend,
                engineModelName: engineInfo.modelName,
                engineBackendNote: engineInfo.backendNote,
              };
              if (isCurrent) next.analysisData = focused ? analysisWithTerritory : node.analysis ?? analysisWithTerritory;
              if (shouldBumpTree) next.treeVersion = s.treeVersion + 1;
              if (isFinal) next.analysisCacheSize = getAnalysisCacheSize(s.rootNode);
              return next;
            });
          };

          const onProgress = reportDuringSearchEveryMs
            ? (analysis: KataGoAnalysisPayload) => {
                const visits = typeof analysis.rootVisits === 'number' ? analysis.rootVisits : 0;
                if (visits <= lastProgressVisits) return;
                const now = getAnimationNow();
                if (progressApplyMinMs > 0 && now - lastProgressApplyAt < progressApplyMinMs) return;
                lastProgressVisits = visits;
                lastProgressApplyAt = now;
                applyAnalysis(analysis, false, now);
              }
            : undefined;

      // What the board looked like when this was asked for. A setup edit
      // swaps the node's position in place, and a result for the old stones
      // must not be drawn on the new ones just because the node id matches.
      const requestPositionKey = nodeAnalysisPositionKey(node, rules);
      const interactiveContextKey = analysisCacheKey(
        'interactive',
        opts?.focus,
        state.settings.katagoTuning,
        node.id,
        requestPositionKey,
        modelUrl,
        state.settings.katagoBackend,
        rules,
        JSON.stringify(state.regionOfInterest ?? null),
        topK,
        analysisPvLen,
        state.settings.katagoOwnershipMode,
        wideRootNoise,
        rootPolicyTemperature,
        fillDameBeforePass,
        nnRandomize,
        conservativePass,
        batchSize,
        maxChildren,
        reuseTree,
        state.settings.humanSlEnabled ? state.settings.humanSlProfile : '',
        state.settings.humanSlEnabled ? state.settings.humanSlModelUrl : '',
        avoidMoves ? avoidMoves.map((m) => `${m.x},${m.y}`).sort().join(' ') : ''
      );
      const interactiveCacheKey = analysisCacheKey(interactiveContextKey, visits, maxTimeMs, ownershipRefreshIntervalMs);
      const requestKey = analysisCacheKey(interactiveCacheKey, reportDuringSearchEveryMs);
      const current = runningInteractiveAnalysis;
      if (current && (opts?.ifIdle
        ? current.contextKey === interactiveContextKey
        : !opts?.force && current.requestKey === requestKey)
        && analysisQueue.hasLiveJob(current.id, current.cacheKey)) {
        return current.promise;
      }
      // "Loading" is about the model, not about a request being in flight.
      // Flagging it on every live-analysis pass left the pill reading
      // "Loading model" — and the notes panel "Loading engine..." — for the
      // whole session while results were already on the board. A reported
      // backend means the net is resident, so only a cold or failed engine
      // goes back to loading.
      set((s) => (s.engineBackend && s.engineStatus !== 'error'
        ? { engineError: null }
        : { engineStatus: 'loading', engineError: null }));

      const id = `interactive:${node.id}`;
      const promise: Promise<void> = analysisQueue
	        .enqueue<KataGoAnalysisPayload>({
          id,
          label: 'Live analysis',
          group: 'interactive',
          priority: ANALYSIS_QUEUE_PRIORITY.interactive,
          staleKey: 'interactive-analysis',
          cacheKey: interactiveCacheKey,
          bypassCache: opts?.force === true,
          preempt: true,
          run: (ctx) => getKataGoEngineClient().analyze({
	          signal: ctx.signal,
	          positionId: node.id,
	          parentPositionId: node.parent?.id,
            positionKey: nodeAnalysisPositionKey(node, rules),
            parentPositionKey: parentAnalysisPositionKey(node, rules),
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
            regionOfInterest: state.regionOfInterest,
	          topK,
            includeMovesOwnership: state.settings.katagoOwnershipMode === 'tree',
            analysisPvLen,
            wideRootNoise,
            rootPolicyTemperature,
            fillDameBeforePass,
            nnRandomize,
            conservativePass,
            humanModelUrl: state.settings.humanSlEnabled ? state.settings.humanSlModelUrl : undefined,
            humanSlProfile: state.settings.humanSlEnabled ? state.settings.humanSlProfile : undefined,
            focus: opts?.focus,
            tuning: state.settings.katagoTuning,
            avoidMoves: avoidMoves?.map((m) => ({ x: m.x, y: m.y, player: state.currentPlayer })),
          visits,
          maxTimeMs,
          batchSize,
          maxChildren,
          reportDuringSearchEveryMs,
          ownershipRefreshIntervalMs,
          reuseTree,
          ownershipMode: state.settings.katagoOwnershipMode,
          analysisGroup: 'interactive',
          onProgress: onProgress
            ? (analysis) => {
                if (ctx.signal.aborted || ctx.isStale()) return;
                onProgress(analysis);
              }
            : undefined,
          }),
        })
        .then((analysis) => {
          applyAnalysis(analysis, true);

          const maybeApplyTeachUndo = () => {
            const latestState = get();
            if (!latestState.isTeachMode) return;

            // Judge the node this analysis was for, and only while it is the
            // move the player just made and is still on: a result landing
            // after they navigated elsewhere, or stepping through a loaded
            // game, used to undo whichever node was current at the time.
            const current = node;
            if (latestState.currentNode.id !== current.id) return;
            if (current.id !== playerMove.lastPlayedNodeId) return;
            if (current.children.length > 0) return;
            const move = current.move;
            const parent = current.parent;
            if (!move || !parent) return;
            if (current.autoUndo !== null && current.autoUndo !== undefined) return;
            if (latestState.isAiPlaying && latestState.aiColor === move.player) return;

            // The same loss the dots and the report show, so the engine's own
            // top move is never taken back over a score dip between searches.
            const pointsLost = computeNodeScoreLoss(current);
            if (pointsLost === null) return;
            const thresholds = getEffectiveEvalThresholds(latestState.settings);

            let i = 0;
            while (i < thresholds.length - 1 && pointsLost < thresholds[i]!) i++;
            const undoPrompts = latestState.settings.teachNumUndoPrompts ?? [];
            const idx = Math.max(0, Math.min(i, undoPrompts.length - 1));
            const numUndos = undoPrompts[idx] ?? 0;

            let undo = false;
            if (numUndos === 0) {
              undo = false;
            } else if (numUndos < 1) {
              const r = typeof current.undoThreshold === 'number' ? current.undoThreshold : Math.random();
              current.undoThreshold = r;
              undo = r < numUndos && parent.children.length === 1;
            } else {
              undo = parent.children.length <= numUndos;
            }

            current.autoUndo = undo;
            set((s) => ({ treeVersion: s.treeVersion + 1 }));

            if (!undo) return;

            const moveLabel = formatBoardMoveLabel(move, boardSize);

            const notification = {
              message: currentTranslator()('store.analysis.teachUndo', { move: moveLabel, points: pointsLost.toFixed(1) }),
              type: 'info' as const,
            };
            set({ notification });
            latestState.navigateBack();
          };

          maybeApplyTeachUndo();
        })
        .catch((err: unknown) => {
          if (isAnalysisCanceled(err)) return;
          const msg = err instanceof Error ? err.message : String(err);
          const notification = { message: currentTranslator()('store.analysis.error', { reason: msg }), type: 'error' as const };
          set({
            engineStatus: 'error',
            engineError: msg,
            notification,
          });
        }).finally(() => {
          // A canceled request can settle after its replacement has started.
          if (runningInteractiveAnalysis === request) runningInteractiveAnalysis = null;
        });
      const request = { id, contextKey: interactiveContextKey, cacheKey: interactiveCacheKey, requestKey, promise };
      runningInteractiveAnalysis = request;
      return promise;
  },
});

/** Keeps `analysisCacheSize` up with the analysis queue's cache; once, on the composed store. */
export const trackAnalysisCacheSize = (store: StoreApi<GameStore>): void => {
  analysisQueue.subscribeCacheSize((queueCacheSize) => {
    store.setState((state) => ({
      analysisCacheSize: Math.max(countAnalyzedNodes(state.rootNode), queueCacheSize),
    }));
  });
};
