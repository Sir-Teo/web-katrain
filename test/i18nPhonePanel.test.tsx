// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RightPanel } from '../src/components/layout/RightPanel';
import { defaultUiState, type UiMode, type UiState } from '../src/components/layout/types';
import type { MobileTab } from '../src/components/layout/mobileTabs';
import { EngineStatusBadge, PanelHeaderButton } from '../src/components/layout/ui';
import { en } from '../src/i18n/messages/en';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId, GameNode } from '../src/types';
import { summarizeAnalysisCoverage } from '../src/utils/analysisCoverage';
import { parseSgf } from '../src/utils/sgf';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

/**
 * The phone and tablet analysis panel under a locale: RightPanel with the
 * analysis panel inside it, rendered against the store with the language
 * chosen the way the app stores it.
 */

type Panels = UiState['panels'][UiMode];
const s = () => useGameStore.getState();
const initialSettings = s().settings;
const noop = () => undefined;

const setStoredLocale = (appLocale: AppLocaleId) =>
  act(() => useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale, analysisExperience: 'pro' } })));

function Panel({
  isMobile = false,
  tab,
  panels,
  engineError = null,
  running = null,
}: {
  isMobile?: boolean;
  tab?: MobileTab;
  panels?: Partial<Panels>;
  engineError?: string | null;
  running?: string | null;
}) {
  const currentNode = useGameStore((state) => state.currentNode);
  const rootNode = useGameStore((state) => state.rootNode);
  const isInsertMode = useGameStore((state) => state.isInsertMode);
  const [mode, setMode] = useState<UiMode>('analyze');
  const [modePanels, setModePanels] = useState<Panels>(() => ({ ...defaultUiState().panels.analyze, ...panels }));
  return (
    <RightPanel
      open
      onClose={noop}
      isMobile={isMobile}
      activeMobileTab={tab}
      mode={mode}
      setMode={setMode}
      modePanels={modePanels}
      analysisControls={defaultUiState().analysisControls.analyze}
      updatePanels={(partial) =>
        setModePanels((current) => ({ ...current, ...(typeof partial === 'function' ? partial(current) : partial) }))
      }
      updateControls={noop}
      rootNode={rootNode}
      isGameAnalysisRunning={running !== null}
      gameAnalysisType={running}
      gameAnalysisDone={running ? 3 : 0}
      gameAnalysisTotal={running ? 12 : 0}
      startQuickGameAnalysis={noop}
      startFastGameAnalysis={noop}
      stopGameAnalysis={noop}
      clearAnalysisCache={noop}
      analysisCacheSize={3}
      onOpenGameAnalysis={noop}
      onOpenGameReport={noop}
      onReviewGame={noop}
      currentPlayer={s().currentPlayer}
      navigateStart={noop}
      navigateEnd={noop}
      switchBranch={noop}
      switchToBranchIndex={noop}
      undoToBranchPoint={noop}
      undoToMainBranch={noop}
      makeCurrentNodeMainBranch={noop}
      isInsertMode={isInsertMode}
      toast={noop}
      hoveredCandidateKey={null}
      onHoverCandidate={noop}
      engineDot=""
      engineMeta="WebGPU"
      engineMetaTitle={undefined}
      engineStatus="ready"
      engineError={engineError}
      engineBackend="webgpu"
      engineModelLabel="b18c384"
      requestedBackend="wasm"
      modelUrl="https://example.com/b18c384.bin.gz"
      statusText=""
      lockAiDetails={false}
      currentNode={currentNode}
      onFindNotes={noop}
      onToggleShapeCoach={noop}
    />
  );
}

const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/**
 * The shared reviewed game, every node analysed, with a note on the first
 * move and a one-move variation beside the fifth, standing on the seventh
 * move: two moves into the first of the two branches.
 */
const openReviewedGame = (): GameNode => {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes.map(
    (node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`
  );
  const sgf = `(;GM[1]SZ[19]${moves[0]}C[Corner first]${moves.slice(1, 4).join('')}(${moves.slice(4).join('')})(;W[aa]))`;
  act(() => s().loadGame(parseSgf(sgf)));
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    if (line[index + 1]) line[index + 1]!.analysis = node.analysis;
  });
  act(() => {
    s().jumpToNode(line[7]!);
    useGameStore.setState({ isAnalysisMode: true });
  });
  return line[7]!;
};

/**
 * What the panel shows that is worded elsewhere: the fast review button, the
 * played and best move readouts and the position summary take their words
 * from shared utils (fastReviewButtonState, playedMoveQuality,
 * bestMoveSummary, layout/ui-utils) that the command bar's translation
 * words; the shape coach's teaching text is English on purpose.
 */
const WORDED_ELSEWHERE = [
  '[data-analysis-panel-fast-review-state]',
  '[data-review-more-actions] > div > button:first-child',
  '[data-analysis-move-quality]',
  '[data-analysis-panel-best-move]',
  '[data-panel-position-summary]',
  '[lang="en"]',
].join(', ');

/** Every word of text, title, accessible name and placeholder under `root`, but what is worded elsewhere. */
const shownStrings = (root: ParentNode = document.body): string[] => {
  const out: string[] = [];
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(WORDED_ELSEWHERE)) continue;
    const text = (node.textContent ?? '').trim();
    if (text) out.push(text);
  }
  for (const element of root.querySelectorAll('*')) {
    if (element.closest(WORDED_ELSEWHERE)) continue;
    for (const attribute of ['title', 'aria-label', 'placeholder', 'alt']) {
      const value = element.getAttribute(attribute);
      if (value) out.push(value);
    }
  }
  return out;
};

/** This panel's own English: its catalog block, and what it would print untranslated. */
const PANEL_ENGLISH = Object.entries(en)
  .filter(([key]) => key.startsWith('phonePanel.'))
  .map(([, text]) => text)
  .filter((text) => !text.includes('{'));

/** English left in the parts of the panel this surface words entirely itself. */
const englishIn = (selector: string): string[] =>
  [...document.querySelectorAll(selector)]
    .flatMap((element) => shownStrings(element))
    // Key names (Home, End, PgUp, Shift+B) and the backend names stay as written.
    .map((text) => text.replace(/\b(Home|End|PgUp|PgDn|Shift|WebGPU|WASM|CPU)\b/g, ''))
    .filter((text) => /[A-Za-z]{2,}/.test(text));

const OWNED_PARTS = [
  '.mobile-panel-header',
  '.panel-section-header',
  '.panel-toolbar',
  '[data-analysis-overlay-controls]',
  '#analysis-quality-legend',
  '[data-analysis-live-visit-presets]',
  '[data-analysis-coverage]',
].join(', ');

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

beforeEach(() => {
  localStorage.clear();
  act(() => {
    s().resetGame();
    useGameStore.setState({ settings: initialSettings, isAnalysisMode: false, isInsertMode: false });
  });
});

afterEach(() => {
  cleanup();
  act(() => useGameStore.setState({ settings: initialSettings, isInsertMode: false }));
});

describe('the phone Review tab in Japanese', () => {
  it('titles its sections, header and back button, and names its region', () => {
    setStoredLocale('ja');
    openReviewedGame();
    render(<Panel isMobile tab="info" panels={{ candidatesOpen: true, notesOpen: true, analysisOpen: true }} />);

    const titles = [...document.querySelectorAll('.panel-section-title')].map((title) => title.textContent?.trim());
    expect(titles).toEqual(['解析', '候補手', 'コメント', '対局情報']);
    expect(document.querySelector('.mobile-panel-title')?.textContent).toBe('検討');
    const back = document.querySelector<HTMLElement>('.mobile-panel-back')!;
    expect(back.getAttribute('title')).toBe('碁盤に戻る');
    expect(back.textContent).toBe('碁盤');
    expect(screen.getByRole('region', { name: '対局の検討' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'この対局のコメントを検索' })).toBeTruthy();
  });

  it('reads out the analysis panel and its overlay chips', () => {
    setStoredLocale('ja');
    openReviewedGame();
    render(<Panel isMobile tab="info" panels={{ analysisOpen: true }} />);

    const panel = document.querySelector<HTMLElement>('.analysis-panel-compact')!;
    for (const label of ['手数', '黒勝率', '目差', '解析済み', '解析の深さ']) {
      expect(within(panel).getAllByText(label).length).toBeGreaterThan(0);
    }
    // The chips are named by the words on them.
    for (const chip of ['次の手', '評価ドット', '候補手', '着手確率', '地合い']) {
      expect(within(panel).getByRole('button', { name: chip })).toBeTruthy();
    }
    expect(within(panel).getByRole('button', { name: '次の手' }).getAttribute('title')).toBe('次の手のマークを隠す');
    expect(within(panel).getByRole('button', { name: 'キャッシュ済みの解析 3 件を消去' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'エンジンの詳細を表示' })).toBeTruthy();
    expect(panel.querySelector('[data-engine-status-badge]')?.getAttribute('aria-label')).toBe('エンジンの状態：WebGPU');
    expect(panel.querySelector('[data-analysis-coverage]')?.getAttribute('aria-label')).toMatch(/^完了：解析済みの局面 \d+\/\d+$/);
  });

  it('opens the legend and the engine details in Japanese', () => {
    setStoredLocale('ja');
    openReviewedGame();
    render(<Panel isMobile tab="info" panels={{ analysisOpen: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '解析の凡例を表示' }));
    const legend = document.querySelector<HTMLElement>('#analysis-quality-legend')!;
    for (const label of ['着手の質', '損した目数', '大悪手', '小さな損', '最善手', '重ね表示', '盤上の色', '着手確率', '地の帰属']) {
      expect(within(legend).getByText(label)).toBeTruthy();
    }
    expect(within(legend).getByText('0-0.5 目')).toBeTruthy();
    expect(screen.getByRole('button', { name: '解析の凡例を隠す' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'エンジンの詳細を表示' }));
    const details = document.querySelector<HTMLElement>('[data-analysis-engine-details]')!;
    expect(within(details).getByText('モデル')).toBeTruthy();
    expect(within(details).getByText('入手元')).toBeTruthy();
    expect(within(details).getByText('リモート')).toBeTruthy();
    // Asked for the CPU and running on WebGPU: the fallback says so.
    expect(document.body.textContent).toContain('CPU (WASM) を要求、WebGPU で実行中。');
  });

  it('leaves none of its own English on screen', () => {
    setStoredLocale('ja');
    openReviewedGame();
    render(
      <Panel
        isMobile
        tab="info"
        engineError="KataGo failed to start"
        running="quick"
        panels={{ candidatesOpen: true, notesOpen: true, analysisOpen: true, infoOpen: true }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '解析の凡例を表示' }));
    fireEvent.click(screen.getByRole('button', { name: 'エンジンの詳細を表示' }));
    fireEvent.click(screen.getByTitle('メモ一覧'));

    const shown = shownStrings();
    expect(PANEL_ENGLISH.filter((text) => shown.some((value) => value.includes(text)))).toEqual([]);
    expect(englishIn(OWNED_PARTS)).toEqual([]);
    expect(screen.getByText('エラー')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'エンジンのエラー詳細をコピー' })).toBeTruthy();
    expect(screen.getByText('3/12 解析済み')).toBeTruthy();
  });
});

describe('the phone Tree tab in Korean', () => {
  it('names the view switch, the ends of the line and the branch controls', () => {
    setStoredLocale('ko');
    openReviewedGame();
    render(<Panel isMobile tab="tree" />);

    const header = document.querySelector<HTMLElement>('.mobile-panel-header')!;
    expect(header.querySelector('.mobile-panel-title')?.textContent).toBe('수순 트리');
    const views = within(header).getByRole('group', { name: '수순 트리 보기' });
    expect(within(views).getByRole('button', { name: '트리 보기' })).toBeTruthy();
    expect(within(views).getByRole('button', { name: '목록 보기' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(header).getByRole('button', { name: /^처음으로 \(.+\)$/ })).toBeTruthy();
    expect(within(header).getByRole('button', { name: /^끝으로 \(.+\)$/ })).toBeTruthy();
    expect(screen.getByRole('region', { name: '수순 트리' })).toBeTruthy();

    const toolbar = document.querySelector<HTMLElement>('.panel-toolbar')!;
    expect(within(toolbar).getByTitle(/^이전 분기 \(.+\)$/)).toBeTruthy();
    expect(within(toolbar).getByTitle(/^다음 분기 \(.+\)$/)).toBeTruthy();
    expect(within(toolbar).getByTitle(/^분기점으로 돌아가기 \(.+\)$/)).toBeTruthy();
    expect(within(toolbar).getByTitle(/^주 분기로 돌아가기 \(.+\)$/)).toBeTruthy();
    const chip = within(toolbar).getByRole('button', { name: /^분기 1\/2 \+2$/ });
    expect(chip.getAttribute('title')).toBe('분기 번호 지정, 변화에 들어와 2수째');
    fireEvent.click(chip);
    expect(within(toolbar).getByRole('spinbutton', { name: '분기 번호' })).toBeTruthy();
    expect(englishIn(OWNED_PARTS)).toEqual([]);
  });

  it('marks the moves in the list in Korean', () => {
    setStoredLocale('ko');
    openReviewedGame();
    render(<Panel isMobile tab="tree" />);

    const rows = [...document.querySelectorAll<HTMLButtonElement>('.move-tree-list-split > button')];
    expect(rows[0]!.textContent).toBe('처음 국면');
    expect(rows[1]!.textContent).toMatch(/^1흑[A-T]\d+.*메모$/);
    expect(rows[2]!.textContent).toMatch(/^2백/);
    expect(rows[1]!.getAttribute('title')).toBe('이 수로 이동');
    const marks = [...document.querySelectorAll('.move-list-quality-dot .sr-only')].map((mark) => mark.textContent);
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((mark) => /^[가-힣 ]+$/.test(mark ?? ''))).toBe(true);
    const shown = shownStrings();
    expect(PANEL_ENGLISH.filter((text) => shown.some((value) => value.includes(text)))).toEqual([]);
  });

  it('writes a pass in the move list in Korean, and as before in English', () => {
    const passRow = () => document.querySelectorAll<HTMLButtonElement>('.move-tree-list-split > button')[2]!.textContent;
    act(() => s().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[ee];W[])')));
    setStoredLocale('ko');
    render(<Panel isMobile tab="tree" />);
    expect(passRow()).toBe('2백패스');
    cleanup();

    setStoredLocale('en');
    render(<Panel isMobile tab="tree" />);
    expect(passRow()).toBe('2WPass');
  });

  it('asks to finish inserting, and shows the empty tree, in Korean', () => {
    setStoredLocale('ko');
    render(<Panel isMobile tab="tree" />);
    expect(screen.getByText('아직 수가 없습니다')).toBeTruthy();
    expect(screen.getByRole('button', { name: '첫 수 두기' })).toBeTruthy();
    cleanup();

    openReviewedGame();
    act(() => useGameStore.setState({ isInsertMode: true }));
    render(<Panel isMobile tab="tree" />);
    const row = document.querySelector<HTMLButtonElement>('.move-tree-list-split > button')!;
    expect(row.getAttribute('title')).toBe('이동하기 전에 삽입을 마치세요.');
  });
});

describe('the tablet panel in Chinese', () => {
  it('words the play and review tabs, the analysis toolbar and the comment toolbar', () => {
    setStoredLocale('zh');
    openReviewedGame();
    render(<Panel panels={{ notesOpen: true, analysisOpen: true, treeOpen: true }} />);

    const strip = document.querySelector<HTMLElement>('.panel-tab-strip')!;
    expect(within(strip).getAllByRole('button').map((tab) => tab.textContent)).toEqual(['对局', '复盘']);
    expect(screen.getByRole('button', { name: '运行快速走势图分析' }).textContent).toBe('快速走势图');
    expect(screen.getByRole('button', { name: '停止对局分析' }).textContent).toBe('停止');
    expect(screen.getByRole('button', { name: '重新分析，打开分析选项' }).getAttribute('title')).toBe('重新分析…');
    expect(screen.getByRole('button', { name: '打开对局报告' }).getAttribute('title')).toBe('对局报告…');
    expect(screen.getByRole('button', { name: '隐藏棋形教练' })).toBeTruthy();
    for (const title of ['注释列表', '信息', '详情', '注释']) {
      expect(screen.getByTitle(title)).toBeTruthy();
    }
    fireEvent.click(screen.getByTitle('注释列表'));
    expect(screen.getByTitle('跳到有注释的一手')).toBeTruthy();
    expect(englishIn(OWNED_PARTS)).toEqual([]);
  });

  it('says when there are no notes yet, in Traditional Chinese', () => {
    setStoredLocale('zh-TW');
    render(<Panel panels={{ notesOpen: true }} />);
    fireEvent.click(screen.getByTitle('註解清單'));
    expect(screen.getByText('還沒有註解。')).toBeTruthy();
  });
});

describe('the panel in English', () => {
  it('reads exactly as before', () => {
    setStoredLocale('en');
    openReviewedGame();
    render(<Panel isMobile tab="info" panels={{ analysisOpen: true }} />);
    const titles = [...document.querySelectorAll('.panel-section-title')].map((title) => title.textContent?.trim());
    expect(titles).toEqual(['Analysis', 'Candidates', 'Comment', 'Game Info']);
    expect(document.querySelector('.mobile-panel-back')?.getAttribute('title')).toBe('Back to board');
    expect(screen.getByRole('region', { name: 'Game review' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show analysis legend' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear 3 cached analyses' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Children' }).getAttribute('title')).toBe('Hide child move markers');
    expect(document.querySelector('[data-engine-status-badge]')?.getAttribute('aria-label')).toBe('Engine status: WebGPU');
    expect(document.querySelector('[data-analysis-coverage]')?.getAttribute('aria-label')).toMatch(
      /^Complete: \d+\/\d+ analyzed positions$/
    );
    const panel = document.querySelector<HTMLElement>('.analysis-panel-compact')!;
    for (const label of ['Move', 'Black win', 'Score', 'Analyzed', 'Analysis depth']) {
      expect(within(panel).getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(document.body.textContent).toContain('Requested CPU (WASM), running WebGPU.');
    cleanup();

    render(<Panel isMobile tab="tree" />);
    expect(screen.getByRole('group', { name: 'Game tree view' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'List view' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^To start \(.+\)$/ })).toBeTruthy();
    expect(screen.getByTitle(/^Back to main branch \(.+\)$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Branch 1\/2 \+2$/ }).getAttribute('title')).toBe(
      'Set branch number, 2 moves into this variation'
    );
    const rows = [...document.querySelectorAll<HTMLButtonElement>('.move-tree-list-split > button')];
    expect(rows[0]!.textContent).toBe('Initial position');
    expect(rows[1]!.textContent).toMatch(/^1B[A-T]\d+.*note$/);
    expect(rows[1]!.getAttribute('title')).toBe('Jump to move');
  });
});

describe('the engine badge and panel header buttons', () => {
  it('name themselves in Korean and Japanese', () => {
    setStoredLocale('ko');
    render(<EngineStatusBadge label="오류 · WebGPU" dotClass="" showErrorTag />);
    const badge = document.querySelector('[data-engine-status-badge]')!;
    expect(badge.getAttribute('aria-label')).toBe('엔진 상태: 오류 · WebGPU');
    expect(badge.textContent).toBe('오류 · WebGPU오류');
    cleanup();

    setStoredLocale('ja');
    render(<PanelHeaderButton label="目差" colorClass="" active={false} onClick={noop} />);
    expect(screen.getByRole('button', { name: '目差を表示' }).textContent).toBe('目差');
  });

  it('words the analysis coverage summary in the locale asked for', () => {
    const line = [{ analysis: null }, { analysis: reviewedTwelveMoveGame().root.analysis }];
    expect(summarizeAnalysisCoverage(line, { locale: 'ja' })).toMatchObject({
      stateLabel: '一部',
      title: '現在の手順の解析状況：1/2 局面。',
    });
    expect(summarizeAnalysisCoverage([], { locale: 'ko' }).stateLabel).toBe('수순 없음');
    expect(summarizeAnalysisCoverage(line).stateLabel).toBe('Partial');
  });
});
