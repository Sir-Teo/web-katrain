// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditToolbar } from '../src/components/EditToolbar';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { TsumegoFrameModal } from '../src/components/TsumegoFrameModal';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

const s = () => useGameStore.getState();

afterEach(cleanup);

describe('Frame as tsumego dialog', () => {
  const renderFrame = () => {
    const onApply = vi.fn();
    render(<TsumegoFrameModal defaultMargin={4} defaultKoAllowed={false} onClose={() => undefined} onApply={onApply} />);
    return { onApply, field: screen.getByLabelText('Distance of wall') as HTMLInputElement };
  };

  it('lets the wall distance be retyped, clamping only when it is used', () => {
    // Clamping each keystroke made Backspace "1" and a following 3 "13" -> 8.
    const { onApply, field } = renderFrame();
    expect(field.value).toBe('4');

    fireEvent.change(field, { target: { value: '' } });
    expect(field.value).toBe('');
    fireEvent.change(field, { target: { value: '3' } });
    expect(field.value).toBe('3');

    fireEvent.click(screen.getByRole('button', { name: 'Frame position' }));
    expect(onApply).toHaveBeenCalledWith({ margin: 3, koAllowed: false });
  });

  it('clamps what was typed when the field is left or the frame applied', () => {
    const { onApply, field } = renderFrame();

    fireEvent.change(field, { target: { value: '13' } });
    expect(field.value).toBe('13');
    fireEvent.blur(field);
    expect(field.value).toBe('8');

    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ko allowed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Frame position' }));
    expect(onApply).toHaveBeenCalledWith({ margin: 1, koAllowed: true });
    expect(field.value).toBe('1');
  });

  it('moves focus into the dialog when it opens', () => {
    // Nothing inside takes focus itself; with the container skipped too,
    // focus stayed behind the scrim and Tab walked the page header.
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(
      <TsumegoFrameModal defaultMargin={4} defaultKoAllowed={false} onClose={() => undefined} onApply={() => undefined} returnFocus={opener} />,
    );

    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Frame as Tsumego' }));
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('Pro games dialog', () => {
  it('leaves focus in the autofocused search field', async () => {
    render(<ProGamesModal onClose={() => undefined} onLoadGame={() => undefined} />);
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

    // The dialog opens ready to type into, not on its own container.
    const active = document.activeElement as HTMLInputElement;
    expect(active.tagName).toBe('INPUT');
    expect(screen.getByRole('dialog').contains(active)).toBe(true);
    expect(active.placeholder || active.getAttribute('aria-label')).toMatch(/search/i);
  });
});

describe('Edit toolbar branch actions', () => {
  const openToolbarOn = (sgf: string, path: 'start' | 'first-move' | 'end') => {
    s().resetGame();
    s().loadGame(parseSgf(sgf));
    if (path === 'start') s().navigateStart();
    if (path === 'end') s().navigateEnd();
    if (path === 'first-move') {
      s().navigateStart();
      s().navigateForward();
    }
    if (!s().isEditMode) s().toggleEditMode();
    render(<EditToolbar />);
  };
  const deleteLabel = () =>
    screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? '')
      .find((label) => label.startsWith('Delete current branch') || label.startsWith('Select a move branch to delete'));

  it('recounts the branch when the tree changes under the same node', () => {
    openToolbarOn('(;GM[1]SZ[9];B[dd];W[ee])', 'first-move');
    expect(deleteLabel()).toBe('Delete current branch (2 nodes)');

    // Add PV hangs new moves under this node without moving off it.
    const node = s().currentNode;
    act(() => s().addPvVariation(['C3', 'G7', 'G3']));
    expect(s().currentNode).toBe(node);
    expect(deleteLabel()).toBe('Delete current branch (5 nodes)');
  });

  it('offers Copy only on a move, which is all the store will copy', () => {
    openToolbarOn('(;GM[1]SZ[9];B[dd];W[ee])', 'end');
    const copy = screen.getByRole('button', { name: /^Copy current branch/ }) as HTMLButtonElement;
    expect(copy.disabled).toBe(false);
    expect(copy.getAttribute('aria-label')).toBe('Copy current branch (1 node)');
    cleanup();

    // A setup node -- the kind Frame as tsumego adds -- has stones but no move.
    openToolbarOn('(;GM[1]SZ[9];B[dd];AB[gg]AW[cc])', 'end');
    expect(s().currentNode.move).toBeFalsy();
    const refused = screen.getByRole('button', { name: 'Select a move branch to copy' }) as HTMLButtonElement;
    expect(refused.disabled).toBe(true);
    cleanup();

    openToolbarOn('(;GM[1]SZ[9];B[dd])', 'start');
    expect((screen.getByRole('button', { name: 'Select a move branch to copy' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
