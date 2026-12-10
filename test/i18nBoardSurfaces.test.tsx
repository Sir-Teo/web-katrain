// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useRef } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { CandidateMoveTooltip } from '../src/components/CandidateMoveTooltip';
import { CandidatePvTiles } from '../src/components/CandidatePvTiles';
import { EditToolbar } from '../src/components/EditToolbar';
import { PwaInstallBanner } from '../src/components/PwaInstallBanner';
import { formatBoardAnnouncement, formatPositionSummary } from '../src/components/layout/ui-utils';
import { defaultUiState } from '../src/components/layout/types';
import { loadLocaleCatalog, translate } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult, AppLocaleId, CandidateMove, GameNode } from '../src/types';
import { summarizeAnalysisCoverage } from '../src/utils/analysisCoverage';
import { getBestMoveSummary } from '../src/utils/bestMoveSummary';
import { formatRegionOwnership, formatRegionStoneCount } from '../src/utils/boardDrawing';
import { getEngineStatusSummary } from '../src/utils/engineStatusSummary';
import { getFastMctsPanelButtonState, getFastReviewButtonState } from '../src/utils/fastReviewButtonState';
import { formatDuration, summarizeGameAnalysisProgress } from '../src/utils/gameAnalysisProgress';
import { formatMoveTime } from '../src/utils/moveTimes';
import { getNextMoveQuality, getPlayedMoveQuality } from '../src/utils/playedMoveQuality';
import { punishQuizPromptText, punishQuizVerdictText } from '../src/utils/punishQuiz';
import { PWA_INSTALL_REQUEST_EVENT, PWA_OFFLINE_READY_EVENT } from '../src/utils/pwa';
import { parseSgf } from '../src/utils/sgf';
import { encodeSgfToFragment } from '../src/utils/shareLink';
import { getPolicyHeatmapMetricLabel, getTopMoveMetricLabel } from '../src/utils/topMoveMetric';
import { visitPresetDescription, visitPresetLabel } from '../src/utils/visitPresets';
import { createAppErrorReport, type AppErrorReport } from '../src/utils/errorReporting';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

/**
 * The analysis bar, the board's edit toolbar, the candidate card and tiles,
 * the board's own words, the focus bar, the install and crash cards, and the
 * helpers that word their text -- each under a locale chosen the way the app
 * stores it, with what the reader sees, hovers and hears checked for English
 * left behind, and English checked unchanged.
 */
const s = () => useGameStore.getState();
const initialSettings = s().settings;
const setStoredLocale = (appLocale: AppLocaleId) =>
  act(() => useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } })));
const noop = () => undefined;

// zh-TW is left out on purpose: the startup toast test needs a catalog that
// has not arrived yet when the app first renders.
beforeAll(async () => {
  await Promise.all((['zh', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
}, 60_000);

beforeEach(() => {
  act(() => {
    s().resetGame();
    useGameStore.setState({ settings: initialSettings, isAnalysisMode: false });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  act(() => useGameStore.setState({ settings: initialSettings }));
});

/**
 * Names that stay as they are in every language: the app and engine, the
 * backends, file formats, key names, the SGF marker names, AI (written so in
 * all four languages) and a score as SGF writes it (B+3.4).
 */
const KEPT_IN_ENGLISH =
  /(?<![A-Za-z])(?:Web KaTrain|KaTrain|KataGo|WebGPU|WASM|TFJS|CPU|GPU|SGF|PV|LCB|AI|Alt|Esc|Enter|Ctrl|Shift|OK|TR|SQ|CR|MA|A-Z|[BW]\+|kata1-[\w-]+)(?![a-z])/g;

const COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

/**
 * Latin words left in a string once the names above, board points (Q16) and
 * the board's run of column letters are taken out.
 */
const englishIn = (text: string): string[] =>
  text
    .replace(KEPT_IN_ENGLISH, '')
    .replace(/(?<![A-Za-z])[A-HJ-T](?:1\d|[1-9])(?!\d)/g, '')
    .replace(/[A-HJ-T]{2,}/g, (run) => (COLUMN_LETTERS.includes(run) ? '' : run))
    .match(/[A-Za-z]{2,}/g) ?? [];

/** Everything an element shows or names: its text and its descendants' titles and names. */
const wordsOf = (root: Element): string => {
  const parts = [root.textContent ?? ''];
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of ['title', 'aria-label', 'placeholder', 'alt', 'aria-valuetext', 'aria-roledescription', 'data-to-move']) {
      const value = element.getAttribute(attribute);
      if (value) parts.push(value);
    }
  }
  return parts.join('\n');
};

const expectNoEnglish = (root: Element) => expect(englishIn(wordsOf(root))).toEqual([]);

/** True when every word of `tooltip` appears in `name`, in the same order. */
const containsWordsInOrder = (name: string, tooltip: string): boolean => {
  const words = tooltip.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const haystack = name.toLowerCase();
  let from = 0;
  for (const word of words) {
    const at = haystack.indexOf(word, from);
    if (at < 0) return false;
    from = at + word.length;
  }
  return true;
};

const candidate = (x: number, y: number, order: number, extra: Partial<CandidateMove> = {}): CandidateMove => ({
  x,
  y,
  winRate: 0.55,
  winRateLost: 0.01,
  scoreLead: 1.2,
  scoreSelfplay: 1.2,
  scoreStdev: 8,
  visits: 400,
  pointsLost: order,
  relativePointsLost: order,
  order,
  prior: 0.2,
  pv: ['D4', 'Q16', 'C3'],
  ...extra,
});

const analysis = (moves: CandidateMove[], scoreLead = 0): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead: scoreLead,
  rootScoreSelfplay: scoreLead,
  rootScoreStdev: 8,
  rootVisits: 500,
  moves,
  territory: Array.from({ length: 19 }, () => Array.from({ length: 19 }, () => 0)),
  ownershipMode: 'none',
});

describe('the analysis bar', () => {
  const barProps = {
    mode: 'analyze' as const,
    isAnalysisMode: true,
    statusText: '',
    engineDot: 'bg-green-400',
    engineStatus: 'ready' as const,
    engineError: null,
    engineBackend: 'webgpu',
    engineModelLabel: 'kata1-b18',
    requestedBackend: 'webgpu',
    modelUrl: '/models/kata1-b18.bin.gz',
    winRate: 0.62,
    scoreLead: 3.4,
    pointsLost: 1.2,
    analysisControls: defaultUiState().analysisControls.analyze,
    updateControls: noop,
    toggleAnalysisMode: noop,
    isGameAnalysisRunning: false,
    gameAnalysisType: null,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
    startFastGameAnalysis: noop,
    stopGameAnalysis: noop,
    onOpenGameReport: noop,
  };

  /** The bar on a played move with analysis, where the app puts it. */
  const renderBar = (props: Partial<typeof barProps> = {}) => {
    act(() => s().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dd])')));
    act(() => s().navigateEnd());
    const node = s().currentNode;
    node.parent!.analysis = analysis([candidate(3, 3, 0), candidate(15, 15, 1)]);
    node.analysis = analysis([candidate(16, 16, 0), candidate(2, 15, 1)], 1);
    act(() => useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 })));
    return render(
      <div className="analysis-command-bar-slot">
        <AnalysisCommandBar {...barProps} {...props} />
      </div>,
    ) as ReturnType<typeof render>;
  };

  it('reads the engine, the readouts and the chips in Japanese', () => {
    setStoredLocale('ja');
    const { container } = renderBar();
    const bar = container.querySelector('.analysis-command-bar')!;
    const status = bar.querySelector('[data-analysis-engine-status]')!;
    expect(status.getAttribute('aria-label')).toMatch(/^エンジンの状態：/);
    expect(status.textContent).toContain(translate('ja', 'engine.state.ready'));
    expect(bar.querySelector('[aria-label="解析の概要"]')).toBeTruthy();
    expect(bar.textContent).toContain('解析中');
    expectNoEnglish(bar);
  });

  it('knows a ready engine by its state, not its English name, in Korean', () => {
    // The phone header already says the engine is ready, so the bar's own pill
    // steps aside. That was decided by comparing the label with 'Ready', which
    // a translated label never equals.
    setStoredLocale('ko');
    const { container } = renderBar();
    const status = container.querySelector('[data-analysis-engine-status]')!;
    expect(status.className).toContain('analysis-command-bar__status--header-duplicate');
    expect(status.textContent).toContain(translate('ko', 'engine.state.ready'));
  });

  it('names the dismiss button with all the words of its tooltip', () => {
    for (const locale of ['en', 'ja', 'ko'] as const) {
      setStoredLocale(locale);
      const { container, unmount } = renderBar();
      const dismiss = container.querySelector<HTMLButtonElement>('.analysis-command-bar__button--dismiss')!;
      const name = dismiss.getAttribute('aria-label')!;
      const tooltip = dismiss.getAttribute('title')!;
      expect(containsWordsInOrder(name, tooltip)).toBe(true);
      if (locale === 'en') expect(tooltip).toBe('Hide the analysis bar (re-enable it from the View menu)');
      else expect(englishIn(name)).toEqual([]);
      unmount();
    }
  });

  it('words the depth chip and its popover in Korean', () => {
    setStoredLocale('ko');
    act(() => s().updateSettings({ katagoVisits: 5000 }));
    const { container } = renderBar();
    const chip = container.querySelector<HTMLButtonElement>('[data-analysis-live-depth="true"]')!;
    const label = visitPresetLabel(5000, undefined, 'ko');
    expect(chip.getAttribute('title')).toBe(translate('ko', 'analysisBar.depth.title', { count: 5000, label }));
    expect(chip.getAttribute('aria-label')).toBe(translate('ko', 'analysisBar.depth.label', { short: '5k', count: 5000 }));
    act(() => {
      fireEvent.click(chip);
    });
    const popover = container.querySelector('[data-analysis-live-depth-popover="true"]')!;
    expect(popover.textContent).toContain(translate('ko', 'analysisBar.depth.heading'));
    const presets = within(popover as HTMLElement).getAllByRole('radio');
    expect(presets.length).toBeGreaterThanOrEqual(4);
    expect(presets.find((preset) => preset.getAttribute('aria-checked') === 'true')!.getAttribute('aria-label')).toContain(
      visitPresetDescription(5000, 'ko'),
    );
    expectNoEnglish(container.querySelector('.analysis-command-bar')!);
    expectNoEnglish(popover);
  });

  it('keeps the English of the depth chip', () => {
    act(() => s().updateSettings({ katagoVisits: 5000 }));
    const { container } = renderBar();
    const chip = container.querySelector<HTMLButtonElement>('[data-analysis-live-depth="true"]')!;
    expect(chip.getAttribute('title')).toBe('Live analysis depth: 5000 visits (Thorough).');
    expect(chip.getAttribute('aria-label')).toBe('Depth: 5k — 5000 visits');
    expect(chip.textContent).toContain('Depth');
  });
});

describe('the helpers the bar and panels word their text with', () => {
  const coverage = (analyzed: number, total: number) =>
    summarizeAnalysisCoverage(Array.from({ length: total }, (_, index) => ({ analysis: index < analyzed ? ({} as never) : undefined })));

  it('word the Fast review button in Japanese and Chinese, and keep English', () => {
    const ready = { isGameAnalysisRunning: false, gameProgress: null, analysisCoverage: coverage(0, 10) };
    expect(getFastReviewButtonState({ ...ready, locale: 'ja' }).label).toBe(translate('ja', 'tools.fastReview'));
    expect(englishIn(getFastReviewButtonState({ ...ready, locale: 'ja' }).title)).toEqual([]);
    const done = getFastReviewButtonState({ ...ready, analysisCoverage: coverage(10, 10), locale: 'zh' });
    expect(done.state).toBe('complete');
    expect(englishIn(`${done.label} ${done.title} ${done.ariaLabel}`)).toEqual([]);
    const running = getFastReviewButtonState({ ...ready, isGameAnalysisRunning: true, gameProgress: { buttonLabel: '4/10' }, locale: 'zh' });
    expect(running.label).toContain('4/10');
    expect(englishIn(`${running.label} ${running.title} ${running.ariaLabel}`)).toEqual([]);
    expect(getFastReviewButtonState(ready).label).toBe('Fast review');
    expect(getFastReviewButtonState({ ...ready, isGameAnalysisRunning: true, gameProgress: null }).ariaLabel).toBe('Stop game analysis');

    const blocked = getFastMctsPanelButtonState({
      isGameAnalysisRunning: true,
      gameAnalysisType: 'full',
      gameAnalysisDone: 3,
      gameAnalysisTotal: 10,
      analysisCoverage: coverage(3, 10),
      locale: 'ja',
    });
    expect(blocked.state).toBe('blocked');
    expect(blocked.title).toContain(translate('ja', 'report.kind.full'));
    expect(englishIn(`${blocked.label} ${blocked.title} ${blocked.ariaLabel}`)).toEqual([]);
  });

  it('word the review progress and durations in Korean and Japanese', () => {
    const summary = summarizeGameAnalysisProgress({ done: 5, total: 10, startedAtMs: 0, nowMs: 150_000, locale: 'ko' })!;
    expect(summary.captionLabel).toMatch(/^5\/10 · 50% · /);
    expect(englishIn(`${summary.captionLabel} ${summary.title}`)).toEqual([]);
    expect(englishIn(formatDuration(3_900_000, 'ja')!)).toEqual([]);
    expect(formatDuration(3_900_000)).toBe('1h 5m');
    expect(englishIn(formatMoveTime(75, 'ja'))).toEqual([]);
  });

  it('name the metrics and depth presets in Chinese and Korean', () => {
    for (const locale of ['zh', 'ko'] as const) {
      expect(englishIn(getTopMoveMetricLabel('top_move_winrate', 'short', locale))).toEqual([]);
      expect(englishIn(getPolicyHeatmapMetricLabel('policy', 'short', locale))).toEqual([]);
      expect(englishIn(visitPresetDescription(5000, locale))).toEqual([]);
    }
    expect(visitPresetLabel(5000)).toBe('Thorough');
  });

  it('word the move quality and the best move in Japanese and Korean', () => {
    act(() => s().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dd])')));
    act(() => s().navigateEnd());
    const node = s().currentNode;
    node.parent!.analysis = analysis([candidate(3, 3, 0), candidate(15, 15, 1)]);
    node.analysis = analysis([candidate(16, 16, 0)], 1);
    for (const locale of ['ja', 'ko'] as const) {
      const played = getPlayedMoveQuality(node, 2.5, locale)!;
      expect(englishIn(`${played.valueLabel} ${played.detailLabel} ${played.title}`)).toEqual([]);
      const best = getBestMoveSummary(node.analysis, 19, locale)!;
      expect(englishIn(Object.values(best).filter((value) => typeof value === 'string').join(' '))).toEqual([]);
    }
    const next = getNextMoveQuality(node.parent!, {}, 'zh');
    if (next) expect(englishIn(`${next.valueLabel} ${next.detailLabel} ${next.title}`)).toEqual([]);
  });

  it('word the engine summary in Chinese while keeping the English state id', () => {
    const summary = getEngineStatusSummary({ status: 'ready', requestedBackend: 'webgpu', activeBackend: 'webgpu', locale: 'zh' });
    expect(summary.state).toBe('ready');
    expect(summary.stateLabel).toBe('Ready');
    expect(summary.stateText).toBe(translate('zh', 'engine.state.ready'));
  });

  it('say the position to a screen reader in Korean and Chinese', () => {
    const move = { x: 15, y: 3, player: 'black' as const };
    const ko = formatBoardAnnouncement({ move, moveNumber: 1, totalMoves: 2, winRate: 0.6, scoreLead: 2.3, locale: 'ko' });
    expect(ko).toContain('Q16');
    expect(englishIn(ko)).toEqual([]);
    expect(formatBoardAnnouncement({ move: null, moveNumber: 0, totalMoves: 0, locale: 'zh' })).toBe(translate('zh', 'announce.empty'));
    expect(formatBoardAnnouncement({ move, moveNumber: 1, totalMoves: 2, winRate: 0.6, scoreLead: 2.3 })).toBe(
      'Move 1 of 2, Black Q16. Black win 60%, Black +2.5',
    );
    const pass = formatBoardAnnouncement({ move: { x: -1, y: -1, player: 'white' }, moveNumber: 2, totalMoves: 2, locale: 'ja' });
    expect(pass).toContain(translate('ja', 'nav.pass'));
    const summary = formatPositionSummary({ move: null, currentPlayer: 'white', moveNumber: 0, locale: 'ja' });
    expect(englishIn(`${summary.pointLabel} ${summary.title}`)).toEqual([]);
    expect(formatPositionSummary({ move: null, currentPlayer: 'white', moveNumber: 0 }).title).toBe('White to play at root');
  });

  it('word the region readouts and the punish quiz in Japanese and Chinese', () => {
    for (const locale of ['ja', 'zh'] as const) {
      expect(englishIn(formatRegionStoneCount({ black: 3, white: 2, empty: 4, points: 9 }, locale))).toEqual([]);
      expect(englishIn(formatRegionOwnership(null, locale))).toEqual([]);
      expect(englishIn(punishQuizPromptText({ blunderer: 'White', punisher: 'Black', pointsLost: 7 }, locale))).toEqual([]);
      expect(
        englishIn(punishQuizVerdictText({ verdict: 'miss', bestLabel: 'Q16', guessLabel: 'D4', guessPointsLost: 5 }, locale)),
      ).toEqual([]);
    }
    expect(formatRegionStoneCount({ black: 3, white: 2, empty: 4, points: 9 })).toBe('Black 3 · White 2 · 4 empty');
  });
});

describe('the edit toolbar', () => {
  const openOnABranch = () => {
    act(() => {
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc](;W[gg];B[cg])(;W[ee]))'));
      s().jumpToNode(s().rootNode.children[0]!.children[0]!);
      if (!s().isEditMode) s().toggleEditMode();
    });
    return render(<EditToolbar />);
  };

  afterEach(() => {
    act(() => {
      if (s().isEditMode) s().toggleEditMode();
    });
  });

  it('names its launcher and its tools in Korean', () => {
    setStoredLocale('ko');
    const closed = render(<EditToolbar />);
    expect(screen.getByRole('button', { name: /^SGF 편집 도구 열기/ })).toBeTruthy();
    closed.unmount();
    const { container } = openOnABranch();
    expect(screen.getByRole('button', { name: /^편집 모드 끄기/ })).toBeTruthy();
    expectNoEnglish(container);
  });

  it('names its tools in Japanese, keeping the SGF marker names', () => {
    setStoredLocale('ja');
    const { container } = openOnABranch();
    expect(container.textContent).toMatch(/TR|SQ|CR|MA/);
    expectNoEnglish(container);
  });

  it('keeps its English names', () => {
    openOnABranch();
    expect(screen.getByRole('button', { name: /^Close edit mode/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear setup stones on this node' })).toBeTruthy();
  });
});

describe('the candidate tiles and card', () => {
  beforeEach(() => {
    s().currentNode.analysis = analysis([candidate(3, 3, 0), candidate(15, 15, 1), candidate(3, 15, 2)], 1);
  });

  it('names the continuation tiles in Chinese and Japanese', () => {
    for (const locale of ['zh', 'ja'] as const) {
      setStoredLocale(locale);
      const { container, unmount } = render(<CandidatePvTiles pinnedKey="3,3" onPin={noop} />);
      expect(screen.getByLabelText(translate(locale, 'pvTiles.region'))).toBeTruthy();
      expectNoEnglish(container);
      unmount();
    }
    setStoredLocale('en');
    render(<CandidatePvTiles pinnedKey={null} onPin={noop} />);
    expect(screen.getByLabelText('Preview continuations')).toBeTruthy();
  });

  const Card = ({ move }: { move: CandidateMove }) => {
    const boardRef = useRef<HTMLDivElement>(null);
    return (
      <div data-board-tooltip-boundary="true" style={{ position: 'relative' }}>
        <div ref={boardRef} />
        <CandidateMoveTooltip boardRef={boardRef} anchorX={100} anchorY={100} cellSize={30} boardSize={19} move={move} />
      </div>
    );
  };

  it('labels the card beside a candidate in Korean and Japanese', () => {
    stubLayout(600);
    for (const locale of ['ko', 'ja'] as const) {
      setStoredLocale(locale);
      const { unmount } = render(<Card move={candidate(15, 3, 0, { lcb: 0.5, humanPrior: 0.1 })} />);
      const card = document.querySelector('[data-candidate-tooltip]')!;
      expect(card.getAttribute('data-candidate-tooltip')).toBe('Q16');
      expect(card.textContent).toContain(translate(locale, 'candidateTip.score'));
      expectNoEnglish(card);
      unmount();
    }
  });
});

describe('the board', () => {
  beforeEach(() => {
    stubLayout(600);
    recordCanvas();
  });

  it('names itself and its keyboard cursor in Japanese and Korean', () => {
    for (const locale of ['ja', 'ko'] as const) {
      setStoredLocale(locale);
      const { container, unmount } = renderBoard({ uiMode: 'analyze' });
      const board = container.querySelector('[role="application"]')!;
      expect(board.getAttribute('aria-label')).toBe(translate(locale, 'board.label'));
      expect(board.getAttribute('aria-roledescription')).toBe(translate(locale, 'board.label'));
      const status = container.querySelector(`[id="${board.getAttribute('aria-describedby')}"]`)!;
      expect(status.textContent).toBe(translate(locale, 'board.cursorHint'));
      expectNoEnglish(board);
      unmount();
    }
    setStoredLocale('en');
    const { container } = renderBoard({ uiMode: 'analyze' });
    expect(container.querySelector('[role="application"]')!.getAttribute('aria-label')).toBe('Go board');
  });

  /** White's second move gives away seven points; the engine's punish is Q16. */
  const standOnABlunder = (): GameNode => {
    act(() => s().loadGame(parseSgf('(;GM[1]SZ[19];B[dp];W[cc])')));
    act(() => s().navigateEnd());
    const node = s().currentNode;
    node.parent!.analysis = analysis([candidate(15, 3, 0)], 0);
    node.analysis = analysis([candidate(15, 3, 0), candidate(3, 3, 1)], 7);
    act(() => useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 })));
    return node;
  };

  it('offers the punish quiz and grades it in Korean, and follows a change of language', () => {
    setStoredLocale('ko');
    standOnABlunder();
    const board = renderBoard({ uiMode: 'analyze' });
    const chip = board.container.querySelector('[data-punish-quiz]')!;
    expect(chip).toBeTruthy();
    expect(chip.getAttribute('data-punish-quiz')).toBe('offer');
    expect(screen.getByRole('button', { name: translate('ko', 'punish.dismiss') })).toBeTruthy();
    expectNoEnglish(chip);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: translate('ko', 'punish.tryIt') }));
    });
    expect(board.container.querySelector('[data-punish-quiz]')!.textContent).toContain(translate('ko', 'punish.armed'));
    const { clientX, clientY } = board.at(15, 3);
    act(() => {
      fireEvent.pointerDown(board.surface, { clientX, clientY, pointerId: 1, button: 0, pointerType: 'mouse' });
      fireEvent.pointerUp(board.surface, { clientX, clientY, pointerId: 1, button: 0, pointerType: 'mouse' });
      fireEvent.click(board.surface, { clientX, clientY, button: 0 });
    });
    const result = board.container.querySelector('[data-punish-quiz]')!;
    expect(result.getAttribute('data-punish-quiz')).toBe('result');
    expect(result.textContent).toContain(translate('ko', 'punish.best', { best: 'Q16' }));
    setStoredLocale('ja');
    expect(board.container.querySelector('[data-punish-quiz]')!.textContent).toContain(
      translate('ja', 'punish.best', { best: 'Q16' }),
    );
  });

  it('keeps the quiz in English for an English reader', () => {
    standOnABlunder();
    renderBoard({ uiMode: 'analyze' });
    expect(screen.getByRole('button', { name: 'Dismiss quiz' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try it' })).toBeTruthy();
  });
});

describe('the install and update card', () => {
  it('says the app works offline in Chinese and Japanese', () => {
    for (const locale of ['zh', 'ja'] as const) {
      setStoredLocale(locale);
      const { container, unmount } = render(<PwaInstallBanner />);
      act(() => {
        window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT));
      });
      const card = container.querySelector('.pwa-install-banner')!;
      expect(card.textContent).toContain(translate(locale, 'pwa.offlineTitle'));
      expect(card.textContent).toContain(translate(locale, 'start.dismiss'));
      expectNoEnglish(card);
      unmount();
    }
  });

  it('explains installing from the menu in Korean, and in English as before', () => {
    setStoredLocale('ko');
    const first = render(<PwaInstallBanner />);
    act(() => {
      window.dispatchEvent(new Event(PWA_INSTALL_REQUEST_EVENT));
    });
    const card = first.container.querySelector('.pwa-install-banner')!;
    expect(card.textContent).toContain(translate('ko', 'pwa.gotIt'));
    expectNoEnglish(card);
    first.unmount();

    setStoredLocale('en');
    const { container } = render(<PwaInstallBanner />);
    act(() => {
      window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT));
    });
    expect(container.textContent).toContain('Offline ready');
    expect(container.textContent).toContain('Dismiss');
  });
});

describe('the crash screen', () => {
  type BoundaryState = AppErrorBoundary['state'];
  const report = (message: string): AppErrorReport => createAppErrorReport('react-render', new Error(message));
  const renderWith = (state: Partial<BoundaryState>) => {
    const boundary = new AppErrorBoundary({ children: <p>the app</p> });
    boundary.state = { report: null, previousReport: null, fallbackCopyState: 'idle', noticeCopyState: 'idle', ...state };
    return render(boundary.render() as ReactElement);
  };

  it('explains a crash and a stale build in Japanese and Korean', () => {
    for (const locale of ['ja', 'ko'] as const) {
      setStoredLocale(locale);
      const crash = renderWith({ report: report('boom') });
      expect(crash.container.textContent).toContain(translate(locale, 'crash.errorTitle'));
      expectNoEnglish(crash.container.querySelector('section')!.querySelector('h1')!.parentElement!);
      crash.unmount();
      const stale = renderWith({ report: report('Failed to fetch dynamically imported module: /assets/x.js') });
      expect(stale.container.textContent).toContain(translate(locale, 'crash.updatedTitle'));
      stale.unmount();
      const notice = renderWith({ previousReport: report('boom') });
      const card = notice.container.querySelector('[data-app-error-notice="true"]')!;
      expect(card.textContent).toContain(translate(locale, 'crash.recovered'));
      expect(card.textContent).toContain(translate(locale, 'crash.copyDetails'));
      notice.unmount();
    }
  });

  it('falls back to English when the translator itself fails', () => {
    setStoredLocale('ja');
    const settings = s().settings;
    // A store with no settings is what a crash in the store can leave behind.
    act(() => useGameStore.setState({ settings: undefined as never }));
    try {
      const crash = renderWith({ report: report('boom') });
      expect(crash.container.textContent).toContain('Web KaTrain hit an unexpected error');
      expect(crash.container.textContent).toContain('Reload app');
    } finally {
      act(() => useGameStore.setState({ settings }));
    }
  });
});

describe('the app shell', () => {
  type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
  const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

  beforeAll(async () => {
    await preloadLayout();
  }, 60_000);

  afterEach(() => {
    setViewport(1024, 768);
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('runs the focus bar and the board announcer in Korean', async () => {
    setViewport(1280, 800);
    setStoredLocale('ko');
    const { container } = await renderLayout();
    await settle();
    const announcer = container.querySelector('[data-board-announcer="true"]')!;
    expect(announcer.textContent).toBe(translate('ko', 'announce.empty'));
    act(() => {
      fireEvent.keyDown(window, { key: 'F', code: 'KeyF', shiftKey: true });
    });
    await settle();
    const bar = screen.getByRole('toolbar', { name: translate('ko', 'focusBar.label') });
    const exit = within(bar).getByRole('button', { name: translate('ko', 'palette.cmd.exitFocus') });
    expect(exit.getAttribute('title')).toBe(translate('ko', 'shortcut.title', { label: translate('ko', 'palette.cmd.exitFocus'), shortcut: 'Esc' }));
    expectNoEnglish(bar);
  });

  it('labels the to-move pill and the palette button in Japanese on the desktop', async () => {
    setViewport(1280, 800);
    setStoredLocale('ja');
    const { container } = await renderLayout();
    const toMove = await waitFor(() => {
      const element = container.querySelector('.gs-player.to-move');
      if (!element) throw new Error('no game strip yet');
      return element;
    }, { timeout: 15_000 });
    expect(toMove.getAttribute('data-to-move')).toBe(translate('ja', 'bottomBar.match.toMove'));
    const palette = container.querySelector('[data-command-palette-trigger]')!;
    expect(palette.getAttribute('aria-label')).toBe(translate('ja', 'dashboard.commandPalette'));
  });

  it("says a shared game loaded in the reader's language, once that has arrived", async () => {
    // zh-TW has not been loaded by this file: on the first render the app is
    // in English, and the toast used to be too.
    setStoredLocale('zh-TW');
    // Sound would fail in happy-dom and its error would hold the toast slot.
    act(() => {
      s().updateSettings({ soundEnabled: false });
      useGameStore.setState({ notification: null });
    });
    window.history.replaceState(null, '', `${window.location.pathname}#${encodeSgfToFragment('(;GM[1]SZ[9];B[ee])')}`);
    const harness = await renderLayout();
    await settle(10);
    await loadLocaleCatalog('zh-TW');
    await settle(4);
    const messages = harness.toasts().map((toast) => toast.message);
    expect(messages).toContain(translate('zh-TW', 'toast.sharedLoaded'));
    expect(messages).not.toContain('Loaded shared game from link.');
  });
});
