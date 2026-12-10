// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FaTools } from 'react-icons/fa';
import { LanguageSwitcher } from '../src/components/layout/LanguageSwitcher';
import { TopControlBar } from '../src/components/layout/TopControlBar';
import { useGameStore } from '../src/store/gameStore';
import { BOARD_THEME_OPTIONS } from '../src/utils/boardThemes';
import { describeInsertProgress } from '../src/utils/insertMode';
import { SWITCHER_LOCALE_OPTIONS } from '../src/utils/locales';
import type { AnalysisResult, BoardThemeId } from '../src/types';
import { computed, declaredStyle, installAppStylesheets } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

const noop = () => undefined;
const activeTheme: BoardThemeId = 'hikaru';
const activeThemeIndex = BOARD_THEME_OPTIONS.findIndex((theme) => theme.value === activeTheme);
const nextTheme = BOARD_THEME_OPTIONS[(activeThemeIndex + 1) % BOARD_THEME_OPTIONS.length]!;
const escapedNextThemeLabel = nextTheme.label.replace(/&/g, '&amp;');

const baseProps = {
  settings: { ...useGameStore.getState().settings, soundEnabled: false, boardTheme: activeTheme },
  updateControls: noop,
  updateSettings: noop,
  regionOfInterest: null,
  setRegionOfInterest: noop,
  isInsertMode: false,
  insertProgress: describeInsertProgress(0),
  isEditMode: false,
  isAnalysisMode: false,
  toggleAnalysisMode: noop,
  engineDot: 'bg-[var(--ui-success)]',
  viewMenuOpen: false,
  setViewMenuOpen: noop,
  analyzeExtra: noop,
  startSelectRegionOfInterest: noop,
  cancelSelectRegionOfInterest: noop,
  isSelectingRegionOfInterest: false,
  resetCurrentAnalysis: noop,
  clearAnalysisCache: noop,
  toggleInsertMode: noop,
  selfplayToEnd: noop,
  toggleContinuousAnalysis: noop,
  makeAiMove: noop,
  rotateBoard: noop,
  toggleTeachMode: noop,
  isTeachMode: false,
  isGameAnalysisRunning: false,
  gameAnalysisType: null,
  startQuickGameAnalysis: noop,
  startFastGameAnalysis: noop,
  stopGameAnalysis: noop,
  setIsGameAnalysisOpen: noop,
  setIsGameReportOpen: noop,
  onOpenTsumegoFrame: noop,
  onOpenMenu: noop,
  onQuickNewGame: noop,
  onNewGame: noop,
  onSaveSgf: noop,
  onSaveToLibrary: noop,
  onLoadSgf: noop,
  onOpenSidePanel: noop,
  onCopySgf: noop,
  onPasteSgf: noop,
  onScanBoard: noop,
  onSettings: noop,
  onCommandPalette: noop,
  onKeyboardHelp: noop,
  onAbout: noop,
};

type BarProps = Partial<React.ComponentProps<typeof TopControlBar>> & { initiallyOpen?: boolean };

/** The bar with its menu state held the way Layout holds it. */
function Bar({ initiallyOpen = false, setViewMenuOpen, ...props }: BarProps) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <TopControlBar
      {...baseProps}
      {...props}
      viewMenuOpen={open}
      setViewMenuOpen={(next) => {
        setViewMenuOpen?.(next);
        setOpen(next);
      }}
    />
  );
}

/** Let the bar's setTimeout(0) focus hand-back run. */
const flushTimers = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
});

let removeSheets: () => void = () => undefined;
afterEach(() => {
  cleanup();
  removeSheets();
  removeSheets = () => undefined;
});
// Back to a desktop window with a mouse.
afterAll(() => installAppStylesheets()());

describe('TopControlBar', () => {
  it('keeps sound and board theme controls reachable in the mobile header', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} isMobile={true} />);

    expect(html).toContain('data-mobile-sound-toggle="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('Sound off. Tap to turn on.');
    expect(html).toContain('data-mobile-board-theme-cycle="true"');
    expect(html).toContain('data-current-board-theme="hikaru"');
    expect(html).toContain(`data-next-board-theme="${nextTheme.value}"`);
    expect(html).toContain(`Tap for ${escapedNextThemeLabel}.`);
  });

  it('keeps the board-theme switch out of the Simple top bar', () => {
    // Simple and Pro had the same top bar; the theme stays in Settings.
    const html = renderToStaticMarkup(
      <TopControlBar {...baseProps} settings={{ ...baseProps.settings, layoutPreset: 'simple' }} isMobile={true} />
    );

    expect(html).toContain('data-mobile-sound-toggle="true"');
    expect(html).not.toContain('data-mobile-board-theme-cycle="true"');
  });

  it('does not duplicate mobile quick toggles in the desktop header', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} isMobile={false} />);

    expect(html).not.toContain('data-mobile-sound-toggle="true"');
    expect(html).not.toContain('data-mobile-board-theme-cycle="true"');
  });

  it('lists all locale choices when the desktop language switcher is open', () => {
    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    const onLocaleChange = vi.fn();
    render(<LanguageSwitcher appLocale="en" onLocaleChange={onLocaleChange} />);
    const switcher = document.querySelector('.app-language-switcher')!;
    // A wide window shows it; narrower ones leave the language to Settings.
    expect(computed(switcher, 'display')).toBe('block');

    act(() => screen.getByRole('button', { name: 'EN, language: English' }).click());
    const menu = screen.getByRole('listbox', { name: 'Select language' });
    expect(menu.dataset.languageSwitcherMenu).toBe('true');
    const options = within(menu).getAllByRole('option');
    expect(options.map((option) => option.dataset.languageOption)).toEqual(SWITCHER_LOCALE_OPTIONS.map((locale) => locale.value));
    act(() => options[0]!.click());
    expect(onLocaleChange).toHaveBeenCalledWith(SWITCHER_LOCALE_OPTIONS[0]!.value);
    cleanup();
    removeSheets();

    removeSheets = installAppStylesheets({ viewport: { width: 1100, height: 800 } });
    render(<LanguageSwitcher appLocale="en" onLocaleChange={onLocaleChange} />);
    expect(computed(document.querySelector('.app-language-switcher')!, 'display')).toBe('none');
  });

  it('returns focus to the language trigger after keyboard dismissal or selection', async () => {
    render(<LanguageSwitcher appLocale="en" onLocaleChange={noop} />);
    const trigger = screen.getByRole('button', { name: 'EN, language: English' });

    act(() => trigger.click());
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('listbox')).toBeNull();
    await flushTimers();
    expect(document.activeElement).toBe(trigger);

    act(() => trigger.click());
    act(() => within(screen.getByRole('listbox')).getAllByRole('option')[0]!.click());
    expect(screen.queryByRole('listbox')).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    await flushTimers();
    expect(document.activeElement).toBe(trigger);

    // An Escape something else already handled is not this menu's to take.
    act(() => trigger.click());
    const claim = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener('keydown', claim, true);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    document.removeEventListener('keydown', claim, true);
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('explains that quick new game uses defaults and checks unsaved changes', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} isMobile={false} />);

    expect(html).toContain('Quick new game (19×19): uses your saved defaults and replaces the current game after the unsaved-changes check.');
  });

  it('labels theme selectors in the view menu', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} viewMenuOpen={true} isMobile={false} />);

    expect(html).toContain('data-top-view-menu="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="false"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).toMatch(/aria-labelledby="[^"]+"/);
    for (const id of ['top-control-ui-theme', 'top-control-board-theme']) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('>Heatmap</span>');
  });

  it('exposes boolean menu actions as pressed buttons', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} viewMenuOpen={true} isMobile={false} />);
    const buttons = html.split('<button').slice(1).map((chunk) => `<button${chunk.split('</button>')[0]}`);
    const toggleLabels = [
      'Fullscreen',
      'Coordinates',
      'Next move preview',
      'Move numbers',
      'Board controls',
      'Analysis bar',
      'Sound',
      'Children',
      'Dots',
      'Top moves',
      'Heatmap',
      'Territory',
      'Swing',
    ];

    for (const label of toggleLabels) {
      const button = buttons.find((markup) => (
        markup.includes('class="view-toggle')
        && new RegExp(`aria-label="${label}(,|")`).test(markup)
      ));
      expect(button, label).toBeDefined();
      expect(button, label).toMatch(/aria-pressed="(true|false)"/);
    }
    // The state is a mark, not a word, so it must be there to be read at all.
    expect(buttons.filter((markup) => markup.includes('view-toggle-mark'))).toHaveLength(toggleLabels.length);

    // The tools sheet's mode entries, and the top bar's Analyze toggle, which
    // otherwise conveys its state only as an accent colour. Each appears once.
    const pressed = (on: boolean) => {
      render(<Bar isMobile initiallyOpen isAnalysisMode={on} isInsertMode={on} isTeachMode={on} />);
      const sheet = screen.getByRole('dialog', { name: 'Tools' });
      const states = {
        analyze: screen.getAllByRole('button', { name: /Analyze$/ }).map((button) => button.getAttribute('aria-pressed')),
        continuous: within(sheet).getAllByRole('button', { name: /^Cont\. analysis/ }).map((button) => button.getAttribute('aria-pressed')),
        insert: within(sheet).getAllByRole('button', { name: /^Insert mode/ }).map((button) => button.getAttribute('aria-pressed')),
        teach: within(sheet).getAllByRole('button', { name: /^Teach mode/ }).map((button) => button.getAttribute('aria-pressed')),
      };
      cleanup();
      return states;
    };
    expect(pressed(true)).toEqual({ analyze: ['true'], continuous: ['true'], insert: ['true'], teach: ['true'] });
    expect(pressed(false)).toEqual({ analyze: ['false'], continuous: ['false'], insert: ['false'], teach: ['false'] });
  });

  it('exposes mobile tools as a modal dialog owned by the tools button', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} viewMenuOpen={true} isMobile={true} />);

    expect(html).toContain('data-mobile-tools-dialog="true"');
    expect(html).toContain('data-mobile-tools-focus-origin="keyboard"');
    expect(html).toContain('data-mobile-tools-panel="true"');
    expect(html).toContain('data-mobile-tools-backdrop="true"');
    expect(html).toContain('data-mobile-tools-header="true"');
    expect(html).toContain('aria-label="Tools"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('title="Close tools"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).toMatch(/aria-labelledby="[^"]+"/);
    expect(html).toMatch(/<div[^>]*data-mobile-tools-backdrop="true"/);
    expect(html).not.toMatch(/<button[^>]*data-mobile-tools-backdrop="true"/);
    expect(html).toMatch(/class="[^"]*sticky top-0 z-10[^"]*" data-mobile-tools-header="true"/);
    // A tools icon, not a vertical ellipsis.
    const toolsIcon = renderToStaticMarkup(<FaTools size={16} aria-hidden="true" />);
    expect(html).toContain(toolsIcon);
  });

  it('keeps keyboard focus inside the mobile Tools dialog and hands it back on close', async () => {
    render(<Bar isMobile />);
    const tools = screen.getByRole('button', { name: 'Tools' });
    // A keyboard press reports no clicks.
    act(() => {
      fireEvent.click(tools, { detail: 0 });
    });
    const panel = document.querySelector<HTMLElement>('[data-mobile-tools-panel="true"]')!;
    expect(document.querySelector('[data-mobile-tools-dialog="true"]')!.getAttribute('data-mobile-tools-focus-origin')).toBe('keyboard');
    const focusable = [...panel.querySelectorAll<HTMLElement>('button:not([disabled]),select:not([disabled]),input:not([disabled])')];
    const first = focusable[0]!;
    const last = focusable.at(-1)!;

    // Tab off the end wraps to the start, and Shift+Tab off the start to the end.
    last.focus();
    act(() => {
      fireEvent.keyDown(last, { key: 'Tab' });
    });
    expect(document.activeElement).toBe(first);
    act(() => {
      fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    });
    expect(document.activeElement).toBe(last);

    // Escape closes it and returns focus to the button that opened it.
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Tools' })).toBeNull();
    await flushTimers();
    expect(document.activeElement).toBe(tools);
  });

  it('drops the focus ring and tooltip a tap would leave on the Tools button', () => {
    // With a mouse, so the coarse-pointer rule that hides every tooltip stays out of it.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 } });
    render(<Bar isMobile />);
    const tools = screen.getByRole('button', { name: 'Tools' });
    act(() => {
      fireEvent.pointerDown(tools);
      fireEvent.click(tools, { detail: 1 });
    });
    const dialog = screen.getByRole('dialog', { name: 'Tools' });
    expect(dialog.getAttribute('data-mobile-tools-focus-origin')).toBe('pointer');
    for (const button of [tools, within(dialog).getByRole('button', { name: 'Close tools' })]) {
      expect(button.classList.contains('mobile-tools-pointer-focus')).toBe(true);
      expect(declaredStyle(button, 'outline', ':focus-visible')).toBe('none');
    }
    // Focus a tap left behind does not raise the button's tooltip.
    act(() => tools.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    // Selects in the sheet are as tall as its buttons.
    for (const select of dialog.querySelectorAll('select')) expect(computed(select, 'min-height')).toBe('44px');
    act(() => within(dialog).getByRole('button', { name: 'Close tools' }).click());
    cleanup();

    // From a keyboard, the ring stays and the tooltip shows.
    render(<Bar isMobile />);
    const keyboardTools = screen.getByRole('button', { name: 'Tools' });
    expect(keyboardTools.classList.contains('mobile-tools-pointer-focus')).toBe(false);
    act(() => keyboardTools.focus());
    expect(screen.getByRole('tooltip').textContent).toContain('Tools');
  });

  it('closes the Tools dialog after each action, handing focus back unless a dialog takes it', async () => {
    const openSheet = () => {
      const tools = screen.getByRole('button', { name: 'Tools' });
      act(() => {
        fireEvent.click(tools, { detail: 0 });
      });
      return { tools, sheet: screen.getByRole('dialog', { name: 'Tools' }) };
    };
    const order: string[] = [];
    const handlers = {
      setIsGameAnalysisOpen: vi.fn(() => order.push('re-analyze')),
      setIsGameReportOpen: vi.fn(() => order.push('report')),
      onScanBoard: vi.fn(() => order.push('scan')),
    };
    render(<Bar isMobile canStopAnalysis canResetAnalysis canClearAnalysisCache {...handlers} setViewMenuOpen={(open) => order.push(open ? 'open' : 'close')} />);

    const labels = (() => {
      const { sheet } = openSheet();
      const names = [...sheet.querySelectorAll<HTMLButtonElement>('[data-mobile-tools-action-grid="true"] > button')]
        .map((button) => button.querySelector('.text-sm')!.textContent!);
      act(() => within(sheet).getByRole('button', { name: 'Close tools' }).click());
      return names;
    })();
    expect(labels.length).toBeGreaterThan(10);
    const modalOpeners = ['Re-analyze', 'Game report'];
    for (const label of labels) {
      await flushTimers();
      const { tools, sheet } = openSheet();
      const button = [...sheet.querySelectorAll<HTMLButtonElement>('[data-mobile-tools-action-grid="true"] > button')]
        .find((candidate) => candidate.querySelector('.text-sm')!.textContent === label)!;
      button.focus();
      act(() => button.click());
      expect(screen.queryByRole('dialog', { name: 'Tools' }), label).toBeNull();
      await flushTimers();
      if (modalOpeners.includes(label)) expect(document.activeElement, label).not.toBe(tools);
      else expect(document.activeElement, label).toBe(tools);
    }
    expect(handlers.setIsGameAnalysisOpen).toHaveBeenCalledWith(true);
    expect(handlers.setIsGameReportOpen).toHaveBeenCalledWith(true);

    // Board from photo asks for the photo first, then closes the sheet.
    order.length = 0;
    const { sheet } = openSheet();
    act(() => within(sheet).getByRole('button', { name: /Board from photo/ }).click());
    expect(order).toEqual(['open', 'scan', 'close']);
  });

  it('uses compact responsive grids inside the mobile Tools dialog', () => {
    const html = renderToStaticMarkup(<TopControlBar {...baseProps} viewMenuOpen={true} isMobile={true} />);

    expect(html.match(/data-mobile-tools-action-grid="true"/g) ?? []).toHaveLength(3);
    expect(html).toContain('data-mobile-tools-section="ai"');
    expect(html).toContain('data-mobile-tools-section="game"');
    expect(html).toContain('data-mobile-tools-section="reports"');
    expect(html).toContain('data-mobile-tools-view-grid="true"');

    const columns = (viewport: { width: number; height: number }, props: BarProps = {}) => {
      removeSheets = installAppStylesheets({ viewport, touch: true });
      render(<Bar isMobile initiallyOpen {...props} />);
      const section = (name: string) => document.querySelector<HTMLElement>(`[data-mobile-tools-section="${name}"]`)!;
      const result = {
        ai: computed(section('ai'), 'grid-template-columns'),
        game: computed(section('game'), 'grid-template-columns'),
        reports: computed(section('reports'), 'grid-template-columns'),
      };
      return { result, section };
    };
    const done = () => {
      cleanup();
      removeSheets();
    };

    // A phone: two columns from the markup, with rules between the cells.
    {
      const { section } = columns({ width: 390, height: 844 });
      for (const name of ['ai', 'game', 'reports']) {
        expect(section(name).className.split(/\s+/)).toEqual(expect.arrayContaining(['grid', 'grid-cols-2']));
        expect(section(name).previousElementSibling!.className).toMatch(/^px-4 py-2 /);
      }
      expect(computed(section('game').querySelector('button')!, 'border-bottom')).toMatch(/^1px solid/);
      // The fifth AI action finishes its row instead of leaving a hole.
      const aiButtons = section('ai').querySelectorAll('button');
      expect(aiButtons).toHaveLength(5);
      expect(computed(aiButtons[4]!, 'grid-column')).toBe('1 / -1');
      // The view menu's two columns stack in the sheet.
      const viewGrid = document.querySelector<HTMLElement>('[data-mobile-tools-view-grid="true"]')!;
      expect(viewGrid.className.split(/\s+/)).toEqual(expect.arrayContaining(['grid', 'grid-cols-2']));
      expect(computed(viewGrid, 'grid-template-columns')).toBe('minmax(0, 1fr)');
      expect(computed(viewGrid.firstElementChild!, 'border-right-width')).toMatch(/^0(px)?$/);
      done();
    }
    // A portrait tablet: each group balanced around its own count.
    expect(columns({ width: 800, height: 1100 }).result).toEqual({
      ai: 'repeat(6, minmax(0, 1fr))',
      game: 'repeat(3, minmax(0, 1fr))',
      reports: 'repeat(4, minmax(0, 1fr))',
    });
    done();
    // A short landscape phone: four across.
    expect(columns({ width: 568, height: 320 }).result).toEqual({
      ai: 'repeat(4, minmax(0, 1fr))',
      game: 'repeat(4, minmax(0, 1fr))',
      reports: 'repeat(4, minmax(0, 1fr))',
    });
    done();
    // A wide, short landscape screen: one row per group.
    expect(columns({ width: 900, height: 480 }).result).toMatchObject({
      ai: 'repeat(5, minmax(0, 1fr))',
      game: 'repeat(6, minmax(0, 1fr))',
    });
    done();
    expect(columns({ width: 900, height: 480 }, { regionOfInterest: { xMin: 0, xMax: 3, yMin: 0, yMax: 3 } }).result.ai).toBe('repeat(6, minmax(0, 1fr))');
    done();
  });

  it('disables unavailable analysis actions in the mobile Tools dialog', () => {
    const idleHtml = renderToStaticMarkup(
      <TopControlBar {...baseProps} viewMenuOpen={true} isMobile={true} />,
    );
    const activeHtml = renderToStaticMarkup(
      <TopControlBar
        {...baseProps}
        viewMenuOpen={true}
        isMobile={true}
        canStopAnalysis={true}
        canResetAnalysis={true}
        canClearAnalysisCache={true}
      />,
    );
    const buttonFor = (html: string, label: string) => (
      html
        .split('<button')
        .slice(1)
        .map((chunk) => `<button${chunk.split('</button>')[0]}`)
        .find((button) => button.includes(`>${label}</span>`))
    );

    for (const label of ['Stop analysis', 'Reset analysis', 'Clear cache']) {
      expect(buttonFor(idleHtml, label), label).toContain('disabled=""');
      expect(buttonFor(activeHtml, label), label).not.toContain('disabled=""');
    }
    expect(buttonFor(idleHtml, 'Stop analysis')).toContain('title="No analysis is running"');
    expect(buttonFor(idleHtml, 'Reset analysis')).toContain('title="This position has no analysis"');
    expect(buttonFor(idleHtml, 'Clear cache')).toContain('title="Analysis cache is empty"');
  });

  it('has one toolbar menu, so there is nothing to keep it exclusive with', () => {
    // This used to assert the view menu closed the analysis popover. That
    // popover was guarded by !isMobile inside a mobile-only component and never
    // rendered, so the coordination it needed was imaginary. What remains is
    // that the view trigger toggles its own menu and nothing else.
    const setViewMenuOpen = vi.fn();
    render(<Bar isMobile={false} setViewMenuOpen={setViewMenuOpen} />);
    const view = screen.getByTitle('View options');
    expect(document.querySelectorAll('[aria-haspopup]')).toHaveLength(1);
    act(() => view.click());
    expect(setViewMenuOpen).toHaveBeenLastCalledWith(true);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    act(() => view.click());
    expect(setViewMenuOpen).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('code rule: every <button> in TopControlBar names its type', () => {
    // Read as source on purpose: the rule is about the markup as written,
    // including buttons a render in one state would not reach.
    const source = readFileSync('src/components/layout/TopControlBar.tsx', 'utf8');

    expect(source.match(/<button\b(?![^>]*\btype=)[^>]*>/gs) ?? []).toEqual([]);
  });

  it('leaves the engine reading to the command bar when that bar is up', () => {
    // `xl:` is a width, and this bar's shell is chosen by width *and* height.
    // At 1280x460 the badge appeared beside the analysis command bar's own
    // status — the same "Loading · WebGPU" twice, 980px apart.
    const badge = () => document.querySelector('[data-engine-status-badge="true"]');
    render(<TopControlBar {...baseProps} isMobile engineMeta="Loading · WebGPU" analysisCommandBarVisible={false} />);
    expect(badge()?.textContent).toContain('Loading · WebGPU');
    cleanup();
    render(<TopControlBar {...baseProps} isMobile engineMeta="Loading · WebGPU" analysisCommandBarVisible />);
    expect(badge()).toBeNull();
  });
});

describe('the engine badge in the app', () => {
  beforeAll(preloadLayout, 60_000);
  beforeEach(() => {
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    localStorage.clear();
    (window as unknown as { happyDOM: { setViewport: (size: { width: number; height: number }) => void } }).happyDOM.setViewport({ width: 1280, height: 460 });
    act(() => useGameStore.getState().updateSettings({ soundEnabled: false }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      useGameStore.getState().resetGame();
      for (let i = 0; i < 10 && useGameStore.getState().notification; i += 1) useGameStore.getState().clearNotification();
    });
  });

  it('is kept while the command bar is down and gone once it is up', async () => {
    const app = await renderLayout();
    await settle(5);
    const topBar = () => screen.getByRole('button', { name: 'Tools' }).closest('.ui-bar')!;
    const badge = () => topBar().querySelector('[data-engine-status-badge="true"]');
    // Nothing to read yet: the command bar is down, the badge is the reading.
    await waitFor(() => expect(badge()).not.toBeNull());

    // An evaluation on the board brings the command bar up.
    act(() => {
      const node = useGameStore.getState().currentNode;
      node.analysis = {
        rootWinRate: 0.5,
        rootScoreLead: 0.5,
        rootVisits: 100,
        territory: Array.from({ length: 19 }, () => Array<number>(19).fill(0)),
        moves: [],
      } satisfies AnalysisResult;
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    await waitFor(() => expect(badge()).toBeNull());
    expect(app.container.textContent).toBeTruthy();
  }, 30_000);
});
