// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileHome } from '../src/components/MobileHome';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { TenukiRow } from '../src/components/TenukiRow';
import { BottomControlBar } from '../src/components/layout/BottomControlBar';
import { LanguageSwitcher } from '../src/components/layout/LanguageSwitcher';
import { MobileTabBar } from '../src/components/layout/MobileTabBar';
import { en } from '../src/i18n/messages/en';
import { useGameStore } from '../src/store/gameStore';
import { defaultSettings, saveStoredSettings } from '../src/store/settingsPersistence';
import { detectBrowserLocale } from '../src/utils/locales';
import { answerWith, idleEngine, settledAnalysis } from './helpers/idleEngine';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';
import { analyzeCurrentPosition, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
const noop = () => undefined;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Dialog focus return -- the opener is read as the dialog first renders,
// before an autofocused Cancel inside it takes focus -- is checked by
// confirmDialogFocus.test.tsx: closing Resign or Unsaved changes hands focus
// back to the button that opened them.

describe('names and ARIA that assistive tech actually reads', () => {
  it('keeps slider attributes off the empty graph region', () => {
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
    const { container } = render(<ScoreWinrateGraph showScore showWinrate />);
    const graph = container.querySelector<HTMLElement>('[data-analysis-score-winrate-graph]')!;

    expect(graph.getAttribute('role')).toBe('region');
    for (const attribute of ['aria-valuetext', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax']) {
      expect(graph.hasAttribute(attribute), attribute).toBe(false);
    }
    // Its state is the empty-state text it is described by.
    expect(document.getElementById(graph.getAttribute('aria-describedby')!)?.textContent).toBeTruthy();
  });

  it('gives the phone save status real text instead of a label on a span', () => {
    const { container } = render(
      <BottomControlBar
        passTurn={noop} navigateBack={noop} navigateForward={noop} navigateToMove={noop} navigateStart={noop}
        navigateEnd={noop} findMistake={noop} rotateBoard={noop} currentPlayer="black" currentMoveNumber={1}
        totalMovesInCurrentLine={12} boardSize={19} handicap={0} isInsertMode={false} passPolicyColor={null}
        passPv={null} jumpBack={noop} jumpForward={noop} isMobile unsavedChanges
        autoSaveStatus={{ state: 'saved', savedAt: Date.UTC(2026, 0, 1, 12, 30) }}
      />,
    );
    const status = container.querySelector<HTMLElement>('[data-mobile-save-status]')!;

    // aria-label on a plain span is not read; text is.
    expect(status.hasAttribute('aria-label')).toBe(false);
    const spoken = status.querySelector('.sr-only')!;
    expect(spoken.textContent).toBe(status.getAttribute('title'));
    expect(spoken.textContent).toContain('Recovery copy saved at');
    expect(status.querySelector('.mobile-bottom-save-status-label')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('heads the More Controls sheet', () => {
    render(
      <BottomControlBar
        passTurn={noop} navigateBack={noop} navigateForward={noop} navigateToMove={noop} navigateStart={noop}
        navigateEnd={noop} findMistake={noop} rotateBoard={noop} currentPlayer="black" currentMoveNumber={1}
        totalMovesInCurrentLine={12} boardSize={19} handicap={0} isInsertMode={false} passPolicyColor={null}
        passPv={null} jumpBack={noop} jumpForward={noop} isMobile
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More controls' }));

    const dialog = screen.getByRole('dialog', { name: 'More Controls' });
    expect(within(dialog).getByRole('heading', { level: 2, name: 'More Controls' })).toBeTruthy();
  });

  it('names buttons starting with what they show (WCAG 2.5.3)', () => {
    render(<LanguageSwitcher appLocale="en" onLocaleChange={noop} />);
    const trigger = screen.getByRole('button', { name: /language/i });
    const shown = trigger.textContent!.trim();

    // The name is a translated message; the code it starts with is the one
    // the chip shows, and every catalog keeps {code} first (i18nCatalogs.test).
    expect(shown).toMatch(/^[A-Z]{2}/);
    expect(trigger.getAttribute('aria-label')!.startsWith(shown)).toBe(true);
    expect(en['language.triggerLabel'].startsWith('{code}')).toBe(true);
    // Nothing the chip sets is written into a saved game, so it does not say "SGF".
    expect(trigger.getAttribute('aria-label')).not.toContain('SGF');
    cleanup();

    // The tenuki button is named by what it says; the explanation describes it.
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
    render(<TenukiRow />);
    const tenuki = document.querySelector<HTMLButtonElement>('button[aria-describedby]')!;
    expect(tenuki.hasAttribute('aria-label')).toBe(false);
    expect(screen.getByRole('button', { name: tenuki.textContent!.trim() })).toBe(tenuki);
    expect(document.getElementById(tenuki.getAttribute('aria-describedby')!)).not.toBeNull();
  });
});

describe('desktop dashboard', () => {
  beforeEach(freshTab);

  it('names the panel toggles for the panel and reports open/closed with aria-expanded', async () => {
    await renderApp();

    // A panel can carry a button of the same name; the toggle is the one
    // that says whether its panel is open.
    const toggleFor = (name: string) =>
      screen.getAllByRole('button', { name }).find((button) => button.hasAttribute('aria-expanded'))!;
    for (const name of ['Library', 'Game info', 'Analysis', 'Metrics']) {
      // Metrics has a toggle only once there are metrics to show.
      if (name === 'Metrics') await analyzeCurrentPosition();
      const toggle = toggleFor(name);
      const before = toggle.getAttribute('aria-expanded');
      expect(before === 'true' || before === 'false', name).toBe(true);
      expect(toggle.hasAttribute('aria-pressed'), name).toBe(false);

      await act(async () => {
        fireEvent.click(toggle);
      });
      const after = toggleFor(name).getAttribute('aria-expanded');
      expect(after, name).toBe(before === 'true' ? 'false' : 'true');
    }
  }, 20_000);

  it('shows review progress as a progressbar with a coarse polite announcement', async () => {
    // A new game with no search running, as a fresh tab would have.
    if (s().isAnalysisMode) s().toggleAnalysisMode();
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
    await renderApp();
    await act(async () => {
      s().playMove(3, 3);
      s().playMove(15, 15);
      s().playMove(15, 3);
    });
    // Mounted whether or not a review runs, so it is in place before its
    // text changes.
    const status = () => document.querySelector<HTMLElement>('.wk-dashboard [role="status"][aria-live="polite"]')!;
    expect(status().textContent).toBe('');

    // An engine that answers when the test says so.
    const waiting: (() => void)[] = [];
    const settleAll = () => answerWith(19)();
    idleEngine.analyze = () => new Promise((resolve) => waiting.push(() => resolve(settledAnalysis(19))));
    try {
      await act(async () => {
        s().startFastGameAnalysis();
      });
      const progress = screen.getByRole('progressbar', { name: 'Game review' });
      expect(progress.getAttribute('aria-valuetext')).toMatch(/^0 of \d+ positions$/);
      expect(status().textContent).toBe('Reviewing the game: 0% done');

      // Once every position is answered, it says so once.
      await waitFor(async () => {
        await act(async () => {
          while (waiting.length) waiting.shift()!();
        });
        expect(status().textContent).toBe('Game review finished');
      }, { timeout: 5000 });
    } finally {
      settleAll();
    }
    expect(screen.queryByRole('progressbar', { name: 'Game review' })).toBeNull();
  }, 20_000);
});

describe('the board for assistive tech', () => {
  it('is an application that announces the keyboard cursor point', () => {
    // Its cursor moved on screen only; nothing said which point it was on.
    stubLayout();
    recordCanvas();
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
    const board = renderBoard();
    const surface = screen.getByRole('application');
    expect(surface).toBe(board.surface);
    expect(surface.getAttribute('aria-roledescription')).toBe('Go board');
    const announced = () => document.getElementById(surface.getAttribute('aria-describedby')!)!.textContent;

    act(() => surface.focus());
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    const empty = announced()!;
    expect(empty).toMatch(/^[A-HJ]\d, empty$/);

    // Enter plays there, and the same point now reads as a stone.
    fireEvent.keyDown(surface, { key: 'Enter' });
    expect(announced()).toBe(empty.replace('empty', 'black stone'));
  });
});

describe('mobile landmarks', () => {
  it('keeps the tab bar a navigation landmark with the tablist inside it', () => {
    render(<MobileTabBar activeTab="board" onTabChange={noop} />);
    const nav = screen.getByRole('navigation');

    expect(nav.getAttribute('role')).not.toBe('tablist');
    expect(within(nav).getByRole('tablist')).toBeTruthy();
  });

  it('does not add a second <main> in the phone home dialog', () => {
    render(
      <MobileHome
        open blackName="Black" whiteName="White" boardSize={19} moveCount={0} totalMoveCount={0} engineMeta=""
        recentItems={[]} onClose={noop} onQuickNewGame={noop} onNewGame={noop} onOpenSgf={noop} onScanBoard={noop}
        onSaveToLibrary={noop} onCopySgf={noop} onPasteSgf={noop} onOpenLibrary={noop} onOpenReport={noop}
        onOpenSettings={noop} onOpenRecent={noop}
      />,
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.querySelector('main')).toBeNull();
    expect(screen.queryByRole('main')).toBeNull();
  });
});

describe('document language default', () => {
  const freshStoreWith = async (languages: string[]) => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
    vi.resetModules();
    const { useGameStore: fresh } = await import('../src/store/gameStore');
    return fresh.getState().settings.appLocale;
  };

  it('guesses only a language the app is written in, and never over a stored choice', async () => {
    // A French browser once marked the English UI lang="fr". The first visit
    // now follows the browser only into a translated language, and a stored
    // setting is spread over the guess.
    expect(detectBrowserLocale(['fr-FR', 'de'])).toBe('en');
    expect(detectBrowserLocale(['ja-JP'])).toBe('ja');

    localStorage.clear();
    expect(await freshStoreWith(['ja-JP'])).toBe('ja');
    expect(await freshStoreWith(['fr-FR'])).toBe('en');

    saveStoredSettings({ ...defaultSettings, appLocale: 'en' });
    expect(await freshStoreWith(['ja-JP'])).toBe('en');
    localStorage.clear();
  });
});
