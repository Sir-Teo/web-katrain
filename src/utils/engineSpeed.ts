import { MODEL_TIERS, modelTierFor, type ModelTierId } from '../engine/katago/modelTiers';
import { readLocalStorage, writeLocalStorage } from './storage';

/**
 * How fast this device runs the engine, as the search measured it.
 *
 * The model picker recommends the strongest network the device runs
 * comfortably, and the only honest way to know that is to have run one. Every
 * finished analysis reports the network's best measured evaluations a second;
 * this keeps the latest per backend, scaled to 19x19 so a 9x9 review and a
 * 19x19 one are comparable -- an evaluation's work is proportional to the
 * board's area.
 *
 * Only the named tiers are recorded. A custom network's speed says nothing
 * about the tiers without knowing its architecture.
 */

export const ENGINE_SPEED_STORAGE_KEY = 'web-katrain:engine-speed:v1';

const FULL_BOARD_AREA = 361;

export interface EngineSpeedSample {
  readonly tier: ModelTierId;
  /** Network evaluations a second on a 19x19 board. */
  readonly visitsPerSecond: number;
  readonly measuredAt: number;
}

type EngineSpeedRecord = Partial<Record<string, EngineSpeedSample>>;

function readRecord(): EngineSpeedRecord {
  const raw = readLocalStorage(ENGINE_SPEED_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const record: EngineSpeedRecord = {};
    for (const [backend, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const { tier, visitsPerSecond, measuredAt } = value as Record<string, unknown>;
      if (!MODEL_TIERS.some((known) => known.id === tier)) continue;
      if (typeof visitsPerSecond !== 'number' || !(visitsPerSecond > 0) || !Number.isFinite(visitsPerSecond)) continue;
      if (typeof measuredAt !== 'number' || !Number.isFinite(measuredAt)) continue;
      record[backend] = { tier: tier as ModelTierId, visitsPerSecond, measuredAt };
    }
    return record;
  } catch {
    return {};
  }
}

export function recordEngineSpeed(sample: {
  modelName?: string | null;
  backend?: string | null;
  evalsPerSecond?: number;
  boardArea?: number;
  now?: number;
}): void {
  const tier = modelTierFor(null, sample.modelName);
  const { backend, evalsPerSecond, boardArea } = sample;
  if (!tier || !backend || !(evalsPerSecond! > 0) || !(boardArea! > 0)) return;
  const visitsPerSecond = (evalsPerSecond! * boardArea!) / FULL_BOARD_AREA;
  if (!Number.isFinite(visitsPerSecond)) return;
  const record = readRecord();
  record[backend] = { tier: tier.id, visitsPerSecond, measuredAt: sample.now ?? Date.now() };
  writeLocalStorage(ENGINE_SPEED_STORAGE_KEY, JSON.stringify(record));
}

/**
 * The measurement for `backend`, or the most recent one on any backend when
 * that backend has none: some measurement beats a blind guess, and the picker
 * says which backend it came from.
 */
export function readEngineSpeed(backend?: string | null): (EngineSpeedSample & { backend: string }) | null {
  const record = readRecord();
  if (backend && record[backend]) return { ...record[backend]!, backend };
  let latest: (EngineSpeedSample & { backend: string }) | null = null;
  for (const [name, sample] of Object.entries(record)) {
    if (sample && (!latest || sample.measuredAt > latest.measuredAt)) latest = { ...sample, backend: name };
  }
  return latest;
}
