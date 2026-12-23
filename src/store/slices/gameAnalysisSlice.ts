/**
 * Whole-game analysis: the quick, fast and full passes over a line, and
 * "Review game" (a shallow pass, then the key moves deeper). One run at a
 * time, owned by `runTokens.gameAnalysis`; what each finds is stored on its
 * node and kept for the next session.
 */
import { analysisDetails } from '../../utils/analysisDetails';
import { territoryBalance } from '../../utils/territoryBalance';
import type { StateCreator } from 'zustand';
import type { GameNode } from '../../types';
import { getKataGoEngineClient } from '../../engine/katago/client';
import type { KataGoAnalysisPayload } from '../../engine/katago/types';
import { ENGINE_MAX_TIME_MS } from '../../engine/katago/limits';
import { clampAnalysisVisits } from '../../utils/visitPresets';
import { gameNodeAnalyzeArgs } from '../../utils/gameNodeSearch';
import {
  reviewKeyGroupSize,
  reviewKeyMoveBudget,
  reviewPassBudget,
  reviewPassGroupSize,
  searchGroupSteps,
  type GameReviewPhase,
} from '../../utils/progressiveReview';
import { getEffectiveEvalThresholds } from '../../utils/studentLevel';
import { analysisQueue } from '../../utils/analysisQueue';
import { getCurrentLineNodes } from '../../utils/branchNavigation';
import { komiWithHandicapBonus } from '../../utils/handicap';
import { engineSetupForNode, engineHistoryBoards } from '../../utils/positionHistory';
import { resolveModelUrlForFetch } from '../../utils/modelUrl';
import { repetitionHistoryForNode } from '../../utils/treeSuperko';
import { getAnimationNow } from '../../utils/animationFrame';
import { currentTranslator } from '../../i18n/useT';
import {
  nodeAnalysisPositionKey,
  getAnalysisCacheSize,
  getBoardSizeFromBoard,
  createEmptyTerritory,
  nodeIsInMoveRange,
  nodeIsParentOfMoveInRange,
  selectFullGameAnalysisNodes,
  nodeAnalysisVisitCount,
  parentAnalysisPositionKey,
  ownershipToTerritoryGrid,
} from '../gameTree';
import { analysisCacheKey, isAnalysisCanceled, sleep, ANALYSIS_QUEUE_PRIORITY } from './shared/analysisJobs';
import {
  storeGameNodeAnalysis,
  gameNodeSearchedVisits,
  reviewEngineOf,
  reviewPassSatisfied,
  reviewKeyNodes,
  reviewKeySatisfied,
  reviewedLineNodes,
} from './shared/gameReview';
import {
  queuePersistedEvaluation,
  flushPersistedEvaluations,
  restorePersistedEvaluations,
} from './shared/persistedEvaluations';
import { runTokens } from './shared/runState';
import type { GameStore, GameStoreGet, GameStoreSet, GameAnalysisType } from './types';

/**
 * One search of a position on the game line, as the fast review and "Review
 * game" run them: in line order with the tree carried from each position to
 * the next (the worker re-roots onto the played move when the previous search
 * was the parent, and searches afresh otherwise).
 */
const searchGameNode = (
  s: GameStore,
  node: GameNode,
  opts: { id: string; label: string; kind: string; priority: number; visits: number; maxTimeMs: number }
): Promise<KataGoAnalysisPayload> => {
  const args = gameNodeAnalyzeArgs(s.settings, s.rootNode.gameState.board, node, opts);
  return analysisQueue.enqueue<KataGoAnalysisPayload>({
    id: opts.id,
    label: opts.label,
    group: 'game-analysis',
    priority: opts.priority,
    bypassCache: !!node.analysis,
    cacheKey: analysisCacheKey(
      opts.kind,
      node.id,
      args.positionKey,
      args.modelUrl,
      args.backend,
      args.rules,
      opts.visits,
      opts.maxTimeMs,
      args.batchSize,
      args.maxChildren,
      args.topK,
      args.analysisPvLen,
      args.tuning,
      args.wideRootNoise,
      args.rootPolicyTemperature,
      args.nnRandomize,
      args.conservativePass
    ),
    run: (ctx) => getKataGoEngineClient().analyze({ ...args, signal: ctx.signal }),
  });
};

/**
 * Searches `nodes` as one queue job, side by side in a search group
 * (engine/katago/searchGroup.ts), or the one node alone as searchGameNode
 * does. An engine without groups takes them one by one.
 */
const searchGameNodes = async (
  s: GameStore,
  nodes: readonly GameNode[],
  opts: { id: string; label: string; kind: string; priority: number; visits: number; maxTimeMs: number }
): Promise<KataGoAnalysisPayload[]> => {
  const first = nodes[0]!;
  if (nodes.length === 1) return [await searchGameNode(s, first, { ...opts, id: `${opts.id}:${first.id}` })];
  const entries = nodes.map((node) => gameNodeAnalyzeArgs(s.settings, s.rootNode.gameState.board, node, opts));
  return analysisQueue.enqueue<KataGoAnalysisPayload[]>({
    id: `${opts.id}:${first.id}+${nodes.length - 1}`,
    label: opts.label,
    group: 'game-analysis',
    priority: opts.priority,
    run: async (ctx) => {
      const client = getKataGoEngineClient();
      if (client.analyzeGroup) return client.analyzeGroup({ entries, signal: ctx.signal, analysisGroup: 'background' });
      const analyses: KataGoAnalysisPayload[] = [];
      for (const entry of entries) analyses.push(await client.analyze({ ...entry, signal: ctx.signal }));
      return analyses;
    },
  });
};

/**
 * How often a game-analysis run redraws the app with what it has found. Each
 * redraw re-renders everything that reads the tree, on the thread that also
 * has to receive the engine's next answer: at 120 ms "Review game" spent
 * 123 ms between searches (median) and took 266 s on a 232-position game;
 * at 1 s the gap was 39 ms and the run 148 s (WASM, 4 shared cores).
 */
const GAME_SEARCH_UI_UPDATE_MS = 1000;

/**
 * Searches `nodes` in order for a game-analysis run, skipping those
 * `satisfied` already covers, and keeps the run's progress up to date. With a
 * `groupSize` above 1 it searches that many side by side (utils/progressiveReview,
 * searchGroupSteps), each search walking its own stretch of the line.
 *
 * A node whose job was preempted by the user's own live analysis is retried,
 * not skipped: skipping left holes in the graph at exactly the moves they
 * looked at, and a count that ended short of the total. Returns null once the
 * run is no longer this one's (stopped, or replaced by another).
 */
const runGamePositionSearches = async (
  get: GameStoreGet,
  set: GameStoreSet,
  args: {
    token: number;
    type: GameAnalysisType;
    nodes: readonly GameNode[];
    satisfied: (node: GameNode) => boolean;
    budget: { visits: number; maxTimeMs: number };
    kind: string;
    label: string;
    priority: number;
    groupSize?: number;
    onStored?: (node: GameNode, analysis: KataGoAnalysisPayload) => void;
  }
): Promise<{ done: number; failed: number; lastFailure: string | null } | null> => {
  const { token, type, nodes, budget } = args;
  const ownsRun = () => token === runTokens.gameAnalysis && get().isGameAnalysisRunning && get().gameAnalysisType === type;
  const total = nodes.length;
  let done = 0;
  let failed = 0;
  let lastFailure: string | null = null;
  let lastUiUpdate = getAnimationNow();
  let metaSynced = false;
  const retries = new Map<string, number>();
  const retry = (node: GameNode): boolean => {
    const tries = retries.get(node.id) ?? 0;
    if (tries >= 3) return false;
    retries.set(node.id, tries + 1);
    return true;
  };

  const steps = searchGroupSteps(nodes, args.groupSize ?? 1);
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    if (!ownsRun()) return null;
    const searched = step.filter((node) => !args.satisfied(node));
    // Searched again in this step: preempted, or edited while in flight.
    let again: GameNode[] = [];
    if (searched.length > 0) {
      try {
        const s = get();
        const rules = s.settings.gameRules;
        const positionKeys = searched.map((node) => nodeAnalysisPositionKey(node, rules));
        const analyses = await searchGameNodes(s, searched, {
          id: `${args.kind}:${token}`,
          label: args.label,
          kind: args.kind,
          priority: args.priority,
          visits: budget.visits,
          maxTimeMs: budget.maxTimeMs,
        });
        if (!ownsRun()) return null;
        if (!metaSynced) {
          const engineInfo = getKataGoEngineClient().getEngineInfo();
          set({ engineBackend: engineInfo.backend, engineModelName: engineInfo.modelName, engineBackendNote: engineInfo.backendNote });
          metaSynced = true;
        }
        searched.forEach((node, i) => {
          // A setup edit while this was in flight changed the position: storing
          // the old one's result would mark the new one analysed.
          if (nodeAnalysisPositionKey(node, rules) !== positionKeys[i]) {
            if (retry(node)) {
              again.push(node);
              return;
            }
            failed++;
            lastFailure = currentTranslator()('store.gameAnalysis.positionChanged');
            return;
          }
          storeGameNodeAnalysis(node, analyses[i]!, budget.visits);
          queuePersistedEvaluation(get(), node, budget.visits);
          args.onStored?.(node, analyses[i]!);
        });
      } catch (err) {
        if (isAnalysisCanceled(err)) {
          // Queue-level preemption (e.g. live analysis while the user
          // navigates) aborts the active job without bumping the token.
          if (!ownsRun()) return null;
          again = searched.filter(retry);
          if (again.length < searched.length) {
            // Out of retries: reported, not silently skipped.
            failed += searched.length - again.length;
            lastFailure = currentTranslator()('store.gameAnalysis.interrupted');
          }
          if (again.length > 0) await sleep(25);
        } else {
          failed += searched.length;
          lastFailure = errorMessage(err);
        }
      }
    }
    if (!ownsRun()) return null;
    done += step.length - again.length;
    if (again.length > 0) {
      steps[index] = again;
      index -= 1;
    }
    const now = getAnimationNow();
    if (now - lastUiUpdate > GAME_SEARCH_UI_UPDATE_MS || done === total) {
      set((s) => ({
        gameAnalysisDone: done,
        gameAnalysisTotal: total,
        analysisCacheSize: getAnalysisCacheSize(s.rootNode),
        treeVersion: s.treeVersion + 1,
      }));
      lastUiUpdate = now;
    }
    await sleep(0);
  }
  void flushPersistedEvaluations();
  return { done, failed, lastFailure };
};

const gameAnalysisTypeLabel = (type: NonNullable<GameStore['gameAnalysisType']>): string => {
  const t = currentTranslator();
  if (type === 'quick') return t('store.gameAnalysis.kind.quick');
  if (type === 'fast') return t('store.gameAnalysis.kind.fast');
  if (type === 'review') return t('store.gameAnalysis.kind.review');
  return t('store.gameAnalysis.kind.full');
};

const errorMessage = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  return message.trim() || currentTranslator()('store.gameAnalysis.unknownError');
};

const gameAnalysisFailureUpdate = (
  type: NonNullable<GameStore['gameAnalysisType']>,
  failed: number,
  total: number,
  lastError: string | null
): Partial<Pick<GameStore, 'engineStatus' | 'engineError' | 'notification'>> => {
  if (failed <= 0) return {};
  const t = currentTranslator();
  const label = gameAnalysisTypeLabel(type);
  const detail = lastError ?? t('store.gameAnalysis.unknownError');
  const message =
    failed >= total
      ? t.plural('store.gameAnalysis.failedAll', total, { label, count: total, reason: detail })
      : t.plural('store.gameAnalysis.skipped', total, { label, failed, count: total, reason: detail });
  return {
    engineStatus: 'error',
    engineError: detail,
    notification: {
      message,
      type: 'error',
      copyText: message,
    },
  };
};

export interface GameAnalysisSlice {
  isGameAnalysisRunning: boolean;
  gameAnalysisType: 'quick' | 'fast' | 'full' | 'review' | null;
  /** Which phase of "Review game" is running (utils/progressiveReview); null for any other run. */
  gameAnalysisPhase: GameReviewPhase | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  /** "Review game": a shallow pass over every move, then the key moves deeper (utils/progressiveReview). */
  startGameReview: () => void;
  startFullGameAnalysis: (opts: { visits: number; moveRange?: [number, number] | null; mistakesOnly?: boolean }) => void;
  stopGameAnalysis: () => void;
}

export const createGameAnalysisSlice: StateCreator<GameStore, [], [], GameAnalysisSlice> = (set, get) => ({
  isGameAnalysisRunning: false,
  gameAnalysisType: null,
  gameAnalysisPhase: null,
  gameAnalysisDone: 0,
  gameAnalysisTotal: 0,

  startQuickGameAnalysis: () => {
    const token = ++runTokens.gameAnalysis;
    analysisQueue.cancelGroup('game-analysis');
    const state = get();

    const nodes = getCurrentLineNodes(state.rootNode, state.activeBranchChildIds);

    const total = nodes.length;
    if (total <= 1) {
      set({ isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });
      return;
    }

    set({ isGameAnalysisRunning: true, gameAnalysisType: 'quick', gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });

    void (async () => {
      let done = 0;
      let failed = 0;
      let lastFailure: string | null = null;
      let lastUiUpdate = getAnimationNow();
      let metaSynced = false;
      const stillOwnsRun = () =>
        token === runTokens.gameAnalysis && get().isGameAnalysisRunning && get().gameAnalysisType === 'quick';

      const evalBatchSize = Math.max(1, Math.min(get().settings.katagoBatchSize, 8));

      let chunkRetries = 0;
      for (let start = 0; start < nodes.length; start += evalBatchSize) {
        if (token !== runTokens.gameAnalysis) return;
        if (!get().isGameAnalysisRunning) return;
        if (get().gameAnalysisType !== 'quick') return;

        const chunk = nodes.slice(start, start + evalBatchSize);
        const toEval = chunk.filter((n) => !n.analysis);
        if (toEval.length > 0) {
          try {
            const s = get();
            const modelUrl = resolveModelUrlForFetch(s.settings.katagoModelUrl);
            const rules = s.settings.gameRules;
            const conservativePass = s.settings.katagoConservativePass;
            const positionKeys = toEval.map((n) => nodeAnalysisPositionKey(n, rules));
            const evals = await analysisQueue.enqueue({
              id: `quick-game:${token}:${start}`,
              label: 'Quick game analysis',
              group: 'game-analysis',
              priority: ANALYSIS_QUEUE_PRIORITY.quickGame,
              cacheKey: analysisCacheKey(
                'quick-game',
                modelUrl,
                s.settings.katagoBackend,
                rules,
                conservativePass,
                positionKeys
              ),
              run: () => getKataGoEngineClient().evaluateBatch({
              modelUrl,
              backend: s.settings.katagoBackend,
              positions: toEval.map((n) => ({
                board: n.gameState.board,
                ...engineHistoryBoards(n),
                currentPlayer: n.gameState.currentPlayer,
                moveHistory: n.gameState.moveHistory,
                setup: engineSetupForNode(n),
                territoryBalance: territoryBalance(n.gameState, rules),
                repetitionHistory: repetitionHistoryForNode(n, rules),
                komi: komiWithHandicapBonus(s.rootNode.gameState.board, rules, n.gameState.komi),
              })),
              rules,
              conservativePass,
              }),
            });
            if (token !== runTokens.gameAnalysis) return;
            if (!get().isGameAnalysisRunning) return;
            if (get().gameAnalysisType !== 'quick') return;
            if (!metaSynced) {
              const engineInfo = getKataGoEngineClient().getEngineInfo();
              set({ engineBackend: engineInfo.backend, engineModelName: engineInfo.modelName, engineBackendNote: engineInfo.backendNote });
              metaSynced = true;
            }

            // The job waited in the queue, so the node may have moved on: a
            // live search can have landed a deeper result (a raw eval replaced
            // it), or a setup edit changed the position (the old one's eval
            // was stored as the new one's). Keep the first; redo the second.
            let positionChanged = false;
            for (let i = 0; i < toEval.length; i++) {
              const node = toEval[i]!;
              const evaled = evals[i]!;
              if (node.analysis) continue;
              if (nodeAnalysisPositionKey(node, rules) !== positionKeys[i]) {
                positionChanged = true;
                continue;
              }
              const boardSize = getBoardSizeFromBoard(node.gameState.board);
              node.analysis = {
                rootWinRate: evaled.rootWinRate,
                rootScoreLead: evaled.rootScoreLead,
                rootScoreSelfplay: evaled.rootScoreSelfplay,
                rootScoreStdev: evaled.rootScoreStdev,
                moves: [],
                territory: createEmptyTerritory(boardSize),
                policy: undefined,
                ownershipStdev: undefined,
                ownershipMode: 'none',
              };
              node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, 1);
            }
            if (positionChanged && chunkRetries < 3) {
              chunkRetries += 1;
              start -= evalBatchSize;
              continue;
            }
            chunkRetries = 0;
          } catch (err) {
            if (isAnalysisCanceled(err)) {
              // Queue-level preemption (e.g. live analysis while the user
              // navigates) aborts the active job without bumping the token.
              // Come back to this chunk rather than leaving a hole in the graph.
              if (!stillOwnsRun()) return;
              if (chunkRetries < 3) {
                chunkRetries += 1;
                await sleep(25);
                start -= evalBatchSize;
                continue;
              }
              // Retries count per chunk (reset on success); once spent, the
              // chunk is reported as a failure rather than skipped silently,
              // which ended the run short ("5 of 6") with a hole in the graph.
              chunkRetries = 0;
              failed += toEval.length;
              lastFailure = currentTranslator()('store.gameAnalysis.interrupted');
            } else {
              chunkRetries = 0;
              failed += toEval.length;
              lastFailure = errorMessage(err);
            }
          }
        }
        if (token !== runTokens.gameAnalysis) return;
        if (!get().isGameAnalysisRunning) return;
        if (get().gameAnalysisType !== 'quick') return;

        done += chunk.length;

        const now = getAnimationNow();
        if (now - lastUiUpdate > 120 || done === total) {
          set((s) => ({
            gameAnalysisDone: done,
            gameAnalysisTotal: total,
            analysisCacheSize: getAnalysisCacheSize(s.rootNode),
            treeVersion: s.treeVersion + 1,
          }));
          lastUiUpdate = now;
        }

        await sleep(0);
      }

      if (token !== runTokens.gameAnalysis) return;
      set((s) => ({
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        gameAnalysisDone: done,
        gameAnalysisTotal: total,
        analysisCacheSize: getAnalysisCacheSize(s.rootNode),
        treeVersion: s.treeVersion + 1,
        ...gameAnalysisFailureUpdate('quick', failed, total, lastFailure),
      }));
    })();
  },

  startFastGameAnalysis: (opts) => {
    const token = ++runTokens.gameAnalysis;
    analysisQueue.cancelGroup('game-analysis');
    const state = get();
    const moveRangeRaw = opts?.moveRange ?? null;
    const moveRange: [number, number] | null = moveRangeRaw
      ? [Math.min(moveRangeRaw[0]!, moveRangeRaw[1]!), Math.max(moveRangeRaw[0]!, moveRangeRaw[1]!)]
      : null;

    const nodes = getCurrentLineNodes(state.rootNode, state.activeBranchChildIds).filter((node) => {
      if (!moveRange) return true;
      return nodeIsInMoveRange(node, moveRange) || nodeIsParentOfMoveInRange(node, moveRange);
    });

    const total = nodes.length;
    if (total <= 1) {
      set({ isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });
      return;
    }

    set({ isGameAnalysisRunning: true, gameAnalysisType: 'fast', gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });

    void (async () => {
      const fastVisits = clampAnalysisVisits(get().settings.katagoFastVisits);
      const maxTimeMs = Math.max(50, Math.min(600, Math.floor(get().settings.katagoMaxTimeMs * 0.15)));
      if (await restorePersistedEvaluations(get, nodes) > 0 && token === runTokens.gameAnalysis) {
        set((cur) => ({ treeVersion: cur.treeVersion + 1, analysisCacheSize: getAnalysisCacheSize(cur.rootNode) }));
      }
      if (token !== runTokens.gameAnalysis) return;
      const result = await runGamePositionSearches(get, set, {
        token,
        type: 'fast',
        nodes,
        // Live analysis can land a deeper result while this waits; keep it.
        satisfied: (node) => !!node.analysis && gameNodeSearchedVisits(node) >= fastVisits,
        budget: { visits: fastVisits, maxTimeMs },
        kind: 'fast-game',
        label: 'Fast game analysis',
        priority: ANALYSIS_QUEUE_PRIORITY.fastGame,
      });
      if (!result || token !== runTokens.gameAnalysis) return;
      set((s) => ({
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        gameAnalysisDone: result.done,
        gameAnalysisTotal: total,
        analysisCacheSize: getAnalysisCacheSize(s.rootNode),
        treeVersion: s.treeVersion + 1,
        ...gameAnalysisFailureUpdate('fast', result.failed, total, result.lastFailure),
      }));
    })();
  },

  startGameReview: () => {
    const token = ++runTokens.gameAnalysis;
    analysisQueue.cancelGroup('game-analysis');
    const state = get();
    const nodes = getCurrentLineNodes(state.rootNode, state.activeBranchChildIds);
    const total = nodes.length;
    if (total <= 1) {
      set({ isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });
      return;
    }
    const passBudget = reviewPassBudget(state.settings, reviewEngineOf(state));
    set({ isGameAnalysisRunning: true, gameAnalysisType: 'review', gameAnalysisPhase: 'pass', gameAnalysisDone: 0, gameAnalysisTotal: total });

    void (async () => {
      // What an earlier session already found for these positions.
      const restored = await restorePersistedEvaluations(get, nodes);
      if (token !== runTokens.gameAnalysis) return;
      if (restored > 0) set((cur) => ({ treeVersion: cur.treeVersion + 1, analysisCacheSize: getAnalysisCacheSize(cur.rootNode) }));

      // Phase 1: every position, shallow, in order.
      const pass = await runGamePositionSearches(get, set, {
        token,
        type: 'review',
        nodes,
        satisfied: (node) => reviewPassSatisfied(node, passBudget.visits),
        budget: passBudget,
        kind: 'review-pass',
        label: 'Review game: first pass',
        priority: ANALYSIS_QUEUE_PRIORITY.fastGame,
        groupSize: reviewPassGroupSize(reviewEngineOf(get())),
      });
      if (!pass || token !== runTokens.gameAnalysis) return;

      // Phase 2: the costliest moves the pass found, deeper, before and after.
      const s = get();
      const keyBudget = reviewKeyMoveBudget(s.settings, reviewEngineOf(s));
      const keyNodes = reviewKeyNodes(s, nodes);
      set({ gameAnalysisPhase: 'keyMoves', gameAnalysisDone: 0, gameAnalysisTotal: keyNodes.length });
      const deep = await runGamePositionSearches(get, set, {
        token,
        type: 'review',
        nodes: keyNodes,
        satisfied: (node) => reviewKeySatisfied(node, keyBudget.visits),
        budget: keyBudget,
        kind: 'review-key',
        label: 'Review game: key moves',
        priority: ANALYSIS_QUEUE_PRIORITY.fastGame,
        groupSize: reviewKeyGroupSize(reviewEngineOf(s)),
      });
      if (!deep || token !== runTokens.gameAnalysis) return;
      const selected = new Set(keyNodes);
      for (const node of nodes) {
        if (!selected.has(node) || reviewKeySatisfied(node, keyBudget.visits)) reviewedLineNodes.add(node);
      }
      const failed = pass.failed + deep.failed;
      set((cur) => ({
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        gameAnalysisDone: keyNodes.length,
        gameAnalysisTotal: keyNodes.length,
        analysisCacheSize: getAnalysisCacheSize(cur.rootNode),
        treeVersion: cur.treeVersion + 1,
        ...gameAnalysisFailureUpdate('review', failed, total + keyNodes.length, deep.lastFailure ?? pass.lastFailure),
      }));
    })();
  },

  startFullGameAnalysis: (opts) => {
    const token = ++runTokens.gameAnalysis;
    analysisQueue.cancelGroup('game-analysis');
    const state = get();

    const visits = clampAnalysisVisits(opts.visits || 0);
    const moveRangeRaw = opts.moveRange ?? null;
    const moveRange: [number, number] | null = moveRangeRaw
      ? [Math.min(moveRangeRaw[0]!, moveRangeRaw[1]!), Math.max(moveRangeRaw[0]!, moveRangeRaw[1]!)]
      : null;
    const mistakesOnly = opts.mistakesOnly === true;

    // The student's ladder: "mistakes only" re-analyses what this player's
    // review will call a mistake, not every move past the engine's bar.
    const thresholds = getEffectiveEvalThresholds(state.settings);
    const mistakesThreshold =
      thresholds.length >= 4 ? thresholds[thresholds.length - 4]! : 3;
    const nodes = selectFullGameAnalysisNodes({
      rootNode: state.rootNode,
      moveRange,
      mistakesOnly,
      mistakesThreshold,
    });
    const total = nodes.length;
    if (total <= 1) {
      set({ isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });
      return;
    }

    set({ isGameAnalysisRunning: true, gameAnalysisType: 'full', gameAnalysisPhase: null, gameAnalysisDone: 0, gameAnalysisTotal: total });

    void (async () => {
      let done = 0;
      let failed = 0;
      let lastFailure: string | null = null;
      let lastUiUpdate = getAnimationNow();
      let metaSynced = false;
      const stillOwnsRun = () =>
        token === runTokens.gameAnalysis && get().isGameAnalysisRunning && get().gameAnalysisType === 'full';
      // A node whose job was preempted by the user's own live analysis is
      // retried, not skipped: skipping left holes in the graph at exactly the
      // moves they looked at, and a count that ended short of the total.
      const preemptedRetries = new Map<string, number>();

      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
        const node = nodes[nodeIndex]!;
        if (token !== runTokens.gameAnalysis) return;
        if (!get().isGameAnalysisRunning) return;
        if (get().gameAnalysisType !== 'full') return;

        const already = node.analysis && node.analysis.moves.length > 0 && nodeAnalysisVisitCount(node) >= visits;
        if (!already) {
          try {
            const s = get();
            const { previousBoard: parentBoard, previousPreviousBoard: grandparentBoard } = engineHistoryBoards(node);
            const maxTimeMs = ENGINE_MAX_TIME_MS;
            const batchSize = Math.max(1, Math.min(s.settings.katagoBatchSize, 64));
            const boardSize = getBoardSizeFromBoard(node.gameState.board);
            const maxChildren = Math.max(4, Math.min(s.settings.katagoMaxChildren, boardSize * boardSize));
            const topK = Math.max(5, Math.min(s.settings.katagoTopK, 50));
            const analysisPvLen = Math.max(0, Math.min(s.settings.katagoAnalysisPvLen, 60));
            const modelUrl = resolveModelUrlForFetch(s.settings.katagoModelUrl);
            const rules = s.settings.gameRules;
            const positionKey = nodeAnalysisPositionKey(node, rules);

            const analysis = await analysisQueue.enqueue<KataGoAnalysisPayload>({
              id: `full-game:${token}:${node.id}`,
              label: 'Full game analysis',
              group: 'game-analysis',
              priority: ANALYSIS_QUEUE_PRIORITY.fullGame,
              bypassCache: !!node.analysis,
              cacheKey: analysisCacheKey(
                'full-game',
                node.id,
                nodeAnalysisPositionKey(node, rules),
                modelUrl,
                s.settings.katagoBackend,
                rules,
                visits,
                maxTimeMs,
                batchSize,
                maxChildren,
                topK,
                analysisPvLen,
                s.settings.katagoOwnershipMode,
                s.settings.katagoTuning,
                s.settings.katagoWideRootNoise,
                s.settings.katagoNnRandomize,
                s.settings.katagoConservativePass,
                s.settings.humanSlEnabled ? s.settings.humanSlProfile : '',
                s.settings.humanSlEnabled ? s.settings.humanSlModelUrl : ''
              ),
              run: (ctx) => getKataGoEngineClient().analyze({
              signal: ctx.signal,
              positionId: node.id,
              parentPositionId: node.parent?.id,
              positionKey: nodeAnalysisPositionKey(node, rules),
              parentPositionKey: parentAnalysisPositionKey(node, rules),
              modelUrl,
              backend: s.settings.katagoBackend,
              board: node.gameState.board,
              previousBoard: parentBoard,
              previousPreviousBoard: grandparentBoard,
              currentPlayer: node.gameState.currentPlayer,
              moveHistory: node.gameState.moveHistory,
              setup: engineSetupForNode(node),
              territoryBalance: territoryBalance(node.gameState, rules),
              repetitionHistory: repetitionHistoryForNode(node, rules),
              komi: komiWithHandicapBonus(s.rootNode.gameState.board, rules, node.gameState.komi),
              rules,
              topK,
              analysisPvLen,
              includeMovesOwnership: s.settings.katagoOwnershipMode === 'tree',
              tuning: s.settings.katagoTuning,
              wideRootNoise: s.settings.katagoWideRootNoise,
              rootPolicyTemperature: s.settings.katagoRootPolicyTemperature,
              fillDameBeforePass: s.settings.katagoFillDameBeforePass,
              nnRandomize: s.settings.katagoNnRandomize,
              conservativePass: s.settings.katagoConservativePass,
              humanModelUrl: s.settings.humanSlEnabled ? s.settings.humanSlModelUrl : undefined,
              humanSlProfile: s.settings.humanSlEnabled ? s.settings.humanSlProfile : undefined,
              visits,
              maxTimeMs,
              batchSize,
              maxChildren,
              // Positions run in line order, so each one's subtree is already
              // in the previous search; the worker re-roots onto it.
              reuseTree: true,
              ownershipMode: s.settings.katagoOwnershipMode,
              analysisGroup: 'background',
              }),
            });
            if (token !== runTokens.gameAnalysis) return;
            if (!get().isGameAnalysisRunning) return;
            if (get().gameAnalysisType !== 'full') return;

            if (!metaSynced) {
              const engineInfo = getKataGoEngineClient().getEngineInfo();
              set({ engineBackend: engineInfo.backend, engineModelName: engineInfo.modelName, engineBackendNote: engineInfo.backendNote });
              metaSynced = true;
            }

            // As in the fast review: redo a position edited while this was in
            // flight, and keep a deeper result that landed meanwhile.
            if (nodeAnalysisPositionKey(node, rules) !== positionKey) {
              const tries = preemptedRetries.get(node.id) ?? 0;
              if (tries < 3) {
                preemptedRetries.set(node.id, tries + 1);
                nodeIndex -= 1;
                continue;
              }
              throw new Error(currentTranslator()('store.gameAnalysis.positionChanged'));
            }
            if (!(node.analysis && node.analysis.moves.length > 0 && nodeAnalysisVisitCount(node) > analysis.rootVisits)) node.analysis = {
              rootWinRate: analysis.rootWinRate,
              rootScoreLead: analysis.rootScoreLead,
              rootScoreSelfplay: analysis.rootScoreSelfplay,
              rootScoreStdev: analysis.rootScoreStdev,
              ...analysisDetails(analysis),
              rootVisits: analysis.rootVisits,
              moves: analysis.moves,
              territory: ownershipToTerritoryGrid(analysis.ownership, boardSize),
              policy: analysis.policy,
              ownershipStdev: analysis.ownershipStdev,
              ownershipMode: analysis.ownershipMode ?? s.settings.katagoOwnershipMode,
            };
            node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, visits);
          } catch (err) {
            if (isAnalysisCanceled(err)) {
              // Queue-level preemption (e.g. live analysis while the user
              // navigates) aborts the active job without bumping the token.
              if (!stillOwnsRun()) return;
              const tries = preemptedRetries.get(node.id) ?? 0;
              if (tries < 3) {
                preemptedRetries.set(node.id, tries + 1);
                await sleep(25);
                nodeIndex -= 1;
                continue;
              }
              failed++;
              lastFailure = currentTranslator()('store.gameAnalysis.interrupted');
            } else {
              failed++;
              lastFailure = errorMessage(err);
            }
          }
        }
        if (token !== runTokens.gameAnalysis) return;
        if (!get().isGameAnalysisRunning) return;
        if (get().gameAnalysisType !== 'full') return;

        done++;

        const now = getAnimationNow();
        if (now - lastUiUpdate > 120 || done === total) {
          set((s) => ({
            gameAnalysisDone: done,
            gameAnalysisTotal: total,
            analysisCacheSize: getAnalysisCacheSize(s.rootNode),
            treeVersion: s.treeVersion + 1,
          }));
          lastUiUpdate = now;
        }

        await sleep(0);
      }

      if (token !== runTokens.gameAnalysis) return;
      set((s) => ({
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        gameAnalysisDone: done,
        gameAnalysisTotal: total,
        analysisCacheSize: getAnalysisCacheSize(s.rootNode),
        treeVersion: s.treeVersion + 1,
        ...gameAnalysisFailureUpdate('full', failed, total, lastFailure),
      }));
    })();
  },

  stopGameAnalysis: () => {
    runTokens.gameAnalysis++;
    analysisQueue.cancelGroup('game-analysis');
    set({ isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisPhase: null });
  },
});
