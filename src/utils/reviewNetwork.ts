import { modelTierFor, type ModelTierId } from '../engine/katago/modelTiers';
import type { GameNode, GameSettings } from '../types';
import { getEngineModelLabel } from './engineLabel';
import { isImportedAnalysis } from './importedAnalysis';
import { readLocalStorage, writeLocalStorage } from './storage';

/**
 * Which network a review runs on, and when "Review game" offers the Strong one.
 *
 * The small networks misjudge single moves too often to be more than a rough
 * preview of a review (docs/engine.md, "Which network reviews"), so the first
 * review on one of them asks whether to download Strong. The answer is kept:
 * the summary still offers the download, but nothing asks twice.
 */

const CHOICE_KEY = 'web-katrain:review-network:v1';

type EngineChoice = Pick<GameSettings, 'engineSource' | 'katagoModelUrl'>;

/** The named network in use, or null for a custom one and for Local KataGo. */
export const reviewTier = (settings: EngineChoice, modelName?: string | null): ModelTierId | null =>
  settings.engineSource === 'local' ? null : (modelTierFor(settings.katagoModelUrl, modelName)?.id ?? null);

export const isRoughReviewTier = (tier: ModelTierId | null): boolean => tier === 'quick' || tier === 'balanced';

/**
 * Whether this device can hold the Strong network, which takes around 750 MB
 * while it loads. Chrome reports memory, up to a cap; other browsers do not,
 * and there only a device with a mouse is taken to have enough: phones close
 * a tab that asks for this much.
 */
export function canHoldStrongNetwork(device: { deviceMemoryGB?: number; touchOnly: boolean } = thisDevice()): boolean {
  const { deviceMemoryGB, touchOnly } = device;
  if (deviceMemoryGB === undefined) return !touchOnly;
  return deviceMemoryGB >= (touchOnly ? 8 : 4);
}

function thisDevice(): { deviceMemoryGB?: number; touchOnly: boolean } {
  const reported = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: unknown }).deviceMemory;
  return {
    deviceMemoryGB: typeof reported === 'number' && reported > 0 ? reported : undefined,
    touchOnly: typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches,
  };
}

/** Whether a stronger network could be offered here at all; the site may still not serve one. */
export const canOfferStrongReview = (settings: EngineChoice, modelName?: string | null): boolean =>
  isRoughReviewTier(reviewTier(settings, modelName)) && canHoldStrongNetwork();

export const hasDeclinedStrongReview = (): boolean => readLocalStorage(CHOICE_KEY) === 'declined';

export const declineStrongReview = (): void => {
  writeLocalStorage(CHOICE_KEY, 'declined');
};

export type ReviewSource =
  | { kind: 'tier'; tier: ModelTierId; rough: boolean }
  | { kind: 'model'; name: string }
  | { kind: 'file' };

/** What to name behind a line's figures; null when nothing certain can be said. */
export function reviewSourceOf(
  lineNodes: readonly GameNode[],
  settings: EngineChoice,
  modelName?: string | null
): ReviewSource | null {
  const analyzed = lineNodes.filter((node) => node.analysis);
  if (analyzed.length === 0) return null;
  if (analyzed.filter((node) => isImportedAnalysis(node.analysis)).length * 2 > analyzed.length) return { kind: 'file' };
  const tier = reviewTier(settings, modelName);
  if (tier) return { kind: 'tier', tier, rough: isRoughReviewTier(tier) };
  const name = getEngineModelLabel(modelName, settings.engineSource === 'local' ? null : settings.katagoModelUrl);
  return name ? { kind: 'model', name } : null;
}
