// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import type { LibraryFile } from '../src/utils/library';
import { OPEN_GAME_NOTIFICATION } from '../src/utils/notificationQueue';
import { parseSgf } from '../src/utils/sgf';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { renderLibraryPanel, storeLibrary } from './helpers/libraryDom';

/**
 * An error holds the toast slot until it is dismissed, so the next message
 * waits behind it. For opening games that was wrong: open a broken file, then
 * another, and the first file's error stayed up while the second's waited --
 * the reader was told about the wrong file. Every open now reports under one
 * operation, so each attempt's message replaces the last one's.
 */
describe('what opening a game reports', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGameStore.setState({ notification: null });
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useGameStore.setState({ notification: null });
  });

  const report = (message: string, type: 'error' | 'success') =>
    useGameStore.setState({ notification: { message, type, operationId: OPEN_GAME_NOTIFICATION } });

  it('replaces the last failed open with the next one', () => {
    report('Could not open "first.sgf". Invalid SGF.', 'error');
    report('Could not open "second.sgf". Invalid SGF.', 'error');
    expect(useGameStore.getState().notification?.message).toBe('Could not open "second.sgf". Invalid SGF.');
  });

  it('clears a failed open once a game does open', () => {
    report('Could not open "first.sgf". Invalid SGF.', 'error');
    report('Loaded "second.sgf".', 'success');
    expect(useGameStore.getState().notification?.message).toBe('Loaded "second.sgf".');
  });

  it('leaves an unrelated error in place', () => {
    useGameStore.setState({ notification: { message: 'Failed to save game to Library.', type: 'error' } });
    report('Loaded "second.sgf".', 'success');
    expect(useGameStore.getState().notification?.message).toBe('Failed to save game to Library.');
  });
});

const AT = Date.UTC(2026, 0, 1);
const GAME = '(;GM[1]FF[4]SZ[9];B[ee];W[cc])';
/** The third move plays on a stone, so the loader stops before it and warns. */
const ILLEGAL = '(;GM[1]FF[4]SZ[9];B[ee];W[cc];B[ee])';
const WARNING = /already holds a stone/;

const libraryGame = (id: string, name: string): LibraryFile => ({
  id, name, type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
  sgf: GAME, moveCount: 2, size: GAME.length, metadata: {},
});

const notification = () => useGameStore.getState().notification;

/** happy-dom has no audio; a stone's click would raise its own error over the open's report. */
const silence = () => act(() => useGameStore.getState().updateSettings({ soundEnabled: false }));

/** Waits for the open to report `message`, and checks it reported as an open. */
async function expectOpenReport(message: string | RegExp, type?: 'error' | 'success' | 'info') {
  await waitFor(() => {
    const shown = notification();
    expect(shown?.message).toMatch(message);
    if (type) expect(shown?.type).toBe(type);
  });
  expect(notification()?.operationId).toBe(OPEN_GAME_NOTIFICATION);
}

describe('every way of opening a game reports under that operation', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    storeLibrary([]);
    silence();
    act(() => useGameStore.setState({ notification: null, sgfLoadWarning: null }));
    setViewport(1280, 800);
    await renderLayout();
  });

  afterEach(() => {
    act(() => useGameStore.setState({ notification: null }));
    cleanup();
    resetViewport();
    vi.unstubAllGlobals();
  });

  const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openFile = (name: string, text: string) =>
    fireEvent.change(fileInput(), { target: { files: [new File([text], name)] } });
  const paste = (text: string) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? text : ''), items: [], files: [] },
    });
    act(() => void document.body.dispatchEvent(event));
  };
  const drop = (data: { files?: File[]; text?: string }) => {
    const files = data.files ?? [];
    fireEvent.drop(document.querySelector('.app-root')!, {
      dataTransfer: {
        types: [...(files.length ? ['Files'] : []), ...(data.text ? ['text/plain'] : [])],
        files: Object.assign([...files], { item: (index: number) => files[index] ?? null }),
        getData: (type: string) => (type === 'text/plain' ? data.text ?? '' : ''),
      },
    });
  };

  it('a file from disk', async () => {
    openFile('notes.txt', 'not a game');
    await expectOpenReport('Choose an SGF, GIB, or NGF game, board photo, or KataGo model weights.', 'error');

    // The next open replaces that error rather than waiting behind it.
    openFile('first.sgf', GAME);
    await expectOpenReport('Loaded "first.sgf".', 'success');
  });

  it('pasted text', async () => {
    openFile('notes.txt', 'not a game');
    await expectOpenReport(/^Choose an SGF/, 'error');

    paste(GAME);
    await expectOpenReport('Loaded SGF.', 'success');

    // An OGS link that cannot be fetched fails as an open too.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    paste('https://online-go.com/game/123');
    await expectOpenReport(/^Could not load that SGF or OGS link\./, 'error');
  });

  it('a drop on the board', async () => {
    drop({ text: 'just some words' });
    await expectOpenReport('Drop SGF text or an Online-Go game URL here.', 'error');

    drop({ files: [new File([GAME], 'dropped.sgf')] });
    await expectOpenReport('Loaded "dropped.sgf".', 'success');

    drop({ text: GAME });
    await expectOpenReport('Loaded SGF.', 'success');
  });

  it('includes the warning a file raises as it loads', async () => {
    // Loaded by something that says nothing of its own, the warning still
    // reports as an open, so the next attempt replaces it.
    act(() => useGameStore.getState().loadGame(parseSgf(ILLEGAL)));
    await expectOpenReport(WARNING, 'error');

    openFile('first.sgf', GAME);
    await expectOpenReport('Loaded "first.sgf".', 'success');
  });

  it('keeps that warning in the message of an open that waits on the Library', async () => {
    // A collection's games are written to the Library before the open says
    // anything; the warning, said alone meanwhile, would then be replaced.
    openFile('pair.sgf', `${ILLEGAL}\n${GAME}`);
    await expectOpenReport(/^Loaded "pair\.sgf"\. It holds 2 games/, 'error');
    expect(notification()?.message).toMatch(WARNING);

    paste(`${ILLEGAL}\n${GAME}`);
    await expectOpenReport(/^Loaded SGF\. It holds 2 games/, 'error');
    expect(notification()?.message).toMatch(WARNING);
  });
});

describe('opening a recent game', () => {
  afterEach(() => {
    act(() => useGameStore.setState({ notification: null }));
    cleanup();
    resetViewport();
  });

  it('reports under that operation', async () => {
    window.localStorage.clear();
    storeLibrary([libraryGame('g1', 'Kitchen table game')]);
    silence();
    act(() => useGameStore.setState({ notification: null }));
    // The phone's menu lists them.
    setViewport(390, 844);
    await renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    // The games opened above, if any, else the Library's newest file.
    const recent = await waitFor(() => {
      const first = document.querySelector<HTMLButtonElement>('[data-menu-recent="true"] button');
      if (!first) throw new Error('no recent games listed');
      return first;
    });
    const name = recent.querySelector('.truncate')?.textContent;
    expect(name).toBeTruthy();
    fireEvent.click(recent);
    await expectOpenReport(`Loaded "${name}".`, 'success');
  }, 30_000);
});

describe('opening from the Library panel', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('reports under that operation, opened or not', async () => {
    const { container, onToast, onLoadSgf } = await renderLibraryPanel([libraryGame('g1', 'Game A')]);
    const row = () => container.querySelector<HTMLElement>('[data-library-row-name="Game A"]')!;

    fireEvent.click(row());
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Loaded "Game A".', 'success', undefined, OPEN_GAME_NOTIFICATION));

    onLoadSgf.mockImplementation(() => {
      throw new Error('broken');
    });
    fireEvent.click(row());
    await waitFor(() =>
      expect(onToast).toHaveBeenCalledWith('Failed to load SGF from Library.', 'error', undefined, OPEN_GAME_NOTIFICATION),
    );
  });
});
