// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

/**
 * Navigating replaced the note draft with the arriving node's note and closed
 * the editor, so anything typed and not yet saved was gone -- no prompt, no
 * toast, nothing to undo. `getNoteDraftRescue` is unit-tested on its own; what
 * is checked here is that the panel still calls it, before the sync that
 * throws the draft away, and writes to the node being left rather than the one
 * arriving.
 */
const store = () => useGameStore.getState();

beforeEach(() => {
  act(() => store().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[ee]C[Already noted];W[cc];B[gg])')));
  act(() => store().navigateToMove(1));
  render(createElement(NotesPanel, { showInfo: false, detailed: false, showNotes: true }));
});

afterEach(cleanup);

/** The node at a move number on the main line. */
function nodeAt(moveNumber: number) {
  let node = store().rootNode;
  for (let i = 0; i < moveNumber; i++) node = node.children[0];
  return node;
}

function openEditor(): HTMLTextAreaElement {
  fireEvent.click(document.querySelector('[data-note-edit], [data-note-preview]')!);
  return screen.getByLabelText<HTMLTextAreaElement>('User note');
}

describe('the note editor keeps what was typed', () => {
  it('saves the draft to the node being left, not the one arriving', () => {
    act(() => store().navigateForward());
    const editor = openEditor();
    fireEvent.change(editor, { target: { value: 'W' } });
    fireEvent.change(editor, { target: { value: 'White should tenuki' } });

    act(() => store().navigateForward());

    expect(nodeAt(2).note).toBe('White should tenuki');
    // `setCurrentNodeNote` would have put it on the node just navigated to.
    expect(nodeAt(3).note ?? '').toBe('');
    // The editor closes and shows the arriving node's (empty) note.
    expect(screen.queryByLabelText('User note')).toBeNull();
    expect(document.querySelector('[data-note-preview]')?.textContent).toContain('Add a note');

    act(() => store().navigateBack());
    expect(document.querySelector('[data-note-preview]')?.textContent).toContain('White should tenuki');
  });

  it('keeps an edit of an existing note', () => {
    const editor = openEditor();
    expect(editor.value).toBe('Already noted');
    fireEvent.change(editor, { target: { value: 'Already noted, and a second thought' } });

    act(() => store().navigateBack());

    expect(nodeAt(1).note).toBe('Already noted, and a second thought');
    expect(store().rootNode.note ?? '').toBe('');
  });

  it('compares the draft with the note being left, not the one arriving', () => {
    // Typed to match the note of the node it moves to, the draft still belongs here.
    act(() => store().navigateForward());
    fireEvent.change(openEditor(), { target: { value: 'Already noted' } });

    act(() => store().navigateBack());

    expect(nodeAt(2).note).toBe('Already noted');
  });

  it('writes nothing for an editor opened and left alone', () => {
    openEditor();
    const before = store().treeVersion;

    act(() => store().navigateForward());

    expect(nodeAt(1).note).toBe('Already noted');
    expect(nodeAt(2).note ?? '').toBe('');
    // No write at all, so there is no empty edit to undo.
    expect(store().treeVersion).toBe(before);
  });
});
