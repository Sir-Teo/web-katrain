// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const download = vi.hoisted(() => ({
  fetchModelTierManifest: vi.fn(),
  downloadModelTier: vi.fn(),
  isModelTierCached: vi.fn(async () => false),
}));
vi.mock('../src/utils/modelTierDownload', async (original) => ({
  ...(await original<typeof import('../src/utils/modelTierDownload')>()),
  ...download,
  requestPersistentStorage: vi.fn(async () => true),
}));

import { MODEL_TIERS, modelTierPath, modelTierById } from '../src/engine/katago/modelTiers';
import { useGameStore } from '../src/store/gameStore';
import {
  askForStrongReview,
  cancelStrongDownload,
  downloadStrongAndReview,
  requestGuidedReview,
  reviewWithCurrentNetwork,
  useReviewNetwork,
} from '../src/store/reviewNetworkStore';
import { ModelDownloadError } from '../src/utils/modelTierDownload';
import { canHoldStrongNetwork, reviewSourceOf, reviewTier } from '../src/utils/reviewNetwork';
import { markImportedAnalysis } from '../src/utils/importedAnalysis';
import { parseSgf } from '../src/utils/sgf';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const sha = 'a'.repeat(64);
const entry = { id: 'strong' as const, path: modelTierPath(modelTierById('strong'), sha), bytes: 49_000_000, sha256: sha, rawBytes: 50_000_000, rawSha256: sha };
const GAME = '(;GM[1]FF[4]SZ[19]KM[6.5];B[dd];W[pp];B[pc];W[cp])';
const initial = useGameStore.getState();
const startGuidedReview = vi.fn();

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  download.fetchModelTierManifest.mockResolvedValue({ version: 1, tiers: [entry] });
  download.downloadModelTier.mockResolvedValue(undefined);
  useReviewNetwork.setState({ phase: 'idle', entry: null, cached: false, loaded: 0, rootId: null });
  useGameStore.setState({ ...initial, startGuidedReview, settings: { ...initial.settings, engineSource: 'embedded' } }, true);
  useGameStore.getState().loadGame(parseSgf(GAME));
});
afterEach(() => vi.unstubAllGlobals());

describe('the network question before the first review', () => {
  it('asks on the bundled network, and reviews with Strong once it is here', async () => {
    await requestGuidedReview();
    expect(useReviewNetwork.getState().phase).toBe('asking');
    expect(startGuidedReview).not.toHaveBeenCalled();

    await downloadStrongAndReview();
    expect(reviewTier(useGameStore.getState().settings)).toBe('strong');
    expect(startGuidedReview).toHaveBeenCalledTimes(1);

    // On Strong there is nothing left to ask.
    await requestGuidedReview();
    expect(startGuidedReview).toHaveBeenCalledTimes(2);
  });

  it('remembers a preview, yet lets the summary ask again', async () => {
    await requestGuidedReview();
    reviewWithCurrentNetwork();
    expect(startGuidedReview).toHaveBeenCalledTimes(1);
    await requestGuidedReview();
    expect(startGuidedReview).toHaveBeenCalledTimes(2);
    expect(download.fetchModelTierManifest).toHaveBeenCalledTimes(1);
    askForStrongReview();
    expect(useReviewNetwork.getState().phase).toBe('asking');
  });

  it('starts at once where no Strong network is served', async () => {
    download.fetchModelTierManifest.mockResolvedValue(null);
    await requestGuidedReview();
    expect(useReviewNetwork.getState().phase).toBe('idle');
    expect(startGuidedReview).toHaveBeenCalledTimes(1);
  });

  it('does not ask on Local KataGo or a device short of memory', async () => {
    vi.stubGlobal('navigator', { ...navigator, deviceMemory: 2 });
    await requestGuidedReview();
    vi.unstubAllGlobals();
    useGameStore.setState((s) => ({ settings: { ...s.settings, engineSource: 'local' } }));
    await requestGuidedReview();
    expect(startGuidedReview).toHaveBeenCalledTimes(2);
    expect(download.fetchModelTierManifest).not.toHaveBeenCalled();
  });

  it('goes back to the question when the download is canceled, and says when it fails', async () => {
    await requestGuidedReview();
    download.downloadModelTier.mockImplementationOnce((_entry, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new ModelDownloadError('aborted', 'x')));
    }));
    const running = downloadStrongAndReview();
    expect(useReviewNetwork.getState().phase).toBe('downloading');
    cancelStrongDownload();
    await running;
    expect(useReviewNetwork.getState().phase).toBe('asking');

    download.downloadModelTier.mockRejectedValueOnce(new ModelDownloadError('network', 'x'));
    await downloadStrongAndReview();
    expect(useReviewNetwork.getState().phase).toBe('failed');
    expect(reviewTier(useGameStore.getState().settings)).toBe('quick');
    expect(startGuidedReview).not.toHaveBeenCalled();
  });

  it('does not review another game that was opened during the download', async () => {
    await requestGuidedReview();
    download.downloadModelTier.mockImplementationOnce(async () => { useGameStore.getState().loadGame(parseSgf(GAME)); });
    await downloadStrongAndReview();
    expect(reviewTier(useGameStore.getState().settings)).toBe('strong');
    expect(startGuidedReview).not.toHaveBeenCalled();
  });
});

describe('who can run Strong, and what a summary names', () => {
  it('wants a reported 8 GB from a phone, and trusts a silent desktop', () => {
    expect(canHoldStrongNetwork({ touchOnly: true })).toBe(false);
    expect(canHoldStrongNetwork({ touchOnly: true, deviceMemoryGB: 4 })).toBe(false);
    expect(canHoldStrongNetwork({ touchOnly: true, deviceMemoryGB: 8 })).toBe(true);
    expect(canHoldStrongNetwork({ touchOnly: false })).toBe(true);
    expect(canHoldStrongNetwork({ touchOnly: false, deviceMemoryGB: 2 })).toBe(false);
  });

  it('names the network, calls a small one rough, and does not claim a file’s figures', () => {
    const { nodes } = reviewedTwelveMoveGame();
    const settings = { engineSource: 'embedded' as const, katagoModelUrl: '/models/katago-small.bin.gz' };
    expect(reviewSourceOf([], settings)).toBeNull();
    expect(reviewSourceOf(nodes, settings)).toEqual({ kind: 'tier', tier: 'quick', rough: true });
    expect(reviewSourceOf(nodes, settings, MODEL_TIERS[2]!.modelName)).toMatchObject({ tier: 'quick' });
    expect(reviewSourceOf(nodes, { ...settings, katagoModelUrl: `/${entry.path}` })).toEqual({ kind: 'tier', tier: 'strong', rough: false });
    expect(reviewSourceOf(nodes, { engineSource: 'local', katagoModelUrl: 'x' }, 'my-net')).toEqual({ kind: 'model', name: 'my-net' });
    expect(reviewSourceOf(nodes, { engineSource: 'local', katagoModelUrl: 'x' })).toBeNull();
    nodes.forEach((node) => markImportedAnalysis(node.analysis!));
    expect(reviewSourceOf(nodes, settings)).toEqual({ kind: 'file' });
  });
});
