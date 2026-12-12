/**
 * What every engine request the store makes goes through: its priority in
 * the analysis queue, the key its cached answer is stored under, and how a
 * cancelled one is told apart from a failure.
 */
import { getKataGoEngineSource, nativeSession } from '../../../engine/katago/engineSource';
import { isKataGoCanceledError } from '../../../engine/katago/client';
import { isAnalysisQueueCanceledError, isAnalysisQueueStaleError } from '../../../utils/analysisQueue';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const ANALYSIS_QUEUE_PRIORITY = {
  // Above live analysis, deliberately: the player has committed to a move and
  // is waiting on the verdict, while live analysis is pondering a position they
  // are not being asked about. Preempting it costs that search a restart; it
  // resumes as soon as the check is done (see `enqueue`'s preempt rule).
  guessCheck: 110,
  // Above live analysis too, as in KaTrain: the AI owes the player a move. Below
  // it, every live request cancelled the AI's search, and continuous analysis
  // asks again 50 ms after each search ends, so a searching bot never moved
  // while analysis was on. Live analysis waits, then resumes on the new position.
  aiMove: 105,
  interactive: 100,
  // Asked for explicitly, so it should feel responsive -- but not at the cost
  // of stalling a move the AI owes the user in a live game.
  tenuki: 60,
  selfplay: 55,
  fullGame: 20,
  fastGame: 15,
  quickGame: 10,
} as const;

export const isAnalysisCanceled = (err: unknown): boolean =>
  isKataGoCanceledError(err) || isAnalysisQueueCanceledError(err) || isAnalysisQueueStaleError(err);

export const analysisCacheKey = (...parts: unknown[]): string => {
  const source = getKataGoEngineSource();
  if (source.kind === 'embedded') return JSON.stringify(['embedded', source.options, ...parts]);
  return JSON.stringify(source.kind === 'local' ? [nativeSession(source.url), ...parts] : parts);
};
