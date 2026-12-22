// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpeningBookMoves } from '../src/components/OpeningBookMoves';
import { useGameStore } from '../src/store/gameStore';

const s = () => useGameStore.getState();
const settings = s().settings;

/** Lets the stubbed fetch and the effect that waits on it settle. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

describe('the opening book above the candidates', () => {
  const fetched: string[] = [];
  beforeEach(() => {
    fetched.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetched.push(url);
      return new Response(fs.readFileSync(path.resolve(import.meta.dirname, '../public/books', url.split('/').pop()!)));
    }));
    useGameStore.setState({ settings: { ...settings, gameRules: 'japanese' }, readFirst: null, mistakeDrill: null, isAnalysisMode: true });
    s().startNewGame({ komi: 6, rules: 'japanese', boardSize: 9, handicap: 0 });
    useGameStore.setState({ isAnalysisMode: true });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useGameStore.setState({ settings });
    s().resetGame();
  });

  it('shows the best move first, plays it, and moves on to the next position', async () => {
    const { container } = render(<OpeningBookMoves />);
    await settle();
    const best = screen.getByRole('button', { name: /the book’s best move/ });
    const first = best.textContent;
    expect(container.textContent).toMatch(/Win rate for Black: \d+%/);
    await act(async () => { fireEvent.click(best); });
    expect(s().currentNode.move?.player).toBe('black');
    expect(screen.getByRole('button', { name: /the book’s best move/ }).textContent).not.toBe(first);
    expect(container.textContent).toContain('Win rate for White');
  });

  it('gives no win rate at another komi', async () => {
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
    useGameStore.setState({ isAnalysisMode: true });
    const { container } = render(<OpeningBookMoves />);
    await settle();
    expect(container.textContent).toContain('The book is for komi 6');
    expect(container.textContent).not.toContain('%');
  });

  it('stays out of the way with analysis off, while a question is asked, and after a pass', async () => {
    const { container } = render(<OpeningBookMoves />);
    await settle();
    expect(container.querySelector('[data-opening-book]')).not.toBeNull();
    act(() => useGameStore.setState({ readFirst: { revealedNodeIds: [] } }));
    expect(container.textContent).toBe('');
    act(() => useGameStore.setState({ readFirst: null, isAnalysisMode: false }));
    expect(container.textContent).toBe('');
    act(() => { s().passTurn(); useGameStore.setState({ isAnalysisMode: true }); });
    expect(container.textContent).toBe('');
  });

  it('fetches nothing for a 19x19 game', async () => {
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
    useGameStore.setState({ isAnalysisMode: true });
    render(<OpeningBookMoves />);
    await settle();
    expect(fetched).toEqual([]);
  });
});
