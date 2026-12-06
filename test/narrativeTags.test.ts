import { describe, expect, it } from 'vitest';
import {
  narrativeTagToneClass,
  parseResultString,
  tagsFromResult,
} from '../src/utils/narrativeTags';

const ids = (tags: { id: string }[]) => tags.map((tag) => tag.id).sort();

describe('reading an SGF result string', () => {
  it('reads a winner and a point margin', () => {
    expect(parseResultString('B+12.5')).toEqual({
      winner: 'black', margin: 12.5, byResign: false, byTime: false, isVoid: false,
    });
    expect(parseResultString('W+3')).toMatchObject({ winner: 'white', margin: 3 });
  });

  it('reads the non-numeric endings', () => {
    expect(parseResultString('B+R')).toMatchObject({ winner: 'black', byResign: true, margin: null });
    expect(parseResultString('W+T')).toMatchObject({ winner: 'white', byTime: true, margin: null });
    expect(parseResultString('B+F')).toMatchObject({ winner: 'black', byResign: false, byTime: false });
  });

  it('reads the spelled-out forms real SGFs carry', () => {
    expect(parseResultString('B+Resign')).toMatchObject({ winner: 'black', byResign: true });
    expect(parseResultString('W+Time')).toMatchObject({ winner: 'white', byTime: true });
    expect(parseResultString('b+r')).toMatchObject({ winner: 'black', byResign: true });
  });

  it('reads the several spellings of a drawn game', () => {
    for (const value of ['Draw', 'draw', '0', 'Jigo']) {
      expect(parseResultString(value)).toMatchObject({ winner: 'draw' });
    }
  });

  it('marks a void or unknown result rather than guessing a winner', () => {
    expect(parseResultString('Void')).toMatchObject({ isVoid: true, winner: null });
    expect(parseResultString('?')).toMatchObject({ isVoid: true, winner: null });
  });

  it('has no opinion about a missing or unreadable result', () => {
    const empty = { winner: null, margin: null, byResign: false, byTime: false, isVoid: false };
    expect(parseResultString(undefined)).toEqual(empty);
    expect(parseResultString(null)).toEqual(empty);
    expect(parseResultString('   ')).toEqual(empty);
    expect(parseResultString('nonsense')).toEqual(empty);
    expect(parseResultString('B+')).toEqual(empty);
  });

  it('ignores whitespace around a result', () => {
    expect(parseResultString('  W+5.5  ')).toMatchObject({ winner: 'white', margin: 5.5 });
  });
});

describe('tags from the result alone', () => {
  it('labels a draw and stops there', () => {
    expect(ids(tagsFromResult('Draw'))).toEqual(['draw']);
  });

  it('labels a wide margin and a narrow one', () => {
    expect(ids(tagsFromResult('B+40'))).toEqual(['blowout']);
    expect(ids(tagsFromResult('W+1.5'))).toEqual(['close']);
  });

  it('leaves a middling margin unlabelled', () => {
    expect(tagsFromResult('B+10')).toEqual([]);
  });

  it('labels how a game ended when there is no margin', () => {
    expect(ids(tagsFromResult('B+R'))).toEqual(['resign']);
    expect(ids(tagsFromResult('W+T'))).toEqual(['time']);
  });

  it('says nothing about a void or missing result', () => {
    expect(tagsFromResult('Void')).toEqual([]);
    expect(tagsFromResult(undefined)).toEqual([]);
  });
});

describe('tone classes', () => {
  it('gives each tone a distinct class', () => {
    const good = narrativeTagToneClass('good');
    const bad = narrativeTagToneClass('bad');
    const neutral = narrativeTagToneClass('neutral');
    expect(new Set([good, bad, neutral]).size).toBe(3);
    expect(good).toContain('emerald');
    expect(bad).toContain('rose');
  });
});
