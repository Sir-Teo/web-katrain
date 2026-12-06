import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TopControlBar } from '../src/components/layout/TopControlBar';
import { GameReviewOffer } from '../src/components/GuidedReviewCard';
import { REVIEW_OFFER_MIN_MOVES, useGameStore } from '../src/store/gameStore';
import { getLayoutSurfaces, type LayoutPreset } from '../src/utils/layoutPreset';
import { describeInsertProgress } from '../src/utils/insertMode';
import { parseSgf } from '../src/utils/sgf';

const analyzeMock = vi.fn(() => new Promise(() => undefined));
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(() => new Promise(() => undefined)),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

const noop = () => undefined;

/** A 9x9 game of `moves` moves, none of them analysed. */
const game = (moves: number) => {
  const points = 'abcdefghi';
  const nodes: string[] = [];
  for (let i = 0; i < moves; i++) {
    const x = points[i % 9]!;
    const y = points[Math.floor(i / 9) * 2 % 9]!;
    nodes.push(`;${i % 2 ? 'W' : 'B'}[${x}${y}]`);
  }
  return `(;GM[1]SZ[9]KM[7]${nodes.join('')})`;
};

const usePreset = (layoutPreset: LayoutPreset) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, layoutPreset, loadSgfFastAnalysis: false } }));

beforeEach(() => {
  analyzeMock.mockClear();
  useGameStore.getState().resetGame();
});

describe('Simple: "Review game" is the one way into analysis', () => {
  it('keeps the other ways in for Pro, the default, and takes them out of Simple', () => {
    expect(getLayoutSurfaces('pro').analysisShortcuts).toBe(true);
    expect(getLayoutSurfaces('simple').analysisShortcuts).toBe(false);
    expect(getLayoutSurfaces(undefined).analysisShortcuts).toBe(true);
  });

  const topBar = (layoutPreset: LayoutPreset, viewMenuOpen = false) => renderToStaticMarkup(
    <TopControlBar
      {...({
        settings: { ...useGameStore.getState().settings, layoutPreset },
        updateControls: noop, updateSettings: noop, regionOfInterest: null, setRegionOfInterest: noop,
        isInsertMode: false, insertProgress: describeInsertProgress(0), isEditMode: false, isAnalysisMode: false,
        toggleAnalysisMode: noop, engineDot: 'bg-[var(--ui-success)]', viewMenuOpen, setViewMenuOpen: noop,
        analyzeExtra: noop, startSelectRegionOfInterest: noop, cancelSelectRegionOfInterest: noop,
        isSelectingRegionOfInterest: false, resetCurrentAnalysis: noop, clearAnalysisCache: noop, toggleInsertMode: noop,
        selfplayToEnd: noop, toggleContinuousAnalysis: noop, makeAiMove: noop, rotateBoard: noop, toggleTeachMode: noop,
        isTeachMode: false, isGameAnalysisRunning: false, gameAnalysisType: null, startQuickGameAnalysis: noop,
        startFastGameAnalysis: noop, stopGameAnalysis: noop, setIsGameAnalysisOpen: noop, setIsGameReportOpen: noop,
        onOpenTsumegoFrame: noop, onOpenMenu: noop, onQuickNewGame: noop, onNewGame: noop, onSaveSgf: noop,
        onSaveToLibrary: noop, onLoadSgf: noop, onOpenSidePanel: noop, onCopySgf: noop, onPasteSgf: noop,
        onScanBoard: noop, onSettings: noop, onCommandPalette: noop, onKeyboardHelp: noop, onAbout: noop,
      } as unknown as React.ComponentProps<typeof TopControlBar>)}
      isMobile={true}
    />
  );

  it('drops the phone’s Analyze switch in Simple', () => {
    expect(topBar('pro')).toContain('aria-pressed="false"');
    expect(topBar('pro')).toMatch(/>\s*Analyze\s*</);
    expect(topBar('simple')).not.toMatch(/>\s*Analyze\s*</);
  });

  it('keeps the report in the phone’s Reports, and the passes for Pro', () => {
    const pro = topBar('pro', true);
    const simple = topBar('simple', true);
    expect(pro).toContain('Quick graph');
    expect(pro).toContain('Fast review');
    expect(pro).toContain('Re-analyze');
    expect(simple).not.toContain('Quick graph');
    expect(simple).not.toContain('Fast review');
    expect(simple).not.toContain('Re-analyze');
    expect(simple).toContain('Game report');
  });
});

describe('the board offers "Review game" after an SGF is loaded', () => {
  it('offers it for a whole game, not for a problem or a joseki', () => {
    usePreset('pro');
    useGameStore.getState().loadGame(parseSgf(game(REVIEW_OFFER_MIN_MOVES)));
    expect(useGameStore.getState().reviewOffer).toBe(useGameStore.getState().rootNode.id);
    useGameStore.getState().loadGame(parseSgf(game(REVIEW_OFFER_MIN_MOVES - 1)));
    expect(useGameStore.getState().reviewOffer).toBeNull();
  });

  it('takes it back when the review starts or the student says no, and starts nothing by itself', () => {
    useGameStore.getState().loadGame(parseSgf(game(30)));
    expect(useGameStore.getState().reviewOffer).not.toBeNull();
    expect(useGameStore.getState().isGameAnalysisRunning).toBe(false);
    expect(analyzeMock).not.toHaveBeenCalled();
    useGameStore.getState().dismissReviewOffer();
    expect(useGameStore.getState().reviewOffer).toBeNull();

    useGameStore.getState().loadGame(parseSgf(game(30)));
    useGameStore.getState().startGuidedReview();
    expect(useGameStore.getState().reviewOffer).toBeNull();
    expect(useGameStore.getState().gameAnalysisType).toBe('review');
    useGameStore.getState().stopGameAnalysis();
    useGameStore.getState().stopGuidedReview();
  });

  it('is a strip with the one action and a way to say no', () => {
    const html = renderToStaticMarkup(<GameReviewOffer onReview={noop} onDismiss={noop} />);
    expect(html).toContain('data-review-offer="true"');
    expect(html).toContain('Review this game?');
    expect(html).toContain('data-review-offer-start="true"');
    expect(html).toContain('>Review game<');
    expect(html).toContain('>Not now<');
  });
});
