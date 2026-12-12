import fs from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { useTestBackend, loadModelOnActiveBackend } from './helpers/engineHarness';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { setBoardSize } from '../src/engine/katago/fastBoard';
import { createEmptyBoard } from '../src/utils/boardSize';
import { formatGtpMove, parseGtpMove } from '../src/lib/gtp';
import { applyCapturesInPlace } from '../src/utils/gameLogic';
import { territoryBalance } from '../src/utils/territoryBalance';
import type { BoardSize, BoardState, GameRules, Move } from '../src/types';
import wide from './fixtures/nativeWideSearch.json';
import line from './fixtures/nativeSearchParity.json';
import special from './fixtures/nativeRuleParity.json';

// Eigen, lightvector/KataGo 0dc9b4d, g170-b6c96-s175395328-d26788732.
// Each row is best move, Black win rate, lead, raw lead and raw win rate.
// No NN cache, one thread, identity symmetry, one leaf per batch.
let model: ReturnType<typeof loadModelOnActiveBackend>;
beforeAll(async () => {
  await useTestBackend('wasm');
  model = loadModelOnActiveBackend();
});
afterAll(() => { model?.dispose(); setBoardSize(19); });

async function check(
  size: BoardSize, moves: Move[], setup: Move[], rules: GameRules, komi: number,
  expected: (number | string)[], visits = 8, id?: string,
) {
  setBoardSize(size);
  const board = createEmptyBoard(size);
  let previousBoard: BoardState | undefined;
  let previousPreviousBoard: BoardState | undefined;
  let capturedBlack = 0;
  let capturedWhite = 0;
  for (const m of setup) board[m.y]![m.x] = m.player;
  for (const m of moves) {
    previousPreviousBoard = previousBoard;
    previousBoard = board.map((row) => [...row]);
    if (m.x < 0) continue;
    board[m.y]![m.x] = m.player;
    const captured = applyCapturesInPlace(board, m.x, m.y, m.player).length;
    if (m.player === 'white') capturedBlack += captured;
    else capturedWhite += captured;
  }
  const search = await MctsSearch.create({
    board, previousBoard, previousPreviousBoard, model, komi, rules,
    currentPlayer: moves.at(-1)?.player === 'black' ? 'white' : 'black',
    moveHistory: moves, territoryBalance: territoryBalance({ board, capturedBlack, capturedWhite }, rules),
    conservativePass: true, wideRootNoise: 0, ownershipMode: 'tree', ignorePreRootHistory: true,
    nnRandomize: false, maxChildren: visits === 8 ? 361 : 64, rootSymmetrySamples: 1,
  });
  await search.run({ visits, batchSize: 1, maxTimeMs: 30000 });
  const a = search.getAnalysis({ topK: 10, analysisPvLen: 6 });
  const best = a.moves[0]!;
  if (id && process.env.KATAGO_PARITY_REPORT) {
    fs.appendFileSync(process.env.KATAGO_PARITY_REPORT, JSON.stringify({
      id, rootVisits: a.rootVisits, winrate: a.rootWinRate, scoreLead: a.rootScoreLead,
      rawWinrate: a.rawWinRate, rawLead: a.rawScoreLead, policy: Array.from(a.policy ?? []),
      ownership: Array.from(a.ownership), top: a.moves.map((m) => formatGtpMove(m.x, m.y, size)),
    }) + '\n');
  }
  expect(a.rootVisits).toBe(visits);
  expect(a.rawScoreLead).toBeCloseTo(Number(expected[3]), 3);
  expect(a.rawWinRate).toBeCloseTo(Number(expected[4]), 4);
  expect(formatGtpMove(best.x, best.y, size)).toBe(expected[0]);
  expect(a.rootWinRate).toBeCloseTo(Number(expected[1]), 4);
  // The two float32 backends accumulate slightly different reduction errors.
  // Keep the eight-visit bound and require sub-millipoint agreement at 32.
  const leadTolerance = visits === 8 ? 0.0005 : 0.001;
  expect(Math.abs(a.rootScoreLead - Number(expected[2]))).toBeLessThan(leadTolerance);
}

it.each(special)('matches native KataGo on $id', async (fixture) => {
  const size = fixture.boardSize as BoardSize;
  const decode = ([color, vertex]: string[]): Move => {
    const point = parseGtpMove(vertex!, size);
    if (!point) throw new Error('Invalid fixture coordinate');
    return { player: color === 'B' ? 'black' : 'white', ...(point.kind === 'pass' ? { x: -1, y: -1 } : { x: point.x, y: point.y }) };
  };
  await check(size, fixture.moves.map(decode), fixture.initialStones.map(decode), fixture.rules as GameRules, fixture.komi, fixture.expected);
}, 30000);

function movesFromSgf(sgf: string): Move[] {
  return Array.from(sgf.matchAll(/;([BW])\[([a-s])([a-s])\]/g), ([, c, x, y]) => ({
    player: c === 'B' ? 'black' : 'white', x: x!.charCodeAt(0) - 97, y: y!.charCodeAt(0) - 97,
  }));
}

it('matches native KataGo through the Gu Li vs Lee Sedol game', async () => {
  const moves = movesFromSgf(fs.readFileSync('src/data/sgf/__go4go_20051019_Gu-Li_Lee-Sedol.sgf', 'utf8'));
  expect(moves.length + 1).toBe(line.length);
  const turns = process.env.KATAGO_FULL_GAME ? line.keys() : [0, 15, 80, 148, 216, 217, 231];
  for (const turn of turns) await check(19, moves.slice(0, turn), [], 'japanese', 6.5, line[turn]!, 8, 'turn-' + turn);
}, 600000);

it('can focus on a low-prior corner without manufacturing an ownership map', async () => {
  setBoardSize(9);
  const search = await MctsSearch.create({
    board: createEmptyBoard(9), currentPlayer: 'black', model, komi: 7.5, rules: 'chinese',
    moveHistory: [], conservativePass: true, wideRootNoise: 0, ownershipMode: 'none',
    nnRandomize: false, maxChildren: 8, rootSymmetrySamples: 1,
    focus: { moves: [{ x: 8, y: 8 }], probability: 0.99 },
  });
  await search.run({ visits: 16, batchSize: 1, maxTimeMs: 30000 });
  const a = search.getAnalysis({ topK: 8, analysisPvLen: 6 });
  expect(a.moves.find((m) => m.x === 8 && m.y === 8)?.visits).toBeGreaterThan(5);
  expect(a.ownership).toHaveLength(0);
  expect(a.ownershipStdev).toHaveLength(0);
}, 30000);

// The two late positions encounter the same board via two different paths.
// They exercise edge-visit catch-up when attaching an existing child.
const sample = process.env.KATAGO_FULL_GAME ? wide
  : wide.filter(({ id }) => id === '20051019-221' || id === '20051210-146');
it.each(sample)('matches native KataGo at 32 visits on $id', async ({ id, rules, komi, expected }) => {
  const game = /^(\d{8})-(\d+)$/.exec(id);
  const file = game && fs.readdirSync('src/data/sgf').find((name) => name.includes(game[1]!) && name.endsWith('.sgf'));
  if (game && !file) throw new Error('Missing fixture game for ' + id);
  const moves = file && game
    ? movesFromSgf(fs.readFileSync('src/data/sgf/' + file, 'utf8')).slice(0, Number(game[2]))
    : movesFromSgf(';B[ef];W[ed];B[ge];W[cd];B[ce];W[dd];B[gf]');
  await check(game ? 19 : 9, moves, [], rules as GameRules, komi, expected, 32, id);
}, 30000);
