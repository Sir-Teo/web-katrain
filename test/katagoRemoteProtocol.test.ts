import { describe, expect, it } from 'vitest';
import type { BoardState, Move, Player } from '../src/types';
import type { KataGoAnalysisPayload } from '../src/engine/katago/types';
import recordings from './fixtures/katagoAnalysisRecordings.json';
import {
  buildKataGoAnalyzeQuery,
  buildKataGoEvalQuery,
  convertKataGoAnalysis,
  convertKataGoEval,
  kataGoMoveRestrictions,
  reconstructKataGoGame,
  type KataGoAnalysisResponse,
  type KataGoAnalyzeInput,
  type KataGoPerspective,
} from '../src/engine/katago/remoteProtocol';

/*
 * The recordings come from a real KataGo 1.16.4 searching the same two
 * positions twice, deterministically, once with reportAnalysisWinratesAs=BLACK
 * and once with SIDETOMOVE (see the fixture's "source"). White is to move in
 * "w19" and Black in "b9", so the pair pins both directions of the flip.
 */
const responses = recordings as unknown as {
  black: Record<'w19' | 'b9', KataGoAnalysisResponse>;
  sideToMove: Record<'w19' | 'b9', KataGoAnalysisResponse>;
};

const emptyBoard = (size: number): BoardState => Array.from({ length: size }, () => Array<Player | null>(size).fill(null));

/** Board from GTP vertices, e.g. place(19, { B: ['Q16'], W: ['D4'] }). */
function place(size: number, stones: { B?: string[]; W?: string[] }): BoardState {
  const board = emptyBoard(size);
  const letters = 'ABCDEFGHJKLMNOPQRST';
  for (const [color, vertices] of Object.entries(stones)) {
    for (const vertex of vertices ?? []) {
      const x = letters.indexOf(vertex[0]!);
      const y = size - Number(vertex.slice(1));
      board[y]![x] = color === 'B' ? 'black' : 'white';
    }
  }
  return board;
}

const move = (player: Player, x: number, y: number): Move => ({ player, x, y });

/** Compare two payloads number by number; the recordings print about nine digits. */
function expectSamePayload(a: KataGoAnalysisPayload, b: KataGoAnalysisPayload) {
  const flat = (value: unknown): unknown =>
    value instanceof Float32Array ? Array.from(value) : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, Array.isArray(v) ? v.map(flat) : flat(v)]))
      : value;
  const walk = (x: unknown, y: unknown, path: string) => {
    if (typeof x === 'number' && typeof y === 'number') {
      expect(x, path).toBeCloseTo(y, 5);
    } else if (Array.isArray(x) && Array.isArray(y)) {
      expect(x.length, path).toBe(y.length);
      x.forEach((item, i) => walk(item, y[i], `${path}[${i}]`));
    } else if (x && y && typeof x === 'object' && typeof y === 'object') {
      expect(Object.keys(x).sort(), path).toEqual(Object.keys(y).sort());
      for (const key of Object.keys(x)) walk((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key], `${path}.${key}`);
    } else {
      expect(x, path).toEqual(y);
    }
  };
  walk(flat(a), flat(b), 'payload');
}

/** The same response as KataGo would print it from the other side's point of view. */
function asWhitePerspective(response: KataGoAnalysisResponse): KataGoAnalysisResponse {
  const negate = (values?: number[]) => values?.map((v) => -v);
  const root = response.rootInfo!;
  return {
    ...response,
    rootInfo: {
      ...root,
      winrate: 1 - root.winrate!,
      scoreLead: -root.scoreLead!,
      scoreSelfplay: -root.scoreSelfplay!,
      utility: -root.utility!,
      rawWinrate: 1 - root.rawWinrate!,
      rawLead: -root.rawLead!,
      rawScoreSelfplay: -root.rawScoreSelfplay!,
    },
    ownership: negate(response.ownership),
    moveInfos: response.moveInfos!.map((info) => ({
      ...info,
      winrate: 1 - info.winrate!,
      lcb: 1 - info.lcb!,
      scoreLead: -info.scoreLead!,
      scoreMean: -info.scoreMean!,
      scoreSelfplay: -info.scoreSelfplay!,
      utility: -info.utility!,
      utilityLcb: -info.utilityLcb!,
      ownership: negate(info.ownership),
    })),
  };
}

const convert = (response: KataGoAnalysisResponse, boardSize: number, currentPlayer: Player, perspective: KataGoPerspective, extra = {}) =>
  convertKataGoAnalysis(response, { boardSize, currentPlayer, perspective, analysisPvLen: 3, ...extra });

describe('converting KataGo analysis to the app payload', () => {
  it('gives the same black-perspective payload whichever way KataGo reported (White to move)', () => {
    const fromBlack = convert(responses.black.w19, 19, 'white', 'BLACK');
    const fromSideToMove = convert(responses.sideToMove.w19, 19, 'white', 'SIDETOMOVE');
    expectSamePayload(fromBlack, fromSideToMove);
    expectSamePayload(fromBlack, convert(asWhitePerspective(responses.black.w19), 19, 'white', 'WHITE'));
  });

  it('gives the same payload with Black to move, including per-move ownership', () => {
    const fromBlack = convert(responses.black.b9, 9, 'black', 'BLACK');
    expectSamePayload(fromBlack, convert(responses.sideToMove.b9, 9, 'black', 'SIDETOMOVE'));
    expectSamePayload(fromBlack, convert(asWhitePerspective(responses.black.b9), 9, 'black', 'WHITE'));
    expect(fromBlack.moves[0]!.ownership).toHaveLength(81);
  });

  it('keeps every number from Black’s point of view, as the browser engine does', () => {
    const payload = convert(responses.sideToMove.w19, 19, 'white', 'SIDETOMOVE');
    // White to move and the position about even: Black's win rate and lead.
    expect(payload.rootWinRate).toBeCloseTo(0.496373572, 8);
    expect(payload.rootScoreLead).toBeCloseTo(0.0385713863, 8);
    expect(payload.rootScoreSelfplay).toBeCloseTo(0.0232365232, 8);
    expect(payload.rootScoreStdev).toBeCloseTo(30.3749645, 6);
    expect(payload.rootVisits).toBe(24);
    expect(payload.rawWinRate).toBeCloseTo(0.507993564, 8);
    expect(payload.rawScoreLead).toBeCloseTo(-0.119175255, 8);
    // This small net predicts no short-term error; the app writes that as -1.
    expect(payload.rawStWrError).toBe(-1);

    // Ownership is +1 for Black: Black's stone on Q16 (row 16, column Q), White's on D4.
    expect(payload.ownership).toHaveLength(361);
    expect(payload.ownership[3 * 19 + 15]).toBeCloseTo(0.770899, 5);
    expect(payload.ownership[15 * 19 + 3]).toBeLessThan(-0.5);

    const [best, second, third] = payload.moves;
    expect([best!.x, best!.y, best!.order]).toEqual([3, 2, 0]); // D17
    expect(best!.winRate).toBeCloseTo(0.496087717, 8);
    expect(best!.scoreLead).toBeCloseTo(0.151109931, 8);
    // White's lower confidence bound, as a Black win rate, lies above the estimate.
    expect(best!.lcb).toBeCloseTo(0.521970845, 8);
    expect(best!.lcb!).toBeGreaterThan(best!.winRate);
    expect(best!.utility).toBeCloseTo(-0.016145747, 8);
    // White's losses: D17 leaves Black 0.11 further ahead than the root estimate.
    expect(best!.pointsLost).toBeCloseTo(0.151109931 - 0.0385713863, 8);
    expect(best!.relativePointsLost).toBeCloseTo(0, 8);
    expect(best!.winRateLost).toBeCloseTo(0.496087717 - 0.496373572, 8);
    expect([second!.x, second!.y]).toEqual([2, 3]); // C16
    expect(third!.relativePointsLost).toBeCloseTo(-0.282966359 - 0.151109931, 8);

    // analysisPvLen 3 keeps the move plus three replies.
    expect(best!.pv).toEqual(['D17', 'C15', 'C16', 'D15']);
    expect(convert(responses.black.w19, 19, 'white', 'BLACK', { analysisPvLen: 1 }).moves[0]!.pv).toEqual(['D17', 'C15']);
    expect(best!.pvVisits).toEqual([10, 5, 2, 1]);
    expect(best!.visits).toBe(10);
    expect(best!.prior).toBeCloseTo(0.382681698, 8);

    // Policy keeps KataGo's -1 for occupied points and its pass entry.
    expect(payload.policy).toHaveLength(362);
    expect(payload.policy[3 * 19 + 15]).toBe(-1);
    expect(payload.policy[361]).toBeCloseTo(0.00000250960261, 12);
  });

  it('flips per-move ownership but not its spread', () => {
    const payload = convert(asWhitePerspective(responses.black.b9), 9, 'black', 'WHITE');
    const raw = responses.black.b9;
    // White's setup stone on G7 is White's, Black's on C3 is Black's.
    expect(payload.ownership[2 * 9 + 6]).toBeCloseTo(raw.ownership![2 * 9 + 6]!, 5);
    expect(payload.ownership[2 * 9 + 6]).toBeLessThan(0);
    expect(payload.ownership[6 * 9 + 2]).toBeGreaterThan(0);
    expect(payload.moves[0]!.ownership![0]).toBeCloseTo(raw.moveInfos![0]!.ownership![0]!, 5);
    expect(Array.from(payload.ownershipStdev!)).toEqual(Array.from(Float32Array.from(raw.ownershipStdev!)));
  });

  it('limits moves to topK and skips vertices it cannot place', () => {
    const response: KataGoAnalysisResponse = {
      ...responses.black.w19,
      moveInfos: [{ move: 'Z99', order: 0, winrate: 0.5 }, ...responses.black.w19.moveInfos!],
    };
    const payload = convert(response, 19, 'white', 'BLACK', { topK: 2 });
    expect(payload.moves.map((m) => [m.x, m.y])).toEqual([[3, 2], [2, 3]]);
    expect(payload.moves.map((m) => m.order)).toEqual([0, 1]);
  });

  it('reads a pass as (-1, -1) and tolerates missing fields', () => {
    const payload = convert({ id: 'x', rootInfo: { winrate: 0.7, visits: 1 }, moveInfos: [{ move: 'pass', winrate: 0.6, order: 0 }] }, 9, 'black', 'BLACK');
    expect(payload.moves[0]).toMatchObject({ x: -1, y: -1, winRate: 0.6, pv: [] });
    expect(payload.ownership).toHaveLength(81);
    expect(Array.from(payload.policy).every((v) => v === 0)).toBe(true);
  });

  it('turns a one-visit query into the network’s raw evaluation', () => {
    expect(convertKataGoEval(responses.sideToMove.w19, { currentPlayer: 'white', perspective: 'SIDETOMOVE' })).toEqual({
      rootWinRate: expect.closeTo(0.507993564, 8),
      rootScoreLead: expect.closeTo(-0.119175255, 8),
      rootScoreSelfplay: expect.closeTo(0.0536142886, 8),
      rootScoreStdev: expect.closeTo(30.6778989, 6),
    });
    expect(convertKataGoEval({ id: 'e', rootInfo: { winrate: 0.25, scoreLead: 3 } }, { currentPlayer: 'black', perspective: 'BLACK' }))
      .toMatchObject({ rootWinRate: 0.25, rootScoreLead: 3 });
  });
});

const base = (overrides: Partial<KataGoAnalyzeInput> = {}): KataGoAnalyzeInput => {
  const board = place(19, { B: ['Q16', 'Q4'], W: ['D4'] });
  return {
    board,
    previousBoard: place(19, { B: ['Q16'], W: ['D4'] }),
    previousPreviousBoard: place(19, { B: ['Q16'] }),
    currentPlayer: 'white',
    moveHistory: [move('black', 15, 3), move('white', 3, 15), move('black', 15, 15)],
    komi: 6.5,
    rules: 'japanese',
    visits: 24,
    analysisPvLen: 3,
    ...overrides,
  };
};

describe('building KataGo analysis queries', () => {
  it('sends the game as GTP moves with the shared settings the recordings used', () => {
    const query = buildKataGoAnalyzeQuery(base(), { id: 'w19', humanModelAvailable: false, reportProgress: false });
    const recorded = recordings.queries.w19;
    expect(query).toMatchObject({
      id: 'w19',
      initialStones: [],
      moves: recorded.moves,
      initialPlayer: 'B',
      rules: recorded.rules,
      whiteHandicapBonus: '0',
      komi: recorded.komi,
      boardXSize: 19,
      boardYSize: 19,
      maxVisits: recorded.maxVisits,
      analysisPVLen: recorded.analysisPVLen,
      includeOwnership: true,
      includePolicy: true,
      includePVVisits: true,
      overrideSettings: { reportAnalysisWinratesAs: 'BLACK', conservativePass: true },
    });
    expect(query.includeNoResultValue).toBe(true);
    expect(query).not.toHaveProperty('reportDuringSearchEvery');
    expect(query).not.toHaveProperty('allowMoves');
    expect(query.overrideSettings).not.toHaveProperty('humanSLProfile');
  });

  it('sends handicap stones as initialStones and White first', () => {
    const handicap = place(19, { B: ['Q16', 'D4'] });
    const afterWhite = place(19, { B: ['Q16', 'D4'], W: ['Q4'] });
    const board = place(19, { B: ['Q16', 'D4', 'D16'], W: ['Q4'] });
    const setup = reconstructKataGoGame({
      board,
      previousBoard: afterWhite,
      previousPreviousBoard: handicap,
      currentPlayer: 'white',
      moveHistory: [move('white', 15, 15), move('black', 3, 3)],
      komi: 0.5,
    });
    expect(setup).toEqual({
      initialStones: [['B', 'Q16'], ['B', 'D4']],
      moves: [['W', 'Q4'], ['B', 'D16']],
      initialPlayer: 'W',
    });
  });

  it('falls back to the last two moves when a set-up stone was captured', () => {
    // White's set-up stone on A1 is taken by B1, so no replay from the inferred set-up reaches the board.
    const before = place(19, { B: ['A2'], W: ['A1'] });
    const previous = place(19, { B: ['A2'], W: ['A1', 'Q16'] });
    const board = place(19, { B: ['A2', 'B1'], W: ['Q16'] });
    const history = [move('black', 0, 17), move('white', 15, 3), move('black', 1, 18)];
    expect(reconstructKataGoGame({ board, previousBoard: previous, previousPreviousBoard: before, currentPlayer: 'white', moveHistory: history, komi: 6.5 }))
      .toEqual({ initialStones: [['B', 'A2'], ['W', 'A1']], moves: [['W', 'Q16'], ['B', 'B1']], initialPlayer: 'W' });
    // Without the board two moves back, the last move alone still carries the ko ban.
    expect(reconstructKataGoGame({ board, previousBoard: previous, currentPlayer: 'white', moveHistory: history, komi: 6.5 }))
      .toEqual({ initialStones: [['W', 'Q16'], ['B', 'A2'], ['W', 'A1']], moves: [['B', 'B1']], initialPlayer: 'B' });
  });

  it('sends an edited position as stones alone', () => {
    // A white stone was added on K10 after the moves were played.
    const board = place(19, { B: ['Q16'], W: ['D4', 'K10'] });
    const setup = reconstructKataGoGame({
      board,
      previousBoard: place(19, { B: ['Q16'] }),
      previousPreviousBoard: emptyBoard(19),
      currentPlayer: 'black',
      moveHistory: [move('black', 15, 3), move('white', 3, 15)],
      komi: 6.5,
    });
    expect(setup).toEqual({ initialStones: [['B', 'Q16'], ['W', 'K10'], ['W', 'D4']], moves: [], initialPlayer: 'B' });
  });

  it('sends the position alone when the app puts the last mover on move again', () => {
    const setup = reconstructKataGoGame({ ...base(), currentPlayer: 'black' });
    expect(setup.moves).toEqual([]);
    expect(setup.initialPlayer).toBe('B');
    expect(setup.initialStones).toHaveLength(3);
    expect(reconstructKataGoGame({ ...base(), previousBoard: undefined }).moves).toEqual([]);
    expect(reconstructKataGoGame({ ...base(), moveHistory: [], previousBoard: undefined, currentPlayer: 'black', board: emptyBoard(9) }))
      .toEqual({ initialStones: [], moves: [], initialPlayer: 'B' });
  });

  it('maps search options onto query fields and overrideSettings', () => {
    const query = buildKataGoAnalyzeQuery(
      base({
        analysisGroup: 'interactive',
        visits: 10_000_000,
        maxTimeMs: 2500,
        reportDuringSearchEveryMs: 200,
        ownershipMode: 'tree',
        includeMovesOwnership: true,
        wideRootNoise: 0.04,
        fillDameBeforePass: true,
        conservativePass: false,
        playoutDoublingAdvantage: 1.5,
        playoutDoublingAdvantagePla: 'white',
        rootPolicyTemperature: 1.2,
        komi: 6.5,
        rules: 'not-a-ruleset' as never,
      }),
      { id: 'q', humanModelAvailable: false, reportProgress: true },
    );
    expect(query).toMatchObject({
      maxVisits: 50_000,
      priority: 10,
      reportDuringSearchEvery: 0.2,
      includeOwnership: true,
      includeOwnershipStdev: true,
      includeMovesOwnership: true,
      rootPolicyTemperature: 1.2,
      komi: 6.5,
      rules: 'japanese',
      overrideSettings: {
        reportAnalysisWinratesAs: 'BLACK',
        conservativePass: false,
        maxTime: 2.5,
        wideRootNoise: 0.04,
        fillDameBeforePass: true,
        playoutDoublingAdvantage: 1.5,
        playoutDoublingAdvantagePla: 'WHITE',
      },
    });
    const quiet = buildKataGoAnalyzeQuery(base({ ownershipMode: 'none', reportDuringSearchEveryMs: 200 }), { id: 'q', humanModelAvailable: false, reportProgress: false });
    expect(quiet).not.toHaveProperty('includeOwnership');
    expect(quiet).not.toHaveProperty('reportDuringSearchEvery');
    expect(quiet.priority).toBe(0);
    expect(quiet.overrideSettings).not.toHaveProperty('playoutDoublingAdvantage');
  });

  it('asks for the human policy only from a bridge that loaded a human net', () => {
    const input = base({ humanModelUrl: 'human.bin.gz', humanSlProfile: 'rank_5k', humanSlRootExploreProb: 0.5 });
    expect(buildKataGoAnalyzeQuery(input, { id: 'q', humanModelAvailable: false, reportProgress: false }).overrideSettings)
      .not.toHaveProperty('humanSLProfile');
    expect(buildKataGoAnalyzeQuery(input, { id: 'q', humanModelAvailable: true, reportProgress: false }).overrideSettings).toMatchObject({
      humanSLProfile: 'rank_5k',
      ignorePreRootHistory: false,
      humanSLRootExploreProbWeightless: 0.5,
    });
  });

  it('lets an AI move read the moves played, as KataGo genmove does', () => {
    const options = { id: 'q', humanModelAvailable: false, reportProgress: false };
    expect(buildKataGoAnalyzeQuery(base({ ignorePreRootHistory: false }), options).overrideSettings).toMatchObject({
      ignorePreRootHistory: false,
    });
    // Analysis keeps KataGo's own default, which is to ignore them.
    expect(buildKataGoAnalyzeQuery(base({}), options).overrideSettings).not.toHaveProperty('ignorePreRootHistory');
    expect(buildKataGoAnalyzeQuery(base({ ignorePreRootHistory: true }), options).overrideSettings).not.toHaveProperty('ignorePreRootHistory');
  });

  it('turns the region of interest into allowMoves for the side to move', () => {
    expect(kataGoMoveRestrictions({ boardSize: 9, currentPlayer: 'black', regionOfInterest: { xMin: 1, xMax: 0, yMin: 0, yMax: 1 } })).toEqual({
      allowMoves: [{ player: 'B', moves: ['pass', 'A9', 'B9', 'A8', 'B8'], untilDepth: 1 }],
    });
    // A single point or the whole board is no restriction, as in the browser engine.
    expect(kataGoMoveRestrictions({ boardSize: 9, currentPlayer: 'black', regionOfInterest: { xMin: 2, xMax: 2, yMin: 3, yMax: 3 } })).toEqual({});
    expect(kataGoMoveRestrictions({ boardSize: 9, currentPlayer: 'black', regionOfInterest: { xMin: 0, xMax: 8, yMin: 0, yMax: 8 } })).toEqual({});
  });

  it('groups avoidMoves by player and depth and intersects allowMoves', () => {
    const restrictions = kataGoMoveRestrictions({
      boardSize: 19,
      currentPlayer: 'white',
      avoidMoves: [
        { x: 3, y: 3 },
        { x: 3, y: 3 },
        { x: 15, y: 15, player: 'white' },
        { x: 9, y: 9, player: 'black', untilDepth: 3 },
        { x: 30, y: 0 },
      ],
      allowMoves: [
        { moves: [{ x: 0, y: 0 }, { x: 1, y: 0 }], player: 'white', untilDepth: 2 },
        { moves: [{ x: 1, y: 0 }, { x: 2, y: 0 }] },
      ],
    });
    expect(restrictions.allowMoves).toBeUndefined();
    const banned = (vertex: string) => restrictions.avoidMoves?.find((g) => g.player === 'W' && g.moves.includes(vertex))?.untilDepth;
    expect(banned('B19')).toBeUndefined();
    expect(banned('A19')).toBe(1);
    expect(banned('C19')).toBe(2);
    expect(banned('pass')).toBe(2);
    expect(banned('Q4')).toBe(2);
    expect(restrictions.avoidMoves).toContainEqual({ player: 'B', moves: ['K10'], untilDepth: 3 });
  });

  it('retains the real setup after a capture and adjusts for earlier prisoners on an edited line', () => {
    const setup = place(19, { W: ['A1'] });
    const previousBoard = place(19, { B: ['A2'], W: ['A1', 'Q16'] });
    const board = place(19, { B: ['A2', 'B1'], W: ['Q16'] });
    const history = [move('black', 0, 17), move('white', 15, 3), move('black', 1, 18)];
    const options = { id: 'q', humanModelAvailable: false, reportProgress: false };
    const request = base({ board, previousBoard, moveHistory: history, setup: { board: setup, turn: 0 }, territoryBalance: 0 });
    expect(buildKataGoAnalyzeQuery(request, options)).toMatchObject({
      komi: 6.5, initialStones: [['W', 'A1']], moves: [['B', 'A2'], ['W', 'Q16'], ['B', 'B1']],
    });
    expect(buildKataGoAnalyzeQuery({ ...request, setup: { board, turn: 3 } }, options)).toMatchObject({ komi: 5.5, moves: [] });
    expect(buildKataGoAnalyzeQuery(base({ komi: -300.5 }), options).komi).toBe(-300.5);
    expect(() => buildKataGoAnalyzeQuery(base({ komi: 6.3 }), options)).toThrow(/komi/);
  });

  it('builds a one-visit evaluation query', () => {
    const query = buildKataGoEvalQuery(base(), { id: 'e1', rules: 'chinese' });
    expect(query).toMatchObject({ id: 'e1', maxVisits: 1, priority: 5, rules: 'chinese', whiteHandicapBonus: '0' });
    expect(query).not.toHaveProperty('includePolicy');
    expect(query).not.toHaveProperty('includeOwnership');
    expect(query.moves).toHaveLength(3);
  });
});
