import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { GameNode } from '../src/types';

// Under SSR a real zustand store serves its initial snapshot, so the graph
// reads a controllable slice instead (as in scoreWinrateGraphMoveLabels).
const storeState: Record<string, unknown> = {};
vi.mock('../src/store/gameStore', () => ({
  useGameStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => selector(storeState),
    { getState: () => storeState },
  ),
}));

const { ScoreWinrateGraph } = await import('../src/components/ScoreWinrateGraph');

/** A four-move line with no analysis. */
const line = (): GameNode => {
  const gameState = (moves: number) => ({
    board: Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => null)),
    currentPlayer: 'black' as const,
    capturedBlack: 0,
    capturedWhite: 0,
    komi: 7,
    moveHistory: Array.from({ length: moves }, (_, i) => ({ x: i, y: 0, player: i % 2 ? ('white' as const) : ('black' as const) })),
  });
  const root = { id: 'r', parent: null, children: [], move: null, gameState: gameState(0) } as unknown as GameNode;
  let parent = root;
  for (let i = 0; i < 4; i++) {
    const node = {
      id: `m${i}`,
      parent,
      children: [],
      move: { x: i, y: 0, player: i % 2 ? 'white' : 'black' },
      gameState: gameState(i + 1),
    } as unknown as GameNode;
    parent.children.push(node);
    parent = node;
  }
  return root;
};

const render = (layoutPreset: 'simple' | 'pro') => {
  const root = line();
  Object.assign(storeState, {
    currentNode: root,
    rootNode: root,
    activeBranchChildIds: {},
    treeVersion: 1,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
    isGameAnalysisRunning: false,
    settings: { layoutPreset },
    jumpToNode: () => undefined,
    startFastGameAnalysis: () => undefined,
  });
  return renderToStaticMarkup(<ScoreWinrateGraph showScore showWinrate />);
};

describe('the empty graph’s way into analysis', () => {
  it('runs the fast review in Pro and offers "Review game" in Simple', () => {
    const pro = render('pro');
    expect(pro).toContain('data-analysis-graph-empty-cta="true"');
    expect(pro).toContain('>Analyze game<');
    const simple = render('simple');
    expect(simple).toContain('data-analysis-graph-empty-cta="true"');
    expect(simple).toContain('>Review game<');
    expect(simple).not.toContain('Analyze game');
  });
});
