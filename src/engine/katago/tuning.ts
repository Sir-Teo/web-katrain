/** Numeric controls with the same spelling and bounds as the analysis engine.
 * Accept only listed keys when reading settings imported from another device. */
export const tuningRanges = {
  rootNumSymmetriesToSample: [1, 8, 1],
  rootFpuReductionMax: [0, 2, 0.05],
  humanSLRootExploreProbWeightless: [0, 1, 0.05],
  humanSLRootExploreProbWeightful: [0, 1, 0.05],
  humanSLChosenMoveProp: [0, 1, 0.05],
  aiGameTimeSeconds: [0, 86400, 1],
  cpuctExploration: [0, 10, 0.05],
  avoidRepeatedPatternUtility: [-3, 3, 0.01],
  humanSLPlaExploreProbWeightless: [0, 1, 0.05],
  humanSLPlaExploreProbWeightful: [0, 1, 0.05],
  humanSLOppExploreProbWeightless: [0, 1, 0.05],
  humanSLOppExploreProbWeightful: [0, 1, 0.05],
  visitCapContempt: [2, 50000, 1],
} as const;
export type TuningKey = keyof typeof tuningRanges;
export type SearchTuning = Partial<Record<TuningKey, number>>;
export type SearchFocus = { moves: Array<{ x: number; y: number; weight?: number }>; probability: number };
export const tuningKeys = Object.keys(tuningRanges) as TuningKey[];
export function normalizeTuning(input: unknown): SearchTuning {
  const out: SearchTuning = {};
  if (input && typeof input === 'object') {
    for (const key of tuningKeys) {
      const [low, high, step] = tuningRanges[key];
      const value = (input as SearchTuning)[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high) {
        out[key] = step === 1 ? Math.floor(value) : value;
      }
    }
    for (const who of ['Root', 'Pla', 'Opp'] as const) {
      const key = `humanSL${who}ExploreProbWeightless` as const;
      const sum = (out[key] ?? 0) + (out[`humanSL${who}ExploreProbWeightful`] ?? 0);
      if (sum > 1) out[key] = 1 - out[`humanSL${who}ExploreProbWeightful`]!;
    }
  }
  return out;
}
