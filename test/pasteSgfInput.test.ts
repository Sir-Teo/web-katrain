import { describe, expect, it } from 'vitest';
import { pastePreview } from '../src/utils/pastePreview';
import { encodeSgfToFragment } from '../src/utils/shareLink';
import { getDirectGameImportText, getPasteSgfInputInfo } from '../src/utils/pasteSgfInput';

const SGF = '(;GM[1]FF[4]SZ[19];B[pd];W[dd])';

const DIAGRAM = [
  '   A B C D E F G H J',
  ' 9 . . . . . . . . . 9',
  ' 8 . . . . . . . . . 8',
  ' 7 . . X . . . + . . 7',
  ' 6 . . . . . . . . . 6',
  ' 5 . . . . + . . . . 5',
  ' 4 . . + . . . O . . 4',
  ' 3 . . . . . . . . . 3',
  ' 2 . . . . . . . . . 2',
  ' 1 . . . . . . . . . 1',
  '   A B C D E F G H J',
].join('\n');

describe('recognising what was pasted', () => {
  it('distinguishes a share link from an unsupported URL, including when damaged', () => {
    const info = getPasteSgfInputInfo('https://example.org/#sgf=incomplete');
    expect(info.kind).toBe('share');
    expect(info.helper).toContain('Web KaTrain');
    expect(info.errorStatus).toContain('incomplete');
    expect(getPasteSgfInputInfo('https://example.org/?sgf=abc').kind).toBe('url');
  });

  it('does not call a partial or illegal line the final position', () => {
    expect(pastePreview('(;SZ[9];B[dd];W[e', 'sgf', 'japanese')).toBeNull();
    expect(pastePreview('(;SZ[9];B[dd];W[dd])', 'sgf', 'japanese')).toBeNull();
  });

  it('bounds preview work without limiting what can be opened', () => {
    const large = '(;SZ[9]C[' + 'x'.repeat(40_000) + '])';
    const link = 'https://example.org/#' + encodeSgfToFragment(large);
    expect(pastePreview(large, 'sgf', 'japanese')).toBeNull();
    expect(pastePreview(link, 'share', 'japanese')).toBeNull();
    expect(getDirectGameImportText(link)).toBe(large);
    expect(pastePreview('(;SZ[9]' + ';B[]'.repeat(800) + ')', 'sgf', 'japanese')).toBeNull();
  });

  it('recognises a board diagram and names its size', () => {
    const info = getPasteSgfInputInfo(DIAGRAM);

    expect(info.kind).toBe('diagram');
    expect(info.helper).toContain('9\u00d79');
  });

  it('claims SGF and OGS links before ever guessing at a diagram', () => {
    // The diagram branch is the only one that guesses, so it runs last: nothing
    // that is really SGF or a link should reach it.
    expect(getPasteSgfInputInfo(SGF).kind).toBe('sgf');
    expect(getPasteSgfInputInfo('https://online-go.com/game/12345').kind).toBe('ogs');
    expect(getPasteSgfInputInfo('https://example.com/board.txt').kind).toBe('url');
    expect(getPasteSgfInputInfo('just some notes about a game').kind).toBe('text');
  });

  it('says nothing is there yet for empty input', () => {
    expect(getPasteSgfInputInfo('').kind).toBe('empty');
    expect(getPasteSgfInputInfo('   \n  ').kind).toBe('empty');
  });

  it('recognises SGF by its opening bracket', () => {
    expect(getPasteSgfInputInfo(SGF).kind).toBe('sgf');
    expect(getPasteSgfInputInfo(`  ${SGF}  `).kind).toBe('sgf');
  });

  it('recognises an OGS game and names the id back', () => {
    const info = getPasteSgfInputInfo('https://online-go.com/game/12345');
    expect(info.kind).toBe('ogs');
    expect(info.gameId).toBe('12345');
    expect(info.helper).toContain('12345');
    expect(info.submitStatus).toContain('12345');
    expect(info.errorStatus).toContain('12345');
  });

  it('tells the reader other links are not downloaded', () => {
    const info = getPasteSgfInputInfo('https://example.com/game/12345');
    expect(info.kind).toBe('url');
    expect(info.helper).toContain('Only Online-Go game links are downloaded');
  });

  it('reads a bare domain as a URL, not as SGF text', () => {
    expect(getPasteSgfInputInfo('www.example.com').kind).toBe('url');
    expect(getPasteSgfInputInfo('example.com/game').kind).toBe('url');
  });

  it('treats anything else as text it will try to parse', () => {
    expect(getPasteSgfInputInfo('just some words').kind).toBe('text');
    expect(getPasteSgfInputInfo(';B[pd]').kind).toBe('text');
  });

  it('always gives the reader something to read in every state', () => {
    for (const value of ['', SGF, 'https://online-go.com/game/1', 'https://example.com', 'words']) {
      const info = getPasteSgfInputInfo(value);
      expect(info.helper.trim()).not.toBe('');
      expect(info.submitStatus.trim()).not.toBe('');
      expect(info.errorStatus.trim()).not.toBe('');
    }
  });

  it('says how to fix it when the paste cannot be used', () => {
    expect(getPasteSgfInputInfo(SGF).errorStatus).toContain('starts with (;');
    expect(getPasteSgfInputInfo('https://online-go.com/game/1').errorStatus).toContain('public');
  });
});

describe('deciding what can be imported without asking', () => {
  it('takes SGF text and an OGS link straight through', () => {
    expect(getDirectGameImportText(SGF)).toBe(SGF);
    expect(getDirectGameImportText(' https://online-go.com/game/12345 '))
      .toBe('https://online-go.com/game/12345');
  });

  it('refuses anything it cannot act on', () => {
    expect(getDirectGameImportText('')).toBeNull();
    expect(getDirectGameImportText('   ')).toBeNull();
    expect(getDirectGameImportText(null)).toBeNull();
    expect(getDirectGameImportText(undefined)).toBeNull();
    expect(getDirectGameImportText('https://example.com/game/1')).toBeNull();
    expect(getDirectGameImportText('just some words')).toBeNull();
  });

  it('agrees with getPasteSgfInputInfo about what is importable', () => {
    for (const value of [SGF, 'https://online-go.com/game/12345']) {
      expect(getDirectGameImportText(value)).not.toBeNull();
      expect(['sgf', 'ogs']).toContain(getPasteSgfInputInfo(value).kind);
    }
    for (const value of ['https://example.com', 'words', '']) {
      expect(getDirectGameImportText(value)).toBeNull();
      expect(['sgf', 'ogs']).not.toContain(getPasteSgfInputInfo(value).kind);
    }
  });
});
