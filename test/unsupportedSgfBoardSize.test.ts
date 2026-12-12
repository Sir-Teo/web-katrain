// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { unsupportedSgfBoardSize } from '../src/utils/boardSize';
import { createLibraryItem, saveLibrary } from '../src/utils/library';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { pasteText, preloadLayout, renderLayout, settle, type LayoutHarness } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

describe('unsupported SGF board size', () => {
  it('says nothing for the sizes the app actually supports', () => {
    for (let size = 2; size <= 19; size++) {
      expect(unsupportedSgfBoardSize(`(;GM[1]FF[4]SZ[${size}]KM[6.5];B[cc])`)).toBeNull();
    }
    // Square SZ[w:h] is still just that size.
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[19:19];B[cc])')).toBeNull();
  });

  it('names a legal board the app cannot open at its own size', () => {
    // Single-point and oversized boards still require a clear fallback notice.
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[1]KM[6.5])')).toBe('1');
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[3];B[cc])')).toBeNull();
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[21];B[cc])')).toBe('21');
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[25];B[cc])')).toBe('25');
  });

  it('names a non-square board, which has no layout here at all', () => {
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[19:13];B[cc])')).toBe('19:13');
  });

  it('stays quiet when there is no real board to name', () => {
    // Junk and absent SZ both fall back to 19x19, but there is nothing
    // meaningful to report about them.
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[abc];B[cc])')).toBeNull();
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]KM[6.5];B[cc])')).toBeNull();
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]SZ[];B[cc])')).toBeNull();
    expect(unsupportedSgfBoardSize('')).toBeNull();
  });

  it('does not mistake another property that ends in SZ', () => {
    expect(unsupportedSgfBoardSize('(;GM[1]FF[4]XSZ[5]SZ[19];B[cc])')).toBeNull();
  });


  describe('reported on every path that loads a user-supplied SGF', () => {
    // Reported after loadGame, so it can say what size the game actually got.
    const BIG = '(;GM[1]FF[4]SZ[19:9]PB[Big]PW[Board];B[aa];W[bb])';
    const NOTICE = 'Board size 19:9 is not supported, so it opened as';
    const noticeShown = (app: LayoutHarness) =>
      app.toasts().some((toast) => toast.type === 'info' && toast.message.includes(NOTICE));

    beforeAll(preloadLayout, 60_000);
    beforeEach(() => {
      vi.stubGlobal('indexedDB', createFakeIdb().factory);
      localStorage.clear();
      // Else opening a game toasts that there is no audio here, first.
      useGameStore.getState().updateSettings({ soundEnabled: false });
    });
    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
      act(() => {
        useGameStore.getState().resetGame();
        for (let i = 0; i < 10 && useGameStore.getState().notification; i += 1) useGameStore.getState().clearNotification();
      });
      setViewport(1024, 768);
    });

    it('opening a file', async () => {
      const app = await renderLayout();
      const input = app.container.querySelector<HTMLInputElement>('input[type="file"]')!;
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File([BIG], 'big.sgf', { type: 'application/x-go-sgf' })] } });
      });
      await waitFor(() => expect(noticeShown(app)).toBe(true));
    }, 30_000);

    it('pasting', async () => {
      const app = await renderLayout();
      await settle(5);
      await act(async () => {
        pasteText(BIG);
      });
      await waitFor(() => expect(noticeShown(app)).toBe(true));
    }, 30_000);

    it('opening a Library game', async () => {
      // Left on screen after the Library's own "Loaded" toast.
      await saveLibrary([createLibraryItem('Big board', BIG, null)]);
      setViewport(390, 844);
      const app = await renderLayout();
      await act(async () => {
        fireEvent.click(await screen.findByRole('tab', { name: 'Library' }, { timeout: 10_000 }));
      });
      const row = await waitFor(() => {
        const found = document.querySelector<HTMLElement>('[data-library-row-name="Big board"]');
        expect(found).not.toBeNull();
        return found!;
      }, { timeout: 10_000 });
      await act(async () => {
        fireEvent.click(row);
      });
      await waitFor(() => expect(useGameStore.getState().rootNode.properties?.PB).toEqual(['Big']));
      await waitFor(() => expect(noticeShown(app)).toBe(true));
    }, 30_000);
  });
});
