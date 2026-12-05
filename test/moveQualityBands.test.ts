import { describe, expect, it } from 'vitest';
import type { AnalysisResult, CandidateMove, GameNode, GameState } from '../src/types';
import {
  classifyMoveQuality,
  classifyNodeMoveQuality,
  countMoveQualityBands,
  describeMoveQuality,
  MOVE_QUALITY_BAND_INFO,
  MOVE_QUALITY_BANDS,
  moveQualityBandFloor,
} from '../src/utils/moveQuality';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../src/utils/nodeAnalysis';
import { BLUNDER_LOSS } from '../src/utils/moveTreeNodeMarkers';

const ladder = DEFAULT_EVAL_THRESHOLDS;

describe('move-quality bands', () => {
  it('reads the bands off the trainer ladder, from its forgiving end', () => {
    expect(classifyMoveQuality(0, ladder)).toBe('best');
    expect(classifyMoveQuality(0.49, ladder)).toBe('best');
    expect(classifyMoveQuality(0.5, ladder)).toBe('good');
    expect(classifyMoveQuality(1.49, ladder)).toBe('good');
    expect(classifyMoveQuality(1.5, ladder)).toBe('inaccuracy');
    expect(classifyMoveQuality(2.99, ladder)).toBe('inaccuracy');
    expect(classifyMoveQuality(3, ladder)).toBe('mistake');
    expect(classifyMoveQuality(5.99, ladder)).toBe('mistake');
    expect(classifyMoveQuality(6, ladder)).toBe('blunder');
    expect(classifyMoveQuality(40, ladder)).toBe('blunder');
  });

  it('agrees with the existing points-lost classes and blunder line rather than inventing its own', () => {
    // Mistake starts at the default mistake threshold (3) and Blunder at the
    // tree's blunder line (6): an icon and a tree marker on the same move say
    // the same thing.
    expect(moveQualityBandFloor('mistake', ladder)).toBe(3);
    expect(moveQualityBandFloor('blunder', ladder)).toBe(BLUNDER_LOSS);
    for (const loss of [0, 0.7, 2, 4, 8, 20]) {
      const evalClass = getEvaluationClass(loss, ladder, ladder.length);
      const band = classifyMoveQuality(loss, ladder)!;
      expect(MOVE_QUALITY_BANDS.indexOf(band)).toBe(Math.min(4, ladder.length - 1 - evalClass));
    }
  });

  it('follows a custom ladder', () => {
    const strict = [8, 4, 2, 1, 0.2, 0];
    expect(classifyMoveQuality(2.5, strict)).toBe('mistake');
    expect(classifyMoveQuality(0.3, strict)).toBe('good');
  });

  it('calls the engine’s own move Best even when the score dipped across it', () => {
    expect(classifyMoveQuality(2.2, ladder, { isTopMove: true })).toBe('best');
  });

  it('treats a gain as Best and an unknown as no band at all', () => {
    expect(classifyMoveQuality(-3, ladder)).toBe('best');
    expect(classifyMoveQuality(null, ladder)).toBeNull();
    expect(classifyMoveQuality(Number.NaN, ladder)).toBeNull();
  });

  it('gives every band a different shape, not just a different colour', () => {
    const shapes = MOVE_QUALITY_BANDS.map((band) => MOVE_QUALITY_BAND_INFO[band].shape);
    expect(new Set(shapes).size).toBe(MOVE_QUALITY_BANDS.length);
    const colors = MOVE_QUALITY_BANDS.map((band) => MOVE_QUALITY_BAND_INFO[band].color);
    expect(new Set(colors).size).toBe(MOVE_QUALITY_BANDS.length);
  });

  it('counts bands per player over the report entries', () => {
    const counts = countMoveQualityBands(
      [
        { player: 'black', pointsLost: 0.1, isTopMove: true },
        { player: 'black', pointsLost: 4 },
        { player: 'black', pointsLost: 7 },
        { player: 'white', pointsLost: 1 },
        { player: 'white', pointsLost: 2 },
      ],
      ladder
    );

    expect(counts.black).toEqual({ best: 1, good: 0, inaccuracy: 0, mistake: 1, blunder: 1, total: 3 });
    expect(counts.white).toEqual({ best: 0, good: 1, inaccuracy: 1, mistake: 0, blunder: 0, total: 2 });
  });

  it('names a band with its cost for an accessible label', () => {
    expect(describeMoveQuality('mistake', 4.24)).toBe('Mistake · lost 4.2 points');
    expect(describeMoveQuality('best', 0)).toBe('Best');
  });
});

describe('classifyNodeMoveQuality', () => {
  const EMPTY_BOARD: GameState['board'] = Array.from({ length: 19 }, () => Array<null>(19).fill(null));
  const state: GameState = { board: EMPTY_BOARD, currentPlayer: 'black', moveHistory: [], capturedBlack: 0, capturedWhite: 0, komi: 6.5 };
  const candidate = (x: number, y: number, order: number): CandidateMove => ({
    x, y, winRate: 0.5, scoreLead: 0, visits: 10, pointsLost: order, order,
  });
  const analysis = (scoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
    rootScoreLead: scoreLead,
    rootWinRate: 0.5,
    territory: [[0]],
    moves,
  });

  it('grades the move that reached the node from the score change across it', () => {
    const root: GameNode = { id: 'r', parent: null, children: [], move: null, gameState: state };
    root.analysis = analysis(2, [candidate(3, 3, 0), candidate(4, 4, 1)]);
    const child: GameNode = { id: 'c', parent: root, children: [], move: { x: 4, y: 4, player: 'black' }, gameState: state };
    child.analysis = analysis(-2, []);
    root.children.push(child);

    expect(classifyNodeMoveQuality(child, ladder)).toBe('mistake');
    expect(classifyNodeMoveQuality(root, ladder)).toBeNull();
  });

  it('is Best for the engine’s first choice', () => {
    const root: GameNode = { id: 'r', parent: null, children: [], move: null, gameState: state };
    root.analysis = analysis(2, [candidate(3, 3, 0)]);
    const child: GameNode = { id: 'c', parent: root, children: [], move: { x: 3, y: 3, player: 'black' }, gameState: state };
    child.analysis = analysis(0.4, []);

    expect(classifyNodeMoveQuality(child, ladder)).toBe('best');
  });
});
