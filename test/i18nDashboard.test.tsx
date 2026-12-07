import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DesktopDashboard } from '../src/components/dashboard/DesktopDashboard';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { selectSwingSummary } from '../src/store/derivedSelectors';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { summarizeSwing } from '../src/utils/territorySwing';

/**
 * The desktop board column under a locale, rendered the way the app renders
 * it: the locale comes from the store and every string goes through `useT`.
 */
const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  setStoredLocale('en');
});

type DashboardProps = ComponentProps<typeof DesktopDashboard>;

/** An empty game on a 19x19 board; every callback is a no-op. */
const dashboardProps = (): DashboardProps => {
  const data: Partial<DashboardProps> = {
    board: null,
    blackName: 'Black',
    whiteName: 'White',
    blackRank: '',
    whiteRank: '',
    capturedBlack: 0,
    capturedWhite: 0,
    komi: 6.5,
    boardSize: 19,
    handicap: 0,
    rules: 'japanese',
    result: null,
    currentPlayer: 'black',
    moveCount: 0,
    totalMoves: 0,
    loadedFileName: null,
    dirty: false,
    drillHidesAnswer: false,
    hoveredCandidateKey: null,
    branchInfo: { hasBranches: false, currentIndex: 0, totalBranches: 1, depthFromBranchRoot: 0, isAtFork: false },
    showAnalysis: true,
    engineState: 'ready',
    enginePillLabel: '',
    engineMetaTitle: '',
    engineBackend: '',
    engineModelLabel: '',
    analysisCacheSize: 0,
    mode: 'analyze',
    isContinuousAnalysis: false,
    settings: useGameStore.getState().settings,
    isInsertMode: false,
    insertProgress: { label: '', warn: false, title: '' },
    isSelectingRegionOfInterest: false,
    libraryOpen: false,
    sidebarOpen: true,
    isGameAnalysisRunning: false,
    gameAnalysisType: null,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
    canNavigateBack: false,
    canNavigateForward: false,
    canFindPreviousMistake: false,
    canFindNextMistake: false,
    engineOpponent: null,
    isTeachMode: false,
  };
  return new Proxy(data, {
    get: (target, key) => (typeof key === 'string' && key in target ? target[key as keyof DashboardProps] : () => undefined),
    has: () => true,
  }) as DashboardProps;
};

const renderDashboard = (locale: AppLocaleId) => {
  setStoredLocale(locale);
  return renderToStaticMarkup(<DesktopDashboard {...dashboardProps()} />);
};

describe('desktop board column', () => {
  it('renders the start strip, navigation bar and analysis toolbar in Japanese', () => {
    const html = renderDashboard('ja');

    // Start strip, game strip and panel handles.
    expect(html).toContain('ここから始める');
    expect(html).toContain('写真から盤面');
    expect(html).toContain('対局情報を隠す');
    // Navigation bar.
    expect(html).toContain('title="パス（P）"');
    expect(html).toContain('前の悪手');
    expect(html).toContain('10 手戻る');
    expect(html).toContain('盤を回転');
    expect(html).toContain('指導モード');
    // Analysis toolbar and overlay chips.
    expect(html).toContain('簡易グラフの解析を実行');
    expect(html).toContain('対局レポートを開く');
    expect(html).toContain('着手の質の凡例を表示');
    expect(html).toContain('地合いの表示を隠す');

    for (const english of ['Start here', 'Rotate board', 'Previous mistake', 'Back 10', 'Open game report']) {
      expect(html).not.toContain(english);
    }
  });

  it('renders the same controls in Simplified Chinese and Korean', () => {
    const zh = renderDashboard('zh');
    expect(zh).toContain('旋转棋盘');
    expect(zh).toContain('上一个失误');

    const ko = renderDashboard('ko');
    expect(ko).toContain('바둑판 회전');
    expect(ko).toContain('이전 실착');
  });

  it('says why the Swing chip has nothing to show in the reader’s language', () => {
    const html = renderDashboard('ja');
    expect(html).toContain('この手で変わったことを表示 — この手より前の手がありません');
    expect(html).not.toContain('there is no move before this one');
  });
});

describe('Swing chip tooltip', () => {
  type SwingNode = Parameters<typeof summarizeSwing>[0];
  const grid = (marks: Array<[number, number]> = []) => {
    const rows = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => 0));
    for (const [y, x] of marks) rows[y]![x] = 1;
    return rows;
  };
  const label = (x: number, y: number) => `${x}-${y}`;

  it('matches the store’s English summary word for word', () => {
    setStoredLocale('en');
    const state = useGameStore.getState();
    expect(summarizeSwing(state.currentNode, state.settings.analysisSwingCompare, label, 'en')).toBe(
      selectSwingSummary(state, 9)
    );
  });

  it('counts intersections in each language', () => {
    const parent = { analysis: { territory: grid() } } as SwingNode & object;
    const node = { move: { x: 2, y: 2 }, parent, analysis: { territory: grid([[2, 2], [2, 3]]) } };

    expect(summarizeSwing(node, 'previous', label, 'en')).toBe('vs the move before: 2 intersections toward Black');
    expect(summarizeSwing(node, 'previous', label, 'ja')).toBe('直前の手と比べて：2 交点が黒へ');
    expect(summarizeSwing(node, 'previous', label, 'zh')).toBe('与上一手相比：2 个交叉点转向黑方');
    expect(summarizeSwing({ ...node, analysis: null }, 'previous', label, 'ko')).toBe('이 수를 분석해야 합니다');
  });

  it('names the engine’s move it would compare against', () => {
    const parent = { analysis: { territory: grid(), moves: [{ x: 3, y: 3, order: 0 }] }, children: [] };
    const node = { move: { x: 2, y: 2 }, parent, analysis: { territory: grid() } };
    parent.children = [node] as never;

    expect(summarizeSwing(node, 'best', label, 'en')).toBe('play 3-3 from the previous move to compare against it');
    expect(summarizeSwing(node, 'best', label, 'zh-TW')).toBe('從上一手起擺出 3-3，才能與它比較');
  });
});
