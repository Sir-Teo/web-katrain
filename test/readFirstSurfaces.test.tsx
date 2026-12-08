import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

// Under SSR a real zustand store only ever serves its initial snapshot, so the
// panels read a controllable slice instead (as in the graph's own tests).
const storeState: Record<string, unknown> = {};
vi.mock('../src/store/gameStore', () => ({
  useGameStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => selector(storeState),
    { getState: () => storeState },
  ),
}));

const { CandidateMoveList } = await import('../src/components/CandidateMoveList');
const { CandidatePvTiles } = await import('../src/components/CandidatePvTiles');
const { revealReadFirstNode } = await import('../src/utils/readFirst');
const actualStore = await vi.importActual<typeof import('../src/store/gameStore')>('../src/store/gameStore');

const noop = () => undefined;

/** The position before Black's mistake in the shared game: three candidates. */
const position = () => reviewedTwelveMoveGame().nodes[3]!;

beforeEach(() => {
  for (const key of Object.keys(storeState)) delete storeState[key];
  Object.assign(storeState, {
    currentNode: position(),
    settings: actualStore.useGameStore.getState().settings,
    mistakeDrill: null,
    punishQuizArmedNodeId: null,
    readFirst: null,
    isAnalysisMode: true,
    playMove: noop,
    passTurn: noop,
    addPvVariation: noop,
  });
});

const renderPanels = () => ({
  list: renderToStaticMarkup(<CandidateMoveList hoveredKey={null} onHover={noop} />),
  tiles: renderToStaticMarkup(<CandidatePvTiles pinnedKey={null} onPin={noop} />),
});

describe('read-first hides the engine’s candidates until the student has moved', () => {
  it('shows them as usual while read-first is off', () => {
    const { list, tiles } = renderPanels();
    expect(list).toContain('Q16');
    expect(tiles).toContain('Q16');
  });

  it('withholds them, and says why, while the position is unplayed', () => {
    storeState.readFirst = { revealedNodeIds: [] };
    const { list, tiles } = renderPanels();

    expect(list).not.toContain('Q16');
    expect(list).toContain('Read first: the candidates appear once you have played your move here.');
    expect(tiles).not.toContain('Q16');
  });

  it('gives them back once a move has been played from the position', () => {
    storeState.readFirst = revealReadFirstNode({ revealedNodeIds: [] }, 'm4');
    const { list, tiles } = renderPanels();

    expect(list).toContain('Q16');
    expect(tiles).toContain('Q16');
  });
});

describe('every surface that names an engine move asks the same gate', () => {
  it('reads it in the panels and the layout', () => {
    for (const file of ['CandidateMoveList', 'CandidatePvTiles', 'AnalysisCommandBar', 'AnalysisPanel']) {
      const source = readFileSync(`src/components/${file}.tsx`, 'utf8');
      expect(source, file).toContain('areEngineHintsHidden(state, state.currentNode.id)');
    }
    // Layout passes the answer to the desktop dashboard as `drillHidesAnswer`.
    expect(readFileSync('src/components/Layout.tsx', 'utf8')).toContain(
      'areEngineHintsHidden({ mistakeDrill, punishQuizArmedNodeId, readFirst }, currentNode.id)'
    );
  });

  it('hides the board’s hints, heatmap, ownership and swing too', () => {
    const board = readFileSync('src/components/GoBoard.tsx', 'utf8');
    // `hidesAnswer` gates the top-move hints and the territory swing.
    expect(board).toContain('const hidesAnswer = punishQuizArmed || drillAsking || readFirstHides;');
    expect(board).toContain('const shouldShowPolicy = settings.analysisShowPolicy && !boardWithholdsAnswer;');
    expect(board).toContain('const showOwnership = hasAnalysisOverlay && settings.analysisShowOwnership && !readFirstHides;');
  });
});
