import { afterEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import {
  classifyMoveByRankAndPolicy,
  computeGameReport,
  describeStudyFocusEntry,
  describeReportSwing,
  formatPolicyRank,
  GAME_REPORT_PHASES,
  getPhaseAnalysisMoveRange,
  getMovePhase,
  getPhaseThresholds,
  getPointLossBucket,
  getReportRecoveries,
  getReportStudyFocus,
  getReportTurningPoints,
  sortMoveReportEntries,
  type GameReport,
  type MoveReportEntry,
  type MovePolicyCategory, humanPolicyStats,} from '../src/utils/gameReport';
import type { AnalysisResult, CandidateMove } from '../src/types';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';

const EMPTY_TERRITORY: number[][] = Array.from({ length: 19 }, () => Array.from({ length: 19 }, () => 0));

function analysis(args: {
  rootScoreLead: number;
  rootWinRate: number;
  moves?: CandidateMove[];
  rootVisits?: number;
  boardSize?: number;
}): AnalysisResult {
  const boardSize = args.boardSize;
  return {
    rootWinRate: args.rootWinRate,
    rootScoreLead: args.rootScoreLead,
    rootVisits: args.rootVisits,
    moves: args.moves ?? [],
    territory: boardSize
      ? Array.from({ length: boardSize }, () => Array.from({ length: boardSize }, () => 0))
      : EMPTY_TERRITORY,
    policy: undefined,
    ownershipStdev: undefined,
  };
}

function buildAnalyzedPassGame(boardSize: 9 | 13 | 19, moves: number): void {
  const store = useGameStore.getState();
  store.startNewGame({ komi: 6.5, rules: 'japanese', boardSize, handicap: 0 });

  let scoreLead = 0;
  for (let idx = 0; idx < moves; idx++) {
    const state = useGameStore.getState();
    const parent = state.currentNode;
    const player = state.currentPlayer;
    const loss = idx + 1;
    const nextScoreLead = player === 'black' ? scoreLead - loss : scoreLead + loss;

    parent.analysis = analysis({
      rootScoreLead: scoreLead,
      rootWinRate: 0.5,
      boardSize,
      // The engine prefers a board point, so each pass is a real loss: the
      // engine's own first choice loses nothing however the score moves.
      moves: [
        { x: 0, y: 0, winRate: 0.5, scoreLead, visits: 100, pointsLost: 0, order: 0, prior: 0.9 },
        { x: -1, y: -1, winRate: 0.5, scoreLead: nextScoreLead, visits: 10, pointsLost: loss, order: 1, prior: 0.1 },
      ],
    });
    state.passTurn();
    useGameStore.getState().currentNode.analysis = analysis({
      rootScoreLead: nextScoreLead,
      rootWinRate: 0.5,
      rootVisits: 100,
      boardSize,
    });
    scoreLead = nextScoreLead;
  }
}

function reportEntry(args: {
  moveNumber: number;
  pointsLost: number;
  pointsGained?: number;
  winRateSwing?: number;
  scoreSwing?: number;
  category?: MovePolicyCategory;
  relativePrior?: number;
  rank?: number;
}): MoveReportEntry {
  return {
    node: {} as MoveReportEntry['node'],
    moveNumber: args.moveNumber,
    player: 'black',
    move: 'D4',
    pointsLost: args.pointsLost,
    pointsGained: args.pointsGained ?? 0,
    scoreBefore: 0,
    scoreAfter: args.scoreSwing ?? args.pointsLost,
    scoreDelta: args.scoreSwing ?? args.pointsLost,
    scoreSwing: Math.abs(args.scoreSwing ?? args.pointsLost),
    winRateBefore: 0.5,
    winRateAfter: 0.5 + (args.winRateSwing ?? 0),
    winRateDelta: args.winRateSwing ?? 0,
    winRateSwing: args.winRateSwing ?? 0,
    phase: 'opening',
    policy: args.category
      ? {
          rank: args.rank ?? 1,
          playedPrior: args.relativePrior ?? 1,
          topPrior: 1,
          relativePrior: args.relativePrior ?? 1,
          category: args.category,
        }
      : undefined,
  };
}

function reportForFocus(args: {
  blackWeighted?: number;
  whiteWeighted?: number;
  blackPolicyAccuracy?: number;
  whitePolicyAccuracy?: number;
  blackEntries?: MoveReportEntry[];
  whiteEntries?: MoveReportEntry[];
  blackPolicy?: Partial<NonNullable<GameReport['stats']['black']['policyDistribution']>>;
  whitePolicy?: Partial<NonNullable<GameReport['stats']['white']['policyDistribution']>>;
}): GameReport {
  const distribution = (
    partial?: Partial<NonNullable<GameReport['stats']['black']['policyDistribution']>>
  ): NonNullable<GameReport['stats']['black']['policyDistribution']> => ({
    aiMove: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    total: 0,
    ...partial,
  });
  const blackEntries = args.blackEntries ?? [];
  const whiteEntries = args.whiteEntries ?? [];
  return {
    thresholds: [12, 6, 3, 1.5, 0.5, 0],
    labels: ['>= 12', '>= 6', '>= 3', '>= 1.5', '>= 0.5', '< 0.5'],
    histogram: Array.from({ length: 6 }, () => ({ black: 0, white: 0 })),
    moveEntries: [...blackEntries, ...whiteEntries],
    movesInFilter: blackEntries.length + whiteEntries.length,
    stats: {
      black: {
        numMoves: blackEntries.length,
        weightedPtLoss: args.blackWeighted,
        meanPtLoss: args.blackWeighted,
        maxPtLoss: Math.max(0, ...blackEntries.map((entry) => entry.pointsLost)),
        policyAccuracy: args.blackPolicyAccuracy,
        policyDistribution: distribution(args.blackPolicy),
      },
      white: {
        numMoves: whiteEntries.length,
        weightedPtLoss: args.whiteWeighted,
        meanPtLoss: args.whiteWeighted,
        maxPtLoss: Math.max(0, ...whiteEntries.map((entry) => entry.pointsLost)),
        policyAccuracy: args.whitePolicyAccuracy,
        policyDistribution: distribution(args.whitePolicy),
      },
    },
  };
}

describe('computeGameReport', () => {
  afterEach(() => {
    useGameStore.getState().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
  });

  it('provides deliberate compact phase labels for narrow report controls', () => {
    expect(GAME_REPORT_PHASES.map(({ label, compactLabel }) => [label, compactLabel])).toEqual([
      ['Entire Game', 'All'],
      ['Opening', 'Opening'],
      ['Middle Game', 'Middle'],
      ['Endgame', 'Endgame'],
    ]);
  });

  it('computes KaTrain-style stats and histogram from analyzed moves', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(0, 0); // B
    store.playMove(1, 0); // W

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;
    const n2 = n1.children[0]!;

    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      moves: [
        { x: 0, y: 0, winRate: 0.55, scoreLead: 0.0, visits: 100, pointsLost: 0, order: 0, prior: 0.6 },
        { x: 2, y: 2, winRate: 0.54, scoreLead: -1.0, visits: 50, pointsLost: 1.0, order: 1, prior: 0.4 },
      ],
    });
    n1.analysis = analysis({
      rootScoreLead: -5,
      rootWinRate: 0.42,
      moves: [
        { x: 1, y: 0, winRate: 0.52, scoreLead: -5.0, visits: 80, pointsLost: 0, order: 0, prior: 0.7 },
        { x: -1, y: -1, winRate: 0.51, scoreLead: -4.8, visits: 20, pointsLost: 0.2, order: 1, prior: 0.3 },
      ],
    });
    n2.analysis = analysis({
      rootScoreLead: -6,
      rootWinRate: 0.47,
      rootVisits: 100,
    });

    const thresholds = [12, 6, 3, 1.5, 0.5, 0];
    const report = computeGameReport({ currentNode: root, thresholds });

    expect(report.stats.black.numMoves).toBe(1);
    expect(report.stats.white.numMoves).toBe(1);

    expect(report.stats.black.aiTopMove).toBe(1);
    expect(report.stats.white.aiTopMove).toBe(1);
    expect(report.stats.black.aiTop5Move).toBe(1);
    expect(report.stats.white.aiTop5Move).toBe(1);
    expect(report.stats.black.aiApprovedMove).toBe(1);
    expect(report.stats.white.aiApprovedMove).toBe(1);
    expect(report.stats.black.policyAccuracy).toBe(100);
    expect(report.stats.white.policyAccuracy).toBe(100);
    expect(report.stats.black.policyDistribution).toMatchObject({ aiMove: 1, total: 1 });
    expect(report.stats.white.policyDistribution).toMatchObject({ aiMove: 1, total: 1 });
    // Black played the engine's first choice and the score still fell five
    // points across it: the positions were searched apart, so that dip is the
    // search's, not the move's. The engine's own move loses nothing.
    expect(report.stats.black.totalPtSwing).toBe(0);
    expect(report.stats.black.meanPtSwing).toBe(0);
    expect(report.stats.white.totalPtSwing).toBe(1);
    expect(report.stats.white.meanPtSwing).toBe(1);

    // Black's score fell 5 across the engine's top move: no loss -> bucket < 0.5.
    // White points lost: -(( -5 ) - ( -6 )) = -1 -> clamped to 0 -> bucket < 0.5.
    expect(report.histogram[5]!.black).toBe(1);
    expect(report.histogram[5]!.white).toBe(1);
    expect(report.moveEntries.find((entry) => entry.moveNumber === 1)?.topCandidate).toMatchObject({
      x: 0,
      y: 0,
      order: 0,
    });
    expect(report.moveEntries.find((entry) => entry.moveNumber === 1)?.policy).toMatchObject({
      rank: 1,
      category: 'aiMove',
      playedPrior: 0.6,
      topPrior: 0.6,
      relativePrior: 1,
    });
    const blackEntry = report.moveEntries.find((entry) => entry.moveNumber === 1);
    expect(blackEntry).toMatchObject({
      pointsGained: 0,
      scoreBefore: 0,
      scoreAfter: -5,
      scoreDelta: -5,
      scoreSwing: 5,
      winRateBefore: 0.5,
      winRateAfter: 0.42,
    });
    expect(blackEntry?.winRateDelta).toBeCloseTo(-0.08);
    expect(blackEntry?.winRateSwing).toBeCloseTo(-0.08);
    const whiteEntry = report.moveEntries.find((entry) => entry.moveNumber === 2);
    expect(whiteEntry).toMatchObject({
      winRateBefore: 0.42,
      winRateAfter: 0.47,
    });
    expect(whiteEntry?.winRateDelta).toBeCloseTo(0.05);
    expect(whiteEntry?.winRateSwing).toBeCloseTo(-0.05);
    const blackTotal = report.histogram.reduce((acc, row) => acc + row.black, 0);
    const whiteTotal = report.histogram.reduce((acc, row) => acc + row.white, 0);
    expect(blackTotal).toBe(1);
    expect(whiteTotal).toBe(1);
  });

  it('supports KaTrain-style depth_filter fractions', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(0, 0); // B (depth 1)
    store.playMove(1, 0); // W (depth 2)

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;
    const n2 = n1.children[0]!;

    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      moves: [{ x: 0, y: 0, winRate: 0.55, scoreLead: 0.0, visits: 100, pointsLost: 0, order: 0, prior: 1.0 }],
    });
    n1.analysis = analysis({ rootScoreLead: -5, rootWinRate: 0.5, rootVisits: 100 });
    n2.analysis = analysis({ rootScoreLead: -6, rootWinRate: 0.5, rootVisits: 100 });

    const thresholds = [12, 6, 3, 1.5, 0.5, 0];
    const boardSquares = 19 * 19;
    const depthFilter: [number, number] = [0.1 / boardSquares, 1.1 / boardSquares]; // ceil -> [1,2), includes only depth 1.
    const report = computeGameReport({ currentNode: root, thresholds, depthFilter });

    expect(report.stats.black.numMoves).toBe(1);
    expect(report.stats.white.numMoves).toBe(0);
    expect(report.stats.black.aiTopMove).toBe(1);

    const blackTotal = report.histogram.reduce((acc, row) => acc + row.black, 0);
    const whiteTotal = report.histogram.reduce((acc, row) => acc + row.white, 0);
    expect(blackTotal).toBe(1);
    expect(whiteTotal).toBe(0);
  });

  it('does not count quick value-only evals as report-grade analysis', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(0, 0); // B
    store.playMove(1, 0); // W

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;
    const n2 = n1.children[0]!;

    root.analysis = analysis({ rootScoreLead: 0, rootWinRate: 0.5 });
    n1.analysis = analysis({ rootScoreLead: -5, rootWinRate: 0.5 });
    n2.analysis = analysis({ rootScoreLead: -6, rootWinRate: 0.5 });

    const report = computeGameReport({ currentNode: root, thresholds: [12, 6, 3, 1.5, 0.5, 0] });

    expect(report.movesInFilter).toBe(2);
    expect(report.stats.black.numMoves).toBe(0);
    expect(report.stats.white.numMoves).toBe(0);
    expect(report.moveEntries).toHaveLength(0);
  });

  it('uses active branch preferences for report line totals', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee];B[ff])(;W[cc];B[bb])(;W[gg];B[hh]))'));
    store.navigateEnd();
    store.switchToBranchIndex(3);

    const state = useGameStore.getState();
    const root = state.rootNode;
    const black = root.children[0]!;
    const whiteBranch = black.children[2]!;
    const blackBranch = whiteBranch.children[0]!;

    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      boardSize: 9,
      moves: [{ x: 3, y: 3, winRate: 0.5, scoreLead: 0, visits: 100, pointsLost: 0, order: 0, prior: 1 }],
    });
    black.analysis = analysis({
      rootScoreLead: -1,
      rootWinRate: 0.5,
      boardSize: 9,
      moves: [{ x: 6, y: 6, winRate: 0.5, scoreLead: -1, visits: 100, pointsLost: 0, order: 0, prior: 1 }],
    });
    whiteBranch.analysis = analysis({
      rootScoreLead: -1,
      rootWinRate: 0.5,
      boardSize: 9,
      moves: [{ x: 7, y: 7, winRate: 0.5, scoreLead: -1, visits: 100, pointsLost: 0, order: 0, prior: 1 }],
    });
    blackBranch.analysis = analysis({
      rootScoreLead: -2,
      rootWinRate: 0.5,
      rootVisits: 100,
      boardSize: 9,
    });

    const report = computeGameReport({
      currentNode: root,
      activeBranchChildIds: state.activeBranchChildIds,
      thresholds: [12, 6, 3, 1.5, 0.5, 0],
    });

    expect(report.movesInFilter).toBe(3);
    expect(report.moveEntries.map((entry) => entry.move)).toEqual(['D6', 'G3', 'H2']);
  });

  it('skips mixed parent MCTS and child quick evals', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(0, 0); // B

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;

    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      moves: [{ x: 0, y: 0, winRate: 0.55, scoreLead: 0.0, visits: 100, pointsLost: 0, order: 0, prior: 1.0 }],
    });
    n1.analysis = analysis({ rootScoreLead: -5, rootWinRate: 0.5 });

    const report = computeGameReport({ currentNode: root, thresholds: [12, 6, 3, 1.5, 0.5, 0] });

    expect(report.movesInFilter).toBe(1);
    expect(report.stats.black.numMoves).toBe(0);
    expect(report.moveEntries).toHaveLength(0);
  });

  it('matches Kaya report phase cutoffs for 9x9, 13x13, and 19x19', () => {
    expect(getPhaseThresholds(9)).toEqual({ openingEnd: 15, middleEnd: 40 });
    expect(getPhaseThresholds(13)).toEqual({ openingEnd: 30, middleEnd: 80 });
    expect(getPhaseThresholds(19)).toEqual({ openingEnd: 50, middleEnd: 150 });

    expect(getMovePhase(15, 9)).toBe('opening');
    expect(getMovePhase(16, 9)).toBe('middleGame');
    expect(getMovePhase(40, 9)).toBe('middleGame');
    expect(getMovePhase(41, 9)).toBe('endgame');

    expect(getMovePhase(50, 19)).toBe('opening');
    expect(getMovePhase(51, 19)).toBe('middleGame');
    expect(getMovePhase(150, 19)).toBe('middleGame');
    expect(getMovePhase(151, 19)).toBe('endgame');
  });

  it('converts report phases to 0-indexed analysis ranges', () => {
    expect(getPhaseAnalysisMoveRange(9, 'all')).toBeNull();
    expect(getPhaseAnalysisMoveRange(9, 'opening')).toEqual([0, 14]);
    expect(getPhaseAnalysisMoveRange(9, 'middleGame')).toEqual([15, 39]);
    expect(getPhaseAnalysisMoveRange(9, 'endgame')).toEqual([40, Number.MAX_SAFE_INTEGER]);
  });

  it('maps point loss values to labeled report buckets', () => {
    const thresholds = [12, 6, 3, 1.5, 0.5, 0];
    expect(getPointLossBucket(13, thresholds)).toBe(0);
    expect(getPointLossBucket(6, thresholds)).toBe(1);
    expect(getPointLossBucket(5.9, thresholds)).toBe(2);
    expect(getPointLossBucket(0.4, thresholds)).toBe(5);
    expect(getPointLossBucket(-2, thresholds)).toBe(5);
  });

  it('classifies policy quality using the better of rank and relative probability', () => {
    expect(classifyMoveByRankAndPolicy(1, 0.2)).toBe('aiMove');
    expect(classifyMoveByRankAndPolicy(5, 0.55)).toBe('good');
    expect(classifyMoveByRankAndPolicy(12, 0.15)).toBe('inaccuracy');
    expect(classifyMoveByRankAndPolicy(21, 0.03)).toBe('mistake');
    expect(classifyMoveByRankAndPolicy(0, 0)).toBe('blunder');
  });

  it('adds policy rank and relative-prior cues to report entries', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(15, 3); // B Q16

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;

    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      moves: [
        { x: 3, y: 15, winRate: 0.55, scoreLead: 1, visits: 100, pointsLost: 0, order: 0, prior: 0.4 },
        { x: 10, y: 10, winRate: 0.54, scoreLead: 0.4, visits: 80, pointsLost: 0.2, order: 1, prior: 0.3 },
        { x: 11, y: 10, winRate: 0.53, scoreLead: 0.2, visits: 70, pointsLost: 0.4, order: 2, prior: 0.26 },
        { x: 12, y: 10, winRate: 0.52, scoreLead: 0.1, visits: 60, pointsLost: 0.5, order: 3, prior: 0.24 },
        { x: 15, y: 3, winRate: 0.51, scoreLead: -2.4, visits: 50, pointsLost: 2.4, order: 4, prior: 0.22 },
      ],
    });
    n1.analysis = analysis({
      rootScoreLead: -2.4,
      rootWinRate: 0.5,
      rootVisits: 100,
    });

    const report = computeGameReport({ currentNode: root, thresholds: [12, 6, 3, 1.5, 0.5, 0] });
    expect(report.moveEntries[0]).toMatchObject({
      move: 'Q16',
      topMove: 'D4',
      policy: {
        rank: 5,
        category: 'good',
        playedPrior: 0.22,
        topPrior: 0.4,
      },
    });
    expect(report.moveEntries[0]?.policy?.relativePrior).toBeCloseTo(0.55);
    expect(report.stats.black.policyAccuracy).toBe(80);
    expect(report.stats.black.aiTop5Move).toBe(1);
    expect(report.stats.black.aiApprovedMove).toBe(0);
    expect(report.stats.black.policyDistribution).toMatchObject({
      good: 1,
      total: 1,
    });
  });

  it('can sort report entries by loss or Kaya-style policy severity', () => {
    const entries = [
      reportEntry({ moveNumber: 1, pointsLost: 10, category: 'good', relativePrior: 0.55, rank: 3 }),
      reportEntry({ moveNumber: 2, pointsLost: 2, category: 'blunder', relativePrior: 0, rank: 0 }),
      reportEntry({ moveNumber: 3, pointsLost: 3, category: 'mistake', relativePrior: 0.03, rank: 21 }),
      reportEntry({ moveNumber: 4, pointsLost: 20 }),
      reportEntry({ moveNumber: 5, pointsLost: 1, category: 'mistake', relativePrior: 0.01, rank: 18 }),
    ];

    expect(sortMoveReportEntries(entries, 'loss').map((entry) => entry.moveNumber)).toEqual([4, 1, 3, 2, 5]);
    expect(sortMoveReportEntries(entries, 'policy').map((entry) => entry.moveNumber)).toEqual([2, 5, 3, 1, 4]);
    expect(entries.map((entry) => entry.moveNumber)).toEqual([1, 2, 3, 4, 5]);
  });

  it('finds critical score swings by magnitude', () => {
    const entries = [
      reportEntry({ moveNumber: 1, pointsLost: 1, scoreSwing: 4.9 }),
      reportEntry({ moveNumber: 2, pointsLost: 2, scoreSwing: 7 }),
      reportEntry({ moveNumber: 3, pointsLost: 3, scoreSwing: -9 }),
      reportEntry({ moveNumber: 4, pointsLost: 4, scoreSwing: 7 }),
    ];

    expect(getReportTurningPoints(entries, 5, 3).map((entry) => entry.moveNumber)).toEqual([3, 2, 4]);
  });

  it('finds point-gaining recovery moves by gain', () => {
    const entries = [
      reportEntry({ moveNumber: 1, pointsLost: 0, pointsGained: 1.4 }),
      reportEntry({ moveNumber: 2, pointsLost: 0, pointsGained: 3 }),
      reportEntry({ moveNumber: 3, pointsLost: 0, pointsGained: 2 }),
      reportEntry({ moveNumber: 4, pointsLost: 0, pointsGained: 3 }),
    ];

    expect(getReportRecoveries(entries, 1.5, 3).map((entry) => entry.moveNumber)).toEqual([2, 4, 3]);
  });

  it('selects an actionable report study focus from the weakest phase and player', () => {
    const opening = reportForFocus({
      blackWeighted: 1,
      blackEntries: [reportEntry({ moveNumber: 12, pointsLost: 1 })],
    });
    const middleEntry = {
      ...reportEntry({ moveNumber: 72, pointsLost: 6, category: 'blunder', relativePrior: 0, rank: 0 }),
      topMove: 'D4',
    };
    const middle = reportForFocus({
      blackWeighted: 4,
      blackPolicyAccuracy: 20,
      blackEntries: [middleEntry],
      blackPolicy: { blunder: 1, total: 1 },
      whiteWeighted: 1,
      whiteEntries: [reportEntry({ moveNumber: 73, pointsLost: 1 })],
    });

    const focus = getReportStudyFocus({
      reportsByPhase: { opening, middleGame: middle },
      phaseFilter: 'all',
      playerFilter: 'all',
    });

    expect(focus).toMatchObject({
      phase: 'middleGame',
      player: 'black',
      issueLabel: 'Review move 72: 6.0 points lost',
      topEntry: { moveNumber: 72, topMove: 'D4' },
      policyProblem: { category: 'blunder', count: 1, ratio: 1 },
    });
    expect(focus?.beginnerTip).toContain('Replay move 72');
    expect(focus?.beginnerTip).toContain('D4');
    expect(focus?.proTip).toContain('middle game');
  });

  it('respects phase and player filters when choosing report study focus', () => {
    const opening = reportForFocus({
      blackWeighted: 8,
      blackEntries: [reportEntry({ moveNumber: 2, pointsLost: 8 })],
      whiteWeighted: 2,
      whiteEntries: [reportEntry({ moveNumber: 3, pointsLost: 2 })],
    });
    const middle = reportForFocus({
      whiteWeighted: 4,
      whiteEntries: [reportEntry({ moveNumber: 80, pointsLost: 4 })],
    });

    const focus = getReportStudyFocus({
      reportsByPhase: { opening, middleGame: middle },
      phaseFilter: 'opening',
      playerFilter: 'white',
    });

    expect(focus).toMatchObject({
      phase: 'opening',
      player: 'white',
      issueLabel: 'Tighten consistency: 2.0 weighted loss',
    });
  });

  it('returns no study focus until report-grade moves exist', () => {
    expect(getReportStudyFocus({ reportsByPhase: {} })).toBeNull();
    expect(getReportStudyFocus({ reportsByPhase: { all: reportForFocus({}) } })).toBeNull();
  });

  it('describes swings from the player perspective', () => {
    expect(describeReportSwing(reportEntry({ moveNumber: 1, pointsLost: 5, scoreSwing: -5 }))).toBe(
      'Black loses 5.0 points'
    );
    expect(
      describeReportSwing({
        ...reportEntry({ moveNumber: 2, pointsLost: 0, pointsGained: 1, scoreSwing: -1 }),
        player: 'white',
        scoreBefore: -5,
        scoreAfter: -6,
        scoreDelta: -1,
        scoreSwing: 1,
      })
    ).toBe('White gains 1.0 points');
    expect(
      describeReportSwing({
        ...reportEntry({ moveNumber: 3, pointsLost: 0, pointsGained: 3, scoreSwing: 3 }),
        scoreBefore: -1,
        scoreAfter: 2,
        scoreDelta: 3,
        scoreSwing: 3,
      })
    ).toBe('Black takes the lead');
  });

  it('filters report totals and top mistakes by phase', () => {
    buildAnalyzedPassGame(9, 42);

    const root = useGameStore.getState().rootNode;
    const thresholds = [12, 6, 3, 1.5, 0.5, 0];
    const all = computeGameReport({ currentNode: root, thresholds, phaseFilter: 'all' });
    const opening = computeGameReport({ currentNode: root, thresholds, phaseFilter: 'opening' });
    const middle = computeGameReport({ currentNode: root, thresholds, phaseFilter: 'middleGame' });
    const endgame = computeGameReport({ currentNode: root, thresholds, phaseFilter: 'endgame' });

    expect(all.movesInFilter).toBe(42);
    expect(opening.movesInFilter + middle.movesInFilter + endgame.movesInFilter).toBe(all.movesInFilter);
    expect(opening.moveEntries.map((entry) => entry.moveNumber)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(middle.moveEntries[0]?.moveNumber).toBe(16);
    expect(middle.moveEntries.at(-1)?.moveNumber).toBe(40);
    expect(endgame.moveEntries.map((entry) => entry.moveNumber)).toEqual([41, 42]);

    const middleMistakes = [...middle.moveEntries].sort((a, b) => b.pointsLost - a.pointsLost);
    expect(middleMistakes.slice(0, 3).map((entry) => entry.moveNumber)).toEqual([40, 39, 38]);
  });
});

describe('formatPolicyRank', () => {
  it('shows the rank when the engine gave the move one', () => {
    expect(formatPolicyRank(1)).toBe('#1');
    expect(formatPolicyRank(17)).toBe('#17');
  });

  it('says unranked rather than printing a bare question mark', () => {
    // The critical-swing chips used to render `#${rank || '?'}`, so a move the
    // engine never ranked read as "Blunder #?" — a rendering fault, not data —
    // while the mistake rows described the same state as "unranked".
    expect(formatPolicyRank(undefined)).toBe('unranked');
    expect(formatPolicyRank(null)).toBe('unranked');
  });

  it('treats rank 0 as absent because policy ranks are 1-based', () => {
    expect(formatPolicyRank(0)).toBe('unranked');
  });
});

describe('humanPolicyStats', () => {
  it('reports how likely the played move was for the configured rank', () => {
    // A 9x9 human policy where the played move is the third most likely choice.
    const policy = new Float32Array(9 * 9 + 1).fill(-1);
    policy[0] = 0.5; // (0,0)
    policy[10] = 0.3; // (1,1)
    policy[20] = 0.15; // (2,2)
    const stats = humanPolicyStats({ move: { x: 2, y: 2 }, humanPolicy: policy, boardSize: 9 })!;
    expect(stats.prior).toBeCloseTo(0.15, 6);
    expect(stats.rank).toBe(3);
  });

  it('handles a pass and an unlisted move', () => {
    const policy = new Float32Array(9 * 9 + 1).fill(-1);
    policy[9 * 9] = 0.2; // pass
    const pass = humanPolicyStats({ move: { x: -1, y: -1 }, humanPolicy: policy, boardSize: 9 })!;
    expect(pass.prior).toBeCloseTo(0.2, 6);
    expect(pass.rank).toBe(1);

    // Illegal or unscored points stay at -1 and produce nothing rather than a zero.
    expect(humanPolicyStats({ move: { x: 4, y: 4 }, humanPolicy: policy, boardSize: 9 })).toBeNull();
  });

  it('reports nothing without the human network', () => {
    expect(humanPolicyStats({ move: { x: 3, y: 3 }, humanPolicy: undefined, boardSize: 9 })).toBeNull();
  });
});

describe('the study-focus row', () => {
  const entry = (over: Partial<MoveReportEntry>): MoveReportEntry => ({
    node: null as never,
    moveNumber: 1,
    player: 'black',
    move: 'R16',
    pointsLost: 0,
    pointsGained: 0,
    scoreBefore: 0,
    scoreAfter: 0,
    scoreDelta: 0,
    scoreSwing: 0,
    winRateBefore: 0.5,
    winRateAfter: 0.5,
    winRateDelta: 0,
    winRateSwing: 0,
    phase: 'opening',
    ...over,
  });

  it('does not report a loss on a move that lost nothing', () => {
    // The row is the phase's worst move, which on a clean game gave up nothing.
    // It used to print a hardcoded minus in the danger colour: "-0.00".
    const described = describeStudyFocusEntry(entry({ pointsLost: 0 }));

    expect(described.lostPoints).toBe(false);
    expect(described.lossLabel).toBe('No points lost');
    expect(described.lossLabel).not.toContain('0.00');
  });

  it('reports a real loss with a minus sign', () => {
    const described = describeStudyFocusEntry(entry({ pointsLost: 4.25 }));

    expect(described.lostPoints).toBe(true);
    expect(described.lossLabel).toBe('\u22124.25');
  });

  it('does not correct a move with itself', () => {
    // "Engine preferred R16" under a move that was R16.
    expect(describeStudyFocusEntry(entry({ move: 'R16', topMove: 'R16' })).engineLabel).toBe(
      "The engine's own move"
    );
    expect(describeStudyFocusEntry(entry({ move: 'R16', isTopMove: true })).engineLabel).toBe(
      "The engine's own move"
    );
    expect(describeStudyFocusEntry(entry({ move: 'R16', topMove: 'D4' })).engineLabel).toBe(
      'Engine preferred D4'
    );
    expect(describeStudyFocusEntry(entry({ move: 'R16' })).engineLabel).toBe(
      'No engine preference recorded'
    );
  });
});

describe('falling back to the shared threshold table', () => {
  afterEach(() => {
    useGameStore.getState().resetGame();
  });

  /**
   * Every other call in this file passes thresholds explicitly, so the branch
   * that reaches for the default was never run here -- which is how it went
   * unnoticed that `gameReport.ts` held two more copies of the six numbers in
   * exactly that branch. They now come from `DEFAULT_EVAL_THRESHOLDS`, and this
   * pins that the fallback still grades a game identically to passing the table
   * in by hand.
   */
  const buildScoredGame = () => {
    const store = useGameStore.getState();
    store.resetGame();
    store.playMove(0, 0); // B
    store.playMove(1, 0); // W

    const root = useGameStore.getState().rootNode;
    const n1 = root.children[0]!;
    const n2 = n1.children[0]!;
    // Candidates are what make a node report-ready, so each parent carries them.
    root.analysis = analysis({
      rootScoreLead: 0,
      rootWinRate: 0.5,
      rootVisits: 100,
      moves: [
        { x: 5, y: 5, winRate: 0.55, scoreLead: 0, visits: 100, pointsLost: 0, order: 0, prior: 0.6 },
        { x: 0, y: 0, winRate: 0.44, scoreLead: -7, visits: 50, pointsLost: 7, order: 1, prior: 0.4 },
      ],
    });
    // -7 then -0.4: a blunder for Black, then a small loss for White, so the
    // buckets at either end of the table are both exercised.
    n1.analysis = analysis({
      rootScoreLead: -7,
      rootWinRate: 0.4,
      rootVisits: 100,
      moves: [
        { x: 6, y: 6, winRate: 0.61, scoreLead: 7.4, visits: 100, pointsLost: 0, order: 0, prior: 0.7 },
        { x: 1, y: 0, winRate: 0.6, scoreLead: 7, visits: 40, pointsLost: 0.4, order: 1, prior: 0.3 },
      ],
    });
    n2.analysis = analysis({ rootScoreLead: -7.4, rootWinRate: 0.39, rootVisits: 100 });
    return root;
  };

  it('grades the same with no thresholds as with the table passed in', () => {
    const explicit = computeGameReport({ currentNode: buildScoredGame(), thresholds: [...DEFAULT_EVAL_THRESHOLDS] });
    const fallback = computeGameReport({ currentNode: buildScoredGame(), thresholds: [] });

    expect(fallback.stats).toEqual(explicit.stats);
    expect(fallback.histogram).toEqual(explicit.histogram);
    // And it actually graded something, so this is not two empty reports.
    expect(explicit.stats.black.numMoves).toBe(1);
    expect(explicit.stats.white.numMoves).toBe(1);
  });

  it('buckets a points loss the same way with an empty threshold list', () => {
    for (const pointsLost of [20, 12, 6.5, 3, 1.6, 0.6, 0.1, 0]) {
      expect(getPointLossBucket(pointsLost, []), `${pointsLost} points`).toBe(
        getPointLossBucket(pointsLost, [...DEFAULT_EVAL_THRESHOLDS])
      );
    }
  });
});
