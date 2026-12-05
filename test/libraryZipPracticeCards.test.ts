import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createLibraryFolder, createLibraryItem, type LibraryItem } from '../src/utils/library';
import {
  createLibraryZipBlob,
  importLibraryItemsFromZip,
  PRACTICE_CARDS_ZIP_ENTRY,
  type ZipPracticeCardsResult,
} from '../src/utils/libraryZip';
import { normalizePracticeCard } from '../src/utils/practiceCards';
import { practiceCard } from './helpers/practiceCardFixture';

const sgf = '(;GM[1]SZ[19]PB[Black]PW[White];B[pd])';

const restore = async (blob: Blob) => {
  const results: ZipPracticeCardsResult[] = [];
  const items = await importLibraryItemsFromZip(blob, null, 'auto', undefined, (result) => results.push(result));
  return { items, results };
};

describe('practice cards in a library backup', () => {
  it('ride along in a whole-library ZIP and come back out of it', async () => {
    // As the store holds them: normalised, with the key computed from the position.
    const cards = [practiceCard('a'), practiceCard('b', { line: ['E5'] })].map((card) => normalizePracticeCard(card)!);
    const items: LibraryItem[] = [createLibraryItem('Game', sgf, null)];

    const { blob, fileCount, practiceCardCount } = await createLibraryZipBlob(items, undefined, { practiceCards: cards });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    expect(fileCount).toBe(1);
    expect(practiceCardCount).toBe(2);
    expect(zip.file(PRACTICE_CARDS_ZIP_ENTRY)).toBeTruthy();

    const { items: restored, results } = await restore(blob);
    // The card file is not a game, and does not become one.
    expect(restored.map((item) => item.name)).toEqual(['Game']);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ cards, skipped: 0 });
  });

  it('are left out when there are none, or when only a folder is exported', async () => {
    const folder = createLibraryFolder('Shared', null);
    const items: LibraryItem[] = [folder, createLibraryItem('Game', sgf, folder.id)];

    const none = await createLibraryZipBlob(items);
    expect((await JSZip.loadAsync(await none.blob.arrayBuffer())).file(PRACTICE_CARDS_ZIP_ENTRY)).toBeNull();
    expect((await restore(none.blob)).results).toEqual([]);

    // The panel passes cards only for the whole library; the folder export
    // calls with a selection and no options.
    const panel = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    expect(panel).toContain('createLibraryZipBlob(items, undefined, {');
    expect(panel).toContain('createLibraryZipBlob(items, new Set([item.id]))');
  });

  it('keep their name when a library folder is called the same', async () => {
    const clash = createLibraryFolder(PRACTICE_CARDS_ZIP_ENTRY, null);
    const items: LibraryItem[] = [clash, createLibraryItem('Game', sgf, clash.id)];

    const { blob } = await createLibraryZipBlob(items, undefined, { practiceCards: [practiceCard('a')] });
    const { items: restored, results } = await restore(blob);

    expect(results[0]).toMatchObject({ skipped: 0 });
    expect(restored.filter((item) => item.type === 'folder').map((item) => item.name)).toEqual([`${PRACTICE_CARDS_ZIP_ENTRY} (2)`]);
  });

  it('report a damaged card file instead of failing the whole restore', async () => {
    const zip = new JSZip();
    zip.file('Game.sgf', sgf);
    zip.file(PRACTICE_CARDS_ZIP_ENTRY, '{"format":"something-else"}');
    const blob = await zip.generateAsync({ type: 'blob' });

    const { items, results } = await restore(blob);

    expect(items.map((item) => item.name)).toEqual(['Game']);
    expect(results).toHaveLength(1);
    expect('error' in results[0]! && results[0].error.message).toContain('Not a practice card file');
  });

  it('only count at the archive root, and are ignored by an import that does not ask for them', async () => {
    const zip = new JSZip();
    zip.file(`Folder/${PRACTICE_CARDS_ZIP_ENTRY}`, '{}');
    zip.file(PRACTICE_CARDS_ZIP_ENTRY, JSON.stringify({ format: 'web-katrain-practice-cards', version: 1, cards: [practiceCard('a')] }));
    const blob = await zip.generateAsync({ type: 'blob' });

    const { results } = await restore(blob);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ skipped: 0 });

    const skipped: string[] = [];
    const items = await importLibraryItemsFromZip(blob, null, 'auto', (name) => skipped.push(name));
    expect(items.filter((item) => item.type === 'file')).toEqual([]);
    expect(skipped).toEqual([]);
  });
});
