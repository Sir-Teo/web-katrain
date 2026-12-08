// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { getBranchInfo, isOnMainLine } from '../src/utils/branchNavigation';
import { selectIsOnMainLine } from '../src/store/derivedSelectors';
import { DESKTOP, PHONE, appStylesheet } from './helpers/appStylesheet';
import { PHONE_VIEWPORT, analyzeCurrentPosition, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
const sheet = await appStylesheet();
const settingsBefore = { ...s().settings };

const REFUSED = 'Finish inserting before navigating.';

const at = async (change: () => void) => {
  await act(async () => {
    change();
  });
};

/** The palette's entry for a command, read with the palette open, then closed again. */
const paletteCommand = async (label: string): Promise<{ disabled: boolean; reason: string }> => {
  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
  });
  const box = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 5_000 });
  await act(async () => {
    fireEvent.change(box, { target: { value: label } });
  });
  const option = screen.queryAllByRole<HTMLButtonElement>('option')
    .find((element) => element.getAttribute('aria-label')?.startsWith(`${label},`));
  if (!option) throw new Error(`no palette command "${label}"`);
  const entry = { disabled: option.disabled, reason: option.title };
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Escape' });
  });
  return entry;
};

/** Click a control and report whether the store moved and what it said. */
const clickWhileInserting = async (control: HTMLElement) => {
  const before = s().currentNode;
  await at(() => s().clearNotification());
  await act(async () => {
    fireEvent.click(control);
  });
  return { moved: s().currentNode !== before, message: s().notification?.message };
};

afterAll(async () => {
  cleanup();
  if (s().isInsertMode) s().toggleInsertMode();
  s().updateSettings(settingsBefore);
  s().resetGame();
  await freshTab();
});

describe('isOnMainLine', () => {
  it('looks at every fork on the way up, not only the nearest', () => {
    useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc];W[gg])(;B[ee](;W[cc])(;W[gg])))'));
    const root = useGameStore.getState().rootNode;
    const offMain = root.children[1]!.children[0]!; // W[cc] under B[ee]

    // First at its own fork, yet off the main line at the root.
    expect(getBranchInfo(offMain).currentIndex).toBe(1);
    expect(isOnMainLine(offMain)).toBe(false);
    expect(isOnMainLine(root.children[0]!.children[0]!)).toBe(true);
    expect(isOnMainLine(root)).toBe(true);
  });
});

describe('desktop dashboard', () => {
  beforeAll(async () => {
    await freshTab();
    s().resetGame();
    // Pro opens the tree section and shows the ten-move skip buttons.
    s().updateSettings({ layoutPreset: 'pro', analysisShowSwing: true, analysisSwingCompare: 'previous' });
    await renderApp();
  }, 20_000);

  afterAll(() => {
    cleanup();
    if (s().isInsertMode) s().toggleInsertMode();
  });

  it('offers Make main branch only off the main line', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc])(;B[ee](;W[cc])(;W[gg])))')));
    await at(() => s().jumpToNode(s().rootNode.children[0]!));

    // A fork, so the branch strip is up, but this line is already main.
    const promote = () => screen.queryByRole('button', { name: 'Make current move the main branch' });
    expect(screen.getByRole('button', { name: 'Previous branch' })).toBeTruthy();
    expect(promote()).toBeNull();
    expect(await paletteCommand('Make current branch main')).toEqual({ disabled: true, reason: 'Current line is already main' });
    expect(await paletteCommand('Undo to main branch')).toEqual({ disabled: true, reason: 'Already on the main branch' });

    // First at its own fork, but the line left the main one at the root.
    const variation = s().rootNode.children[1]!;
    const firstAtItsFork = variation.children[0]!;
    await at(() => s().jumpToNode(firstAtItsFork));
    expect(promote()).not.toBeNull();
    expect(await paletteCommand('Make current branch main')).toEqual({ disabled: false, reason: '' });
    expect(await paletteCommand('Undo to main branch')).toEqual({ disabled: false, reason: '' });

    // From the keyboard. Promoting reorders children in place: the current
    // node is the same object and its own fork reads the same (1 of 2), so
    // only the store can tell the dashboard the button has to go.
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'PageUp', code: 'PageUp' });
    });
    expect(s().currentNode).toBe(firstAtItsFork);
    expect(s().rootNode.children[0]).toBe(variation);
    expect(selectIsOnMainLine(s())).toBe(true);
    expect(promote()).toBeNull();

    // And from the button.
    const second = variation.children[1]!;
    await at(() => s().jumpToNode(second));
    await act(async () => {
      fireEvent.click(promote()!);
    });
    expect(variation.children[0]).toBe(second);
    expect(promote()).toBeNull();
  });

  it('refuses navigation while inserting, as the keyboard does', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc](;W[gg];B[cg];W[dd];B[de])(;W[ee];B[ec]))')));
    const fork = s().rootNode.children[0]!;
    await at(() => s().jumpToNode(fork.children[0]!));
    await at(() => s().toggleInsertMode());
    expect(s().isInsertMode).toBe(true);

    for (const name of ['Forward', 'Forward 10', 'To end', 'To start', 'Previous branch', 'Next branch', 'Back to branch point']) {
      const result = await clickWhileInserting(screen.getByRole('button', { name }));
      expect(result, name).toEqual({ moved: false, message: REFUSED });
    }

    // Typing a move number is navigation too.
    const moveNumber = screen.getByRole('spinbutton', { name: 'Move number' });
    await at(() => s().clearNotification());
    await act(async () => {
      fireEvent.focus(moveNumber);
      fireEvent.change(moveNumber, { target: { value: '4' } });
      fireEvent.keyDown(moveNumber, { key: 'Enter' });
    });
    expect(s().currentNode).toBe(fork.children[0]);
    expect(s().notification?.message).toBe(REFUSED);

    // Off the main line, promoting it is refused too.
    await at(() => s().toggleInsertMode());
    await at(() => s().jumpToNode(fork.children[1]!));
    await at(() => s().toggleInsertMode());
    const offMain = s().currentNode;
    const result = await clickWhileInserting(screen.getByRole('button', { name: 'Make current move the main branch' }));
    expect(result).toEqual({ moved: false, message: REFUSED });
    expect(fork.children[1]).toBe(offMain);
    await at(() => s().toggleInsertMode());
  });

  it('scrolls the tree inside its own scroller so Center current move works', () => {
    const region = document.querySelector('.wk-dashboard .tree-region')!;
    const shell = region.querySelector('.move-tree-shell')!;
    const scroller = screen.getByRole('tree', { name: 'Game tree' }).closest('.overflow-auto') ?? screen.getByRole('tree', { name: 'Game tree' });

    expect(sheet.value(region, 'padding-top', DESKTOP)).toBe('8px');
    expect(sheet.value(region, 'padding-left', DESKTOP)).toBe('10px');
    expect(sheet.value(region, 'overflow-y', DESKTOP)).toBe('hidden');
    // The shell stops growing, so the tree's own scroller is what scrolls.
    expect(sheet.value(shell, 'max-height', DESKTOP)).toBe('224px');
    expect(sheet.value(scroller, 'overflow-y', DESKTOP)).toBe('auto');
  });

  it('recomputes the Swing tooltip when analysis lands on the same node', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc])')));
    await analyzeCurrentPosition();
    const move = s().rootNode.children[0]!;
    await at(() => s().jumpToNode(move));
    // The overlay chips belong to Review.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    });

    const swing =() => screen.getByRole('button', { name: 'Swing' }).title;
    // The move before is analyzed; this one is not yet.
    expect(swing()).toMatch(/ — needs this move analyzed$/);

    // Analysis is written onto the node in place; the node keeps its identity.
    await analyzeCurrentPosition();
    expect(s().currentNode).toBe(move);
    expect(swing()).toMatch(/ — vs the move before: /);
  });
});

describe('phone tree toolbar', () => {
  beforeAll(async () => {
    await freshTab();
    s().resetGame();
    await renderApp(PHONE_VIEWPORT);
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Tree' }));
    });
  }, 20_000);

  afterAll(() => {
    cleanup();
  });

  const promote = () => screen.getByTitle(/^Make main branch/);

  it('hides Make main branch on the main line', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc])(;B[ee]))')));
    await at(() => s().jumpToNode(s().rootNode.children[0]!));
    expect(sheet.value(promote(), 'display', PHONE)).toBe('none');

    await at(() => s().jumpToNode(s().rootNode.children[1]!));
    expect(sheet.value(promote(), 'display', PHONE)).not.toBe('none');
  });

  it('hands focus back to the branch-number chip after Enter or Escape', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc])(;B[ee])(;B[gg]))')));
    await at(() => s().jumpToNode(s().rootNode.children[0]!));

    for (const key of ['Enter', 'Escape']) {
      await act(async () => {
        fireEvent.click(screen.getByTitle('Set branch number'));
      });
      const field = screen.getByRole('spinbutton', { name: 'Branch number' });
      await act(async () => {
        field.focus();
        fireEvent.keyDown(field, { key });
      });
      await waitFor(() => expect(document.activeElement, key).toBe(screen.getByTitle('Set branch number')));
    }
  });
});
