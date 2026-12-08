// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeLibraryImport } from '../src/utils/libraryImportSummary';
import type { LibraryFile, LibraryFolder, LibraryItem } from '../src/utils/library';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { renderLibraryPanel } from './helpers/libraryDom';
import { appStyleRules, rulesFor } from './helpers/stylesheetRules';

vi.setConfig({ testTimeout: 30_000 });

const AT = Date.UTC(2026, 0, 1);
const SGF = '(;GM[1]FF[4]SZ[9];B[ee];W[cc])';
const folder = (id: string, name: string, parentId: string | null = null): LibraryFolder =>
  ({ id, name, type: 'folder', parentId, createdAt: AT, updatedAt: AT });
const game = (id: string, name: string, parentId: string | null = null): LibraryFile => ({
  id, name, type: 'file', parentId, createdAt: AT, updatedAt: AT,
  sgf: SGF, moveCount: 2, size: SGF.length, metadata: {},
});
/** A folder and a game at Root, and a game inside the folder. */
const LIBRARY = [folder('openings', 'Openings'), game('a', 'Game A'), game('b', 'Game B', 'openings')];

const EXPANDED_KEY = 'web-katrain:library_folders_expanded:v1';
const stored = (): LibraryItem[] => JSON.parse(window.localStorage.getItem('web-katrain:library:v1') ?? '[]');

const byLabel = <T extends Element = HTMLButtonElement>(root: ParentNode, label: string) =>
  root.querySelector<T & Element>(`[aria-label="${label}"]`);
const buttonNamed = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === text);
const row = (root: ParentNode, name: string) => root.querySelector<HTMLElement>(`[data-library-row-name="${name}"]`);

let removeStyles: (() => void) | null = null;
const withAppStyles = () => {
  removeStyles = applyAppStylesheets();
};

const setTouchPoints = (count: number) => {
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, get: () => count });
};

beforeEach(() => {
  window.localStorage.clear();
  resetViewport();
});
afterEach(() => {
  cleanup();
  removeStyles?.();
  removeStyles = null;
  delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
  vi.restoreAllMocks();
  resetViewport();
});

describe('LibraryPanel accessibility', () => {
  it('leaves the mobile library the way its sibling tabs are left', async () => {
    // Library, Tree and Review are all tabs in the mobile shell, reached and
    // left the same way; Library alone used a dismiss cross for it.
    const mobile = await renderLibraryPanel([], { isMobile: true });
    const back = byLabel(mobile.container, 'Back to board')!;
    expect(back.classList.contains('mobile-panel-back')).toBe(true);
    expect(back.querySelector('.mobile-panel-back-label')?.textContent).toBe('Board');
    expect(byLabel(mobile.container, 'Close library')).toBeNull();
    fireEvent.click(back);
    expect(mobile.onClose).toHaveBeenCalledTimes(1);
    cleanup();

    // Docked on desktop it is a panel being closed, so the cross stays there:
    // shown when the desktop asks for it, and left to the phone otherwise.
    const docked = await renderLibraryPanel([], { showCloseButtonOnDesktop: true });
    expect(byLabel(docked.container, 'Back to board')).toBeNull();
    expect(byLabel(docked.container, 'Close library')!.classList.contains('lg:hidden')).toBe(false);
    cleanup();
    const overlay = await renderLibraryPanel([], { showCloseButtonOnDesktop: false });
    expect(byLabel(overlay.container, 'Close library')!.classList.contains('lg:hidden')).toBe(true);
  });

  it('keeps the back button a full touch target once it loses its label', async () => {
    // The tree tab drops the "Board" word and tightens the padding, which left
    // its back button 36px wide; min-w-11 holds the 44px floor either way.
    // The Library's back button carries the same classes, so the two cannot
    // drift. (scripts/check-viewports.mjs measures the tree tab's targets.)
    setViewport(390, 844);
    withAppStyles();
    const { container } = await renderLayout();
    await act(async () => {
      fireEvent.click(container.querySelector('[role="tab"][aria-label="Tree"]')!);
    });
    await flushFrames();
    const header = await waitFor(() => {
      const found = container.querySelector<HTMLElement>('[data-mobile-panel-tab="tree"]');
      if (!found) throw new Error('the tree tab has not opened');
      return found;
    });
    const treeBack = header.querySelector<HTMLElement>('.mobile-panel-back')!;
    expect(getComputedStyle(treeBack.querySelector('.mobile-panel-back-label')!).display).toBe('none');
    const touchClasses = ['h-11', 'min-h-11', 'min-w-11'];
    for (const name of touchClasses) expect(treeBack.classList.contains(name), name).toBe(true);
    cleanup();

    const library = await renderLibraryPanel([], { isMobile: true });
    const libraryBack = byLabel(library.container, 'Back to board')!;
    for (const name of touchClasses) expect(libraryBack.classList.contains(name), name).toBe(true);
  });

  it('opens a first-run library on its contents, not on a closed folder', async () => {
    // The shipped library is one folder holding every game, and nothing is
    // expanded until someone expands it, so the panel opened on a search box
    // over empty space.
    const onlyFolder = [folder('famous', 'Famous Games'), game('g', 'Shusaku', 'famous')];
    const first = await renderLibraryPanel(onlyFolder);
    expect(row(first.container, 'Famous Games')!.getAttribute('aria-expanded')).toBe('true');
    expect(row(first.container, 'Shusaku')).not.toBeNull();
    cleanup();

    // Only when closing them would leave nothing to see.
    window.localStorage.clear();
    const withRootGame = await renderLibraryPanel([...onlyFolder, game('r', 'Loose game')]);
    expect(row(withRootGame.container, 'Famous Games')!.getAttribute('aria-expanded')).toBe('false');
    expect(row(withRootGame.container, 'Shusaku')).toBeNull();
    cleanup();

    // A stored preference -- including a deliberately empty one -- wins.
    window.localStorage.clear();
    window.localStorage.setItem(EXPANDED_KEY, '[]');
    const remembered = await renderLibraryPanel(onlyFolder);
    expect(row(remembered.container, 'Famous Games')!.getAttribute('aria-expanded')).toBe('false');
    expect(row(remembered.container, 'Shusaku')).toBeNull();
  });

  it('names toolbar form controls explicitly', async () => {
    const { container } = await renderLibraryPanel(LIBRARY);
    const search = byLabel<HTMLInputElement>(container, 'Search library')!;
    expect(search.tagName).toBe('INPUT');
    expect(search.dataset.librarySearch).toBe('true');
    expect(byLabel(container, 'Clear library search')).toBeNull();
    fireEvent.change(search, { target: { value: 'Game' } });
    expect(byLabel(container, 'Clear library search')!.tagName).toBe('BUTTON');
    expect(byLabel(container, 'Sort library')!.tagName).toBe('SELECT');

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(byLabel(container, 'Select Game A')!);
    expect(byLabel(container, 'Move selected to folder')!.tagName).toBe('SELECT');
  });

  it('names compact library row and folder navigation actions', async () => {
    const { container } = await renderLibraryPanel(LIBRARY);
    for (const label of [
      'Select Game A', 'Duplicate Game A', 'Download Game A as SGF', 'Rename Game A', 'Delete Game A',
      'Expand Openings', 'Select Openings', 'Duplicate Openings', 'Export Openings as ZIP',
      'Rename Openings', 'Delete Openings', 'More actions for Openings',
    ]) {
      expect(byLabel(container, label), label).not.toBeNull();
    }
    // Every control on a row has a name of its own, and the ⋯ says it opens a menu.
    const rowButtons = [...container.querySelectorAll<HTMLButtonElement>('.library-tree-node button')];
    expect(rowButtons.length).toBeGreaterThan(0);
    for (const button of rowButtons) expect(button.getAttribute('aria-label'), button.outerHTML).toBeTruthy();
    for (const more of container.querySelectorAll('.library-tree-node-more')) {
      expect(more.getAttribute('aria-haspopup')).toBe('menu');
    }

    // At Root there is nowhere up to go.
    const up = byLabel(container, 'Go to parent folder')!;
    const home = byLabel(container, 'Go to library root')!;
    expect([up.disabled, home.disabled]).toEqual([true, true]);
    expect(home.title).toBe('Already at library root');

    fireEvent.click(row(container, 'Openings')!);
    expect([up.disabled, home.disabled]).toEqual([false, false]);
    expect(home.title).toBe('Go to library root');
    expect(byLabel(container, 'Open folder Openings')!.getAttribute('aria-current')).toBe('location');

    fireEvent.click(byLabel(container, 'Select Game B')!);
    expect(byLabel(container, 'Move selected items')!.textContent).toBe('Move');
  });

  it('keeps desktop library row controls above the WCAG target-size floor', async () => {
    setViewport(1280, 800);
    withAppStyles();
    const { container } = await renderLibraryPanel(LIBRARY);
    for (const selector of ['.library-tree-node-action', '.library-tree-node-select', '.library-tree-node-arrow']) {
      const control = container.querySelector(selector)!;
      const style = getComputedStyle(control);
      expect([style.width, style.height], selector).toEqual(['24px', '24px']);
    }
  });

  it('removes the collapsed desktop library from focus and pointer audits', async () => {
    setViewport(1280, 800);
    withAppStyles();
    const { container } = await renderLayout();
    const aside = container.querySelector<HTMLElement>('aside[aria-label="Game library"]')!;
    const toggle = container.querySelector<HTMLButtonElement>('.edge-toggle.left')!;
    if (toggle.getAttribute('aria-expanded') === 'true') {
      await act(async () => {
        fireEvent.click(toggle);
      });
    }
    expect(aside.getAttribute('aria-hidden')).toBe('true');
    expect(aside.hasAttribute('inert')).toBe(true);
    expect(getComputedStyle(aside).visibility).toBe('hidden');

    await act(async () => {
      fireEvent.click(toggle);
    });
    await flushFrames();
    expect(aside.getAttribute('aria-hidden')).not.toBe('true');
    expect(aside.hasAttribute('inert')).toBe(false);
    expect(getComputedStyle(aside).visibility).not.toBe('hidden');
  });

  it('keeps infrequent library maintenance actions in one keyboard-accessible menu', async () => {
    const { container } = await renderLibraryPanel(LIBRARY);
    const opener = byLabel(container, 'More library actions')!;
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(opener);
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    const menu = container.querySelector<HTMLElement>('[role="menu"][aria-label="More library actions"]')!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Create new folder', 'Import files', 'Export library as ZIP', 'Sync from OGS',
      'Download backup', 'Restore backup', 'Clear library',
    ]);
    // The header keeps no second row of them.
    expect(container.querySelector('.library-header-secondary-action')).toBeNull();

    // It takes the focus, the arrows walk it, and Escape hands it back.
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('[role="menu"][aria-label="More library actions"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('provides true touch-sized mobile library controls', async () => {
    setViewport(390, 844);
    withAppStyles();
    const { container } = await renderLibraryPanel(LIBRARY, { isMobile: true });
    const toolbar = container.querySelector<HTMLElement>('[data-library-toolbar="true"]')!;
    const searchStyle = getComputedStyle(toolbar.querySelector('input[type="search"]')!);
    expect(searchStyle.minHeight).toBe('44px');
    const selectAll = getComputedStyle(toolbar.querySelector('.library-select-all')!);
    expect([selectAll.minWidth, selectAll.width, selectAll.height]).toEqual(['44px', '44px', '44px']);

    // A folder row puts its arrow, select and ⋯ on 44px columns.
    const folderRow = row(container, 'Openings')!;
    expect(getComputedStyle(folderRow).gridTemplateColumns).toBe('44px 44px 16px minmax(0, 1fr) auto 44px');
    expect(getComputedStyle(folderRow.querySelector('.library-tree-node-more')!).display).toBe('inline-flex');

    fireEvent.click(folderRow);
    expect(getComputedStyle(byLabel(container, 'Open folder Openings')!).minHeight).toBe('44px');

    // The header's own create and import buttons give way on a narrow panel;
    // the menu still offers both, and stops short of the tab bar.
    const collapsible = [...container.querySelectorAll('.library-header-collapsible-action')];
    expect(collapsible.map((element) => element.getAttribute('aria-label'))).toEqual([
      'Create new folder', 'Import SGF, ZIP, or board image files',
    ]);
    fireEvent.click(byLabel(container, 'More library actions')!);
    const menu = container.querySelector<HTMLElement>('[role="menu"][aria-label="More library actions"]')!;
    expect(buttonNamed(menu, 'Create new folder')).toBeDefined();
    expect(buttonNamed(menu, 'Import files')).toBeDefined();
    expect(menu.style.maxHeight).toContain('var(--mobile-tabbar-height)');
    const menuStyle = getComputedStyle(menu);
    expect([menuStyle.overflowY, menuStyle.overscrollBehavior]).toEqual(['auto', 'contain']);

    // Both menus close when the window resizes -- the header menu through a
    // closer of its own, since a bare `close` there would be window.close.
    const closeWindow = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    fireEvent(window, new Event('resize'));
    expect(container.querySelector('[role="menu"][aria-label="More library actions"]')).toBeNull();
    fireEvent.contextMenu(row(container, 'Game B')!);
    const contextMenu = container.querySelector<HTMLElement>('.library-context-menu')!;
    expect(contextMenu.style.maxHeight).toContain('var(--mobile-tabbar-height)');
    fireEvent(window, new Event('resize'));
    expect(container.querySelector('.library-context-menu')).toBeNull();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it('stylesheet rule: a narrow library panel sheds its header create and import buttons', () => {
    // happy-dom does not evaluate container queries.
    expect(rulesFor('.library-panel').some((rule) => rule.declarations['container-type'] === 'inline-size')).toBe(true);
    const narrow = rulesFor('.library-panel .library-header-collapsible-action', '@container (max-width: 430px)');
    expect(narrow.map((rule) => rule.declarations.display)).toContain('none');
  });

  it('gives a hover-less pointer the row menu at any width', async () => {
    // A row's actions are revealed by hover, with a ⋯ menu standing in where
    // there is no hover. Keyed on the viewport alone, a tablet-sized
    // touchscreen got neither, and rename/duplicate/export/delete had no target.
    setViewport(1366, 1024);
    setTouchPoints(5);
    withAppStyles();
    const touch = await renderLibraryPanel(LIBRARY);
    const folderRow = row(touch.container, 'Openings')!;
    const fileRow = row(touch.container, 'Game A')!;
    expect(getComputedStyle(folderRow.querySelector('.library-tree-node-more')!).display).toBe('inline-flex');
    expect(getComputedStyle(folderRow.querySelector('.library-tree-node-actions')!).display).toBe('none');
    expect(getComputedStyle(fileRow.querySelector('.library-tree-node-more')!).display).toBe('inline-flex');
    cleanup();

    // A mouse at the same width keeps the hover actions instead.
    setTouchPoints(0);
    const mouse = await renderLibraryPanel(LIBRARY);
    expect(getComputedStyle(row(mouse.container, 'Openings')!.querySelector('.library-tree-node-more')!).display).toBe('none');
  });

  it('stylesheet rule: the touch row layout is declared in exactly one place', () => {
    // It was moved into the hover-less query rather than copied, so the two
    // conditions cannot drift apart.
    const declaring = appStyleRules()
      .filter((rule) => rule.declarations['grid-template-columns'] === '44px 44px 16px minmax(0, 1fr) auto 44px');
    expect(declaring.map((rule) => rule.where)).toHaveLength(1);
    expect(declaring[0]!.context.some((context) => context.includes('(hover: none)'))).toBe(true);
  });

  it('keeps the library list open without repeating its workspace title', async () => {
    // The panel bar names the workspace, and the list is the only section
    // under it, so a second "Library" heading only offered to blank the panel.
    const { container } = await renderLibraryPanel(LIBRARY);
    const saysLibrary = (element: Element) => element.textContent?.trim() === 'Library';
    const titled = [...container.querySelectorAll('*')]
      .filter((element) => saysLibrary(element) && ![...element.children].some(saysLibrary));
    expect(titled).toHaveLength(1);
    expect([...container.querySelectorAll('button[aria-expanded]')].filter(saysLibrary)).toHaveLength(0);
    // Docked on the desktop its leading control is the panel's smaller square.
    const close = byLabel(container, 'Close library')!;
    expect(close.classList.contains('h-9') && close.classList.contains('w-9')).toBe(true);
  });

  it('keeps selection exit beside the selection count instead of adding a toolbar row', async () => {
    const { container } = await renderLibraryPanel(LIBRARY);
    fireEvent.click(byLabel(container, 'Select Game A')!);
    const clear = container.querySelectorAll('[aria-label="Clear selection"]');
    expect(clear).toHaveLength(1);
    expect(clear[0]!.parentElement!.textContent).toMatch(/\d+ items · 1 selected/);
    expect(clear[0]!.closest('[data-library-toolbar="true"]')).not.toBeNull();
    fireEvent.click(clear[0]!);
    expect(byLabel(container, 'Clear selection')).toBeNull();
  });

  it('carries the folder trail on the toolbar row rather than a band of its own', async () => {
    // The trail sat under a toolbar row that was empty between the root button
    // and the item count -- 26px of phone panel for one short line.
    const { container } = await renderLibraryPanel(LIBRARY);
    const toolbar = container.querySelector('[data-library-toolbar="true"]')!;
    const trail = container.querySelector('[aria-label="Current folder path"]')!;
    expect(trail.closest('[data-library-toolbar="true"]')).toBe(toolbar);
    const count = [...toolbar.querySelectorAll('div')].find((element) => /^\d+ items/.test(element.textContent ?? ''))!;
    expect(trail.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sanitizes folder download names with the shared filename guard', async () => {
    // A bidi override in a folder name could make "evil.exe" read as
    // something else in the download bar.
    const names: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:library');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const unsafe = 'Joseki‮slo: <a>';
    const { container, onToast } = await renderLibraryPanel([folder('f', unsafe), game('g', 'Inside', 'f')]);
    await act(async () => {
      fireEvent.click(byLabel(container, `Export ${unsafe} as ZIP`)!);
    });
    await waitFor(() => expect(names).toHaveLength(1));
    expect(names[0]).toBe('Josekislo_ _a_.zip');
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('Exported'), 'success');
  });

  it('validates direct SGF file imports before storing them', async () => {
    const { container, onToast } = await renderLibraryPanel([game('a', 'Game A')]);
    const input = container.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    const importFiles = async (...files: File[]) => {
      await act(async () => {
        fireEvent.change(input, { target: { files } });
      });
    };

    await importFiles(new File(['not a game record'], 'broken.sgf'));
    await waitFor(() => expect(onToast).toHaveBeenLastCalledWith(
      expect.stringMatching(/^No valid games were imported\. Could not import "broken\.sgf"/),
      'error',
    ));
    expect(stored().map((item) => item.name)).toEqual(['Game A']);

    await importFiles(new File([SGF], 'good.sgf'), new File(['still not one'], 'bad.sgf'));
    await waitFor(() => expect(onToast).toHaveBeenLastCalledWith(expect.stringContaining('invalid game file'), expect.any(String)));
    await waitFor(() => expect(stored().map((item) => item.name).sort()).toEqual(['Game A', 'good']));

    // The wording lives in describeLibraryImport, which names an invalid file
    // both alone and alongside others.
    const report = (over: Record<string, number>) =>
      describeLibraryImport({
        importedEntries: 0,
        importedFiles: 0,
        openedPhotoBoard: false,
        skippedUnsupportedPhotoImages: 0,
        skippedOversizedSgfFiles: 0,
        skippedInvalidSgfFiles: 0,
        unreadableFiles: 0,
        ...over,
      });
    expect(report({ skippedInvalidSgfFiles: 1 }).message).toBe('No valid games were imported.');
    expect(report({ importedEntries: 2, importedFiles: 2, skippedInvalidSgfFiles: 1 }).message).toContain(
      'invalid game file'
    );
  });

  it('warns about irreversible Library deletion and initially focuses Cancel', async () => {
    const { container } = await renderLibraryPanel(LIBRARY);
    const opener = byLabel(container, 'Delete Game A')!;
    opener.focus();
    fireEvent.click(opener);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="library-confirm-dialog-title"]')!;
    expect(dialog.textContent).toContain('This cannot be undone.');
    // Cancel takes the focus, not the destructive action -- and closing hands
    // it back to the control that opened the dialog.
    await waitFor(() => expect(document.activeElement).toBe(buttonNamed(dialog, 'Cancel')));
    fireEvent.click(buttonNamed(dialog, 'Cancel')!);
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(row(container, 'Game A')).not.toBeNull();

    // A selection is counted in words, not "item(s)".
    fireEvent.click(byLabel(container, 'Select all')!);
    fireEvent.click(byLabel(container, 'Delete selected')!);
    const bulk = document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="library-confirm-dialog-title"]')!;
    expect(bulk.textContent).toMatch(/Delete \d+ library items\? This cannot be undone\./);
    expect(bulk.textContent).not.toContain('item(s)');
  });

  it('lets the game list fill the panel instead of stopping at a fixed height', async () => {
    // Measured with 128 games at 1440x900: the old 240px cap showed seven rows
    // and left about 410px of the panel empty. Sizing to the viewport still
    // falls back to 240px on the shortest desktop window.
    setViewport(1440, 900);
    withAppStyles();
    const desktop = await renderLibraryPanel(LIBRARY);
    const desktopTree = desktop.container.querySelector<HTMLElement>('.library-tree')!;
    expect(getComputedStyle(desktopTree).maxHeight).toBe('max(240px, calc(100dvh - 280px))');
    cleanup();

    // The phone's list already sizes itself to the viewport.
    const phone = await renderLibraryPanel(LIBRARY, { isMobile: true });
    const phoneTree = phone.container.querySelector<HTMLElement>('.library-tree')!;
    expect(phoneTree.classList.contains('max-h-[calc(100dvh-220px)]')).toBe(true);
    expect(phoneTree.classList.contains('panel-compact-list')).toBe(false);
  });
});
