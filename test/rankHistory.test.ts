import { describe, expect, it } from 'vitest';
import { RANK_ESTIMATE_GRID } from '../src/utils/rankEstimate';
import {
  RANK_HISTORY_KEY,
  RANK_HISTORY_MAX,
  combinedRankEstimate,
  loadRankHistory,
  rankHistoryId,
  removeRankHistoryEntry,
  saveRankHistoryEntry,
  type RankHistoryEntry,
} from '../src/utils/rankHistory';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const memory = () => {
  const store = new Map<string, string>();
  return {
    store,
    read: (key: string) => store.get(key) ?? null,
    write: (key: string, value: string) => (store.set(key, value), true),
  };
};

const curvePeakingAt = (peak: number, moves = 30) => ({
  grid: RANK_ESTIMATE_GRID,
  logLikelihood: RANK_ESTIMATE_GRID.map((g) => -(((g - peak) / 4) ** 2)),
  moves,
});

const entry = (id: string, peak = 14): RankHistoryEntry => ({
  id,
  savedAt: '2026-12-01T10:00:00.000Z',
  label: 'Student',
  side: 'black',
  curve: curvePeakingAt(peak),
});

describe('rank history', () => {
  it('keeps entries newest first and replaces a game saved again', () => {
    const io = memory();
    saveRankHistoryEntry(entry('a'), io);
    saveRankHistoryEntry(entry('b'), io);
    const after = saveRankHistoryEntry(entry('a', 21), io);
    expect(after.map((e) => e.id)).toEqual(['a', 'b']);
    expect(loadRankHistory(io.read)).toEqual(after);
    expect(removeRankHistoryEntry('a', io).map((e) => e.id)).toEqual(['b']);
  });

  it('stops at the cap, dropping the oldest', () => {
    const io = memory();
    for (let i = 0; i < RANK_HISTORY_MAX + 5; i++) saveRankHistoryEntry(entry(`g${i}`), io);
    const kept = loadRankHistory(io.read);
    expect(kept).toHaveLength(RANK_HISTORY_MAX);
    expect(kept[0]!.id).toBe(`g${RANK_HISTORY_MAX + 4}`);
  });

  it('drops what it cannot read, including readings on another grid', () => {
    const io = memory();
    io.write(
      RANK_HISTORY_KEY,
      JSON.stringify([
        entry('good'),
        { ...entry('other-grid'), curve: { grid: [1, 2, 3], logLikelihood: [0, 0, 0], moves: 30 } },
        { ...entry('bad-side'), side: 'red' },
        { ...entry('nan'), curve: { ...curvePeakingAt(14), logLikelihood: RANK_ESTIMATE_GRID.map(() => null) } },
        'junk',
      ]),
    );
    expect(loadRankHistory(io.read).map((e) => e.id)).toEqual(['good']);
    io.write(RANK_HISTORY_KEY, '{not json');
    expect(loadRankHistory(io.read)).toEqual([]);
  });

  it('reads the recent games together', () => {
    const entries = [entry('a', 13), entry('b', 15), entry('c', 14)];
    const { estimate, games } = combinedRankEstimate(entries);
    expect(games).toBe(3);
    expect(estimate!.rank).toBe('5k');
    expect(estimate!.moves).toBe(90);
    expect(combinedRankEstimate(entries, 1).games).toBe(1);
    expect(combinedRankEstimate([]).estimate).toBeNull();
  });

  it('gives each side of a game a stable id of its own', () => {
    const { root, nodes } = reviewedTwelveMoveGame();
    const line = [root, ...nodes];
    expect(rankHistoryId(root, line, 'black')).toBe(rankHistoryId(root, line, 'black'));
    expect(rankHistoryId(root, line, 'black')).not.toBe(rankHistoryId(root, line, 'white'));
    const other = reviewedTwelveMoveGame();
    other.root.properties = { ...other.root.properties, PB: ['Someone else'] };
    expect(rankHistoryId(other.root, [other.root, ...other.nodes], 'black')).not.toBe(rankHistoryId(root, line, 'black'));
  });
});
