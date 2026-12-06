import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeReviewSummary,
  countPuzzles,
  normalizeReviewSummary,
  parseSgfDate,
  type ReviewSummary,
} from '../src/utils/reviewSummary';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const NOW = Date.UTC(2026, 11, 6, 12);

const summarize = (extra: Partial<Parameters<typeof computeReviewSummary>[0]> = {}): ReviewSummary => {
  const { root } = reviewedTwelveMoveGame();
  root.properties = { ...root.properties, DT: ['2026-11-03'], GN: ['Club game'] };
  return computeReviewSummary({
    root,
    key: 'game-1',
    thresholds: DEFAULT_EVAL_THRESHOLDS,
    libraryItemId: 'item-1',
    source: 'batch',
    studentSide: 'black',
    puzzles: [
      { kind: 'missed', tags: ['capture', 'connection'] },
      { kind: 'missed', tags: ['capture'] },
      { kind: 'only-move', tags: ['ladder'] },
    ],
    now: NOW,
    ...extra,
  });
};

describe('review summary', () => {
  it('reads SGF dates to UTC midnight of the first day', () => {
    expect(parseSgfDate('2026-11-03')).toBe(Date.UTC(2026, 10, 3));
    expect(parseSgfDate('2026-11-03,04')).toBe(Date.UTC(2026, 10, 3));
    expect(parseSgfDate('2026-11')).toBe(Date.UTC(2026, 10, 1));
    expect(parseSgfDate('2026')).toBe(Date.UTC(2026, 0, 1));
    expect(parseSgfDate('2026-13-01')).toBeNull();
    expect(parseSgfDate('last week')).toBeNull();
    expect(parseSgfDate(null)).toBeNull();
  });

  it('counts puzzles and the tags of the missed ones', () => {
    expect(countPuzzles([{ kind: 'missed', tags: ['ko'] }, { kind: 'only-move', tags: ['ko'] }, { kind: 'missed', tags: ['ko', 'endgame'] }]))
      .toEqual({ onlyMove: 1, missed: 2, missedTags: { ko: 2, endgame: 1 } });
  });

  it("adds up each side's moves, losses and phases from the reviewed line", () => {
    const summary = summarize();
    expect(summary).toMatchObject({
      key: 'game-1',
      version: 1,
      libraryItemId: 'item-1',
      black: 'Student',
      white: 'Rival',
      date: '2026-11-03',
      playedAt: Date.UTC(2026, 10, 3),
      result: 'W+1.5',
      boardSize: 19,
      moveCount: 12,
      reviewedAt: NOW,
      source: 'batch',
      studentSide: 'black',
      puzzles: { onlyMove: 1, missed: 2, missedTags: { capture: 2, connection: 1 } },
    });
    const black = summary.stats.black;
    expect(black.moves).toBe(6);
    expect(black.losses).toHaveLength(6);
    // Black's move 5 threw away five points.
    expect(Math.max(...black.losses)).toBeCloseTo(5, 0);
    expect(black.totalPtLoss).toBeCloseTo(black.losses.reduce((a, b) => a + b, 0), 0);
    const phaseMoves = Object.values(black.phases).reduce((sum, phase) => sum + phase.moves, 0);
    expect(phaseMoves).toBe(black.moves);
    expect(summary.stats.white.moves).toBe(6);
    expect(Math.max(...summary.stats.white.losses)).toBeCloseTo(7, 0);
  });

  it('reads a stored summary back as it was, and refuses one that does not hold together', () => {
    const summary = summarize();
    expect(normalizeReviewSummary(JSON.parse(JSON.stringify(summary)))).toEqual(summary);
    expect(normalizeReviewSummary({ ...summary, version: 2 })).toBeNull();
    expect(normalizeReviewSummary({ ...summary, stats: { black: summary.stats.black } })).toBeNull();
    expect(normalizeReviewSummary({ ...summary, key: '' })).toBeNull();
    const loose = normalizeReviewSummary({
      ...summary,
      source: 'elsewhere',
      studentSide: 'green',
      playedAt: undefined,
      puzzles: { onlyMove: 'two', missed: 1, missedTags: { ko: 2, flying: 3, ladder: -1 } },
    });
    expect(loose).toMatchObject({ source: 'review', studentSide: null, playedAt: Date.UTC(2026, 10, 3) });
    expect(loose?.puzzles).toEqual({ onlyMove: 0, missed: 1, missedTags: { ko: 2 } });
  });
});

describe('review summary storage', () => {
  let idb: ReturnType<typeof createFakeIdb>;

  beforeEach(() => {
    vi.resetModules();
    idb = createFakeIdb();
    vi.stubGlobal('indexedDB', idb.factory);
    vi.stubGlobal('localStorage', mapStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  const storage = () => import('../src/utils/reviewSummaryStorage');

  it("keeps one summary a game, the newest, and carries the library link over", async () => {
    const { saveReviewSummary, loadReviewSummary, subscribeReviewSummaries } = await storage();
    const heard = vi.fn();
    subscribeReviewSummaries(heard);
    expect(await saveReviewSummary(summarize())).toBe(true);
    expect(await saveReviewSummary(summarize({ libraryItemId: null, source: 'review', now: NOW + 1000 }))).toBe(true);
    expect(await saveReviewSummary(summarize({ key: 'game-2', now: NOW - 1000 }))).toBe(true);
    expect(heard).toHaveBeenCalledTimes(3);

    vi.resetModules();
    const reloaded = await storage();
    const all = await reloaded.loadReviewSummaries();
    expect(all.map((s) => [s.key, s.source])).toEqual([['game-2', 'batch'], ['game-1', 'review']]);
    expect((await loadReviewSummary('game-1'))?.libraryItemId).toBe('item-1');
    expect(await loadReviewSummary('missing')).toBeNull();
  });

  it('holds a summary for the session when the database will not take it', async () => {
    const { saveReviewSummary, loadReviewSummaries, clearReviewSummaries } = await storage();
    idb.failWrites = true;
    expect(await saveReviewSummary(summarize())).toBe(false);
    expect((await loadReviewSummaries()).map((s) => s.key)).toEqual(['game-1']);
    idb.failWrites = false;
    await clearReviewSummaries();
    expect(await loadReviewSummaries()).toEqual([]);
  });

  it('works from memory without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { saveReviewSummary, loadReviewSummary } = await storage();
    expect(await saveReviewSummary(summarize())).toBe(false);
    expect((await loadReviewSummary('game-1'))?.title).toBeTruthy();
  });
});
