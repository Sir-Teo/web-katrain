// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { useGameStore } from '../src/store/gameStore';
import { getNoteEditorKeyAction } from '../src/utils/noteEditorKeys';
import { parseSgf } from '../src/utils/sgf';

afterEach(cleanup);

/** The notes panel on the last move of a game. */
function renderNotes(sgf: string) {
  act(() => useGameStore.getState().loadGame(parseSgf(sgf)));
  act(() => useGameStore.getState().navigateEnd());
  render(createElement(NotesPanel, { showInfo: false, detailed: false, showNotes: true, showShapeCoach: false }));
  return {
    open: () => {
      fireEvent.click(document.querySelector('[data-note-edit], [data-note-preview]')!);
      return screen.getByLabelText<HTMLTextAreaElement>('User note');
    },
  };
}

describe('note editor keyboard actions', () => {
  it('saves on Enter while keeping Shift+Enter available for multiline notes', () => {
    expect(getNoteEditorKeyAction({ key: 'Enter' })).toBe('save');
    expect(getNoteEditorKeyAction({ key: 'NumpadEnter' })).toBe('save');
    expect(getNoteEditorKeyAction({ key: 'Enter', shiftKey: true })).toBe('none');
  });

  it('supports command save and Escape cancel without stealing IME composition', () => {
    expect(getNoteEditorKeyAction({ key: 's', ctrlKey: true })).toBe('save');
    expect(getNoteEditorKeyAction({ key: 'S', metaKey: true })).toBe('save');
    expect(getNoteEditorKeyAction({ key: 'Escape' })).toBe('cancel');
    expect(getNoteEditorKeyAction({ key: 'Enter', isComposing: true })).toBe('none');
  });

  it('leaves alternate enter chords alone for browser and platform text editing', () => {
    expect(getNoteEditorKeyAction({ key: 'Enter', altKey: true })).toBe('none');
    expect(getNoteEditorKeyAction({ key: 's', ctrlKey: true, altKey: true })).toBe('none');
  });

  it('exposes save and cancel shortcuts on note editor controls', () => {
    const editor = renderNotes('(;GM[1]FF[4]SZ[9];B[ee])');
    const textarea = editor.open();

    const save = document.querySelector<HTMLButtonElement>('[data-note-save="true"]')!;
    const cancel = document.querySelector<HTMLButtonElement>('[data-note-cancel="true"]')!;
    expect(save.title).toBe('Save note (Enter, Ctrl+S, Cmd+S)');
    expect(save.getAttribute('aria-label')).toBe('Save note, keyboard shortcut Enter, Control+S, or Command+S');
    expect(cancel.title).toBe('Cancel note edit (Escape)');
    expect(cancel.getAttribute('aria-label')).toBe('Cancel note edit, keyboard shortcut Escape');
    expect(textarea.getAttribute('aria-keyshortcuts')).toBe('Enter Control+S Meta+S Escape');

    // The keys do what the labels say.
    fireEvent.change(textarea, { target: { value: 'Shape first' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
    expect(screen.queryByLabelText('User note')).not.toBeNull();
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(screen.queryByLabelText('User note')).toBeNull();
    expect(useGameStore.getState().currentNode.note).toBe('Shape first');

    fireEvent.click(document.querySelector('[data-note-edit="true"]')!);
    const reopened = screen.getByLabelText<HTMLTextAreaElement>('User note');
    fireEvent.change(reopened, { target: { value: 'Discarded' } });
    fireEvent.keyDown(reopened, { key: 'Escape' });
    expect(screen.queryByLabelText('User note')).toBeNull();
    expect(useGameStore.getState().currentNode.note).toBe('Shape first');

    fireEvent.click(document.querySelector('[data-note-edit="true"]')!);
    fireEvent.change(screen.getByLabelText('User note'), { target: { value: 'Saved by Ctrl+S' } });
    fireEvent.keyDown(screen.getByLabelText('User note'), { key: 's', ctrlKey: true });
    expect(useGameStore.getState().currentNode.note).toBe('Saved by Ctrl+S');

    // Shrinking the text-size steppers to 28px is a desktop-shell call, not a
    // width call: a landscape phone is wide enough for `lg:` and still a touch device.
    const steppers = within(screen.getByRole('group', { name: 'Note text size' })).getAllByRole('button');
    expect(steppers).toHaveLength(2);
    for (const stepper of steppers) {
      expect([...stepper.classList]).toEqual(expect.arrayContaining(['h-11', 'w-11', 'desktop-shell:h-7', 'desktop-shell:w-7']));
      expect([...stepper.classList].filter((name) => name.startsWith('lg:'))).toEqual([]);
    }
  });

  it('offers one way to start an empty note, not three', () => {
    // The empty state is already a labelled button naming the shortcut, so a
    // header "Add" button beside it repeated the action and the hint, and the
    // text-size steppers had nothing to size.
    const empty = renderNotes('(;GM[1]FF[4]SZ[9];B[ee])');
    const preview = document.querySelector<HTMLElement>('[data-note-preview="true"]')!;
    expect(preview.getAttribute('role')).toBe('button');
    expect(preview.getAttribute('aria-label')).toMatch(/^Add a note/);
    expect(preview.textContent).toContain('Add a note');
    expect(document.querySelector('[data-note-edit]')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Note text size' })).toBeNull();
    expect(screen.getAllByRole('button')).toEqual([preview]);

    // Opening the editor gives the steppers something to size.
    empty.open();
    expect(screen.queryByRole('group', { name: 'Note text size' })).not.toBeNull();
    cleanup();

    renderNotes('(;GM[1]FF[4]SZ[9];B[ee]C[Corner first])');
    const edit = document.querySelector<HTMLButtonElement>('[data-note-edit="true"]')!;
    expect(edit.querySelector('span')?.textContent).toBe('Edit');
    expect(edit.getAttribute('aria-label')).toMatch(/^Edit note/);
    expect(document.querySelector('[data-note-preview="true"]')?.hasAttribute('role')).toBe(false);
    expect(screen.queryByRole('group', { name: 'Note text size' })).not.toBeNull();
  });
});
