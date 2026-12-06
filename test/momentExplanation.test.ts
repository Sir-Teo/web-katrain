import { describe, expect, it } from 'vitest';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { boardFromDiagram } from './helpers/engineHarness';
import {
  explainKeyMoment,
  gtpLabel,
  lineTactics,
  ownershipSwing,
  parseGtpPoint,
} from '../src/utils/momentExplanation';

describe('GTP coordinates', () => {
  it('skips the letter I and counts rows from the bottom', () => {
    expect(parseGtpPoint('A1', 9)).toEqual({ x: 0, y: 8 });
    expect(parseGtpPoint('J9', 9)).toEqual({ x: 8, y: 0 });
    expect(parseGtpPoint('h3', 9)).toEqual({ x: 7, y: 6 });
    expect(parseGtpPoint('T19', 19)).toEqual({ x: 18, y: 0 });
    expect(gtpLabel({ x: 8, y: 0 }, 9)).toBe('J9');
    for (const label of ['pass', 'I5', 'K1', 'A10', '', 'D']) expect(parseGtpPoint(label, 9)).toBeNull();
  });
});

// x = black, o = white. Row 9 is the top line.
const ATARI = `
  .........
  .........
  .........
  .........
  ...o.....
  ..oxo....
  .........
  .........
  .........
`;

describe('line tactics', () => {
  it('finds a capture and the atari before it', () => {
    // D4 has one liberty left, at D3: White takes it at once.
    const events = lineTactics(boardFromDiagram(ATARI), 'white', ['D3', 'J1', 'pass', 'H1']);
    expect(events).toEqual([{ ply: 1, by: 'white', move: 'D3', kind: 'capture', stones: 1, owner: 'black', at: 'D4' }]);
  });

  it('reports an atari it does not finish, and ignores what the other side does', () => {
    const board = boardFromDiagram(ATARI.replace('..oxo....', '..ox.....'));
    const events = lineTactics(board, 'white', ['E4', 'J1', 'D3']);
    expect(events[0]).toEqual({ ply: 1, by: 'white', move: 'E4', kind: 'atari', stones: 1, owner: 'black', at: 'D4' });
    expect(events[1]).toMatchObject({ ply: 3, kind: 'capture', at: 'D4' });
  });

  it('stops where the line no longer fits the board', () => {
    expect(lineTactics(boardFromDiagram(ATARI), 'white', ['D4', 'D3'])).toEqual([]);
  });
});

describe('ownership swing', () => {
  const grid = (fill: (x: number, y: number) => number) =>
    Array.from({ length: 9 }, (_, y) => Array.from({ length: 9 }, (_, x) => fill(x, y)));

  it('names the region that moved toward the opponent, in points', () => {
    const before = grid(() => 0);
    // The lower right third flips from neutral to two-thirds White.
    const after = grid((x, y) => (x >= 6 && y >= 6 ? -2 / 3 : 0));
    expect(ownershipSwing(before, after, 'black')).toEqual({ region: 'lowerRight', points: 6 });
    // The same change is a gain for White: nothing to report.
    expect(ownershipSwing(before, after, 'white')).toBeNull();
  });

  it('says nothing when the rest of the board paid it back', () => {
    const before = grid(() => 0);
    const after = grid((x, y) => (x >= 6 && y >= 6 ? -0.5 : x < 3 && y < 3 ? 0.5 : 0));
    expect(ownershipSwing(before, after, 'black')).toBeNull();
  });

  it('ignores small or malformed grids', () => {
    expect(ownershipSwing(grid(() => 0), grid(() => -0.01), 'black')).toBeNull();
    expect(ownershipSwing([], [], 'black')).toBeNull();
    expect(ownershipSwing(grid(() => 0), grid(() => 0).slice(1), 'black')).toBeNull();
  });
});

describe('explaining a key moment', () => {
  const grid = (v: (x: number, y: number) => number) =>
    Array.from({ length: 9 }, (_, y) => Array.from({ length: 9 }, (_, x) => v(x, y)));
  // Black to move. D4 is short of liberties, and the white stone at G7 can be
  // taken at G6.
  const BEFORE = boardFromDiagram(`
    .........
    ......x..
    .....xox.
    .........
    ...o.....
    ..oxo....
    .........
    .........
    .........
  `);
  // Black played H9 instead.
  const AFTER = BEFORE.map((row, y) => (y === 0 ? row.map((c, x) => (x === 7 ? 'black' : c)) : row));
  const moment = { player: 'black' as const, moveLabel: 'H9', bestLabel: 'G6', pv: ['G6', 'D3'] };
  const leftSideToWhite = grid((x, y) => (x < 3 && y >= 3 && y < 6 ? -1 : 0));

  it('leads with what the reply punishes, then what the engine wanted', () => {
    expect(explainKeyMoment({ moment, boardBefore: BEFORE, boardAfter: AFTER, reply: ['D3'] })).toEqual([
      "After H9, White's best reply D3 captures the black stone at D4.",
      'G6 captures the white stone at G7 at once.',
    ]);
  });

  it('names a later move of the line by its number', () => {
    expect(explainKeyMoment({ moment: { ...moment, bestLabel: 'A1', pv: ['A1', 'J1', 'G6'] }, boardBefore: BEFORE })).toEqual([
      "The engine's line from A1 captures the white stone at G7 on its third move, G6.",
    ]);
    expect(explainKeyMoment({ moment, boardBefore: BEFORE, boardAfter: AFTER, reply: ['A1', 'J1', 'D3'] })[0]).toBe(
      "After H9, White's best line captures the black stone at D4 on its third move, D3.",
    );
  });

  it('adds the territory sentence when nothing tactical happens', () => {
    const sentences = explainKeyMoment({
      moment: { ...moment, pv: ['A1'] },
      boardBefore: BEFORE,
      territoryBefore: grid(() => 0),
      territoryAfter: leftSideToWhite,
    });
    expect(sentences).toEqual(["The engine's territory estimate moved most in the left side: about 9 points toward White."]);
  });

  it('keeps the two most telling facts when there are three', () => {
    const sentences = explainKeyMoment({
      moment,
      boardBefore: BEFORE,
      boardAfter: AFTER,
      reply: ['D3'],
      territoryBefore: grid(() => 0),
      territoryAfter: leftSideToWhite,
    });
    expect(sentences).toHaveLength(2);
    expect(sentences.join(' ')).not.toMatch(/territory/);
  });

  it('reads the same facts as whole sentences in each language', async () => {
    await Promise.all((['zh', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
    expect(explainKeyMoment({ moment, boardBefore: BEFORE, boardAfter: AFTER, reply: ['D3'] }, 2, 'zh')).toEqual([
      'H9 之后，白方的最佳应手 D3 提掉 D4 处的 1 颗黑子。',
      'G6 可以立刻提掉 G7 处的 1 颗白子。',
    ]);
    expect(
      explainKeyMoment({ moment: { ...moment, bestLabel: 'A1', pv: ['A1', 'J1', 'G6'] }, boardBefore: BEFORE }, 2, 'ja')
    ).toEqual(['A1 から始まるエンジンの手順では、3 手目の G6 で G7 の白石 1 子を取ります。']);
    const territory = explainKeyMoment(
      {
        moment: { ...moment, pv: ['A1'] },
        boardBefore: BEFORE,
        territoryBefore: grid(() => 0),
        territoryAfter: leftSideToWhite,
      },
      2,
      'ko'
    );
    expect(territory).toEqual(['엔진의 집 예상은 왼쪽 변 쪽에서 가장 크게 움직여, 약 9집이 백 쪽으로 기울었습니다.']);
  });

  it('says nothing it cannot read off the analysis', () => {
    expect(explainKeyMoment({ moment: { ...moment, pv: [] }, boardBefore: BEFORE })).toEqual([]);
    expect(explainKeyMoment({ moment: { ...moment, pv: ['A1', 'J1'] }, boardBefore: BEFORE, boardAfter: AFTER, reply: ['J9'] })).toEqual([]);
  });
});
