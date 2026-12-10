// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeLibraryImport } from '../src/utils/libraryImportSummary';
import { PHOTO_BOARD_IMAGE_ACCEPT, PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE } from '../src/utils/photoBoard';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

beforeEach(() => {
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** An image the photo board cannot read (HEIC), and a file that is no game at all. */
const heicPhoto = () => new File(['not really heic'], 'board.heic', { type: 'image/heic' });
const textNote = () => new File(['hello'], 'notes.txt', { type: 'text/plain' });

const fileTransfer = (file: File) => ({ files: [file], types: ['Files'], items: [], getData: () => '' });

describe('photo board import surfaces', () => {
  it('offers board photos in the app open picker and names the formats when a photo cannot be read', async () => {
    const app = await renderLayout();
    const input = app.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    for (const type of PHOTO_BOARD_IMAGE_ACCEPT.split(',')) {
      expect(input.accept.split(',')).toContain(type);
    }

    await act(async () => {
      fireEvent.change(input, { target: { files: [heicPhoto()] } });
    });
    await waitFor(() => expect(app.toasts()).toEqual([{ type: 'error', message: PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE }]));

    await act(async () => {
      fireEvent.change(input, { target: { files: [textNote()] } });
    });
    await waitFor(() =>
      expect(app.toasts()).toEqual([
        { type: 'error', message: 'Choose an SGF, GIB, or NGF game, board photo, or KataGo model weights.' },
      ]),
    );
  });

  it('names the supported photo formats when an unreadable photo is dropped on the app', async () => {
    const app = await renderLayout();
    const root = app.container.firstElementChild!;
    await act(async () => {
      fireEvent.drop(root, { dataTransfer: fileTransfer(heicPhoto()) });
    });
    await waitFor(() => expect(app.toasts()).toEqual([{ type: 'error', message: PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE }]));
  });

  it('skips unsupported board photo formats during library imports', async () => {
    const { LibraryPanel } = await import('../src/components/LibraryPanel');
    const onToast = vi.fn();
    const { container } = render(
      <LibraryPanel
        open
        onClose={() => undefined}
        getCurrentSgf={() => '(;GM[1]FF[4]SZ[19])'}
        onLoadSgf={() => true}
        onToast={onToast}
        onOpenPhotoBoard={() => undefined}
      />,
    );
    const input = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((element) => element.multiple)!;
    for (const type of PHOTO_BOARD_IMAGE_ACCEPT.split(',')) {
      expect(input.accept.split(',')).toContain(type);
    }

    await act(async () => {
      fireEvent.change(input, { target: { files: [heicPhoto()] } });
    });
    await settle();
    await waitFor(() => expect(onToast).toHaveBeenCalledWith(PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE, 'error'));

    // The panel's message is describeLibraryImport's phrasing of that count.
    expect(
      describeLibraryImport({
        importedEntries: 0,
        importedFiles: 0,
        openedPhotoBoard: false,
        skippedUnsupportedPhotoImages: 1,
        skippedOversizedSgfFiles: 0,
        skippedInvalidSgfFiles: 0,
        unreadableFiles: 0,
      })
    ).toEqual({ message: PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE, tone: 'error' });
  });
});
