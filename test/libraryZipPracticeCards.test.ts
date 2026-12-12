// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePracticeStore } from '../src/store/practiceStore';
import { createLibraryFolder, createLibraryItem, type LibraryItem } from '../src/utils/library';
import {
  createLibraryZipBlob,
  importLibraryItemsFromZip,
  PRACTICE_CARDS_ZIP_ENTRY,
  type ZipPracticeCardsResult,
} from '../src/utils/libraryZip';
import { normalizePracticeCard } from '../src/utils/practiceCards';
import { renderLibraryPanel } from './helpers/libraryDom';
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
    const cards = [practiceCard('a', {
      suspended: 'side',
      evidence: { version: 1, before: 100, after: 102, checkedAt: 1, requested: 100, model: 'net', replyLine: ['E5'],
        settings: { backend: 'wasm', batchSize: 8, maxTimeMs: 2000 } },
      history: { first: 1, firstSolved: 0, follow: 1, followSolved: 1, changed: 0, changedSolved: 0, lastAt: 1, lastReply: 'C4' },
    }), practiceCard('b', { line: ['E5'] })].map((card) => normalizePracticeCard(card)!);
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

  });

  describe('from the Library panel', () => {
    const original = usePracticeStore.getState();
    afterEach(() => {
      cleanup();
      usePracticeStore.setState(original, true);
      vi.restoreAllMocks();
    });

    it('go into the whole-library export and stay out of a folder export', async () => {
      const cards = [practiceCard('a'), practiceCard('b', { line: ['E5'] })].map((card) => normalizePracticeCard(card)!);
      usePracticeStore.setState({ cards, load: async () => undefined });
      const downloads: Blob[] = [];
      vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
        downloads.push(blob as Blob);
        return 'blob:library';
      });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const AT = Date.UTC(2026, 0, 1);
      const { container, onToast } = await renderLibraryPanel([
        { id: 'f', name: 'Shared', type: 'folder', parentId: null, createdAt: AT, updatedAt: AT },
        { ...createLibraryItem('Game', sgf, 'f'), id: 'g' },
      ]);
      const entriesOf = async (blob: Blob) => Object.keys((await JSZip.loadAsync(await blob.arrayBuffer())).files);

      fireEvent.click(container.querySelector('[aria-label="More library actions"]')!);
      await act(async () => {
        fireEvent.click([...container.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'Export library as ZIP')!);
      });
      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(await entriesOf(downloads[0]!)).toContain(PRACTICE_CARDS_ZIP_ENTRY);
      expect(onToast).toHaveBeenLastCalledWith(expect.stringContaining('with 2 practice cards'), 'success');

      await act(async () => {
        fireEvent.click(container.querySelector('[aria-label="Export Shared as ZIP"]')!);
      });
      await waitFor(() => expect(downloads).toHaveLength(2));
      const folderEntries = await entriesOf(downloads[1]!);
      expect(folderEntries.some((name) => name.endsWith('.sgf'))).toBe(true);
      expect(folderEntries).not.toContain(PRACTICE_CARDS_ZIP_ENTRY);
    });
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
