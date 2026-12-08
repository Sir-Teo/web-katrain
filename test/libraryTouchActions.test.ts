// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryFile, LibraryFolder, LibraryItem } from '../src/utils/library';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { renderLibraryPanel } from './helpers/libraryDom';
import { rulesFor } from './helpers/stylesheetRules';
import { resetViewport, setViewport } from './helpers/viewport';

/**
 * A file row's actions live on a strip that only `:hover` and `:focus-within`
 * reveal, and the strip is `display: none` under `hover: none`. So on a phone
 * the context menu is the whole of a saved game's actions, and anything the
 * strip has that the menu lacks is unreachable rather than merely hidden.
 */

const AT = Date.UTC(2026, 0, 1);
const SGF = '(;GM[1]FF[4]SZ[9];B[ee];W[cc])';
const game: LibraryFile = {
  id: 'g', name: 'Game A', type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
  sgf: SGF, moveCount: 2, size: SGF.length, metadata: {},
};
const folder: LibraryFolder = { id: 'f', name: 'Openings', type: 'folder', parentId: null, createdAt: AT, updatedAt: AT };

const row = (container: HTMLElement, name: string) =>
  container.querySelector<HTMLElement>(`[data-library-row-name="${name}"]`)!;
const menuItems = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLButtonElement>('.library-context-menu [role="menuitem"]')]
    .map((item) => item.textContent?.trim());
const menuItem = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('.library-context-menu [role="menuitem"]')]
    .find((item) => item.textContent?.trim() === text);
const stored = (): LibraryItem[] => JSON.parse(window.localStorage.getItem('web-katrain:library:v1') ?? '[]');

let removeStyles: (() => void) | null = null;
const touchScreen = (width: number, height: number) => {
  setViewport(width, height);
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, get: () => 5 });
  removeStyles = applyAppStylesheets();
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  removeStyles?.();
  removeStyles = null;
  delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
  resetViewport();
});

describe('a saved game keeps its actions on a touch screen', () => {
  it('hides the hover strip where there is no hover', async () => {
    touchScreen(1366, 1024);
    const { container } = await renderLibraryPanel([game]);
    expect(getComputedStyle(row(container, 'Game A').querySelector('.library-tree-node-actions')!).display).toBe('none');
  });

  it('carries star and tags in the menu, as the strip does', async () => {
    const { container } = await renderLibraryPanel([game]);
    fireEvent.contextMenu(row(container, 'Game A'));
    expect(menuItems(container)).toEqual(expect.arrayContaining(['Star', 'Edit tags']));

    await act(async () => {
      fireEvent.click(menuItem(container, 'Star')!);
    });
    await waitFor(() => expect(stored().find((item) => item.id === 'g')).toMatchObject({ favorite: true }));
    fireEvent.contextMenu(row(container, 'Game A'));
    expect(menuItems(container)).toContain('Unstar');

    fireEvent.click(menuItem(container, 'Edit tags')!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Tags for Game A');
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'joseki, review' } });
    await act(async () => {
      fireEvent.click([...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Save tags')!);
    });
    await waitFor(() => expect((stored().find((item) => item.id === 'g') as LibraryFile).tags).toEqual(['joseki', 'review']));
  });

  it('advertises the menu with the same button a folder row has', async () => {
    // A long press is the only other way in, and nothing announces it.
    touchScreen(390, 844);
    const { container } = await renderLibraryPanel([game], { isMobile: true });
    const fileRow = row(container, 'Game A');
    const more = fileRow.querySelector<HTMLButtonElement>('[aria-label="More actions for Game A"]')!;
    expect(more.getAttribute('aria-haspopup')).toBe('menu');

    // Room for it, and a 44px target once it is there.
    expect(getComputedStyle(fileRow).gridTemplateColumns).toBe('44px 16px minmax(0, 1fr) auto 44px');
    const moreStyle = getComputedStyle(more);
    expect([moreStyle.display, moreStyle.gridColumn, moreStyle.gridRow, moreStyle.width, moreStyle.height])
      .toEqual(['inline-flex', '5', '1 / 3', '44px', '44px']);

    fireEvent.click(more);
    expect(menuItems(container)).toEqual(expect.arrayContaining(['Star', 'Edit tags']));
  });

  it('keeps the ⋯ out of the way where the strip can be hovered', async () => {
    // Hidden by the base rule, so it appears only in the touch/narrow block.
    setViewport(1366, 1024);
    removeStyles = applyAppStylesheets();
    const { container } = await renderLibraryPanel([game]);
    expect(getComputedStyle(row(container, 'Game A').querySelector('.library-tree-node-more')!).display).toBe('none');
  });

  it('stylesheet rule: the ⋯ press state is shared by both kinds of row', () => {
    // It used to be folder-scoped. happy-dom does not match :focus-visible;
    // the :hover half's guard is checked by hoverOnlyRulesGuarded.
    const touch = '(hover: none)';
    expect(rulesFor('.library-tree-node-more:focus-visible', touch).map((rule) => rule.declarations.background))
      .toContain('var(--ui-surface-2)');
    expect(rulesFor('.library-tree-node-more:hover', '(hover: hover)')).not.toHaveLength(0);
  });

  it('offers star and tags for files only, since folders have neither', async () => {
    const { container } = await renderLibraryPanel([folder, game]);
    fireEvent.contextMenu(row(container, 'Openings'));
    const folderMenu = menuItems(container);
    expect(folderMenu.length).toBeGreaterThan(0);
    expect(folderMenu).not.toContain('Star');
    expect(folderMenu).not.toContain('Edit tags');
  });
});

describe('a menu taller than the screen below the row', () => {
  it('scrolls without closing, while other scrolling still closes it', async () => {
    // A game's menu outgrew a 568px phone; scrolling it to reach Duplicate or
    // Delete was a scroll like any other, and closed the menu.
    const { container } = await renderLibraryPanel([game]);
    fireEvent.contextMenu(row(container, 'Game A'));
    const menu = container.querySelector<HTMLElement>('.library-context-menu')!;
    fireEvent.scroll(menu);
    expect(container.querySelector('.library-context-menu')).toBe(menu);

    fireEvent.scroll(container.querySelector('.library-tree')!);
    expect(container.querySelector('.library-context-menu')).toBeNull();
  });
});
