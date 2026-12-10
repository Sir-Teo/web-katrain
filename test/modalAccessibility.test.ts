// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement, createRef, useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutDialog } from '../src/components/AboutDialog';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { AutoSaveRecoveryModal } from '../src/components/AutoSaveRecoveryModal';
import { CameraCaptureModal } from '../src/components/CameraCaptureModal';
import { GameReportModal } from '../src/components/GameReportModal';
import { KifuPrintModal } from '../src/components/KifuPrintModal';
import { MobileHome } from '../src/components/MobileHome';
import { LanguageSwitcher } from '../src/components/layout/LanguageSwitcher';
import { MenuDrawer } from '../src/components/layout/MenuDrawer';
import { IconButton } from '../src/components/layout/ui';
import { useInitialDialogFocus } from '../src/hooks/useInitialDialogFocus';
import { useEscapeToClose } from '../src/hooks/useEscapeToClose';
import { openDialog, useDialogStore, type DialogId, type DialogPropsById } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { defaultUiState } from '../src/components/layout/types';
import type { LibraryFile } from '../src/utils/library';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { renderLibraryPanel } from './helpers/libraryDom';
import { loadReviewedGameIntoStore } from './helpers/storeGame';
import { appStylesheet, PHONE } from './helpers/appStylesheet';
import { declaredValue } from './helpers/stylesheetRules';

vi.setConfig({ testTimeout: 30_000 });

// Built once, outside any test's timeout.
const sheet = await appStylesheet();

const noop = () => undefined;

/** The dialog labelled by `titleId`, once it has mounted (several are lazy). */
const dialogTitled = (titleId: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[role="dialog"][aria-labelledby="${titleId}"]`);
    if (!found) throw new Error(`no dialog labelled by #${titleId}`);
    return found;
  }, { timeout: 10_000 });

/** Labelled, modal, and its label is visible text that exists. */
const expectLabelledModal = (dialog: HTMLElement, titleId: string) => {
  expect(dialog.getAttribute('aria-modal'), titleId).toBe('true');
  expect(document.getElementById(titleId)?.textContent?.trim(), titleId).toBeTruthy();
};

/** Press Escape where focus is, so capture and bubble listeners both get their turn. */
const pressEscape = async () => {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  await flushFrames();
};

const buttonNamed = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === text || button.getAttribute('aria-label') === text,
  );

beforeEach(() => {
  window.localStorage.clear();
  act(() => {
    useGameStore.getState().resetGame();
    useDialogStore.setState({ stack: [] });
  });
});
afterEach(() => {
  cleanup();
  resetViewport();
  act(() => useDialogStore.setState({ stack: [] }));
});

type AppDialog = {
  [K in DialogId]: {
    id: K;
    titleId: string;
    props?: DialogPropsById[K];
    /** Listens in the capture phase, so Layout's own Escape handlers never see the key. */
    outranksLayoutEscape?: boolean;
    /** Puts focus on a control of its own rather than on the container. */
    focuses?: string;
  };
}[DialogId];

const APP_DIALOGS: AppDialog[] = [
  { id: 'about', titleId: 'about-title' },
  { id: 'clearAnalysisCache', titleId: 'analysis-cache-clear-title', outranksLayoutEscape: true },
  { id: 'commandPalette', titleId: 'command-palette-title', focuses: 'input' },
  { id: 'pasteSgf', titleId: 'paste-sgf-title' },
  { id: 'gameAnalysis', titleId: 'game-analysis-title' },
  { id: 'gameReport', titleId: 'game-report-title' },
  { id: 'keyboardHelp', titleId: 'keyboard-help-title' },
  { id: 'newGame', titleId: 'new-game-title' },
  { id: 'photoBoard', titleId: 'photo-board-title' },
  { id: 'resign', titleId: 'resign-confirm-title', props: { player: 'black' }, outranksLayoutEscape: true },
  {
    id: 'saveToLibrary',
    titleId: 'save-to-library-title',
    props: { sgf: '(;GM[1]FF[4]SZ[19])', initialName: 'Game', initialFolderId: null, folderOptions: [] },
  },
  { id: 'settings', titleId: 'settings-title' },
  { id: 'unsavedChanges', titleId: 'unsaved-changes-title' },
  { id: 'guessMove', titleId: 'guess-move-title' },
  { id: 'kifuPrint', titleId: 'kifu-print-title' },
  { id: 'lessons', titleId: 'lessons-title' },
  { id: 'problem', titleId: 'problem-title' },
  { id: 'proGames', titleId: 'pro-games-title' },
  { id: 'scoreQuiz', titleId: 'score-quiz-title' },
  { id: 'tournament', titleId: 'tournament-title' },
];

/**
 * Sized against the dynamic viewport: on a phone, 100vh is the height with the
 * browser's toolbars hidden, so a vh-sized dialog ran under them.
 */
const DVH_SIZED: DialogId[] = [
  'commandPalette', 'guessMove', 'kifuPrint', 'lessons', 'newGame', 'proGames', 'problem', 'scoreQuiz', 'tournament',
];

const classesIn = (root: HTMLElement) => [root, ...root.querySelectorAll('*')].flatMap((element) => [...element.classList]);

describe('modal accessibility semantics', () => {
  it('labels every app dialog, takes focus into it, and closes it on Escape', async () => {
    await renderLayout();
    for (const entry of APP_DIALOGS) {
      act(() => (openDialog as (id: DialogId, props?: object) => void)(entry.id, entry.props));
      const dialog = await dialogTitled(entry.titleId);
      await flushFrames();
      expectLabelledModal(dialog, entry.titleId);

      // Focus goes into the dialog, so Tab walks its controls and a screen
      // reader is taken to it -- the container itself, unless the dialog has
      // a better place for it.
      expect(dialog.contains(document.activeElement), `${entry.id} takes focus`).toBe(true);
      if (entry.focuses) expect(document.activeElement?.tagName.toLowerCase(), entry.id).toBe(entry.focuses);
      if (document.activeElement === dialog) expect(dialog.tabIndex, entry.id).toBe(-1);

      if (DVH_SIZED.includes(entry.id)) {
        expect(classesIn(dialog.parentElement!).some((name) => /dvh\]$/.test(name)), `${entry.id} sizes in dvh`).toBe(true);
      }

      const layoutEscape = vi.fn();
      window.addEventListener('keydown', layoutEscape);
      await pressEscape();
      window.removeEventListener('keydown', layoutEscape);
      expect(document.querySelector(`[role="dialog"][aria-labelledby="${entry.titleId}"]`), `${entry.id} closes on Escape`).toBeNull();
      expect(useDialogStore.getState().stack.map((open) => open.id)).toEqual([]);
      if (entry.outranksLayoutEscape) expect(layoutEscape, `${entry.id} keeps Escape from Layout`).not.toHaveBeenCalled();
    }
  });

  it('fills the phone screen with the photo import instead of sizing it to the viewport', async () => {
    await renderLayout();
    act(() => openDialog('photoBoard'));
    const dialog = await dialogTitled('photo-board-title');
    // Full height of a full-screen overlay below md; a capped panel above it.
    expect(['h-full', 'max-h-none', 'md:max-h-[94vh]'].every((name) => dialog.classList.contains(name))).toBe(true);
  });

  it('labels the nested camera, the menu, mobile Home and the library\'s own dialogs the same way', async () => {
    const closeCamera = vi.fn();
    const camera = render(createElement(CameraCaptureModal, { onCapture: noop, onClose: closeCamera }));
    expectLabelledModal(await dialogTitled('camera-capture-title'), 'camera-capture-title');
    await pressEscape();
    expect(closeCamera).toHaveBeenCalled();
    camera.unmount();

    const closeMenu = vi.fn();
    const menu = render(createElement(MenuDrawer, { ...menuProps, onClose: closeMenu }));
    expectLabelledModal(await dialogTitled('menu-title'), 'menu-title');
    await pressEscape();
    expect(closeMenu).toHaveBeenCalledTimes(1);
    menu.rerender(createElement(MenuDrawer, { ...menuProps, open: false, onClose: closeMenu }));
    await pressEscape();
    expect(closeMenu, 'a closed menu leaves Escape alone').toHaveBeenCalledTimes(1);
    menu.unmount();

    const closeHome = vi.fn();
    const home = render(createElement(MobileHome, { ...homeProps, onClose: closeHome }));
    expectLabelledModal(await dialogTitled('mobile-home-title'), 'mobile-home-title');
    await pressEscape();
    expect(closeHome).toHaveBeenCalledTimes(1);
    home.unmount();

    const library = await renderLibraryPanel([game('a', 'Game A')]);
    fireEvent.click(library.container.querySelector('[aria-label="Delete Game A"]')!);
    expectLabelledModal(await dialogTitled('library-confirm-dialog-title'), 'library-confirm-dialog-title');
    await pressEscape();
    expect(document.querySelector('[aria-labelledby="library-confirm-dialog-title"]')).toBeNull();
    fireEvent.click(library.container.querySelector('[aria-label="Create new folder"]')!);
    expectLabelledModal(await dialogTitled('library-text-dialog-title'), 'library-text-dialog-title');
    await pressEscape();
    expect(document.querySelector('[aria-labelledby="library-text-dialog-title"]')).toBeNull();
  });

  it('requires an explicit recovery choice instead of mapping close or Escape to data loss', async () => {
    const onRestore = vi.fn();
    const onDiscard = vi.fn();
    render(createElement(AutoSaveRecoveryModal, {
      snapshot: { version: 1, savedAt: Date.UTC(2026, 5, 4, 12), sgf: '(;GM[1]SZ[19])' },
      onRestore,
      onDiscard,
    }));
    const dialog = await dialogTitled('auto-save-recovery-title');
    expectLabelledModal(dialog, 'auto-save-recovery-title');

    await pressEscape();
    expect(document.contains(dialog)).toBe(true);
    expect(onRestore).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(dialog.querySelector('[aria-label="Close"]')).toBeNull();

    fireEvent.click(buttonNamed(dialog, 'Discard Auto-Save')!);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    fireEvent.click(buttonNamed(dialog, 'Restore Game')!);
    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  it('keeps the Print Kifu header actions reachable on narrow screens', () => {
    const header = () => document.getElementById('kifu-print-title')!.closest('.flex-col')!;
    const print = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => /print/i.test(button.getAttribute('aria-label') ?? ''))!;

    const empty = render(createElement(KifuPrintModal, { onClose: noop }));
    expect(print().getAttribute('aria-label')).toBe('No moves to print');
    empty.unmount();

    loadReviewedGameIntoStore();
    render(createElement(KifuPrintModal, { onClose: noop }));
    // Stacked on a phone, one row from sm up.
    expect([...header().classList]).toEqual(expect.arrayContaining(['flex', 'flex-col', 'items-stretch', 'gap-3', 'sm:flex-row', 'sm:items-center', 'sm:justify-between']));
    const close = buttonNamed(document, 'Close kifu print')!;
    expect([...close.classList]).toEqual(expect.arrayContaining(['absolute', 'right-3', 'top-3']));
    // The print action keeps its full name when its text gives way.
    expect(print().getAttribute('aria-label')).toBe('Print kifu or save as PDF');
    const printText = [...print().querySelectorAll('span')].find((span) => span.textContent === 'Print / PDF')!;
    expect([...printText.classList]).toEqual(['hidden', 'lg:inline']);
    // The moves-per-diagram group shortens "All" and hides its long labels on a phone.
    const group = document.querySelector('[role="group"][aria-label="Moves per diagram"]')!;
    const spans = [...group.querySelectorAll('span')];
    expect(spans.find((span) => span.textContent === 'All')?.className).toBe('sm:hidden');
    expect(spans.filter((span) => span.className === 'hidden sm:inline').length).toBeGreaterThan(0);
    expect([...document.querySelectorAll('.sr-only')].some((span) => span.textContent === 'Print Kifu: ')).toBe(true);
  });
});

describe('the shared dialog focus hook', () => {
  // happy-dom lays nothing out, so every element reports no size and no
  // offsetParent; give buttons a box so the hook counts them as focusable.
  const restore: Array<() => void> = [];
  beforeEach(() => {
    const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    const rect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => document.body });
    HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, toJSON: noop }) as DOMRect;
    restore.push(() => {
      if (offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
      else delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
      HTMLElement.prototype.getBoundingClientRect = rect;
    });
  });
  afterEach(() => {
    restore.splice(0).forEach((undo) => undo());
  });

  // Outside the component, as a dialog's own ref to one of its controls would be.
  const middleRef = createRef<HTMLButtonElement>();
  const Dialog = ({ focusContainer, returnFocus, withInitial }: { focusContainer?: boolean; returnFocus?: HTMLElement | null; withInitial?: boolean }) => {
    const [, setRenders] = useState(0);
    const ref = useInitialDialogFocus<HTMLDivElement>(true, {
      focusContainer,
      returnFocus,
      initialFocusRef: withInitial ? middleRef : undefined,
    });
    return createElement('div', { ref, role: 'dialog', 'aria-modal': 'true', tabIndex: -1, 'data-testid': 'dialog' },
      createElement('button', { type: 'button', id: 'first' }, 'First'),
      createElement('button', { type: 'button', id: 'middle', ref: middleRef, onClick: () => setRenders((n) => n + 1) }, 'Middle'),
      createElement('button', { type: 'button', id: 'last' }, 'Last'));
  };

  const Host = (props: { open: boolean; dialog?: Parameters<typeof Dialog>[0] }) =>
    createElement('div', null,
      createElement('button', { type: 'button', id: 'opener' }, 'Open'),
      createElement('button', { type: 'button', id: 'durable' }, 'Help'),
      props.open ? createElement(Dialog, props.dialog ?? {}) : null);

  const byId = (id: string) => document.getElementById(id)!;
  const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });

  it('moves focus in, wraps Tab inside, stays put across renders, and hands focus back', async () => {
    const view = render(createElement(Host, { open: false }));
    byId('opener').focus();
    view.rerender(createElement(Host, { open: true }));
    const dialog = byId('first').parentElement!;
    expect(document.activeElement).toBe(dialog);

    // aria-modal only tells assistive tech the page behind is inert; Tab would
    // still walk into it, so the hook wraps it.
    byId('last').focus();
    tab();
    expect(document.activeElement).toBe(byId('first'));
    tab(true);
    expect(document.activeElement).toBe(byId('last'));
    byId('middle').focus();
    tab();
    expect(document.activeElement, 'Tab between controls is the browser\'s').toBe(byId('middle'));
    // A Tab another handler already took is left alone.
    byId('last').focus();
    const handled = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    handled.preventDefault();
    byId('last').dispatchEvent(handled);
    expect(document.activeElement).toBe(byId('last'));

    // Re-rendering the dialog does not yank focus back to the container.
    byId('middle').focus();
    fireEvent.click(byId('middle'));
    view.rerender(createElement(Host, { open: true }));
    expect(document.activeElement).toBe(byId('middle'));

    view.rerender(createElement(Host, { open: false }));
    expect(document.activeElement).toBe(byId('opener'));
  });

  it('returns focus to a durable trigger when one is given and still on the page', () => {
    const view = render(createElement(Host, { open: false }));
    byId('opener').focus();
    view.rerender(createElement(Host, { open: true, dialog: { returnFocus: byId('durable') } }));
    view.rerender(createElement(Host, { open: false }));
    expect(document.activeElement).toBe(byId('durable'));

    // A trigger that has left the page falls back to the opener.
    const gone = document.createElement('button');
    byId('opener').focus();
    view.rerender(createElement(Host, { open: true, dialog: { returnFocus: gone } }));
    view.rerender(createElement(Host, { open: false }));
    expect(document.activeElement).toBe(byId('opener'));
  });

  it('lets a dialog place focus itself: on a control a frame later, or not at all', async () => {
    const view = render(createElement(Host, { open: false }));
    byId('opener').focus();
    view.rerender(createElement(Host, { open: true, dialog: { withInitial: true } }));
    // Straight to the control, a frame later, without passing through the container.
    expect(document.activeElement).toBe(byId('opener'));
    await flushFrames();
    expect(document.activeElement).toBe(byId('middle'));
    view.rerender(createElement(Host, { open: false }));

    byId('opener').focus();
    view.rerender(createElement(Host, { open: true, dialog: { focusContainer: false } }));
    expect(document.activeElement, 'the palette focuses its own search field').toBe(byId('opener'));
  });

  it('puts the palette\'s focus on its search field, not on its container', async () => {
    await renderLayout();
    act(() => openDialog('commandPalette'));
    const dialog = await dialogTitled('command-palette-title');
    await flushFrames();
    expect(document.activeElement).toBe(dialog.querySelector('input'));
  });

  it('stylesheet rule: a dialog container focused by script paints no focus ring', () => {
    // It takes focus only so the trap can start inside; it is not a control.
    // happy-dom paints no default ring to take away, so the rule is read.
    expect(declaredValue("[role='dialog'][tabindex='-1']:focus", 'outline')).toBe('none');
  });
});

describe('Escape between nested overlays', () => {
  it('lets a nested control own Escape when it already consumed it', () => {
    const onClose = vi.fn();
    const Dialog = () => {
      useEscapeToClose(onClose);
      return createElement('div', null,
        createElement('input', { 'data-testid': 'combo', onKeyDown: (event: KeyboardEvent) => event.key === 'Escape' && event.preventDefault() }),
        createElement('button', { type: 'button' }, 'Plain'));
    };
    const { getByTestId, getByText } = render(createElement(Dialog));
    fireEvent.keyDown(getByTestId('combo'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(getByText('Plain'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the game report guide focus-contained while it is open', async () => {
    loadReviewedGameIntoStore();
    const onClose = vi.fn();
    render(createElement(GameReportModal, { onClose, setReportHoverMove: noop }));
    const report = await dialogTitled('game-report-title');
    const guideButton = buttonNamed(report, 'Open report guide') ?? report.querySelector<HTMLButtonElement>('button[title][aria-label*="uide"]')!;
    guideButton.focus();
    fireEvent.click(guideButton);
    const guide = await dialogTitled('report-guide-title');
    expectLabelledModal(guide, 'report-guide-title');
    // Focus moves to the guide's close button...
    expect(guide.contains(document.activeElement)).toBe(true);

    // ...Escape closes the guide alone and hands focus back to its button.
    await pressEscape();
    expect(document.querySelector('[aria-labelledby="report-guide-title"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(guideButton);

    // The next Escape is the report's.
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

const menuProps = {
  open: true, onClose: noop, onQuickNewGame: noop, onNewGame: noop, onSave: noop, onSaveToLibrary: noop, onLoad: noop,
  onScanBoard: noop, onCopy: noop, onCopyText: noop, onCopyShareLink: noop, onCopyBoardImage: noop, onPaste: noop,
  onSettings: noop, onCommandPalette: noop, onKeyboardHelp: noop, onAbout: noop,
};

const homeProps = {
  open: true, blackName: 'Black', whiteName: 'White', boardSize: 19, moveCount: 0, totalMoveCount: 0,
  engineMeta: 'KataGo', recentItems: [], onClose: noop, onQuickNewGame: noop, onNewGame: noop, onOpenSgf: noop,
  onScanBoard: noop, onSaveToLibrary: noop, onCopySgf: noop, onPasteSgf: noop, onOpenLibrary: noop, onOpenReport: noop,
  onOpenSettings: noop, onOpenRecent: noop,
};

const AT = Date.UTC(2026, 0, 1);
const game = (id: string, name: string): LibraryFile => ({
  id, name, type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
  sgf: '(;GM[1]FF[4]SZ[9];B[ee])', moveCount: 1, size: 24, metadata: {},
});

describe('the mobile menu and Home keep focus while open', () => {
  const surfaces: Array<[string, (open: boolean, onClose: () => void, mode?: 'pointer' | 'keyboard') => ReactElement]> = [
    ['menu', (open, onClose, mode) => createElement(MenuDrawer, { ...menuProps, open, onClose, initialFocusInputMode: mode })],
    ['home', (open, onClose) => createElement(MobileHome, { ...homeProps, open, onClose })],
  ];

  for (const [name, surface] of surfaces) {
    it(`moves focus into the ${name}, traps it there, and restores its launcher`, async () => {
      const Launcher = ({ open }: { open: boolean }) => createElement('div', null,
        createElement('button', { type: 'button', id: 'launcher' }, 'Menu'),
        surface(open, noop));
      const view = render(createElement(Launcher, { open: false }));
      const launcher = document.getElementById('launcher')!;
      launcher.focus();
      view.rerender(createElement(Launcher, { open: true }));
      await flushFrames();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      // The close button takes focus first.
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^(Close|Return to board)/);

      // Tab past either end, or from outside, comes back in.
      const controls = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])')];
      controls.at(-1)!.focus();
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(controls.at(-1));
      launcher.focus();
      fireEvent.keyDown(launcher, { key: 'Tab', shiftKey: true });
      expect(dialog.contains(document.activeElement)).toBe(true);

      view.rerender(createElement(Launcher, { open: false }));
      expect(document.activeElement).toBe(launcher);
    });
  }

  it('remembers whether the menu was opened by a tap, so the restored launcher shows no ring or tooltip', async () => {
    const Launcher = ({ open }: { open: boolean }) => createElement('div', null,
      createElement(IconButton, { title: 'Menu', onClick: noop, children: 'M' }),
      createElement(MenuDrawer, { ...menuProps, open, initialFocusInputMode: 'pointer' }));
    const view = render(createElement(Launcher, { open: false }));
    const launcher = document.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!;
    launcher.focus();
    fireEvent.blur(launcher);
    view.rerender(createElement(Launcher, { open: true }));
    await flushFrames();
    expect(document.querySelector('[role="dialog"]')!.getAttribute('data-menu-focus-origin')).toBe('pointer');

    view.rerender(createElement(Launcher, { open: false }));
    expect(document.activeElement).toBe(launcher);
    expect(launcher.dataset.menuRestoredFocusOrigin).toBe('pointer');
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    // Even where the browser would call that focus visible, the cascade
    // paints no ring on the launcher.
    const focusVisible = { ...PHONE, states: [':focus-visible', ':focus'] };
    expect(sheet.value(launcher, 'outline', focusVisible), sheet.explain(launcher, 'outline', focusVisible).join('\n')).toBe('none');

    // A key press hands the ring back.
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(launcher.dataset.menuRestoredFocusOrigin).toBeUndefined();
    expect(sheet.value(launcher, 'outline', focusVisible), sheet.explain(launcher, 'outline', focusVisible).join('\n')).toBe('2px solid var(--ui-accent)');
  });
});

describe('desktop dialogs return focus to the control that stays', () => {
  // The menu item that opened each dialog is gone by the time it closes, so
  // focus would drop to <body>; the dashboard hands the dialog the button that
  // opened the menu instead.
  const cases: Array<[menu: string, item: string, titleId: string]> = [
    ['Help', 'Keyboard shortcuts', 'keyboard-help-title'],
    ['Help', 'About Web KaTrain', 'about-title'],
    ['More file actions', 'Save to library', 'save-to-library-title'],
    ['More file actions', 'Paste SGF / OGS', 'paste-sgf-title'],
    ['More file actions', 'Board from photo', 'photo-board-title'],
  ];

  it.each(cases)('%s > %s', async (menuName, itemName, titleId) => {
    setViewport(1280, 800);
    const { container } = await renderLayout();
    const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${menuName}"]`)!;
    expect(trigger, menuName).not.toBeNull();
    trigger.focus();
    fireEvent.click(trigger);
    await flushFrames();
    const item = [...document.querySelectorAll<HTMLButtonElement>('[data-dashboard-popover="true"] button')]
      .find((button) => button.textContent?.trim() === itemName);
    expect(item, itemName).toBeDefined();
    item!.focus();
    fireEvent.click(item!);
    const dialog = await dialogTitled(titleId);
    await flushFrames();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await pressEscape();
    await waitFor(() => expect(document.querySelector(`[aria-labelledby="${titleId}"]`)).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('aria-controls points only at a popup that is rendered', () => {
  // Each popup renders only while open, so an unconditional aria-controls left
  // a dangling IDREF whenever its control was closed.
  const resolves = (control: Element) => {
    const id = control.getAttribute('aria-controls');
    return id === null ? 'none' : document.getElementById(id) ? 'rendered' : 'dangling';
  };

  it('on the language switcher', () => {
    render(createElement(LanguageSwitcher, { appLocale: 'en', onLocaleChange: noop }));
    const button = document.querySelector('[data-language-switcher-button="true"]')!;
    expect(resolves(button)).toBe('none');
    fireEvent.click(button);
    expect(resolves(button)).toBe('rendered');
  });

  it('on the live-depth control, which also closes while a game analysis runs', () => {
    const props = {
      mode: 'analyze' as const, isAnalysisMode: true, statusText: 'Ready', engineDot: 'bg-green-400',
      engineStatus: 'ready' as const, engineError: null, engineBackend: 'webgpu', engineModelLabel: 'kata1-b18',
      requestedBackend: 'webgpu', modelUrl: '/models/kata1-b18.bin.gz', winRate: null, scoreLead: null, pointsLost: null,
      analysisControls: defaultUiState().analysisControls.analyze, updateControls: noop, toggleAnalysisMode: noop,
      isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisDone: 0, gameAnalysisTotal: 0,
      startFastGameAnalysis: noop, stopGameAnalysis: noop, onOpenGameReport: noop,
      analysisExperienceOverride: 'pro' as const,
    };
    const view = render(createElement(AnalysisCommandBar, props));
    const depth = () => document.querySelector('[data-analysis-live-depth="true"]')!;
    expect(resolves(depth())).toBe('none');
    fireEvent.click(depth());
    expect(depth().getAttribute('aria-expanded')).toBe('true');
    expect(resolves(depth())).toBe('rendered');
    view.rerender(createElement(AnalysisCommandBar, { ...props, isGameAnalysisRunning: true, gameAnalysisType: 'quick' }));
    expect(resolves(depth())).toBe('none');
  });

  it('on the dashboard\'s move-quality legend', async () => {
    setViewport(1280, 800);
    const { container } = await renderLayout();
    const legend = () => container.querySelector('button[aria-label$="move-quality legend"]')!;
    expect(legend(), 'the dashboard offers the legend').not.toBeNull();
    expect(resolves(legend())).toBe('none');
    fireEvent.click(legend());
    expect(legend().getAttribute('aria-label')).toBe('Hide move-quality legend');
    expect(resolves(legend())).toBe('rendered');
  });

  it('on the shared icon button, which its disclosure callers rely on', () => {
    const view = render(createElement(IconButton, { title: 'Tools', onClick: noop, ariaControls: 'tools-sheet', ariaExpanded: false, children: 'T' }));
    const button = document.querySelector('button')!;
    expect(button.hasAttribute('aria-controls')).toBe(false);
    view.rerender(createElement(IconButton, { title: 'Tools', onClick: noop, ariaControls: 'tools-sheet', ariaExpanded: true, children: 'T' }));
    expect(button.getAttribute('aria-controls')).toBe('tools-sheet');
    // A button that is no disclosure keeps whatever it controls.
    view.rerender(createElement(IconButton, { title: 'Tools', onClick: noop, ariaControls: 'tools-sheet', children: 'T' }));
    expect(button.getAttribute('aria-controls')).toBe('tools-sheet');
  });
});

describe('the About dialog', () => {
  it('is named after what it is, not after the app', () => {
    // Its visible heading is the product name, which suits the panel but made
    // the dialog announce as "Web KaTrain" -- indistinguishable from the app.
    // aria-label wins over the labelledby heading, and still contains the
    // visible text.
    render(createElement(AboutDialog, { onClose: noop }));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe('About Web KaTrain');
    expect(dialog.getAttribute('aria-labelledby')).toBe('about-title');
    expect(document.getElementById('about-title')?.textContent?.trim()).toBe('Web KaTrain');
  });
});
