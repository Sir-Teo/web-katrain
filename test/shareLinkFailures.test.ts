// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDialog } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { loadSgfOrOgs } from '../src/utils/ogs';
import { generateSgfFromTree, parseSgf } from '../src/utils/sgf';
import {
  MAX_SHARE_FRAGMENT_LENGTH,
  buildShareUrl,
  decodeSgfFromFragment,
  decodeSgfFromShareUrl,
  hasSgfFragment,
} from '../src/utils/shareLink';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';
import { preloadLayout, renderLayout, settle, type LayoutHarness } from './helpers/renderLayout';

const SGF = '(;GM[1]FF[4]SZ[9]PB[Shared Black]C[héllo 🌟];B[cc];W[gg])';
const url = buildShareUrl(SGF, { origin: 'https://example.test', pathname: '/web-katrain/', search: '' });

const UNREADABLE = 'Could not open this share link: it is incomplete, damaged or too large. Ask for the SGF file instead.';

/** What the app copies, in order. */
const clipboard = { writes: [] as string[] };

beforeAll(preloadLayout, 60_000);
beforeEach(() => {
  clipboard.writes = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => { clipboard.writes.push(text); } },
  });
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
  act(() => {
    useGameStore.getState().resetGame();
    // An error toast waits to be read, and the store keeps it across tests.
    for (let i = 0; i < 10 && useGameStore.getState().notification; i += 1) useGameStore.getState().clearNotification();
  });
  localStorage.clear();
});

/** The app, launched and settled, with sound off so a move does not toast. */
const launch = async (): Promise<LayoutHarness> => {
  useGameStore.getState().updateSettings({ soundEnabled: false });
  const app = await renderLayout();
  await settle(10);
  return app;
};

const dismissToasts = (app: LayoutHarness) => {
  for (const toast of app.container.ownerDocument.querySelectorAll<HTMLElement>('[data-notification="true"] button[aria-label^="Dismiss"]')) {
    fireEvent.click(toast);
  }
};

describe('share links that cannot be read', () => {
  it('are still recognised as share links, so the app can say so', () => {
    const truncated = new URL(url).hash.slice(0, 20);
    expect(decodeSgfFromFragment(truncated)).toBeNull();
    expect(hasSgfFragment(truncated)).toBe(true);
    expect(hasSgfFragment('#other=1')).toBe(false);
    expect(hasSgfFragment('')).toBe(false);
  });

  it('are reported at startup and on a same-tab hash change', async () => {
    const truncated = new URL(url).hash.slice(0, 20);
    window.location.hash = truncated;
    const app = await launch();
    await waitFor(() => expect(app.toasts()).toContainEqual({ type: 'error', message: UNREADABLE }));
    // And taken out of the address bar.
    expect(window.location.hash).toBe('');
    dismissToasts(app);
    await waitFor(() => expect(app.toasts()).toEqual([]));

    act(() => {
      window.location.hash = truncated;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(app.toasts()).toContainEqual({ type: 'error', message: UNREADABLE }));
    expect(window.location.hash).toBe('');
  }, 30_000);

  it('opened in a tab that holds a game, asks before replacing it', async () => {
    await launch();
    act(() => {
      useGameStore.getState().playMove(3, 3);
    });
    act(() => {
      window.location.hash = new URL(url).hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Unsaved changes' });
    expect(useGameStore.getState().rootNode.properties?.PB).toBeUndefined();
    fireEvent.click(within(dialog).getByRole('button', { name: /discard/i }));
    await waitFor(() => expect(useGameStore.getState().rootNode.properties?.PB).toEqual(['Shared Black']));
  }, 30_000);
});

describe('a share link given as text', () => {
  it('decodes from a pasted or shared URL', () => {
    expect(decodeSgfFromShareUrl(url)).toBe(SGF);
    expect(decodeSgfFromShareUrl(`  ${url}\n`)).toBe(SGF);
    expect(decodeSgfFromShareUrl('not a url #sgf=abc')).toBeNull();
  });

  it('loads through Paste SGF and the share sheet', async () => {
    // It went to the SGF parser as text: "missing game tree".
    await expect(loadSgfOrOgs(url)).resolves.toEqual({ sgf: SGF, source: 'direct' });
  });
});

describe('copying a share link', () => {
  const copyShareLink = async () => {
    act(() => {
      openDialog('commandPalette');
    });
    const search = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 10_000 });
    fireEvent.change(search, { target: { value: 'copy share link' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: /^Copy share link,/ }));
    });
    await settle();
  };

  it('leaves the analysis out', async () => {
    const app = await launch();
    act(() => {
      useGameStore.getState().updateSettings({ trainerSaveAnalysis: true });
      useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[19]PB[Shared Black];B[pd];W[dd])'));
      const { rootNode } = useGameStore.getState();
      rootNode.children[0]!.analysis = reviewedTwelveMoveGame().nodes[0]!.analysis;
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    await copyShareLink();
    await waitFor(() => expect(clipboard.writes).toHaveLength(1));
    const shared = decodeSgfFromShareUrl(clipboard.writes[0]!)!;
    expect(shared).toContain('PB[Shared Black]');
    expect(shared).toContain(';W[dd]');
    // A download of the same game keeps it.
    const saved = generateSgfFromTree(useGameStore.getState().rootNode, { trainer: { saveAnalysis: true } });
    expect(saved).toContain('KT[');
    expect(shared).not.toContain('KT[');
    expect(app.toasts()).toContainEqual({ type: 'success', message: 'Copied share link to clipboard.' });
  }, 30_000);

  it('refuses a link too long to open', async () => {
    const app = await launch();
    // A comment that does not compress: its link is past what opening reads.
    let noise = '';
    for (let i = 0; noise.length < MAX_SHARE_FRAGMENT_LENGTH * 1.2; i += 1) noise += Math.imul(i + 1, 2654435761).toString(36);
    act(() => {
      useGameStore.getState().loadGame(parseSgf(`(;GM[1]FF[4]SZ[19]C[${noise}];B[pd])`));
    });
    await copyShareLink();
    expect(clipboard.writes).toEqual([]);
    expect(app.toasts()).toContainEqual({
      type: 'error',
      message: 'This game is too large for a share link. Save it to the Library or download the SGF instead.',
    });
  }, 30_000);
});
