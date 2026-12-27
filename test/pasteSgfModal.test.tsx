// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PasteSgfModal } from '../src/components/PasteSgfModal';
import * as clipboard from '../src/utils/clipboard';
import { encodeSgfToFragment } from '../src/utils/shareLink';
import { openDialog } from '../src/store/dialogStore';
import { getDirectGameImportText, getPasteSgfInputInfo } from '../src/utils/pasteSgfInput';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { pasteText, preloadLayout, renderLayout, settle } from './helpers/renderLayout';

beforeAll(async () => {
  await preloadLayout();
  // happy-dom has no audio device. Keep startup audio errors out of the
  // assertions about which SGF import path owns a notification.
  const { useGameStore } = await import('../src/store/gameStore');
  useGameStore.getState().updateSettings({ soundEnabled: false });
}, 60_000);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Not SGF and not a link: the loader throws "missing node sequence". */
const BROKEN_SGF = '(abc)';

describe('PasteSgfModal', () => {
  it('cancels the download and ignores a late OGS response after dismissal', async () => {
    const app = await renderLayout();
    const { useGameStore } = await import('../src/store/gameStore');
    const originalRoot = useGameStore.getState().rootNode;
    let respond!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respond = resolve; });
    const fetchGame = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending);
    act(() => openDialog('pasteSgf'));
    const dialog = await app.findByRole('dialog', { name: 'Paste SGF / OGS' });
    const field = within(dialog).getByRole('textbox');
    fireEvent.change(field, { target: { value: 'https://online-go.com/game/12345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open pasted SGF or OGS URL' }));
    await waitFor(() => expect(fetchGame).toHaveBeenCalled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    respond(new Response('(;GM[1]SZ[9];B[ee])'));
    await settle();
    expect(fetchGame.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(useGameStore.getState().rootNode).toBe(originalRoot);
    expect(app.toasts()).toEqual([]);
  });

  it('previews the first game of a collection, a share link and a text position without submitting', async () => {
    const onSubmit = vi.fn(async () => 'loaded' as const);
    const dialog = render(<PasteSgfModal onClose={() => undefined} onSubmit={onSubmit} />);
    const field = dialog.getByRole('textbox');
    const sgf = '(;SZ[9]PB[Alice]PW[Bob]RE[W+R];B[de](;W[cd])(;W[dd];B[cc]))';
    fireEvent.change(field, { target: { value: sgf + '(;SZ[13];B[ee])' } });
    expect(await dialog.findByRole('img', { name: 'Final position preview' })).toBeTruthy();
    expect(dialog.getByText('First of 2 games')).toBeTruthy();
    expect(dialog.getByText('Alice vs Bob')).toBeTruthy();
    expect(dialog.getByText('9×9 · 2 moves · W+R')).toBeTruthy();

    fireEvent.change(field, { target: { value: 'https://example.com/#' + encodeSgfToFragment(sgf) } });
    expect(await dialog.findByText('Alice vs Bob')).toBeTruthy();
    expect(dialog.queryByText('First of 2 games')).toBeNull();
    fireEvent.change(field, { target: { value: 'X..\n.O.\n...\nWhite to play.' } });
    expect(await dialog.findByText('3×3 · White to play')).toBeTruthy();
    fireEvent.change(field, { target: { value: BROKEN_SGF } });
    expect(dialog.queryByRole('img')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('preserves manual edits when the clipboard is empty or slow', async () => {
    const read = vi.spyOn(clipboard, 'readClipboardText').mockResolvedValueOnce('  ');
    const dialog = render(<PasteSgfModal onClose={() => undefined} onSubmit={async () => 'loaded'} />);
    const field = dialog.getByRole('textbox') as HTMLTextAreaElement;
    const button = dialog.getByRole('button', { name: 'Read Clipboard' });
    fireEvent.change(field, { target: { value: '(;SZ[9])' } });
    fireEvent.click(button);
    expect(await dialog.findByText('Clipboard is empty.')).toBeTruthy();
    expect(field.value).toBe('(;SZ[9])');
    read.mockResolvedValueOnce('(;SZ[13])');
    fireEvent.click(button);
    fireEvent.change(field, { target: { value: '(;SZ[19])' } });
    await settle();
    expect(field.value).toBe('(;SZ[19])');
  });

  it.each(['ctrlKey', 'metaKey'])('opens with %s + Enter while keeping ordinary and composing Enter for editing', async key => {
    const onSubmit = vi.fn(async () => 'loaded' as const);
    const dialog = render(<PasteSgfModal onClose={() => undefined} onSubmit={onSubmit} />);
    const field = dialog.getByRole('textbox');
    fireEvent.change(field, { target: { value: '(;SZ[9])' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Enter', [key]: true, isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter', [key]: true }); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed load from the dialog to its own status, with no toast on top', async () => {
    const app = await renderLayout();
    act(() => openDialog('pasteSgf'));
    const dialog = await app.findByRole('dialog', { name: 'Paste SGF / OGS' });
    fireEvent.change(within(dialog).getByLabelText('SGF text or OGS game URL'), { target: { value: BROKEN_SGF } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open pasted SGF or OGS URL' }));

    const status = await within(dialog).findByRole('alert');
    expect(status.textContent).toBe(getPasteSgfInputInfo(BROKEN_SGF).errorStatus);
    await settle();
    expect(app.toasts()).toEqual([]);
  });

  it('still reports the same failure with a toast when the text is pasted onto the page', async () => {
    const app = await renderLayout();
    act(() => pasteText(BROKEN_SGF));
    await waitFor(() => expect(app.toasts()).toHaveLength(1));
    expect(app.toasts()[0]).toMatchObject({ type: 'error' });
    expect(app.toasts()[0]!.message).toContain('Could not load that SGF or OGS link.');
  });

  it('dismisses Cancel once the board changes, even while a collection is still saving', async () => {
    const library = await import('../src/utils/library');
    let finish!: () => void;
    const saving = new Promise<null>(resolve => { finish = () => resolve(null); });
    const save = vi.spyOn(library, 'importSgfCollectionToLibrary').mockReturnValue(saving);
    const app = await renderLayout();
    act(() => openDialog('pasteSgf'));
    const dialog = await app.findByRole('dialog', { name: 'Paste SGF / OGS' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '(;SZ[9];B[cc])(;SZ[13])' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open pasted SGF or OGS URL' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalled();
      expect(dialog.isConnected).toBe(false);
    });
    finish();
    await waitFor(() => expect(app.toasts()[0]?.message).toContain('2 games'));
  });

  it('explains supported SGF and OGS inputs in the empty state', () => {
    const html = renderToStaticMarkup(
      <PasteSgfModal
        onClose={() => undefined}
        onSubmit={async () => 'loaded'}
        onOpenPhotoBoard={() => undefined}
      />,
    );

    expect(html).toContain('SGF text or OGS game URL');
    expect(html).toContain('data-paste-sgf-input-kind="empty"');
    expect(html).toContain('Paste raw SGF text or an Online-Go game URL');
    expect(html).toContain('aria-label="Open pasted SGF or OGS URL"');
    expect(html).toContain('https://online-go.com/game/12345');
    expect(html).toContain('data-paste-sgf-photo-board="true"');
    expect(html).toContain('Board from photo');
    expect(html).toContain('Use a board screenshot or camera photo');
  });

  it('tightens the dialog in short landscape so the format guidance stays beside the editor', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 568, height: 320 } });
    try {
      const { baseElement } = render(
        <PasteSgfModal onClose={() => undefined} onSubmit={async () => 'loaded'} onOpenPhotoBoard={() => undefined} />,
      );
      const body = baseElement.querySelector('.paste-sgf-modal-body')!;
      const textarea = baseElement.querySelector('.paste-sgf-modal-textarea')!;
      expect(body.contains(baseElement.querySelector('#paste-sgf-helper'))).toBe(true);
      expect(computed(body, 'gap')).toBe('8px');
      expect(computed(body, 'padding-top')).toBe('12px');
      expect(computed(textarea, 'min-height')).toBe('112px');
    } finally {
      removeStyles();
    }
  });

  it('leaves the dialog at its normal spacing on a tall screen', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    try {
      const { baseElement } = render(
        <PasteSgfModal onClose={() => undefined} onSubmit={async () => 'loaded'} />,
      );
      expect(computed(baseElement.querySelector('.paste-sgf-modal-textarea')!, 'min-height')).not.toBe('112px');
    } finally {
      removeStyles();
    }
  });

  it('scrolls validation feedback into view in compact dialogs', async () => {
    const scrolled: { element: Element; options: unknown }[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options?: unknown) {
      scrolled.push({ element: this, options });
    });
    const { getByLabelText, getByRole, findByRole } = render(
      <PasteSgfModal onClose={() => undefined} onSubmit={async () => 'failed'} />,
    );
    fireEvent.change(getByLabelText('SGF text or OGS game URL'), { target: { value: BROKEN_SGF } });
    fireEvent.click(getByRole('button', { name: 'Open pasted SGF or OGS URL' }));

    const status = await findByRole('alert');
    await waitFor(() => expect(scrolled.some((call) => call.element === status)).toBe(true));
    expect(scrolled.find((call) => call.element === status)!.options).toEqual({ block: 'nearest' });
  });

  it('detects OGS game links and shows the exact game being downloaded', () => {
    const info = getPasteSgfInputInfo('https://online-go.com/game/81344851');

    expect(info.kind).toBe('ogs');
    expect(info.gameId).toBe('81344851');
    expect(info.helper).toContain('Detected OGS game 81344851');
    expect(info.submitStatus).toBe('Downloading OGS game 81344851...');
    expect(info.errorStatus).toContain('game is public');
  });

  it('detects OGS game links inside pasted text without misclassifying SGF comments', () => {
    const textInfo = getPasteSgfInputInfo('Review this game: https://online-go.com/game/81344851');
    expect(textInfo.kind).toBe('ogs');
    expect(textInfo.gameId).toBe('81344851');

    const sgfInfo = getPasteSgfInputInfo('(;GM[1]C[https://online-go.com/game/81344851])');
    expect(sgfInfo.kind).toBe('sgf');
    expect(sgfInfo.helper).toContain('Detected SGF content');
  });

  it('separates direct SGF from unsupported URLs', () => {
    expect(getPasteSgfInputInfo('(;GM[1]FF[4])').kind).toBe('sgf');

    const urlInfo = getPasteSgfInputInfo('https://example.com/game/123');
    expect(urlInfo.kind).toBe('url');
    expect(urlInfo.helper).toContain('Only Online-Go game links are downloaded');
    expect(urlInfo.errorStatus).toContain('Paste raw SGF text');
  });

  it('normalizes direct paste and drop imports without accepting unrelated text', () => {
    expect(getDirectGameImportText(' (;GM[1]FF[4]) ')).toBe('(;GM[1]FF[4])');
    expect(getDirectGameImportText('Review this game: https://online-go.com/game/81344851')).toBe(
      'Review this game: https://online-go.com/game/81344851'
    );
    expect(getDirectGameImportText('https://example.com/?next=https://online-go.com/game/81344851')).toBeNull();
    expect(getDirectGameImportText('https://example.com/game/123')).toBeNull();
    expect(getDirectGameImportText('')).toBeNull();
    expect(getDirectGameImportText(null)).toBeNull();
  });
});
