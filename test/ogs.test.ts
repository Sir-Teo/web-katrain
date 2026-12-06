import { describe, expect, it } from 'vitest';
import { extractOgsGameId, loadSgfOrOgs } from '../src/utils/ogs';

describe('OGS URL utilities', () => {
  it('extracts game IDs from supported Online-Go game URLs', () => {
    expect(extractOgsGameId('https://online-go.com/game/81344851')).toBe('81344851');
    expect(extractOgsGameId('http://online-go.com/game/81344851/something')).toBe('81344851');
    expect(extractOgsGameId('https://www.online-go.com/game/12345?foo=bar')).toBe('12345');
    expect(extractOgsGameId('online-go.com/game/67890')).toBe('67890');
  });

  it('rejects non-OGS and spoofed hosts', () => {
    expect(extractOgsGameId('https://example.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('https://notonline-go.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('https://online-go.com.evil.test/game/81344851')).toBeNull();
    expect(extractOgsGameId('https://online-go.com/profile/81344851')).toBeNull();
    expect(extractOgsGameId('https://online-go.com/game/not-a-number')).toBeNull();
    expect(extractOgsGameId('see https://online-go.com/game/81344851')).toBe('81344851');
  });

  it('keeps SGF content direct even when comments mention OGS', async () => {
    const sgf = '(;GM[1]C[https://online-go.com/game/81344851])';
    await expect(loadSgfOrOgs(sgf)).resolves.toEqual({ sgf, source: 'direct' });
  });

  it('extracts OGS game ids from surrounding pasted text', () => {
    expect(extractOgsGameId('Review this: https://online-go.com/game/81344851')).toBe('81344851');
    expect(extractOgsGameId('Review this (https://online-go.com/game/81344851).')).toBe(
      '81344851'
    );
    expect(extractOgsGameId('online-go.com/game/12345/white')).toBe('12345');
    expect(extractOgsGameId('https://example.com/game/12345')).toBeNull();
  });

  it('rejects embedded OGS-looking URLs that are not standalone game links', () => {
    expect(extractOgsGameId('https://example.com/?next=https://online-go.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('https://example.com/https://online-go.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('ftp://online-go.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('javascript:online-go.com/game/81344851')).toBeNull();
    expect(extractOgsGameId('https://online-go.com/game/81344851abc')).toBeNull();
  });
});
