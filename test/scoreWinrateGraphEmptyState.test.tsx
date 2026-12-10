// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

describe('ScoreWinrateGraph empty state', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    act(() => {
      useGameStore.getState().resetGame();
    });
  });

  it('uses an informational region until graph data exists', () => {
    const html = renderToStaticMarkup(<ScoreWinrateGraph showScore showWinrate />);

    expect(html).toContain('data-analysis-graph-has-data="false"');
    expect(html).toContain('role="region"');
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain('aria-valuemin=');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('cursor-default');
    expect(html).not.toContain('cursor-crosshair');
    expect(html).toContain('Play a move or open an SGF to chart win rate and score');
  });

  it('previews and jumps to nothing while it is empty', () => {
    // Moves played, none analysed: the graph has a line to stand on but no
    // values, and there is nothing on it to choose.
    act(() => {
      useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[cc];W[gg];B[cg];W[gc];B[ee])'));
      useGameStore.getState().navigateEnd();
    });
    const end = useGameStore.getState().currentNode;
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    const { container } = render(<ScoreWinrateGraph showScore showWinrate />);
    const graph = container.querySelector<HTMLElement>('[data-analysis-score-winrate-graph="true"]')!;
    expect(graph.dataset.analysisGraphHasData).toBe('false');

    // A pointer resting on it shows no preview.
    fireEvent.pointerMove(graph, { pointerType: 'mouse', clientX: 20 });
    expect(container.querySelector('[data-analysis-graph-tooltip="true"]')).toBeNull();

    // A finger run along it and lifted lands nowhere.
    fireEvent.pointerDown(graph, { pointerType: 'touch', pointerId: 1, clientX: 20 });
    fireEvent.pointerMove(graph, { pointerType: 'touch', pointerId: 1, clientX: 10 });
    fireEvent.pointerUp(graph, { pointerType: 'touch', pointerId: 1, clientX: 10 });
    fireEvent.click(graph, { clientX: 10 });
    expect(useGameStore.getState().currentNode).toBe(end);

    // The keys are not taken from the page, and Enter does not jump.
    for (const key of ['Home', 'ArrowLeft', 'Enter']) {
      expect(fireEvent.keyDown(graph, { key }), `${key} was taken`).toBe(true);
    }
    expect(useGameStore.getState().currentNode).toBe(end);
    expect(container.querySelector('[data-analysis-graph-tooltip="true"]')).toBeNull();
  });
});
