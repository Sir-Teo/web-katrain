// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameReportModal } from '../src/components/GameReportModal';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { useGameStore } from '../src/store/gameStore';
import type { GameNode } from '../src/types';
import { indexAtGraphX } from '../src/utils/graphScrub';
import { parseSgf } from '../src/utils/sgf';
import { buildReviewedGame, reviewedTwelveMoveGame, type ReviewedStep } from './helpers/reviewedGame';

const s = () => useGameStore.getState();
const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/** Open a game through the store and give each node the fixture's analysis; returns the main line. */
function openAnalysedGame(fixture: { root: GameNode; nodes: GameNode[] }, extraProps: (index: number) => string = () => ''): GameNode[] {
  const moves = fixture.nodes
    .map((node, index) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]${extraProps(index)}`)
    .join('');
  act(() => {
    s().loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]${moves})`));
  });
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = node.analysis;
  });
  act(() => {
    useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
  });
  return line;
}

/** Analysis landing on the tree, as a finished search reports it. */
const analysisLands = () =>
  act(() => {
    useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1, gameAnalysisDone: state.gameAnalysisDone + 1 }));
  });

const graph = (container: ParentNode) => container.querySelector<HTMLElement>('[data-analysis-score-winrate-graph="true"]')!;
const tooltip = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-graph-tooltip="true"]');

/** Lay the graph out 300px wide at the left edge, as the browser would. */
const layOutGraph = () =>
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);

beforeEach(() => {
  act(() => {
    s().resetGame();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('graph pointer on a short game', () => {
  it('reads the pointer over the span the points are drawn on', () => {
    // Seven points (root + six moves) drawn across a minimum of 15 intervals:
    // move 6 sits at 6/15 of the width. Reading over count-1 called it move 2.
    const at = (fraction: number) => indexAtGraphX({ clientX: fraction * 300, left: 0, width: 300, count: 7, span: 15 });
    expect(at(6 / 15)).toBe(6);
    expect(at(1)).toBe(6);
    expect(at(2 / 15)).toBe(2);
    // Without a span, the old full-width reading still applies.
    expect(indexAtGraphX({ clientX: 300, left: 0, width: 300, count: 7 })).toBe(6);
  });

  it('is what the graph uses, with the tooltip placed at the drawn point', () => {
    const fixture = reviewedTwelveMoveGame();
    openAnalysedGame({ root: fixture.root, nodes: fixture.nodes.slice(0, 6) });
    layOutGraph();
    const { container } = render(<ScoreWinrateGraph showScore showWinrate />);

    fireEvent.pointerMove(graph(container), { pointerType: 'mouse', clientX: (6 / 15) * 300 });
    expect(tooltip(container)!.textContent).toMatch(/^Move 6 · /);
    expect(tooltip(container)!.style.left).toBe('40%');

    fireEvent.pointerMove(graph(container), { pointerType: 'mouse', clientX: (2 / 15) * 300 });
    expect(tooltip(container)!.textContent).toMatch(/^Move 2 · /);
  });
});

describe('score and win-rate graph', () => {
  it('marks the first move of a phase-limited graph', () => {
    // Black's five-point slip is move 5; a graph starting there still marks it.
    openAnalysedGame(reviewedTwelveMoveGame());
    const { container } = render(<ScoreWinrateGraph showScore showWinrate range={{ start: 5, end: 12 }} />);
    const marked = [...container.querySelectorAll('[data-move-quality="true"] title')].map((title) => title.textContent);
    expect(marked.some((label) => label?.startsWith('Move 5:'))).toBe(true);
  });

  it('draws and reads each series only where it has values', () => {
    // A clock alone makes the graph: no win rate or score behind it, so no
    // "Jigo" scale and no "50.0% - B+0.0" in the tooltip.
    const times = ['BL[1795]', 'WL[1790]', 'BL[1780]', 'WL[1770]'];
    const moves = [[15, 3], [3, 15], [15, 15], [3, 3]]
      .map(([x, y], index) => `;${index % 2 === 0 ? 'B' : 'W'}[${sgfPoint(x!, y!)}]${times[index]}`)
      .join('');
    act(() => {
      s().loadGame(parseSgf(`(;GM[1]SZ[19]TM[1800]${moves})`));
    });
    layOutGraph();
    const { container } = render(<ScoreWinrateGraph showScore showWinrate showTime />);
    expect(graph(container).dataset.analysisGraphHasData).toBe('true');
    expect(container.textContent).not.toContain('Jigo');
    expect(container.textContent).not.toMatch(/\d%/);

    fireEvent.pointerMove(graph(container), { pointerType: 'mouse', clientX: (2 / 15) * 300 });
    // The move and its thinking time, and nothing read off an empty series.
    const shown = tooltip(container)!.textContent!;
    expect(shown).toMatch(/^Move 2 · [^·]+$/);
    expect(shown).not.toContain('%');
    expect(shown).not.toMatch(/[BW]\+/);
  });
});

/** Twenty-four moves, every one a twelve-point mistake: more than the ten the report lists at first. */
function gameOfMistakes() {
  const steps: ReviewedStep[] = Array.from({ length: 24 }, (_, index) => ({
    x: index % 19,
    y: 2 + 4 * Math.floor(index / 19),
    lead: index % 2 === 0 ? -6 : 6,
    winRate: index % 2 === 0 ? 0.2 : 0.8,
  }));
  return buildReviewedGame(steps, { lead: 6, winRate: 0.8 });
}

describe('game report', () => {
  const renderReport = () => render(<GameReportModal onClose={() => undefined} setReportHoverMove={() => undefined} />);

  it('keeps Show all open through analysis landing', () => {
    // With live analysis on, every result folded "Show all" back to ten.
    openAnalysedGame(gameOfMistakes());
    renderReport();
    fireEvent.click(screen.getByRole('button', { name: /^Show all \(\d+\)$/ }));
    expect(screen.getByRole('button', { name: /^Show top/ }).getAttribute('aria-pressed')).toBe('true');

    analysisLands();
    expect(screen.getByRole('button', { name: /^Show top/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the review queue through analysis landing, and drops a move deleted from the tree', () => {
    // Stepping through the queue with live analysis on analyses each position,
    // and the queue used to close itself two seconds into each step.
    const line = openAnalysedGame(gameOfMistakes());
    renderReport();
    fireEvent.click(screen.getByRole('button', { name: /^Review \d+$/ }));
    // The "n/total" counter beside the Review Queue heading, while there is a queue.
    const position = () => {
      const heading = screen.queryByText('Review Queue');
      const counter = heading?.nextElementSibling?.textContent ?? '';
      return /^\d+\/\d+$/.test(counter) ? counter.split('/').map(Number) : undefined;
    };
    const queued = position()!;
    expect(queued[0]).toBe(1);

    analysisLands();
    expect(position()).toEqual(queued);

    // Deleting move 3 and what follows takes those entries out of the queue;
    // moves 1 and 2 stay in it.
    act(() => {
      s().jumpToNode(line[3]!);
      s().deleteCurrentNode();
    });
    analysisLands();
    expect(position()).toEqual([1, 2]);
  });

  it('does not remount the graph as analysis progresses', () => {
    // A key that changed every 0.9s rebuilt the graph and threw its keyboard
    // focus and hover away.
    openAnalysedGame(gameOfMistakes());
    renderReport();
    const before = graph(document);
    expect(before).not.toBeNull();
    analysisLands();
    analysisLands();
    expect(graph(document)).toBe(before);
  });
});
