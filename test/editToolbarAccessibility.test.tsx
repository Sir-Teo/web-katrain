// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { EditToolbar } from '../src/components/EditToolbar';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { DESKTOP, appStylesheet } from './helpers/appStylesheet';

const s = () => useGameStore.getState();
const sheet = await appStylesheet();

/** The toolbar, open, on the first move of a line with one sibling. */
const openOnABranch = () => {
  s().resetGame();
  // B[cc] then a fork: W[gg] (2 nodes deep) and W[ee].
  s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc](;W[gg];B[cg])(;W[ee]))'));
  s().jumpToNode(s().rootNode.children[0]!.children[0]!);
  if (!s().isEditMode) s().toggleEditMode();
  render(<EditToolbar />);
};

/** A button's own aria-label, by the name it is announced with. */
const named = (name: string | RegExp) => {
  const button = screen.getByRole('button', { name });
  return button.getAttribute('aria-label');
};

afterEach(() => {
  cleanup();
  if (s().isEditMode) s().toggleEditMode();
});

afterAll(() => {
  s().resetGame();
});

describe('EditToolbar accessibility', () => {
  it('gives icon-only edit actions explicit accessible names', () => {
    // Closed, the launcher.
    s().resetGame();
    render(<EditToolbar />);
    expect(named(/^Open SGF edit tools \(.+\)$/)).toMatch(/^Open SGF edit tools/);
    cleanup();

    openOnABranch();
    // Each name is on the button itself, not only in a hover title.
    const labels = [
      /^Close edit mode \(.+\)$/,
      'Clear setup stones on this node',
      'Pass turn from edit mode',
      'Move variation earlier',
      'Move variation later',
      'Make current variation the main branch',
      'Copy current branch (2 nodes)',
      'No copied branch to paste',
      'Delete current branch (2 nodes)',
      'Delete 1 other branch and keep the current line',
      'No edit to undo',
      'No edit to redo',
      'Clear all markers and labels on this node',
    ];
    for (const label of labels) {
      expect(named(label), String(label)).toMatch(label instanceof RegExp ? label : new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`));
    }
  });

  it('names branch edit actions with the affected node count', async () => {
    openOnABranch();
    expect(named('Copy current branch (2 nodes)')).toBeTruthy();
    expect(named('Delete current branch (2 nodes)')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy current branch (2 nodes)' }));
    });
    expect(named('Paste copied branch (2 nodes)')).toBeTruthy();

    // One node down, the count follows.
    await act(async () => {
      s().navigateForward();
    });
    expect(named('Copy current branch (1 node)')).toBeTruthy();
    expect(named('Delete current branch (1 node)')).toBeTruthy();
    // What was copied keeps its own count.
    expect(named('Paste copied branch (2 nodes)')).toBeTruthy();
  });

  it('draws the setup stones so each one carries on either theme', () => {
    // The white tool was a white ring on a near-white button, 1.05:1, which
    // read as a disabled control. Whichever stone matches the panel loses its
    // fill either way, so the rim is what has to carry, drawn in the theme's
    // own text tone. Measured off rendered pixels, the weaker of the two goes
    // 1.05:1 -> 3.65:1 on light and 1.22:1 -> 4.65:1 on noir.
    openOnABranch();
    for (const colour of ['black', 'white']) {
      const stone = document.querySelector(`.edit-tool-stone.${colour}`)!;
      expect(stone, colour).not.toBeNull();
      expect(stone.getAttribute('aria-hidden'), colour).toBe('true');
      expect(sheet.value(stone, 'border', DESKTOP), colour).toBe('1.5px solid var(--ui-text)');
      // So the rim sits over the panel it has to contrast with, not over the
      // stone's own gradient.
      expect(sheet.value(stone, 'background-clip', DESKTOP), colour).toBe('padding-box');
      // Not painted with a fixed text colour that vanishes on one theme.
      const tool = stone.closest('button')!;
      expect(tool.className, colour).not.toMatch(/\btext-(white|black)\b/);
      expect(stone.className, colour).not.toMatch(/\btext-(white|black)\b/);
    }
  });
});
