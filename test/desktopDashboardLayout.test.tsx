// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Timer } from '../src/components/Timer';
import { MOBILE_TAB_PANEL_IDS } from '../src/components/layout/mobileTabs';
import { useGameStore } from '../src/store/gameStore';
import { APP_BUILD_LABEL } from '../src/utils/appInfo';
import { getDashboardLayoutMode } from '../src/utils/dashboardLayout';
import { DESKTOP_LAYOUT_MIN_HEIGHT, DESKTOP_LAYOUT_MIN_WIDTH } from '../src/utils/layoutBreakpoints';
import { parseSgf } from '../src/utils/sgf';
import { DESKTOP, appStylesheet, type StyleQuery } from './helpers/appStylesheet';
import { PHONE_VIEWPORT, analyzeCurrentPosition, freshTab, renderApp, setViewport } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
const sheet = await appStylesheet();
const settingsBefore = { ...s().settings };
const WIDE: StyleQuery = { ...DESKTOP, containers: { boardcol: 1100 } };

const at = async (change: () => void) => {
  await act(async () => {
    change();
  });
};

const click = async (element: Element, init?: MouseEventInit) => {
  await act(async () => {
    fireEvent.click(element, init);
  });
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dashboard = () => document.querySelector<HTMLElement>('.wk-dashboard')!;
const edge = (side: 'left' | 'right' | 'top' | 'bottom') => dashboard().querySelector<HTMLButtonElement>(`.edge-toggle.${side}`)!;

/** A sidebar section's open/close toggle, by its heading. */
const sectionToggle = (title: string) => {
  const toggle = Array.from(document.querySelectorAll<HTMLButtonElement>('.wk-dashboard .section-head-toggle'))
    .find((element) => element.textContent === title);
  if (!toggle) throw new Error(`no section "${title}"`);
  return toggle;
};

const resizeTo = async (width: number, height: number) => {
  await act(async () => {
    setViewport({ width, height });
    window.dispatchEvent(new Event('resize'));
  });
  await waitFor(() => expect(dashboard().getAttribute('data-layout')).toBe(getDashboardLayoutMode(width)));
};

const escape = async () => {
  await act(async () => {
    fireEvent.keyDown(document, { key: 'Escape' });
  });
};

afterAll(async () => {
  cleanup();
  setViewport({ width: 1440, height: 900 });
  if (s().isAnalysisMode) s().toggleAnalysisMode();
  s().updateSettings(settingsBefore);
  s().resetGame();
  await freshTab();
});

describe('desktop dashboard layout', () => {
  beforeAll(async () => {
    await freshTab();
    s().resetGame();
    s().updateSettings({ layoutPreset: 'pro', appLocale: 'en' });
    await renderApp();
  }, 20_000);

  afterAll(() => {
    cleanup();
  });

  it('uses the expected visual layout breakpoints', () => {
    expect(getDashboardLayoutMode(1280)).toBe('wide');
    expect(getDashboardLayoutMode(1200)).toBe('wide');
    expect(getDashboardLayoutMode(1024)).toBe('compact');
    expect(getDashboardLayoutMode(820)).toBe('compact');
    expect(getDashboardLayoutMode(819)).toBe('narrow');
    expect(dashboard().getAttribute('data-layout')).toBe('wide');
  });

  it('keeps first-run actions in a compact, non-overlapping board rail', () => {
    const hero = screen.getByRole('region', { name: 'Get started' });
    const stage = hero.closest('.board-stage')!;

    // Actions, not a tips card.
    expect(within(hero).getAllByRole('button').length).toBeGreaterThan(2);
    expect(hero.querySelector('.hero-tips')).toBeNull();
    // A row under the board, not a card over it.
    expect(sheet.value(stage, 'grid-template-rows', WIDE)).toBe('minmax(0, 1fr) auto');
    expect(sheet.value(hero, 'position', WIDE)).toBe('relative');
    expect(sheet.value(hero, 'min-height', WIDE)).toBe('46px');
    expect(sheet.value(hero, 'flex-wrap', WIDE)).toBe('nowrap');
  });

  it('names every collapsed panel on its own handle, not just the library', async () => {
    // A collapsed panel leaves a 24px sliver on the edge; Library carried a
    // word on it, the others only a chevron and a tooltip.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    await analyzeCurrentPosition();

    const handles = { left: 'Library', right: 'Analysis', top: 'Game info', bottom: 'Metrics' } as const;
    for (const [side, label] of Object.entries(handles) as [keyof typeof handles, string][]) {
      if (edge(side).getAttribute('aria-expanded') === 'true') await click(edge(side));
      expect(edge(side).getAttribute('aria-expanded'), side).toBe('false');
      const word = edge(side).querySelector('.edge-toggle-label')!;
      expect(word.textContent, side).toBe(label);
      // The handle grows to carry it.
      expect(sheet.value(edge(side), side === 'left' || side === 'right' ? 'height' : 'padding-left', WIDE), side)
        .toBe(side === 'left' || side === 'right' ? '88px' : '9px');
      // Upright on the side rails, on the baseline on the top and bottom.
      expect(sheet.value(word, 'writing-mode', WIDE), side)
        .toBe(side === 'left' || side === 'right' ? 'vertical-rl' : 'horizontal-tb');
    }

    // Open again, the handles go back to a bare chevron.
    for (const side of Object.keys(handles) as (keyof typeof handles)[]) {
      await click(edge(side));
      expect(edge(side).querySelector('.edge-toggle-label'), side).toBeNull();
    }
  });

  it('does not reopen persisted panel choices while reacting to viewport changes', async () => {
    // Shut both side panels, then cross the compact breakpoint and back.
    if (edge('left').getAttribute('aria-expanded') === 'true') await click(edge('left'));
    if (edge('right').getAttribute('aria-expanded') === 'true') await click(edge('right'));

    await resizeTo(1100, 800);
    await resizeTo(1440, 900);
    expect(edge('left').getAttribute('aria-expanded')).toBe('false');
    expect(edge('right').getAttribute('aria-expanded')).toBe('false');

    // A library that was docked open on the wide layout comes back with it.
    await click(edge('left'));
    await resizeTo(1100, 800);
    expect(edge('left').getAttribute('aria-expanded')).toBe('false');
    await resizeTo(1440, 900);
    expect(edge('left').getAttribute('aria-expanded')).toBe('true');
    expect(edge('right').getAttribute('aria-expanded')).toBe('false');
    await click(edge('right'));
  });

  it('mounts the full library manager inside the desktop dashboard library column, at the column’s width', async () => {
    if (edge('left').getAttribute('aria-expanded') !== 'true') await click(edge('left'));
    const column = dashboard().querySelector<HTMLElement>('.library')!;
    await waitFor(() => expect(within(column).getByRole('button', { name: 'Import SGF, ZIP, or board image files' })).toBeTruthy());

    expect(column.classList.contains('full-library')).toBe(true);
    // Its own close button shows on desktop too.
    expect(sheet.value(within(column).getByRole('button', { name: 'Close library' }), 'display', WIDE)).not.toBe('none');
    // The column owns the width; the panel inside it sets none of its own.
    expect(dashboard().style.getPropertyValue('--library-w')).toMatch(/^\d+px$/);
    expect(column.querySelector<HTMLElement>('.library-panel')!.style.width).toBe('');

    await click(within(column).getByRole('button', { name: 'Close library' }));
    expect(edge('left').getAttribute('aria-expanded')).toBe('false');
  });

  it('fits the command rail on one row with the library docked', () => {
    // The rail wraps, so every flex item on it costs a gap whether or not it
    // draws anything -- and it was 3.2px over its 596.8px column at 1280x800
    // with the library docked. `npm run test:viewport` measures the rail; this
    // guards what it found.
    const navbar = dashboard().querySelector('.navbar')!;
    const actions = navbar.querySelector('.playactions')!;

    // The play actions push themselves right; no empty element does it.
    expect(navbar.querySelector('.navbar-spacer')).toBeNull();
    expect(sheet.value(actions, 'display', WIDE)).toBe('flex');
    expect(sheet.value(actions, 'margin-left', WIDE)).toBe('auto');
    expect(sheet.value(actions, 'column-gap', WIDE)).toBe('6px');

    // The tightest tier gets its room from rhythm, not from the controls:
    // the WCAG-floor sizes stand.
    const tightest: StyleQuery = { ...DESKTOP, containers: { boardcol: 650 } };
    const counter = navbar.querySelector('.move-counter')!;
    expect(sheet.value(navbar, 'column-gap', tightest)).toBe('1px');
    expect(sheet.value(navbar, 'padding-left', tightest)).toBe('4px');
    expect(sheet.value(navbar, 'padding-bottom', tightest)).toBe('12px');
    expect(sheet.value(counter, 'padding-left', tightest)).toBe('4px');
    expect(sheet.value(button('Forward'), 'width', tightest)).toBe('28px');
    expect(sheet.value(within(counter as HTMLElement).getByRole('spinbutton'), 'width', tightest)).toBe('30px');
  });

  it('compacts play actions before the standard desktop command bar wraps', async () => {
    await click(button('Play'));
    const resign = button('Resign');
    expect(sheet.value(resign, 'padding-left', WIDE)).toBe('10px');
    expect(sheet.value(resign, 'padding-left', { ...DESKTOP, containers: { boardcol: 919 } })).toBe('9px');
  });

  it('draws Resign from the theme, like every other button on the rail', () => {
    // It carried a pale pink border inline, picked against a light mock.
    const resign = button('Resign');
    expect(resign.style.borderColor).toBe('');
    expect(sheet.value(resign, 'color', WIDE)).toBe('var(--red)');
    expect(sheet.value(resign, 'border-color', WIDE)).toBe('color-mix(in srgb, var(--red) 35%, var(--panel))');
  });

  it('code rule: DesktopDashboard sets no literal colour in a style prop', () => {
    // Colours may come from a style prop -- several do, all reading theme
    // variables. A literal one is wrong on three of the four themes, and which
    // states a test happens to render cannot say none is left, so this reads
    // the source. The hexes in the stylesheet are stones and goban wood.
    const source = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    expect(source).not.toMatch(/style=\{\{[^}]*:\s*'#[0-9a-fA-F]{3,8}'/);
    expect(source).not.toMatch(/style=\{\{[^}]*:\s*'rgba?\(/);
  });

  it('keeps primary desktop header icon targets and board actions at the standard 32px size', () => {
    const header = dashboard().querySelector('header')!;
    const icons = Array.from(header.querySelectorAll('.iconbtn'));
    expect(icons.length).toBeGreaterThan(3);
    for (const icon of icons) {
      expect(sheet.value(icon, 'width', WIDE), icon.getAttribute('aria-label') ?? '').toBe('32px');
      expect(sheet.value(icon, 'height', WIDE), icon.getAttribute('aria-label') ?? '').toBe('32px');
    }
    const chips = Array.from(dashboard().querySelectorAll('.navbar .board-chip'));
    expect(chips.length).toBeGreaterThan(2);
    for (const chip of chips) expect(sheet.value(chip, 'height', WIDE), chip.textContent ?? '').toBe('32px');
  });

  it('says when a board mode is engaged, not just colours the chip', async () => {
    // Region and Insert switched the board into another interaction mode and
    // said so with a CSS class alone.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    await at(() => s().navigateStart());
    await at(() => s().navigateForward());
    const chips = Array.from(dashboard().querySelectorAll<HTMLButtonElement>('.board-tools > .board-chip'));
    expect(chips.length).toBeGreaterThanOrEqual(3);
    for (const chip of chips) expect(chip.getAttribute('aria-pressed'), chip.textContent ?? '').toBe('false');

    await click(button(/^Region$/));
    expect(button(/^Region$/).getAttribute('aria-pressed')).toBe('true');
    expect(button(/^Region$/).classList.contains('on')).toBe(true);
    await at(() => s().cancelSelectRegionOfInterest());

    await click(button(/^Insert$/));
    const inserting = dashboard().querySelector<HTMLButtonElement>('.board-chip[data-insert-progress]')!;
    expect(inserting.getAttribute('aria-pressed')).toBe('true');
    expect(inserting.classList.contains('on')).toBe(true);
    await at(() => s().toggleInsertMode());
  });

  it('gives the docked score bar a navbar row instead of a third one', async () => {
    const tools = dashboard().querySelector<HTMLElement>('.navbar .board-tools')!;
    // Edit mode only docks a launcher, which fits the row.
    expect(sheet.value(tools, 'order', WIDE)).toBeUndefined();

    await click(within(tools).getByRole('button', { name: /^Score position/ }));
    const bar = await screen.findByRole('region', { name: 'Manual score' });
    expect(tools.contains(bar)).toBe(true);
    expect(sheet.value(tools, 'order', WIDE)).toBe('1');
    expect(sheet.value(tools, 'flex-basis', WIDE)).toBe('100%');
    // Done and the header cross were the same action twice on one bar.
    expect(sheet.value(within(bar).getByRole('button', { name: 'Done scoring' }), 'display', WIDE)).toBe('none');

    await click(within(bar).getByRole('button', { name: /^Done$/ }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Manual score' })).toBeNull());
  });

  it('does not mount the analysis button bar or the edit and score bars inside the desktop goban frame', async () => {
    await analyzeCurrentPosition();
    const frame = dashboard().querySelector('.goban-frame')!;
    expect(frame.querySelector('.analysis-command-bar')).toBeNull();
    expect(frame.querySelector('.edit-toolbar-docked, .edit-toolbar-panel')).toBeNull();
    expect(frame.querySelector('.manual-score-panel, .manual-score-launch')).toBeNull();
    expect(within(frame as HTMLElement).queryByRole('status')).toBeNull();
    // They are docked in the rail instead.
    const extra = dashboard().querySelector('.navbar .board-extra-tools')!;
    expect(within(extra as HTMLElement).getByRole('button', { name: /^Score position/ })).toBeTruthy();
    expect(extra.querySelector('.edit-toolbar-docked')).not.toBeNull();
  });

  it('keeps the empty metric rail quiet until analysis has content', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    if (!s().isAnalysisMode) await at(() => s().toggleAnalysisMode());
    // Analysis on, nothing analysed and no search running: no rail, no handle.
    expect(dashboard().querySelector('.commandbar')).toBeNull();
    expect(edge('bottom')).toBeNull();

    await analyzeCurrentPosition();
    expect(dashboard().querySelector('.commandbar')).not.toBeNull();
    expect(edge('bottom')).not.toBeNull();

    // Analysis off: nothing to show.
    await at(() => s().toggleAnalysisMode());
    expect(dashboard().querySelector('.commandbar')).toBeNull();
  });

  it('keeps desktop move-number editing keyboard-local and bounded', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg];W[dd])')));
    await at(() => s().navigateEnd());
    const field = screen.getByRole('spinbutton', { name: 'Move number' }) as HTMLInputElement;
    const end = s().currentNode;

    expect(field.type).toBe('number');
    expect(field.inputMode).toBe('numeric');
    expect(field.min).toBe('0');
    expect(field.max).toBe('4');

    // Keys typed here stay here: an arrow does not also step the game.
    await act(async () => {
      field.focus();
      fireEvent.focus(field);
      fireEvent.keyDown(field, { key: 'ArrowLeft' });
    });
    expect(s().currentNode).toBe(end);

    // Not a whole number: nothing happens.
    await act(async () => {
      fireEvent.change(field, { target: { value: '1.5' } });
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(s().currentNode).toBe(end);

    // Escape gives up and leaves the field.
    await act(async () => {
      field.focus();
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: '1' } });
      fireEvent.keyDown(field, { key: 'Escape' });
    });
    expect(s().currentNode).toBe(end);
    expect(document.activeElement).not.toBe(field);
    expect(field.value).toBe('4');

    // Enter goes there and leaves the field.
    await act(async () => {
      field.focus();
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: '2' } });
      fireEvent.keyDown(field, { key: 'Enter' });
    });
    expect(s().currentNode.gameState.moveHistory).toHaveLength(2);
    expect(document.activeElement).not.toBe(field);
  });

  it('renders desktop branch indices with the shared one-based branch model and labels the tree controls', async () => {
    // A straight line: every control in the strip is branch-only, so the
    // strip goes too, rather than leaving an empty band above the tree.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    const tree = sectionToggle('Game tree').closest('.section')!;
    expect(tree.querySelector('.panel-toolbar')).toBeNull();

    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc])(;B[ee]))')));
    await at(() => s().jumpToNode(s().rootNode.children[1]!));
    const strip = tree.querySelector<HTMLElement>('.panel-toolbar')!;
    expect(within(strip).getByTitle(/^Branch 2 of 2/).textContent).toBe('Branch 2/2');
    for (const name of ['Previous branch', 'Next branch', 'Back to branch point', 'Make current move the main branch']) {
      expect(within(strip).getByRole('button', { name })).toBeTruthy();
    }
    await at(() => s().jumpToNode(s().rootNode.children[0]!));
    expect(within(strip).getByTitle(/^Branch 1 of 2/).textContent).toBe('Branch 1/2');
  });

  it('labels the analysis toolbar controls and keeps section actions outside the disclosure button', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    await click(button('Review'));
    const toggle = sectionToggle('Analysis');
    const head = toggle.closest('.section-head')!;
    const section = head.closest('.section')!;
    if (toggle.getAttribute('aria-expanded') !== 'true') await click(toggle);
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(head.querySelector('[role="button"]')).toBeNull();

    // The legend button is an action beside the disclosure, not inside it.
    const legend = within(head as HTMLElement).getByRole('button', { name: 'Show move-quality legend' });
    expect(toggle.contains(legend)).toBe(false);
    expect(legend.getAttribute('aria-controls')).toBeNull();
    await click(legend);
    const open = within(head as HTMLElement).getByRole('button', { name: 'Hide move-quality legend' });
    expect(document.getElementById(open.getAttribute('aria-controls')!)).not.toBeNull();
    await click(open);

    // Graph toggles are named by their visible text and carry their state.
    for (const name of ['Win rate', 'Score']) {
      const graph = within(section as HTMLElement).getByRole('button', { name });
      expect(graph.getAttribute('aria-pressed'), name).toMatch(/^(true|false)$/);
    }
    // Top moves steps aside while the heatmap shows.
    await at(() => s().updateSettings({ analysisShowPolicy: true }));
    expect((within(section as HTMLElement).getByRole('button', { name: 'Top moves' }) as HTMLButtonElement).disabled).toBe(true);
    await at(() => s().updateSettings({ analysisShowPolicy: false }));
    expect((within(section as HTMLElement).getByRole('button', { name: 'Top moves' }) as HTMLButtonElement).disabled).toBe(false);

    // The review actions under More, named, in the toggles' three columns.
    await click(within(section as HTMLElement).getByRole('button', { name: /More/ }));
    const actions = section.querySelector('.overlay-row--actions')!;
    for (const name of ['Run quick graph analysis', 'Run fast review', 'Open game report']) {
      expect(within(actions as HTMLElement).getByRole('button', { name })).toBeTruthy();
    }
    expect(sheet.value(actions, 'display', WIDE)).toBe('grid');
    expect(sheet.value(actions, 'grid-template-columns', WIDE)).toBe('repeat(3, minmax(0, 1fr))');
  });

  it('marks the decorative colour swatches aria-hidden', async () => {
    // Every colour has its meaning in the text beside it, so the swatches are
    // decoration rather than empty elements announced mid-label.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    await at(() => s().navigateStart());
    await analyzeCurrentPosition();
    await at(() => s().navigateForward());
    await analyzeCurrentPosition();
    const legend = screen.queryByRole('button', { name: 'Show move-quality legend' });
    if (legend) await click(legend);

    const swatches = Array.from(dashboard().querySelectorAll('span.cb-quality-dot, span.sw, span.qd'));
    const kinds = new Set(swatches.map((swatch) => swatch.className));
    expect([...kinds].sort()).toEqual(['cb-quality-dot', 'qd', 'sw']);
    for (const swatch of swatches) expect(swatch.getAttribute('aria-hidden'), swatch.className).toBe('true');
    await click(button('Hide move-quality legend'));
    await at(() => s().toggleAnalysisMode());
  });

  it('names every icon-only nav button for more than a hover tooltip', () => {
    // A bare title was their whole name, and a tooltip never appears on a
    // touchscreen laptop.
    const navButtons = Array.from(dashboard().querySelectorAll<HTMLButtonElement>('button.navbtn'));
    expect(navButtons.length).toBeGreaterThanOrEqual(9);
    for (const navButton of navButtons) {
      expect(navButton.getAttribute('aria-label'), navButton.title).toBeTruthy();
    }
  });

  it('keeps Copy SGF access in the desktop dashboard File menu', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));

    await click(button('More file actions'));
    const menu = screen.getByRole('dialog', { name: 'File actions' });
    await click(within(menu).getByRole('button', { name: 'Copy SGF' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toMatch(/^\(;.*B\[cc\].*W\[gg\]/s);
    expect(screen.queryByRole('dialog', { name: 'File actions' })).toBeNull();
  });

  it('surfaces build metadata from the dashboard view menu, and only there', async () => {
    const header = dashboard().querySelector('header')!;
    expect(header.textContent).not.toContain(APP_BUILD_LABEL);

    await click(document.getElementById('wk-view-menu-btn')!);
    const menu = screen.getByRole('dialog', { name: 'View options' });
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button.menu-item'));
    const labels = items.map((item) => item.querySelector('.mi-label')?.textContent);
    expect(labels).toEqual(['Coordinates', 'Library panel', 'Analysis panel']);
    // Each is a toggle and says which way it is set.
    for (const item of items) expect(item.getAttribute('aria-pressed'), item.textContent ?? '').toMatch(/^(true|false)$/);
    // Settings and About already have homes: the header and the Help popover.
    expect(within(menu).queryByText('Settings')).toBeNull();
    expect(within(menu).queryByText('About')).toBeNull();
    expect(within(menu).getByText(APP_BUILD_LABEL)).toBeTruthy();
    await escape();
  });

  it('keeps desktop focus mode board-only, visible, and clear of its move ticker', async () => {
    const header = dashboard().querySelector('.header')!;
    const body = dashboard().querySelector('.body')!;
    expect(sheet.value(header, 'grid-row', WIDE)).toBe('1');
    expect(sheet.value(body, 'grid-row', WIDE)).toBe('2');

    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'F', code: 'KeyF', shiftKey: true });
    });
    expect(dashboard().getAttribute('data-focus')).toBe('on');
    for (const surface of ['header', 'gamestrip', 'navbar', 'sidebar', 'edge-toggle']) {
      const element = dashboard().querySelector(`.${surface}`);
      expect(element, surface).not.toBeNull();
      expect(sheet.value(element!, 'display', WIDE), surface).toBe('none');
    }
    // The body keeps its row, the board stays on screen, and clears the ticker.
    expect(sheet.value(body, 'grid-row', WIDE)).toBe('2');
    expect(sheet.value(dashboard().querySelector('.board-stage')!, 'padding-bottom', WIDE)).toBe('68px');

    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(dashboard().getAttribute('data-focus')).toBe('off');
  });
});

describe('the timer', () => {
  beforeAll(() => {
    s().updateSettings({ timerMainTimeMinutes: 10, timerByoPeriods: 3, timerByoLengthSeconds: 30 });
  });

  afterAll(() => {
    cleanup();
  });

  it('names its bare play/pause icon in both layouts', () => {
    for (const variant of ['default', 'status'] as const) {
      const { unmount } = render(<Timer variant={variant} />);
      const toggle = screen.getByRole('button', { name: /^(Pause|Resume) timer$/ });
      expect(toggle.getAttribute('aria-label'), variant).toMatch(/^(Pause|Resume) timer$/);
      unmount();
    }
  });
});

describe('the side panel outside the desktop shell', () => {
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

  it('gates the side panel on the real desktop shell, not viewport width alone', () => {
    // Tailwind's `lg:` is width-only. At 1280x460 the app is in its phone
    // shell, so a width-only `lg:static` took the panel out of its overlay and
    // collapsed the board to 0px.
    const panel = document.getElementById(MOBILE_TAB_PANEL_IDS.tree)!;
    const at = (width: number, height: number): StyleQuery => ({ width, height, hover: 'hover', pointer: 'fine' });

    expect(sheet.value(panel, 'position', at(1280, DESKTOP_LAYOUT_MIN_HEIGHT - 40))).not.toBe('static');
    expect(sheet.value(panel, 'position', at(DESKTOP_LAYOUT_MIN_WIDTH - 1, 900))).not.toBe('static');
    // In the desktop shell, at its own thresholds.
    expect(sheet.value(panel, 'position', at(DESKTOP_LAYOUT_MIN_WIDTH, DESKTOP_LAYOUT_MIN_HEIGHT))).toBe('static');
  });
});
