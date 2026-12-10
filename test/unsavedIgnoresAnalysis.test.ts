// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { generateSgfFromTree } from '../src/utils/sgf';
import type { AnalysisResult } from '../src/types';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

const territory = Array.from({ length: 19 }, () => Array.from({ length: 19 }, () => 0));
const analysis = (rootScoreLead: number, bestX = 15): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead,
  moves: [{ x: bestX, y: 15, winRate: 0.55, scoreLead: 1, visits: 100, pointsLost: 0, order: 0, prior: 0.4 }],
  territory,
  policy: undefined,
  ownershipStdev: undefined,
});

const content = () => generateSgfFromTree(useGameStore.getState().rootNode, { contentOnly: true });
const withAnalysisSaved = () => generateSgfFromTree(useGameStore.getState().rootNode, {
  trainer: { saveAnalysis: true, saveMarks: true },
});

describe('the game content that "unsaved" compares', () => {
  afterEach(() => useGameStore.getState().resetGame());

  it('does not change when analysis arrives, though the saved SGF does', () => {
    const store = useGameStore.getState();
    store.resetGame();
    store.playMove(3, 3);
    store.playMove(15, 15);
    const root = useGameStore.getState().rootNode;
    const first = root.children[0]!;
    first.note = 'My own note';
    const before = content();
    const savedBefore = withAnalysisSaved();

    // Browsing with analysis on: evaluations land on every node.
    root.analysis = analysis(0);
    first.analysis = analysis(-4, 16);
    first.children[0]!.analysis = analysis(-3);

    expect(withAnalysisSaved()).not.toBe(savedBefore);
    expect(content()).toBe(before);
    expect(content()).toContain('My own note');
    expect(content()).not.toContain('KT[');
    expect(content()).not.toContain('KA[');
  });

  it('changes when the game does', () => {
    const store = useGameStore.getState();
    store.resetGame();
    store.playMove(3, 3);
    const before = content();

    useGameStore.getState().rootNode.children[0]!.note = 'A new note';
    const noted = content();
    expect(noted).not.toBe(before);

    useGameStore.getState().playMove(15, 15);
    expect(content()).not.toBe(noted);
  });

  describe('in the app', () => {
    beforeAll(preloadLayout, 60_000);
    beforeEach(() => {
      vi.stubGlobal('indexedDB', createFakeIdb().factory);
      localStorage.clear();
    });
    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
    });

    const bumpTree = () => {
      act(() => {
        useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
      });
    };

    it('is what the layout compares, rather than the SGF a save writes', async () => {
      const app = await renderLayout();
      const input = app.container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const sgf = '(;GM[1]FF[4]SZ[19];B[dd];W[pp])';
      await act(async () => {
        fireEvent.change(input, { target: { files: [new File([sgf], 'studied.sgf', { type: 'application/x-go-sgf' })] } });
      });
      await waitFor(() => expect(document.title).toMatch(/^studied/));

      // Browsing with analysis on: evaluations land on every node.
      const root = useGameStore.getState().rootNode;
      root.analysis = analysis(0);
      root.children[0]!.analysis = analysis(-4, 16);
      root.children[0]!.children[0]!.analysis = analysis(-3);
      bumpTree();
      await settle();
      expect(document.title).toMatch(/^studied/);

      // A note of one's own is a change.
      root.children[0]!.note = 'My own note';
      bumpTree();
      await waitFor(() => expect(document.title).toMatch(/^• studied/));
    }, 30_000);
  });
});
