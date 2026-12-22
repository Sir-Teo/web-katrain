import { describe, expect, it } from 'vitest';
import type { CandidateMove, GameNode, GameState, Player } from '../src/types';
import type { MoveReportEntry } from '../src/utils/gameReport';
import { keyMomentImportance, levelCandidateNodeIds, selectKeyMoments } from '../src/utils/keyMoments';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { scaleEvalThresholds } from '../src/utils/studentLevel';

const SIZE = 19;
const EMPTY_BOARD: GameState['board'] = Array.from({ length: SIZE }, () => Array<null>(SIZE).fill(null));

const best = (x: number, y: number, pv: string[] = ['D4', 'Q16']): CandidateMove => ({
  x,
  y,
  winRate: 0.5,
  scoreLead: 0,
  visits: 100,
  pointsLost: 0,
  order: 0,
  pv,
});

/**
 * One report entry, the shape `computeGameReport` hands over: the node with
 * its move and a parent, the points lost, and the win rates from Black's side.
 */
const entry = (args: {
  moveNumber: number;
  player?: Player;
  x: number;
  y: number;
  pointsLost: number;
  /** Black's win rate before and after the move. */
  winRateBefore?: number;
  winRateAfter?: number;
  isTopMove?: boolean;
  bestAt?: { x: number; y: number };
}): MoveReportEntry => {
  const player = args.player ?? (args.moveNumber % 2 === 1 ? 'black' : 'white');
  const state: GameState = {
    board: EMPTY_BOARD,
    currentPlayer: player,
    moveHistory: [],
    capturedBlack: 0,
    capturedWhite: 0,
    komi: 6.5,
  };
  const parent: GameNode = { id: `p${args.moveNumber}`, parent: null, children: [], move: null, gameState: state };
  const node: GameNode = {
    id: `n${args.moveNumber}`,
    parent,
    children: [],
    move: { x: args.x, y: args.y, player },
    gameState: state,
  };
  parent.children.push(node);
  const winRateBefore = args.winRateBefore ?? 0.5;
  const winRateAfter = args.winRateAfter ?? 0.5;
  const winRateDelta = winRateAfter - winRateBefore;
  const top = best(args.bestAt?.x ?? 15, args.bestAt?.y ?? 3);
  return {
    node,
    moveNumber: args.moveNumber,
    player,
    move: '',
    pointsLost: args.pointsLost,
    pointsGained: 0,
    scoreBefore: 0,
    scoreAfter: 0,
    scoreDelta: 0,
    scoreSwing: args.pointsLost,
    winRateBefore,
    winRateAfter,
    winRateDelta,
    winRateSwing: player === 'black' ? winRateDelta : -winRateDelta,
    phase: 'middleGame',
    topMove: 'Q16',
    topCandidate: top,
    isTopMove: args.isTopMove ?? false,
    pv: top.pv,
  };
};

const select = (entries: MoveReportEntry[], options: { count?: number; player?: 'all' | Player; thresholds?: readonly number[] } = {}) =>
  selectKeyMoments({
    entries,
    thresholds: options.thresholds ?? DEFAULT_EVAL_THRESHOLDS,
    boardSize: SIZE,
    count: options.count,
    player: options.player,
  });

describe('selectKeyMoments', () => {
  it('picks the biggest losses, then hands them back in the order they were played', () => {
    const entries = [
      entry({ moveNumber: 10, x: 2, y: 2, pointsLost: 4 }),
      entry({ moveNumber: 30, x: 16, y: 16, pointsLost: 9 }),
      entry({ moveNumber: 50, x: 2, y: 16, pointsLost: 2 }),
      entry({ moveNumber: 70, x: 16, y: 2, pointsLost: 7 }),
      entry({ moveNumber: 90, x: 9, y: 9, pointsLost: 0.2 }),
    ];

    const moments = select(entries, { count: 3 });

    expect(moments.map((moment) => moment.moveNumber)).toEqual([10, 30, 70]);
    // Rank says which mattered most; order is the order to step through them.
    expect(moments.map((moment) => moment.rank)).toEqual([3, 1, 2]);
    expect(moments[1]).toMatchObject({ band: 'blunder', moveLabel: 'R3', bestLabel: 'Q16', parentNodeId: 'p30' });
  });

  it('honours the requested count, from one up to five', () => {
    const entries = Array.from({ length: 8 }, (_, index) =>
      entry({ moveNumber: 10 + index * 20, x: (index * 5) % 19, y: (index * 7) % 19, pointsLost: 3 + index }));

    expect(select(entries, { count: 1 })).toHaveLength(1);
    expect(select(entries, { count: 4 })).toHaveLength(4);
    expect(select(entries, { count: 5 })).toHaveLength(5);
    // Not a mistake list in disguise: more than five is clamped.
    expect(select(entries, { count: 50 })).toHaveLength(5);
  });

  it('filters by player', () => {
    const entries = [
      entry({ moveNumber: 11, player: 'black', x: 2, y: 2, pointsLost: 5 }),
      entry({ moveNumber: 40, player: 'white', x: 16, y: 16, pointsLost: 8 }),
      entry({ moveNumber: 61, player: 'black', x: 16, y: 2, pointsLost: 3.5 }),
    ];

    expect(select(entries, { player: 'black' }).map((moment) => moment.player)).toEqual(['black', 'black']);
    expect(select(entries, { player: 'white' }).map((moment) => moment.moveNumber)).toEqual([40]);
    expect(select(entries, { player: 'all' })).toHaveLength(3);
  });

  it('lets a small loss that swung a close game outrank a bigger one in a decided game', () => {
    const entries = [
      // Ten points thrown away while 99% ahead changes nothing.
      entry({ moveNumber: 150, player: 'black', x: 3, y: 3, pointsLost: 10, winRateBefore: 0.99, winRateAfter: 0.98 }),
      // Three points that turned an even game into a losing one.
      entry({ moveNumber: 80, player: 'black', x: 15, y: 15, pointsLost: 3, winRateBefore: 0.52, winRateAfter: 0.22 }),
    ];

    const [top] = [...select(entries, { count: 2 })].sort((a, b) => a.rank - b.rank);

    expect(top!.moveNumber).toBe(80);
  });

  it('de-weights points lost once the game was decided, from either side', () => {
    const open = keyMomentImportance({ pointsLost: 8, winRateLost: 0, winRateBefore: 0.5 });
    const winning = keyMomentImportance({ pointsLost: 8, winRateLost: 0, winRateBefore: 0.995 });
    const losing = keyMomentImportance({ pointsLost: 8, winRateLost: 0, winRateBefore: 0.005 });

    expect(open).toBe(8);
    expect(winning).toBeLessThan(open / 2);
    expect(losing).toBeCloseTo(winning);
  });

  it('keeps a move that threw away a won game near the top through its win-rate swing', () => {
    const blewTheWin = keyMomentImportance({ pointsLost: 15, winRateLost: 0.9, winRateBefore: 0.97 });
    const ordinaryBlunder = keyMomentImportance({ pointsLost: 8, winRateLost: 0.2, winRateBefore: 0.5 });

    expect(blewTheWin).toBeGreaterThan(ordinaryBlunder);
  });

  it('lists one local fight once, under its worst move', () => {
    const entries = [
      entry({ moveNumber: 40, x: 3, y: 3, pointsLost: 4 }),
      entry({ moveNumber: 41, x: 4, y: 3, pointsLost: 3 }),
      entry({ moveNumber: 42, x: 3, y: 5, pointsLost: 6 }),
      entry({ moveNumber: 44, x: 5, y: 4, pointsLost: 5 }),
      // Same move numbers' neighbourhood, but across the board: a new fight.
      entry({ moveNumber: 46, x: 15, y: 15, pointsLost: 3.5 }),
    ];

    const moments = select(entries, { count: 5 });

    expect(moments.map((moment) => moment.moveNumber)).toEqual([42, 46]);
    expect(moments[0]!.mergedMoveNumbers).toEqual([40, 41, 44]);
    expect(moments[1]!.mergedMoveNumbers).toEqual([]);
  });

  it('does not merge moves in the same corner when the game moved on in between', () => {
    const entries = [
      entry({ moveNumber: 20, x: 3, y: 3, pointsLost: 4 }),
      entry({ moveNumber: 60, x: 3, y: 4, pointsLost: 5 }),
    ];

    expect(select(entries, { count: 5 })).toHaveLength(2);
  });

  it('skips passes, the engine’s own move, and moves too small to matter', () => {
    const entries = [
      entry({ moveNumber: 10, x: -1, y: -1, pointsLost: 9 }),
      entry({ moveNumber: 20, x: 3, y: 3, pointsLost: 5, isTopMove: true }),
      entry({ moveNumber: 30, x: 15, y: 3, pointsLost: 0.4 }),
      // Best move is a pass: nothing on the board to find.
      entry({ moveNumber: 40, x: 9, y: 9, pointsLost: 6, bestAt: { x: -1, y: -1 } }),
    ];

    expect(select(entries)).toEqual([]);
  });

  it('returns nothing for a clean game rather than inventing moments', () => {
    const entries = Array.from({ length: 30 }, (_, index) =>
      entry({ moveNumber: index + 1, x: index % 19, y: (index * 3) % 19, pointsLost: 0.3 }));

    expect(select(entries)).toEqual([]);
  });

  it('judges by the ladder it is given, so a weaker student sees fewer, bigger moments', () => {
    const entries = [
      entry({ moveNumber: 10, x: 3, y: 3, pointsLost: 2 }),
      entry({ moveNumber: 30, x: 15, y: 15, pointsLost: 4 }),
      entry({ moveNumber: 50, x: 3, y: 15, pointsLost: 12 }),
    ];
    const fifteenKyu = scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '15k');

    expect(select(entries, { count: 5 }).map((moment) => moment.band)).toEqual(['inaccuracy', 'mistake', 'blunder']);
    const forStudent = select(entries, { count: 5, thresholds: fifteenKyu });
    expect(forStudent.map((moment) => moment.moveNumber)).toEqual([30, 50]);
    expect(forStudent.map((moment) => moment.band)).toEqual(['inaccuracy', 'mistake']);
  });

  it('still offers a modest loss that swung the win rate, whatever the ladder says', () => {
    const entries = [
      entry({ moveNumber: 120, player: 'black', x: 3, y: 3, pointsLost: 2, winRateBefore: 0.55, winRateAfter: 0.3 }),
      // The same swing on a move the ladder calls Best is not put as a question.
      entry({ moveNumber: 160, player: 'black', x: 15, y: 15, pointsLost: 1, winRateBefore: 0.55, winRateAfter: 0.3 }),
    ];

    const moments = select(entries, { thresholds: scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '20k') });
    expect(moments.map((moment) => [moment.moveNumber, moment.band])).toEqual([[120, 'good']]);
  });

  it('carries the engine line from the position, best move first', () => {
    const [moment] = select([entry({ moveNumber: 10, x: 3, y: 3, pointsLost: 5 })]);

    expect(moment!.pv).toEqual(['D4', 'Q16']);
    expect(moment!.best).toEqual({ x: 15, y: 3 });
  });
});

describe('key moments weighted for the student\'s level', () => {
  const entries = [
    entry({ moveNumber: 20, x: 2, y: 2, pointsLost: 6 }),
    entry({ moveNumber: 60, x: 16, y: 16, pointsLost: 5 }),
    entry({ moveNumber: 100, x: 2, y: 16, pointsLost: 25 }),
  ];
  const pick = (levelChances?: Record<string, { own: number; stronger: number }>, count = 2) =>
    selectKeyMoments({ entries, thresholds: DEFAULT_EVAL_THRESHOLDS, boardSize: SIZE, count, levelChances });

  it('prefers the mistake a stronger player would avoid over a slightly dearer one they also make', () => {
    expect(pick().map((m) => m.moveNumber)).toEqual([20, 100]);
    const chances = { n20: { own: 0.3, stronger: 0.3 }, n60: { own: 0.3, stronger: 0.05 } };
    const moments = pick(chances);
    expect(moments.map((m) => m.moveNumber)).toEqual([60, 100]);
    expect(moments[0]!.levelChance).toEqual(chances.n60);
    expect(moments[1]!.levelChance).toBeUndefined();
  });

  it('never lets the level push out the move that lost the game', () => {
    const chances = { n60: { own: 0.9, stronger: 0 }, n100: { own: 0, stronger: 0.9 } };
    expect(pick(chances, 1).map((m) => m.moveNumber)).toEqual([100]);
  });

  it('asks about the mistakes only, dearest first', () => {
    const withGood = [...entries, entry({ moveNumber: 120, x: 9, y: 9, pointsLost: 0.1 })];
    const args = { entries: withGood, thresholds: DEFAULT_EVAL_THRESHOLDS, boardSize: SIZE };
    expect(levelCandidateNodeIds(args)).toEqual(['n100', 'n20', 'n60']);
    expect(levelCandidateNodeIds({ ...args, player: 'black' })).toEqual([]);
  });
});
