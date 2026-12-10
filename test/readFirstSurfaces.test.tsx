// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisPanel } from '../src/components/AnalysisPanel';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { CandidatePvTiles } from '../src/components/CandidatePvTiles';
import { useGameStore } from '../src/store/gameStore';
import type { GameNode } from '../src/types';
import { revealReadFirstNode } from '../src/utils/readFirst';
import { parseSgf } from '../src/utils/sgf';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';
import { findBoardSurface, preloadLayout, renderLayout, settle } from './helpers/renderLayout';

const noop = () => undefined;
const s = () => useGameStore.getState();
const initialSettings = s().settings;

/** The position before Black's mistake in the shared game: three candidates, the engine's first Q16. */
const position = () => reviewedTwelveMoveGame().nodes[3]!;

beforeEach(() => {
  s().resetGame();
  useGameStore.setState({ settings: initialSettings, mistakeDrill: null, punishQuizArmedNodeId: null, readFirst: null, isAnalysisMode: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('read-first hides the engine’s candidates until the student has moved', () => {
  beforeEach(() => {
    useGameStore.setState({ currentNode: position() });
  });

  const renderPanels = () => {
    const list = render(<CandidateMoveList hoveredKey={null} onHover={noop} />).container;
    const tiles = render(<CandidatePvTiles pinnedKey={null} onPin={noop} />).container;
    return { list: list.textContent ?? '', tiles: tiles.textContent ?? '' };
  };

  it('shows them as usual while read-first is off', () => {
    const { list, tiles } = renderPanels();
    expect(list).toContain('Q16');
    expect(tiles).toContain('Q16');
  });

  it('withholds them, and says why, while the position is unplayed', () => {
    useGameStore.setState({ readFirst: { revealedNodeIds: [] } });
    const { list, tiles } = renderPanels();

    expect(list).not.toContain('Q16');
    expect(list).toContain('Read first: the candidates appear once you have played your move here.');
    expect(tiles).not.toContain('Q16');
  });

  it('gives them back once a move has been played from the position', () => {
    useGameStore.setState({ readFirst: revealReadFirstNode({ revealedNodeIds: [] }, 'm4') });
    const { list, tiles } = renderPanels();

    expect(list).toContain('Q16');
    expect(tiles).toContain('Q16');
  });
});

const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/**
 * The shared game opened through the store, every node given the fixture's
 * analysis, standing on the position before Black's mistake.
 */
function openReviewedGameAtTheMistake(options: { policy?: boolean } = {}): GameNode {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`)
    .join('');
  act(() => {
    s().loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]${moves})`));
  });
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = { ...node.analysis!, ...(options.policy ? { policy: Array<number>(361).fill(0.002) } : {}) };
  });
  act(() => {
    s().jumpToNode(line[4]!);
    useGameStore.setState((state) => ({
      isAnalysisMode: true,
      settings: { ...state.settings, analysisShowHints: true, analysisShowOwnership: true, analysisShowPolicy: !!options.policy },
    }));
  });
  return line[4]!;
}

const setViewport = (width: number, height: number) =>
  (window as unknown as { happyDOM: { setViewport: (size: { width: number; height: number }) => void } }).happyDOM.setViewport({ width, height });

/** What the board puts up for the position: hint count, and whether the ownership wash is drawn. */
function boardOverlays(container: HTMLElement) {
  const board = container.querySelector<HTMLElement>('[data-analysis-hint-count]')!;
  return {
    hints: Number(board.dataset.analysisHintCount),
    // The wash is a canvas of its own, mounted only while there is one to draw.
    ownership: [...container.querySelectorAll('canvas')].some((canvas) => canvas.style.zIndex === '3'),
  };
}

const pageText = () => document.body.textContent ?? '';

describe('every surface that names an engine move asks the same gate', () => {
  beforeAll(preloadLayout, 60_000);

  afterEach(() => {
    setViewport(1024, 768);
  });

  it('the desktop dashboard, its candidate list and the board’s hints and ownership', async () => {
    setViewport(1280, 800);
    const app = await renderLayout();
    await findBoardSurface(app.container);
    openReviewedGameAtTheMistake();
    await settle();
    expect(pageText()).toMatch(/Best move\s*Q16/);
    expect(boardOverlays(app.container)).toEqual({ hints: 3, ownership: true });

    act(() => s().setReadFirst(true));
    await settle();
    expect(pageText()).not.toContain('Q16');
    expect(boardOverlays(app.container)).toEqual({ hints: 0, ownership: false });

    // Played from, the position gives everything back.
    act(() => {
      s().playMove(9, 9);
      s().navigateBack();
    });
    await settle();
    expect(pageText()).toMatch(/Best move\s*Q16/);
    expect(boardOverlays(app.container)).toEqual({ hints: 3, ownership: true });
  });

  it('the phone’s analysis bar and move tiles', async () => {
    setViewport(390, 844);
    const app = await renderLayout();
    await findBoardSurface(app.container);
    openReviewedGameAtTheMistake();
    await settle();
    expect(pageText()).toMatch(/Q16\s*Best move/);

    act(() => s().setReadFirst(true));
    await settle();
    expect(pageText()).not.toContain('Q16');
    expect(boardOverlays(app.container).hints).toBe(0);
  });

  it('the board’s policy heatmap', async () => {
    // Record what the board writes on its canvases.
    const drawnText: string[] = [];
    const context = new Proxy({} as Record<string | symbol, unknown>, {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'fillText') return (text: string) => drawnText.push(String(text));
        // About a monospace glyph's width at 1px, which is what the board measures at.
        if (key === 'measureText') return (text: string) => ({ width: String(text).length * 0.6, actualBoundingBoxAscent: 0.7, actualBoundingBoxDescent: 0.2 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') return () => ({ addColorStop: noop });
        if (key === 'getImageData' || key === 'createImageData') {
          return (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(Math.max(1, width * height * 4)) });
        }
        if (key === 'getLineDash') return () => [];
        return noop;
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as never);
    setViewport(1280, 800);
    const app = await renderLayout();
    await findBoardSurface(app.container);
    openReviewedGameAtTheMistake({ policy: true });
    await settle();
    const heatmapLabels = () => drawnText.filter((text) => /^\d[\d.]*%$/.test(text));
    // The heatmap's own layer, which the board shrinks to nothing when it has
    // no heatmap to show (the first of the two layers stacked at 16).
    const heatmapLayer = () => [...app.container.querySelectorAll('canvas')].find((canvas) => canvas.style.zIndex === '16')!;
    expect(heatmapLabels().length).toBeGreaterThan(0);
    expect(heatmapLayer().style.width).not.toBe('0px');

    drawnText.length = 0;
    act(() => s().setReadFirst(true));
    await settle();
    expect(heatmapLabels()).toEqual([]);
    expect(heatmapLayer().style.width).toBe('0px');
  });

  it('the review panel’s best move', () => {
    useGameStore.setState({ currentNode: position() });
    const panel = () =>
      render(
        <AnalysisPanel
          analysisControls={{
            analysisShowChildren: true,
            analysisShowEval: true,
            analysisShowHints: true,
            analysisShowPolicy: false,
            analysisShowOwnership: false,
            analysisShowSwing: false,
          }}
          updateControls={noop}
          statusText="Ready"
          engineDot="bg-green-500"
          engineMeta=""
          engineStatus="ready"
          engineError={null}
          engineBackend={null}
          engineModelLabel={null}
          requestedBackend="auto"
          modelUrl=""
          isGameAnalysisRunning={false}
          gameAnalysisType={null}
          gameAnalysisDone={0}
          gameAnalysisTotal={0}
          startQuickGameAnalysis={noop}
          startFastGameAnalysis={noop}
          stopGameAnalysis={noop}
          clearAnalysisCache={noop}
          analysisCacheSize={0}
          onOpenGameAnalysis={noop}
          onOpenGameReport={noop}
          currentMoveNumber={4}
          winRate={0.51}
          scoreLead={0.4}
          pointsLost={null}
        />,
      ).container.textContent ?? '';
    expect(panel()).toContain('Q16');
    cleanup();

    useGameStore.setState({ readFirst: { revealedNodeIds: [] } });
    expect(panel()).not.toContain('Q16');
  });
});
