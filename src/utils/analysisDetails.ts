import type { AnalysisResult } from '../types';

/** Additional engine diagnostics that travel with the position, independent of display settings. */
export function analysisDetails(a: Partial<AnalysisResult>) {
  return {
    engineWarning: a.engineWarning,
    rawWinRate: a.rawWinRate,
    rawScoreLead: a.rawScoreLead,
    rawScoreSelfplay: a.rawScoreSelfplay,
    rawScoreSelfplayStdev: a.rawScoreSelfplayStdev,
    rawNoResultProb: a.rawNoResultProb,
    rawStWrError: a.rawStWrError,
    rawStScoreError: a.rawStScoreError,
    rawVarTimeLeft: a.rawVarTimeLeft,
    rootWeight: a.rootWeight,
    rootUtility: a.rootUtility,
    thisHash: a.thisHash,
    symHash: a.symHash,
    humanWinRate: a.humanWinRate,
    humanScoreMean: a.humanScoreMean,
    humanScoreStdev: a.humanScoreStdev,
    humanStWrError: a.humanStWrError,
    humanStScoreError: a.humanStScoreError,
  };
}
