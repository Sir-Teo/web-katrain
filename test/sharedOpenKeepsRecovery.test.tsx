// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

const LAST_SESSION = '(;GM[1]FF[4]SZ[19]PB[Mine]PW[Unsaved];B[dd];W[pp];B[dp])';
const SHARED = '(;GM[1]FF[4]SZ[9]PB[Shared Black]PW[Shared White];B[cc];W[gg])';

describe('opening a share link or launched file at startup', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.location.hash = '';
  });

  it('keeps last session’s unsaved game before the load replaces it', async () => {
    // Skipping the recovery prompt used to drop the snapshot too: a share
    // link overwrote it, shared text and launched files cleared it.
    vi.resetModules();
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    vi.stubGlobal('localStorage', mapStorage());
    vi.stubGlobal('sessionStorage', mapStorage());
    const autoSave = await import('../src/utils/autoSave');
    const { buildShareUrl } = await import('../src/utils/shareLink');
    // Last session's tab left this, unsaved, and is gone.
    autoSave.writeAutoSavedGame(LAST_SESSION);
    window.location.hash = new URL(buildShareUrl(SHARED, { origin: 'https://example.test', pathname: '/', search: '' })).hash;

    const { Layout } = await import('../src/components/Layout');
    const { useGameStore } = await import('../src/store/gameStore');
    const { loadLibrary } = await import('../src/utils/library');
    useGameStore.getState().updateSettings({ soundEnabled: false });
    await act(async () => {
      render(<Layout />);
    });

    // The shared game is opened, without asking about the old one...
    await waitFor(() => expect(useGameStore.getState().rootNode.properties?.PB).toEqual(['Shared Black']));
    expect(screen.queryByRole('dialog', { name: 'Restore Auto-Saved Game' })).toBeNull();
    // ...which is in the Library, as it was.
    await waitFor(async () => {
      const kept = (await loadLibrary()).filter((item) => item.name === 'Recovered unsaved game');
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({ type: 'file', sgf: LAST_SESSION });
    });
  }, 30_000);
});
