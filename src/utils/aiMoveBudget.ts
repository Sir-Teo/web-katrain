import type { GameSettings } from '../types';
import { ENGINE_MAX_TIME_MS } from '../engine/katago/limits';
import { clampAnalysisVisits } from './visitPresets';

/**
 * What one AI move may spend.
 *
 * AI moves used the analysis budget (`katagoVisits` / `katagoMaxTimeMs`, 5,000
 * visits or 8 s by default) whatever the strategy, so an 18 kyu bot thought
 * for eight or nine seconds on a 9x9 board before playing a move chosen from
 * the network's policy alone.
 *
 * KaTrain's policy strategies (rank, policy, weighted, pick, local, tenuki,
 * influence, territory) read nothing but the root policy: they never look at a
 * searched candidate except as a fallback when there is no policy at all. They
 * get one evaluation: the root's, which is where the policy comes from. Their
 * calibrated strengths were measured from the policy, so this does not change
 * them.
 *
 * Every other strategy reads searched candidates (points lost, score leads,
 * per-move ownership, play selection values) and gets the AI think time from
 * Settings → AI. Automatic is 1.5 s on WASM and the CPU, 3 s on WebGPU and
 * with Local KataGo, which search many times faster in that time.
 */

export type PolicyOnlyAiStrategy = 'rank' | 'policy' | 'weighted' | 'pick' | 'local' | 'tenuki' | 'influence' | 'territory';

const POLICY_ONLY_STRATEGIES: ReadonlySet<GameSettings['aiStrategy']> = new Set<PolicyOnlyAiStrategy>([
  'rank', 'policy', 'weighted', 'pick', 'local', 'tenuki', 'influence', 'territory',
]);

/** True for the strategies that choose from the root policy alone. */
export function isPolicyOnlyAiStrategy(strategy: GameSettings['aiStrategy']): boolean {
  return POLICY_ONLY_STRATEGIES.has(strategy);
}

/** The choices Settings offers; 0 is Automatic. */
export const AI_THINK_TIME_OPTIONS_MS = [0, 500, 1000, 1500, 3000, 5000, 10000, 30000] as const;

const AUTOMATIC_THINK_TIME_MS = {
  slow: 1500,
  fast: 3000,
} as const;

/** Longest think time a stored setting may ask for. */
const MAX_THINK_TIME_MS = 120_000;

interface AiEngineContext {
  /** Which engine answers: KataGo in the browser, or a native one. */
  engineSource: GameSettings['engineSource'];
  /** The browser backend the engine reported (`webgpu`, `wasm`, `cpu`), or null before it started. */
  backend: string | null | undefined;
}

/** The think time Automatic stands for on this engine. */
export function automaticAiThinkTimeMs(engine: AiEngineContext): number {
  if (engine.engineSource === 'local') return AUTOMATIC_THINK_TIME_MS.fast;
  return engine.backend === 'webgpu' ? AUTOMATIC_THINK_TIME_MS.fast : AUTOMATIC_THINK_TIME_MS.slow;
}

/** The stored think time as milliseconds, with 0 (or anything unusable) meaning Automatic. */
export function resolveAiThinkTimeMs(
  settings: Pick<GameSettings, 'aiThinkTimeMs'>,
  engine: AiEngineContext
): number {
  const stored = settings.aiThinkTimeMs;
  if (typeof stored !== 'number' || !Number.isFinite(stored) || stored <= 0) return automaticAiThinkTimeMs(engine);
  return Math.max(100, Math.min(Math.floor(stored), MAX_THINK_TIME_MS, ENGINE_MAX_TIME_MS));
}

export interface AiMoveBudget {
  /** Visits asked for; 1 is the root's evaluation alone. */
  visits: number;
  maxTimeMs: number;
  /** True when the strategy reads only the policy and the budget is one evaluation. */
  policyOnly: boolean;
}

/**
 * A policy bot asks for a single visit, which both engines answer with the
 * root's evaluation alone. The time cap only guards a stalled engine.
 */
const POLICY_ONLY_VISITS = 1;
const POLICY_ONLY_MAX_TIME_MS = 2000;

export function aiMoveBudget(
  settings: Pick<GameSettings, 'aiStrategy' | 'aiThinkTimeMs' | 'katagoVisits'>,
  engine: AiEngineContext
): AiMoveBudget {
  if (isPolicyOnlyAiStrategy(settings.aiStrategy)) {
    return { visits: POLICY_ONLY_VISITS, maxTimeMs: POLICY_ONLY_MAX_TIME_MS, policyOnly: true };
  }
  return {
    visits: clampAnalysisVisits(settings.katagoVisits),
    maxTimeMs: resolveAiThinkTimeMs(settings, engine),
    policyOnly: false,
  };
}

/** "1.5 s", "10 s": a think time as Settings prints it. */
export function formatThinkTime(ms: number): string {
  const seconds = ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s`;
}

/**
 * Optional per-side game budget. Charge only moves on the active line, so
 * exploring a variation and returning does not consume the original line's
 * allowance. The user's practice timer does not run on the computer's turn.
 */
export function allocateAiTime(args: {
  node: import('../types').GameNode;
  budgetMs: number;
  gameSeconds?: number;
}): number {
  const { node, budgetMs, gameSeconds } = args;
  if (!gameSeconds || !Number.isFinite(gameSeconds) || gameSeconds <= 0) return budgetMs;
  let remainingMs = gameSeconds * 1000;
  for (let n: typeof node | null = node; n; n = n.parent) {
    if (n.move?.player === node.gameState.currentPlayer) remainingMs -= n.aiTimeUsedMs ?? 0;
  }
  const size = node.gameState.board.length;
  const turnsLeft = Math.max(5, (size * size * 0.7 - node.gameState.moveHistory.length) / 2);
  const candidates = node.analysis?.moves ?? [];
  const obvious = candidates.length > 1 && (candidates[0]?.prior ?? 0) > 0.9 && (candidates[1]?.pointsLost ?? 0) > 3;
  const share = (remainingMs - 150) / turnsLeft;
  return Math.max(25, Math.min(budgetMs, Math.floor(share * (obvious ? 0.4 : 1))));
}
