import { createWithEqualityFn as create } from 'zustand/traditional';
import type { ModelTierManifestEntry } from '../engine/katago/modelTiers';
import {
  ModelDownloadError,
  downloadModelTier,
  fetchModelTierManifest,
  isModelTierCached,
  modelTierUrl,
  requestPersistentStorage,
} from '../utils/modelTierDownload';
import { canOfferStrongReview, declineStrongReview, hasDeclinedStrongReview } from '../utils/reviewNetwork';
import { useGameStore } from './gameStore';
import { gameReviewHasWork } from './slices/shared/gameReview';

/**
 * "Review game" as every surface starts it, with the question that comes
 * before the first one on a small network: download Strong, or have a rough
 * preview now. Where the site serves no Strong network, the device is short of
 * memory, or the question was answered, the review simply starts.
 */

export type ReviewNetworkPhase = 'idle' | 'checking' | 'asking' | 'downloading' | 'failed';

interface ReviewNetworkState {
  phase: ReviewNetworkPhase;
  /** The Strong network this site serves; null until looked up, or when it serves none. */
  entry: ModelTierManifestEntry | null;
  cached: boolean;
  loaded: number;
  /** The game the question is about: another one is not reviewed by surprise. */
  rootId: string | null;
}

export const useReviewNetwork = create<ReviewNetworkState>(() => ({
  phase: 'idle',
  entry: null,
  cached: false,
  loaded: 0,
  rootId: null,
}));

/** A review must not wait on a slow network to ask about a download. */
const LOOKUP_WITHIN_MS = 2500;

let abort: AbortController | null = null;

const start = () => useGameStore.getState().startGuidedReview();
const offerable = () => {
  const { settings, engineModelName } = useGameStore.getState();
  return canOfferStrongReview(settings, engineModelName);
};

/** Finds the Strong network on this site, once per page. */
export async function lookUpStrongNetwork(): Promise<ModelTierManifestEntry | null> {
  const known = useReviewNetwork.getState().entry;
  if (known) return known;
  const entry = (await fetchModelTierManifest())?.tiers.find((tier) => tier.id === 'strong') ?? null;
  if (entry) useReviewNetwork.setState({ entry, cached: await isModelTierCached(entry) });
  return entry;
}

export async function requestGuidedReview(): Promise<void> {
  const { phase } = useReviewNetwork.getState();
  if (phase === 'checking' || phase === 'downloading') return;
  const game = useGameStore.getState();
  if (hasDeclinedStrongReview() || !offerable() || !gameReviewHasWork(game)) {
    useReviewNetwork.setState({ phase: 'idle' });
    start();
    return;
  }
  const rootId = game.rootNode.id;
  useReviewNetwork.setState({ phase: 'checking', rootId });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const entry = await Promise.race([
    lookUpStrongNetwork(),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LOOKUP_WITHIN_MS); }),
  ]);
  clearTimeout(timer);
  if (useReviewNetwork.getState().phase !== 'checking') return;
  if (useGameStore.getState().rootNode.id !== rootId) {
    useReviewNetwork.setState({ phase: 'idle' });
    return;
  }
  if (!entry) {
    useReviewNetwork.setState({ phase: 'idle' });
    start();
    return;
  }
  askForStrongReview();
}

/** Opens the question, also after it was once declined (the summary's button). */
export function askForStrongReview(): void {
  if (!useReviewNetwork.getState().entry) return;
  const game = useGameStore.getState();
  if (game.guidedReview) game.stopGuidedReview();
  game.dismissReviewOffer();
  useReviewNetwork.setState({ phase: 'asking', loaded: 0, rootId: game.rootNode.id });
}

export async function downloadStrongAndReview(): Promise<void> {
  const { entry, phase, rootId } = useReviewNetwork.getState();
  if (!entry || phase === 'downloading') return;
  const controller = new AbortController();
  abort = controller;
  useReviewNetwork.setState({ phase: 'downloading', loaded: 0 });
  void requestPersistentStorage();
  let shownAt = 0;
  try {
    await downloadModelTier(entry, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        const now = performance.now();
        if (now - shownAt < 100 && loaded < total) return;
        shownAt = now;
        // The served file may arrive decompressed; the card counts in the size it announced.
        useReviewNetwork.setState({ loaded: Math.round((loaded / total) * entry.bytes) });
      },
    });
    if (abort !== controller) return;
    useReviewNetwork.setState({ phase: 'idle', cached: true });
    // Also clears what the smaller network said about the game.
    useGameStore.getState().updateSettings({ katagoModelUrl: modelTierUrl(entry) });
    if (useGameStore.getState().rootNode.id === rootId) start();
  } catch (error) {
    if (abort !== controller) return;
    const aborted = error instanceof ModelDownloadError && error.kind === 'aborted';
    useReviewNetwork.setState({ phase: aborted ? 'asking' : 'failed', loaded: 0 });
  } finally {
    if (abort === controller) abort = null;
  }
}

export const cancelStrongDownload = (): void => abort?.abort();

export function reviewWithCurrentNetwork(): void {
  declineStrongReview();
  useReviewNetwork.setState({ phase: 'idle' });
  start();
}

/** Closes the question without an answer; the next "Review game" asks again. */
export function closeReviewNetworkQuestion(): void {
  const controller = abort;
  abort = null;
  controller?.abort();
  useReviewNetwork.setState({ phase: 'idle' });
}
