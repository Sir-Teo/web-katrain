// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { KataGoAnalysisPayload } from '../src/engine/katago/types';
import { useGameStore } from '../src/store/gameStore';
import { APP_ISSUE_REPORT_URL } from '../src/utils/appInfo';
import { getLayoutSurfaces } from '../src/utils/layoutPreset';
import { parseSgf } from '../src/utils/sgf';
import { DESKTOP, appStylesheet, type StyleQuery } from './helpers/appStylesheet';
import { idleEngine, settledAnalysis } from './helpers/idleEngine';
import { analyzeCurrentPosition, freshTab, renderApp, runPaletteCommand, setViewport } from './helpers/renderApp';
// Loaded up front, so the palette's lazy chunk is ready when a test opens it.
import '../src/components/CommandPaletteModal';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

// Counts renders of the dashboard's language switcher. The real export is a
// React.memo; this is the same memo, compare and all, around a counter.
const switcherRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/components/layout/LanguageSwitcher', async (importOriginal) => {
  const { memo } = await import('react');
  const actual = await importOriginal<typeof import('../src/components/layout/LanguageSwitcher')>();
  type Props = { className?: string };
  const real = actual.LanguageSwitcher as unknown as { type: (props: Props) => unknown; compare: null | ((a: Props, b: Props) => boolean) };
  const Counted = (props: Props) => {
    if (props.className === 'dashboard-language-switcher') switcherRenders.count += 1;
    return real.type(props);
  };
  return { ...actual, LanguageSwitcher: memo(Counted as never, real.compare ?? undefined) };
});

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

/** A sidebar section's open/close toggle, by its heading. */
const sectionToggle = (title: string) => {
  const toggle = Array.from(document.querySelectorAll<HTMLButtonElement>('.wk-dashboard .section-head-toggle'))
    .find((element) => element.textContent === title);
  if (!toggle) throw new Error(`no section "${title}"`);
  return toggle;
};

const enterReview = async () => {
  await click(button('Review'));
};

/** Search with the engine giving these candidates, then stop answering. */
const analyzeWith = async (moves: Partial<KataGoAnalysisPayload['moves'][number]>[]) => {
  const template = settledAnalysis(9).moves[0]!;
  const payload = { ...settledAnalysis(9), moves: moves.map((move) => ({ ...template, ...move })) };
  const previous = idleEngine.analyze;
  idleEngine.analyze = async () => payload;
  try {
    await act(async () => {
      if (!s().isAnalysisMode) s().toggleAnalysisMode();
      await s().runAnalysis({ force: true });
    });
  } finally {
    idleEngine.analyze = previous;
  }
};

afterAll(async () => {
  cleanup();
  if (s().isTeachMode) s().toggleTeachMode();
  if (s().isAnalysisMode) s().toggleAnalysisMode();
  s().updateSettings(settingsBefore);
  s().resetGame();
  await freshTab();
});

describe('DesktopDashboard', () => {
  beforeAll(async () => {
    await freshTab();
    s().resetGame();
    // Pro shows the engine pill, the skip buttons and the tree section.
    s().updateSettings({ layoutPreset: 'pro', appLocale: 'en' });
    await renderApp();
  }, 20_000);

  afterAll(() => {
    cleanup();
  });

  it('links Help to the issue tracker', async () => {
    await click(button('Help'));
    const help = screen.getByRole('dialog', { name: 'Help' });
    const report = within(help).getByRole('link', { name: 'Report an issue on GitHub' });

    expect(report.getAttribute('href')).toBe(APP_ISSUE_REPORT_URL);
    expect(report.getAttribute('target')).toBe('_blank');
    expect(report.getAttribute('rel')).toBe('noopener noreferrer');
    expect(report.querySelector('svg')).not.toBeNull();
    expect(APP_ISSUE_REPORT_URL).toBe('https://github.com/Sir-Teo/web-katrain/issues/new/choose');

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
  });

  it('code rule: DesktopDashboard reads every prop it declares', () => {
    // 106 props, and one of them -- engineMeta -- was threaded in from Layout
    // and never read: the pill shows enginePillLabel and puts the long form on
    // its own title, so the compact label the phone renders had nothing to do
    // here. An interface this wide accumulates that kind of thing quietly, and
    // a dead prop is a thing Layout still has to compute and keep correct.
    // Nothing a user does can see an unread prop, so this reads the source.
    const source = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    const match = /interface DesktopDashboardProps \{([\s\S]*?)\n\}/.exec(source);
    expect(match, 'DesktopDashboardProps not found').not.toBeNull();

    const body = match![1]!;
    const fields = [...body.matchAll(/^ {2}([a-zA-Z][A-Za-z0-9_]*)\??:/gm)].map((m) => m[1]!);
    expect(fields.length).toBeGreaterThan(80);

    const after = source.slice(match!.index! + match![0]!.length);
    // One mention is the destructuring in the component signature; a prop that
    // is actually used shows up at least twice.
    const unread = [...new Set(fields)].filter(
      (field) => (after.match(new RegExp(`\\b${field}\\b`, 'g')) ?? []).length <= 1
    );

    expect(unread, `declared but never read: ${unread.join(', ')}`).toEqual([]);
  });

  it('gives desktop an editable game info section, closed by default', async () => {
    // The gamestrip above the board shows the summary read-only. Event, round,
    // date, place and the time settings appeared nowhere on desktop, and
    // nothing on desktop could edit any of it.
    const toggle = sectionToggle('Game info');
    const section = toggle.closest('.section')!;
    const body = section.querySelector('.section-body')!;

    // Closed by default in both presets: the strip already carries the
    // summary, and opening it would push the game tree down for everyone.
    expect(getLayoutSurfaces('simple').dashboardSections.gameinfo).toBe(false);
    expect(getLayoutSurfaces('pro').dashboardSections.gameinfo).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(sheet.value(body, 'display', WIDE)).toBe('none');

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(sheet.value(body, 'display', WIDE)).toBe('block');
    await click(within(body as HTMLElement).getByRole('button', { name: 'Edit' }));
    const event = within(body as HTMLElement).getByRole('textbox', { name: 'Event' }) as HTMLInputElement;
    expect(event.disabled).toBe(false);
    for (const name of ['Round', 'Date', 'Place', 'Time']) {
      expect(within(body as HTMLElement).getByRole('textbox', { name })).toBeTruthy();
    }
    await click(within(body as HTMLElement).getByRole('button', { name: 'Done' }));

    // Switching preset starts from that preset's sections: closed again.
    await at(() => s().updateSettings({ layoutPreset: 'simple' }));
    expect(sectionToggle('Game info').getAttribute('aria-expanded')).toBe('false');
    await at(() => s().updateSettings({ layoutPreset: 'pro' }));
    expect(sectionToggle('Game info').getAttribute('aria-expanded')).toBe('false');
  });

  it('says how far past the fork the branch chip is', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc](;W[gg];B[cg])(;W[ee];B[ec];W[dd]))')));
    const fork = s().rootNode.children[0]!;
    const chip = () => screen.getByTitle(/^Branch \d of \d/);

    await at(() => s().jumpToNode(fork.children[1]!));
    expect(chip().textContent).toBe('Branch 2/2');
    expect(chip().title).toBe('Branch 2 of 2, at the branch point');

    // "Branch 2/2" alone read the same here as at the fork, so it could not
    // say whether Back to branch point had anywhere to go.
    await at(() => s().jumpToNode(fork.children[1]!.children[0]!));
    expect(chip().textContent).toBe('Branch 2/2 +1');
    expect(chip().title).toBe('Branch 2 of 2, 1 move into this variation');
    await at(() => s().jumpToNode(fork.children[1]!.children[0]!.children[0]!));
    expect(chip().textContent).toBe('Branch 2/2 +2');
    expect(chip().title).toBe('Branch 2 of 2, 2 moves into this variation');

    // The title sits on a wrapper: the chip is not a button, so its .pbtn
    // span takes no pointer events and does not repaint on hover.
    expect(chip().style.display).toBe('inline-flex');
    expect(chip().style.cursor).toBe('default');
    const face = chip().querySelector<HTMLElement>('.pbtn')!;
    expect(face.style.pointerEvents).toBe('none');
    // In a colour the stylesheet defines.
    const depth = within(chip()).getByText('+2');
    expect(depth.style.color).toBe('var(--ui-accent)');
    expect(sheet.value(document.documentElement, '--ui-accent', WIDE)).toBeDefined();
  });

  it('puts the play-on toggle beside the review actions, with a visible pressed state', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])')));
    await enterReview();
    const actions = button('Play best').closest('.playactions') as HTMLElement;
    const playOn = within(actions).getByRole('button', { name: 'Play on' });
    const resting = ['color', 'background', 'font-weight'].map((property) => sheet.value(playOn, property, WIDE));
    expect(playOn.getAttribute('aria-pressed')).toBe('false');

    await click(playOn);
    // aria-pressed alone was true for a screen reader and invisible to
    // everyone else.
    const pressed = within(actions).getByRole('button', { name: 'Play on' });
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(sheet.value(pressed, 'color', WIDE)).toBe('var(--ink)');
    expect(sheet.value(pressed, 'background', WIDE)).toBe('var(--panel-soft)');
    expect(sheet.value(pressed, 'font-weight', WIDE)).toBe('600');
    expect(['color', 'background', 'font-weight'].map((property) => sheet.value(pressed, property, WIDE))).not.toEqual(resting);

    await click(pressed);
    expect(s().isAiPlaying).toBe(false);
  });

  it('tells the Swing chip what it is measuring against, and why not', async () => {
    // Each reason resolveSwingBaseline gives is pinned in territorySwing.test.ts;
    // here, that the chip says it, and names its baseline once it has one.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[ee])')));
    await at(() => s().updateSettings({ analysisShowSwing: true, analysisSwingCompare: 'best' }));
    await enterReview();
    const swing = () => button('Swing').title.replace(/^(Show|Hide) what this move changed — /, '');

    expect(swing()).toBe('there is no move before this one');
    // The engine's pick at the root is C7; E5 was played.
    await analyzeCurrentPosition();
    const played = s().rootNode.children[0]!;
    await at(() => s().jumpToNode(played));
    expect(swing()).toBe('play C7 from the previous move to compare against it');

    await at(() => s().navigateBack());
    await at(() => s().playMove(2, 2));
    await analyzeCurrentPosition();
    await at(() => s().jumpToNode(played));
    expect(swing()).toBe('needs this move analyzed');
    await analyzeCurrentPosition();
    expect(swing()).toBe('vs C7: nothing moved');

    await at(() => s().updateSettings({ analysisSwingCompare: 'previous' }));
    expect(swing()).toBe('vs the move before: nothing moved');
  });

  it('makes Play best play the engine’s pick, not the configured bot’s move', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[ee])')));
    await enterReview();
    const requests: unknown[] = [];
    const previous = idleEngine.analyze;

    // It cannot promise a move the analysis has not produced.
    const playBest = () => button('Play best') as HTMLButtonElement;
    expect(playBest().disabled).toBe(true);
    expect(playBest().title).toBe('Analyze this position first, so there is a best move to play');

    // The candidate ranked first, played at once: no engine search, which is
    // what AI move asks for and where the configured bot would decide.
    await analyzeWith([{ x: 6, y: 2, order: 1, visits: 120 }, { x: 2, y: 6, order: 0, visits: 400 }]);
    const here = s().currentNode;
    const ranked = here.analysis!.moves!.find((move) => move.order === 0)!;
    expect(playBest().title).toMatch(/^Play \S+, the move the engine ranked first$/);
    idleEngine.analyze = async (args) => {
      requests.push(args);
      return new Promise<never>(() => undefined);
    };
    try {
      await at(() => s().toggleAnalysisMode());
      await click(playBest());
      expect(s().currentNode.parent).toBe(here);
      expect(s().currentNode.move).toMatchObject({ x: ranked.x, y: ranked.y, player: here.gameState.currentPlayer });
      expect(requests).toEqual([]);

      // AI move is the other button: it asks the engine.
      await at(() => s().navigateBack());
      await click(button('AI move'));
      await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    } finally {
      idleEngine.analyze = previous;
    }

    // The engine ranks passing like any other move; it must not become a stone.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[ee])')));
    await analyzeWith([{ x: -1, y: -1, order: 0 }, { x: 2, y: 2, order: 1 }]);
    const before = s().currentNode;
    await at(() => s().toggleAnalysisMode());
    await click(playBest());
    expect(s().currentNode.parent).toBe(before);
    expect(s().currentNode.move).toMatchObject({ x: -1, y: -1 });
    const stones = (node: typeof before) => node.gameState.board.flat().filter(Boolean).length;
    expect(stones(s().currentNode)).toBe(stones(before));
  });

  it('offers teach mode on the shell where it could only be configured', async () => {
    // Settings could configure teach mode -- undo prompts, thresholds, dots --
    // with no way to switch it on from this shell.
    expect(s().isTeachMode).toBe(false);
    const teach = () => button('Teach');
    expect(teach().getAttribute('aria-pressed')).toBe('false');

    await click(teach());
    expect(s().isTeachMode).toBe(true);
    expect(teach().getAttribute('aria-pressed')).toBe('true');
    expect(teach().title).toBe('Stop offering to take back costly moves');

    // And from the palette, which both shells share.
    await runPaletteCommand('Turn off teach mode');
    expect(s().isTeachMode).toBe(false);
    await runPaletteCommand('Turn on teach mode');
    expect(s().isTeachMode).toBe(true);
    await click(teach());
    expect(s().isTeachMode).toBe(false);
  });

  it('keeps the language switcher on the wide desktop dashboard header', async () => {
    const switcher = document.querySelector('.wk-dashboard .dashboard-language-switcher')!;
    expect(switcher.closest('header')).not.toBeNull();
    expect(sheet.value(switcher, 'display', WIDE)).toBe('block');
    expect(sheet.value(switcher, 'display', { ...WIDE, width: 1200 })).toBe('none');

    // The dashboard re-renders for every move; the switcher, memoized behind a
    // stable handler, does not.
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg])')));
    const renders = switcherRenders.count;
    for (let i = 0; i < 3; i += 1) await at(() => s().navigateBack());
    await click(sectionToggle('Game info'));
    await click(sectionToggle('Game info'));
    expect(switcherRenders.count).toBe(renders);

    // And it still writes the setting.
    const trigger = within(switcher as HTMLElement).getAllByRole('button')[0]!;
    await click(trigger);
    const choices = within(switcher as HTMLElement).getAllByRole('option');
    const other = choices.find((choice) => choice.getAttribute('aria-selected') !== 'true')!;
    await click(other);
    expect(s().settings.appLocale).not.toBe('en');
    await at(() => s().updateSettings({ appLocale: 'en' }));
  });

  it('moves keyboard focus into dashboard popovers and restores their trigger on Escape', async () => {
    const triggers: [() => HTMLElement, string][] = [
      [() => button('More file actions'), 'File actions'],
      [() => button('Help'), 'Help'],
      [() => document.getElementById('wk-engine-pill')!, 'Engine details'],
      [() => button('Study'), 'Study'],
      [() => document.getElementById('wk-view-menu-btn')!, 'View options'],
    ];

    for (const [trigger, name] of triggers) {
      // Keyboard activation clicks with detail 0.
      await click(trigger(), { detail: 0 });
      const popover = screen.getByRole('dialog', { name });
      expect(popover.getAttribute('aria-modal'), name).toBe('false');
      await waitFor(() => expect(popover.contains(document.activeElement), name).toBe(true));

      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(screen.queryByRole('dialog', { name })).toBeNull();
      await waitFor(() => expect(document.activeElement, name).toBe(trigger()));

      // A pointer click opens it where the pointer is, without moving focus.
      await click(trigger(), { detail: 1 });
      const opened = screen.getByRole('dialog', { name });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
      expect(opened.contains(document.activeElement), name).toBe(false);
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
    }
  });

  it('keeps the compact desktop navigation rail on one row', () => {
    // Measured, the rail needs 865px once these rules stop applying, so they
    // hold up to an 880px column.
    const narrow: StyleQuery = { ...DESKTOP, containers: { boardcol: 865 } };
    const skip = button('Forward 10');
    const navbar = skip.closest('.navbar')!;
    const counter = screen.getByRole('spinbutton', { name: 'Move number' });

    expect(sheet.value(skip, 'display', narrow)).toBe('none');
    expect(sheet.value(navbar.querySelector('.mc-label')!, 'display', narrow)).toBe('none');
    expect(sheet.value(navbar.querySelector('.pass-btn')!, 'padding-left', narrow)).toBe('10px');
    expect(sheet.value(counter, 'width', narrow)).toBe('32px');
    expect(sheet.value(navbar, 'padding-top', narrow)).toBe('8px');
    expect(sheet.value(navbar, 'padding-bottom', narrow)).toBe('12px');
    expect(sheet.value(skip, 'display', { ...DESKTOP, containers: { boardcol: 881 } })).not.toBe('none');
  });

  it('uses a single-line metric rail, and says what the best move rests on only in Pro', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[ee])')));
    await analyzeCurrentPosition();
    const metric = (label: string) =>
      Array.from(document.querySelectorAll<HTMLElement>('.wk-dashboard .cb-metric'))
        .find((element) => element.querySelector('.k')?.textContent === label)!;

    for (const label of ['Black win', 'Score', 'Best move', 'Played']) {
      expect(sheet.value(metric(label), 'display', WIDE), label).toBe('grid');
      expect(sheet.value(metric(label), 'grid-template-columns', WIDE)).toBe('auto max-content minmax(0, 1fr)');
      expect(sheet.value(metric(label), 'align-items', WIDE)).toBe('center');
      expect(sheet.value(metric(label), 'padding-top', WIDE)).toBe('7px');
      expect(sheet.value(metric(label), 'padding-left', WIDE)).toBe('10px');
    }
    // The score needs no second line.
    expect(metric('Score').querySelector('.sub')).toBeNull();
    // The qualifiers drop out on a narrow column rather than wrap.
    const sub = metric('Black win').querySelector('.sub')!;
    expect(sheet.value(sub, 'display', WIDE)).not.toBe('none');
    expect(sheet.value(sub, 'display', { ...DESKTOP, containers: { boardcol: 900 } })).toBe('none');

    // Coach keeps the engine's numbers off the best-move tile.
    await at(() => s().updateSettings({ analysisExperience: 'coach' }));
    let best = metric('Best move').querySelector<HTMLElement>('.sub')!;
    expect(best.textContent).toBe("Engine's pick");
    expect(best.title).toBe('');

    await at(() => s().updateSettings({ analysisExperience: 'pro' }));
    best = metric('Best move').querySelector<HTMLElement>('.sub')!;
    expect(best.textContent).toBe('56% Black win · 400 visits');
    expect(best.title).toBe('56.0% Black win rate · 400 visits');
    await at(() => s().toggleAnalysisMode());
  });

  it('reflects current-line boundaries in the desktop navigation rail', async () => {
    await at(() => s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg])')));
    await click(button('Play'));
    const disabled = (name: string) => (button(name) as HTMLButtonElement).disabled;
    const undo = () => screen.getByRole('button', { name: /^Undo$/ }) as HTMLButtonElement;

    await at(() => s().navigateStart());
    expect(['To start', 'Back 10', 'Back'].map(disabled)).toEqual([true, true, true]);
    expect(['Forward', 'Forward 10', 'To end'].map(disabled)).toEqual([false, false, false]);
    expect(undo().disabled).toBe(true);
    expect(undo().title).toBe('No move to undo');

    await at(() => s().navigateEnd());
    expect(['To start', 'Back 10', 'Back'].map(disabled)).toEqual([false, false, false]);
    expect(['Forward', 'Forward 10', 'To end'].map(disabled)).toEqual([true, true, true]);
    expect(undo().disabled).toBe(false);
    expect(undo().title).toBe('Undo');
  });
});

describe('DesktopDashboard on a compact window', () => {
  beforeAll(async () => {
    await freshTab();
    s().resetGame();
    s().updateSettings({ layoutPreset: 'pro', appLocale: 'en' });
    await renderApp();
  }, 20_000);

  afterAll(() => {
    cleanup();
    setViewport({ width: 1440, height: 900 });
  });

  const resizeTo = async (width: number, height: number) => {
    await act(async () => {
      setViewport({ width, height });
      window.dispatchEvent(new Event('resize'));
    });
    await waitFor(() => expect(document.querySelector('.wk-dashboard')!.getAttribute('data-layout'))
      .toBe(width >= 1200 ? 'wide' : 'compact'));
  };

  it('merges first-run actions into the compact game strip', async () => {
    // Wide: the start card sits on the board.
    const strip = () => document.querySelector<HTMLElement>('.wk-dashboard .gamestrip')!;
    expect(screen.getByRole('region', { name: 'Get started' }).classList.contains('hero-card')).toBe(true);
    expect(strip().classList.contains('start-strip')).toBe(false);

    // Compact: the same actions move into the game strip, once.
    await resizeTo(1100, 800);
    const start = screen.getByRole('region', { name: 'Get started' });
    expect(strip().contains(start)).toBe(true);
    expect(strip().classList.contains('start-strip')).toBe(true);
    expect(document.querySelector('.hero-card')).toBeNull();
    expect(within(start).getAllByRole('button').length).toBeGreaterThan(2);

    expect(sheet.value(strip(), 'flex-wrap', DESKTOP)).toBe('nowrap');
    expect(sheet.value(strip(), 'padding-top', DESKTOP)).toBe('4px');
    expect(sheet.value(strip(), 'padding-left', DESKTOP)).toBe('8px');
    expect(sheet.value(start, 'display', DESKTOP)).toBe('flex');
    expect(sheet.value(start, 'width', DESKTOP)).toBe('100%');

    await resizeTo(1440, 900);
    expect(strip().classList.contains('start-strip')).toBe(false);
  });
});
