import { describe, expect, it } from 'vitest';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { setBoardSize } from '../src/engine/katago/fastBoard';
import { boardFromDiagram, loadHarnessModel, runsEngineSuites } from './helpers/engineHarness';
import type { GameRules } from '../src/types';

// ---------------------------------------------------------------------------
// fillDameBeforePass (cpp/search/searchhelpers.cpp Search::shouldSuppressPass).
//
// Under territory scoring, passing with dame still on the board leaves the other
// player to tidy up before the count means anything. KataGo's answer is to take
// passing off the table for as long as some move that costs nothing is still
// available. It is silent under area scoring, where a dame is worth a point and the
// search goes and gets it unprompted.
// ---------------------------------------------------------------------------

// Both sides alive with an eye, everything settled except (4,0) and (4,1), which
// touch both walls and so are worth nothing to either player under territory rules.
const TWO_DAME = `
  XXXX.OOOO
  X.XX.OO.O
  XXXXXOOOO
  XXXXXOOOO
  XXXXXOOOO
  XXXXXOOOO
  XXXXXOOOO
  XXXXXOOOO
  XXXXXOOOO
`;

describe.skipIf(!runsEngineSuites())('filling dame before passing', () => {
  const analyze = async (rules: GameRules, fillDameBeforePass: boolean, visits = 80) => {
    setBoardSize(9);
    const model = await loadHarnessModel();
    const search = await MctsSearch.create({
      model,
      board: boardFromDiagram(TWO_DAME),
      currentPlayer: 'black',
      moveHistory: [],
      komi: 7,
      rules,
      nnRandomize: false,
      conservativePass: true,
      maxChildren: 20,
      ownershipMode: 'root',
      wideRootNoise: 0,
      fillDameBeforePass,
    });
    await search.run({ visits, maxTimeMs: 120000, batchSize: 4 });
    return search.getAnalysis({ topK: 20, analysisPvLen: 1 });
  };

  const pass = (moves: Array<{ x: number; y: number; playSelectionValue: number; visits: number }>) =>
    moves.find((m) => m.x < 0 && m.y < 0);

  it('leaves passing on the table without the flag', async () => {
    const off = await analyze('japanese', false);
    // Filling a dame gains nothing under territory scoring, so the search spends
    // real visits on passing and reports it as a candidate like any other move.
    const passRow = pass(off.moves)!;
    expect(passRow.visits).toBeGreaterThan(0);
    expect(passRow.playSelectionValue).toBeGreaterThan(0);
  }, 120000);

  it('plays the dame instead once it is asked to', async () => {
    // Desktop KataGo takes passing away here too, but not at 80 visits: the dame
    // have to be searched enough to be sure they cost nothing. At 600 it gives
    // them 158 and 148 visits and passing 282, and this search does the same to
    // within a few visits.
    const on = await analyze('japanese', true, 600);
    const passRow = pass(on.moves)!;
    // The search still looked at passing, and still reports what it found; it just
    // cannot be chosen while a move that costs nothing is available.
    expect(passRow.visits).toBeGreaterThan(0);
    expect(passRow.playSelectionValue).toBe(0);
    expect(on.moves[0]!.x).toBe(4);
  }, 120000);

  it('learns from every visit to a finished game', async () => {
    // Passing leads to the end of the game in a few moves. When a finished game
    // weighed the same however often it was visited, that line took 71 of these
    // 80 visits and left the dame 4 each. Desktop KataGo: 56, 12 and 11.
    const { moves } = await analyze('japanese', false);
    const dame = moves.filter((m) => m.x === 4 && (m.y === 0 || m.y === 1));
    expect(dame).toHaveLength(2);
    for (const move of dame) expect(move.visits).toBeGreaterThanOrEqual(8);
    expect(pass(moves)!.visits).toBeLessThan(65);
  }, 120000);

  it('stays out of it under area scoring', async () => {
    const off = await analyze('chinese', false);
    const on = await analyze('chinese', true);
    const passOff = pass(off.moves);
    const passOn = pass(on.moves);
    expect(passOn === undefined).toBe(passOff === undefined);
    if (passOff && passOn) expect(passOn.playSelectionValue).toBeCloseTo(passOff.playSelectionValue, 10);
  }, 120000);
});
