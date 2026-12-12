/**
 * Game-analysis results kept between sessions (utils/analysisPersistence):
 * written in batches as a review runs, read back when a line is reviewed
 * again, and dropped with the analysis cache.
 */
import { getKataGoEngineClient } from '../../../engine/katago/client';
import type { GameNode } from '../../../types';
import {
  fromPersistedEvaluation,
  loadPersistedEvaluations,
  persistEvaluations,
  persistedEvaluationKey,
  persistedEvaluationModelId,
  toPersistedEvaluation,
  type PersistedEvaluation,
} from '../../../utils/analysisPersistence';
import { isReportReadyAnalysis } from '../../../utils/analysisCoverage';
import { nodeAnalysisPositionKey } from '../../gameTree';
import type { GameStore, GameStoreGet } from '../types';

/** The network a stored evaluation was made with: the engine and its model setting. */
const persistedModelId = (s: Pick<GameStore, 'settings'>): string => persistedEvaluationModelId(s.settings);

const persistedKeyForNode = (s: Pick<GameStore, 'settings'>, node: GameNode): string =>
  persistedEvaluationKey(persistedModelId(s), nodeAnalysisPositionKey(node, s.settings.gameRules));

let pendingEvaluations: PersistedEvaluation[] = [];

let pendingEvaluationTimer: ReturnType<typeof setTimeout> | null = null;

/** Writes what game analysis found since the last write (utils/analysisPersistence). */
export const flushPersistedEvaluations = (): Promise<boolean> => {
  if (pendingEvaluationTimer !== null) clearTimeout(pendingEvaluationTimer);
  pendingEvaluationTimer = null;
  const batch = pendingEvaluations;
  pendingEvaluations = [];
  return persistEvaluations(batch);
};

/** Forgets what is waiting to be written, for a cache clear that is deleting the rest. */
export const discardPendingEvaluations = (): void => {
  pendingEvaluations = [];
};

/**
 * Keeps a game-analysis result for the next session, in batches: a write
 * per position would cost a transaction each, a few hundred per review.
 */
export const queuePersistedEvaluation = (s: Pick<GameStore, 'settings'>, node: GameNode, visitsRequested: number): void => {
  if (!node.analysis) return;
  const record = toPersistedEvaluation({ key: persistedKeyForNode(s, node), analysis: node.analysis, visitsRequested });
  if (!record) return;
  pendingEvaluations.push(record);
  if (pendingEvaluations.length >= 32) {
    void flushPersistedEvaluations();
    return;
  }
  if (pendingEvaluationTimer === null) pendingEvaluationTimer = setTimeout(() => void flushPersistedEvaluations(), 2000);
};

/**
 * Puts back what an earlier session's game analysis found for `nodes`, where
 * it is deeper than what they hold now. Returns how many positions it filled.
 */
export const restorePersistedEvaluations = async (get: GameStoreGet, nodes: readonly GameNode[]): Promise<number> => {
  const s = get();
  const wanted = nodes.filter((node) => !isReportReadyAnalysis(node.analysis));
  if (wanted.length === 0) return 0;
  // The bridge identifies the running model and config with a session ID.
  if (s.settings.engineSource === 'local') {
    try {
      await getKataGoEngineClient().init(s.settings.katagoModelUrl, s.settings.katagoBackend);
    } catch {
      return 0;
    }
  }
  const keys = wanted.map((node) => persistedKeyForNode(s, node));
  const records = await loadPersistedEvaluations(keys);
  let restored = 0;
  wanted.forEach((node, index) => {
    const record = records.get(keys[index]!);
    // A position the user edited, or analysed meanwhile, keeps what it has.
    if (!record || isReportReadyAnalysis(node.analysis)) return;
    if (persistedKeyForNode(get(), node) !== record.key) return;
    node.analysis = fromPersistedEvaluation(record);
    node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, record.visitsRequested);
    restored++;
  });
  return restored;
};
