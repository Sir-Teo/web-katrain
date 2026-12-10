// @vitest-environment happy-dom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { getSaveStatusDisplay } from '../src/utils/saveStatusDisplay';
import { findBoardSurface, preloadLayout, renderLayout, settle, type LayoutHarness } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };

// What the recovery write reports, chosen per test; every call is recorded.
const autoSave = vi.hoisted(() => ({ result: 'saved' as string, writes: [] as string[] }));
vi.mock('../src/utils/autoSave', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/utils/autoSave')>()),
  writeAutoSavedGame: (sgf: string) => {
    autoSave.writes.push(sgf);
    return autoSave.result;
  },
}));

describe('getSaveStatusDisplay', () => {
  it('hides save state when the current game is clean', () => {
    expect(getSaveStatusDisplay(false, { state: 'saved', savedAt: 123 })).toBeNull();
  });

  it('explains that recovery saved games are still unsaved permanently', () => {
    const display = getSaveStatusDisplay(true, { state: 'saved', savedAt: Date.UTC(2026, 0, 1, 12, 30) });

    expect(display?.state).toBe('saved');
    expect(display?.label).toBe('Recovery saved');
    expect(display?.title).toContain('still unsaved until you save to Library or download SGF');
    expect(display?.tone).toBe('success');
  });

  it('uses assertive alerts for failed or oversized recovery saves', () => {
    expect(getSaveStatusDisplay(true, { state: 'failed' })).toMatchObject({
      label: 'Recovery failed',
      role: 'alert',
      ariaLive: 'assertive',
      tone: 'danger',
    });
    expect(getSaveStatusDisplay(true, { state: 'too-large' })).toMatchObject({
      compactLabel: 'Too large',
      role: 'alert',
      ariaLive: 'assertive',
      tone: 'warning',
    });
  });
});

/**
 * The badge these strings feed is rendered in one place: the mobile bottom dock.
 * A desktop window has no save-status indicator at all, so on that half of the
 * app the badge is not a channel -- and "recovery failed" was reaching nobody
 * there. Measured in a browser with `setItem` refusing the recovery key: no
 * toast, no alert, nothing, while the copy silently stopped being written.
 *
 * The too-large case was always toasted alongside its badge. This holds the
 * outright failure to the same rule, since both mean the same thing to the
 * person: the work in front of them is not coming back.
 */
describe('an autosave outcome that means the work is unprotected reaches every viewport', () => {
  // The desktop dashboard has no mobile dock, so a toast is all it shows.
  beforeAll(async () => {
    (window as unknown as HappyWindow).happyDOM.setViewport({ width: 1280, height: 800 });
    // A move would otherwise toast that there is no audio here, and only one
    // toast shows at a time.
    useGameStore.getState().updateSettings({ soundEnabled: false });
    await preloadLayout();
  }, 60_000);

  afterEach(() => {
    cleanup();
    act(() => {
      useGameStore.getState().resetGame();
    });
  });

  const playAndWaitForTheWrite = async (app: LayoutHarness) => {
    await findBoardSurface(app.container);
    // Launch first: it may reopen the last test's game from Recent, clean.
    await settle(10);
    autoSave.writes.length = 0;
    const { board, currentNode, treeVersion } = useGameStore.getState();
    // A new move: an empty point that is not already a next move here.
    const taken = new Set(currentNode.children.map((child) => `${child.move?.x},${child.move?.y}`));
    const points = board.flatMap((row, y) => row.map((stone, x) => ({ x, y, stone })));
    const { x, y } = points.find((point) => point.stone === null && !taken.has(`${point.x},${point.y}`))!;
    act(() => {
      useGameStore.getState().playMove(x, y);
    });
    expect(useGameStore.getState().treeVersion).toBeGreaterThan(treeVersion);
    await waitFor(() => expect(autoSave.writes.length).toBeGreaterThan(0), { timeout: 3_000 });
    await settle();
  };

  it('toasts when the recovery copy is skipped for size', async () => {
    autoSave.result = 'too-large';
    const app = await renderLayout();
    await playAndWaitForTheWrite(app);
    expect(app.toasts()).toContainEqual({
      type: 'info',
      message: expect.stringContaining('Game is too large for recovery auto-save') as string,
    });
  }, 30_000);

  it('toasts when the recovery copy fails outright', async () => {
    // Storage full, or blocked.
    autoSave.result = 'failed';
    const app = await renderLayout();
    await playAndWaitForTheWrite(app);
    expect(app.toasts()).toContainEqual({
      type: 'error',
      message: expect.stringContaining('Recovery auto-save failed') as string,
    });
  }, 30_000);
});
