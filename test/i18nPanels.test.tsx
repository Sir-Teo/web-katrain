// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BottomControlBar } from '../src/components/layout/BottomControlBar';
import { MobileMatchStrip } from '../src/components/layout/MobileMatchStrip';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { GameInfoPanel } from '../src/components/GameInfoPanel';
import { ManualScorePanel } from '../src/components/ManualScorePanel';
import { MoveTree } from '../src/components/MoveTree';
import { NotesPanel } from '../src/components/NotesPanel';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { Timer } from '../src/components/Timer';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId, GameNode } from '../src/types';
import { formatAnalysisScoreLead } from '../src/utils/analysisSummary';
import { formatGameInfoTitle } from '../src/utils/gameInfoDisplay';
import { formatRootInfoText } from '../src/utils/gameInfoText';
import { describeKaTrainClock } from '../src/utils/katrainTimer';
import { moveTreeNodeMarkerLabel } from '../src/utils/moveTreeNodeMarkers';
import { formatMoveTime } from '../src/utils/moveTimes';
import { getSaveStatusDisplay } from '../src/utils/saveStatusDisplay';
import type { ManualScoreEstimate } from '../src/utils/scoring';
import { parseSgf } from '../src/utils/sgf';
import type { BranchInfo } from '../src/utils/branchNavigation';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

/**
 * The analysis sidebar's panels and the phone and tablet bottom bar under a
 * locale: each surface rendered against the store with the language chosen
 * the way the app stores it, and the helpers that word their text.
 */
const s = () => useGameStore.getState();
const initialSettings = s().settings;
const setStoredLocale = (appLocale: AppLocaleId) =>
  act(() => useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } })));
const noop = () => undefined;

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

beforeEach(() => {
  act(() => {
    s().resetGame();
    useGameStore.setState({ settings: initialSettings, isAnalysisMode: false });
  });
});

afterEach(() => {
  cleanup();
  act(() => useGameStore.setState({ settings: initialSettings }));
});

/** A short game opened through the store, standing on its last move. */
const openGame = (sgf = '(;GM[1]FF[4]SZ[9];B[ee])') => {
  act(() => s().loadGame(parseSgf(sgf)));
  act(() => s().navigateEnd());
};

const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/** The shared reviewed game, every node analysed, standing on the position before Black's mistake. */
const openReviewedGame = (): GameNode => {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`)
    .join('');
  act(() => s().loadGame(parseSgf(`(;GM[1]SZ[19]${moves})`)));
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = node.analysis;
  });
  act(() => {
    s().jumpToNode(line[4]!);
    useGameStore.setState({ isAnalysisMode: true });
  });
  return line[4]!;
};

describe('the phone and tablet bottom bar', () => {
  const branchInfo: BranchInfo = {
    hasBranches: true,
    currentIndex: 2,
    totalBranches: 3,
    depthFromBranchRoot: 1,
    isAtFork: false,
  };
  const barProps = {
    passTurn: noop,
    navigateBack: noop,
    navigateForward: noop,
    navigateToMove: noop,
    navigateStart: noop,
    navigateEnd: noop,
    branchInfo,
    switchBranch: noop,
    switchToBranchIndex: noop,
    findMistake: noop,
    rotateBoard: noop,
    currentPlayer: 'black' as const,
    currentMoveNumber: 1,
    totalMovesInCurrentLine: 12,
    boardSize: 19,
    handicap: 0,
    isInsertMode: false,
    passPolicyColor: null,
    passPv: null,
    jumpBack: noop,
    jumpForward: noop,
    isMobile: true,
  };

  it('names its buttons and its More Controls sheet in Japanese', async () => {
    setStoredLocale('ja');
    render(<BottomControlBar {...barProps} />);
    expect(screen.getByRole('button', { name: /^1 手中|^12 手中 1 手目/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const sheet = screen.getByRole('dialog', { name: 'その他の操作' });
    expect(within(sheet).getByText('最初へ')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/More controls|Start of game|Pass turn/);
  });

  it('reads the move counter and the save state in Korean', () => {
    setStoredLocale('ko');
    render(<BottomControlBar {...barProps} />);
    expect(screen.getByRole('button', { name: /^1\/12수\. 탭해서 원하는 수로 이동합니다\./ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '조작 더 보기' })).toBeTruthy();
    expect(getSaveStatusDisplay(true, { state: 'saved', savedAt: 0 }, 'ko')?.label).toBe('복구용 저장됨');
  });

  it('says who is to move and the komi in the match strip above it, in Korean', () => {
    setStoredLocale('ko');
    const html = renderToStaticMarkup(
      <MobileMatchStrip
        currentPlayer="black"
        blackName=""
        whiteName="Cho"
        blackRank=""
        whiteRank="3d"
        capturedBlack={0}
        capturedWhite={2}
        boardSize={19}
        komi={6.5}
        handicap={2}
      />,
    );
    expect(html).toContain('aria-label="대국 상황"');
    expect(html).toContain('>흑<');
    expect(html).toContain('title="따낸 돌 2"');
    expect(html).toContain('<span class="sr-only"> 따낸 돌</span>');
    expect(html).toContain('<span class="sr-only">둘 차례</span>');
    expect(html).toContain('>2점<');
    expect(html).toContain('<span class="mobile-match-fact">덤 6.5</span>');
  });
});

describe('the game info panel', () => {
  it('shows the card, its fields and the editor in Chinese', () => {
    setStoredLocale('zh');
    act(() => s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 }));
    const { container } = render(<GameInfoPanel />);
    expect(container.textContent).toContain('贴目');
    expect(container.textContent).toContain('日本规则');
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByPlaceholderText('黑方棋手')).toBeTruthy();
    expect(container.textContent).not.toMatch(/Komi|Rules|Edit/);
  });

  it('titles an unnamed game in Korean', () => {
    expect(formatGameInfoTitle({}, 'ko')).toBe('제목 없는 대국');
  });
});

describe('the move tree', () => {
  it('explains an empty tree in Japanese', () => {
    setStoredLocale('ja');
    const { container } = render(<MoveTree onSelectNode={noop} />);
    const empty = container.querySelector('[data-move-tree-empty-state="true"]')!;
    expect(empty.textContent).toContain('まだ手がありません');
    expect(empty.textContent).toContain('盤上に石を打つと棋譜ツリーが始まります。');
    expect(empty.textContent).toContain('初手を打つ');
  });

  it('labels its controls and its nodes in Korean', () => {
    setStoredLocale('ko');
    openGame();
    const { container } = render(<MoveTree />);
    const controls = [...container.querySelectorAll('.move-tree-floating-controls button')].map(
      (button) => button.getAttribute('aria-label') ?? ''
    );
    expect(controls.some((label) => label.startsWith('현재 수를 가운데로'))).toBe(true);
    expect(controls.some((label) => label.startsWith('수순 트리를 세로 배치로 전환'))).toBe(true);
    expect(container.querySelector('[aria-label="수순 트리"]')).toBeTruthy();
    const nodeLabels = [...container.querySelectorAll('g[aria-label]')].map((node) => node.getAttribute('aria-label'));
    expect(nodeLabels).toContain('착수 E5, 현재 수');
    expect(nodeLabels).toContain('루트');
    // The layout's own English name stays as the test hook.
    expect(container.querySelector('[data-move-tree-node-label="E5"]')).toBeTruthy();
    expect(moveTreeNodeMarkerLabel('setup', 'ko')).toBe('함정을 판 수');
    expect(moveTreeNodeMarkerLabel('setup')).toBe('Set-up move');
  });
});

describe('the analysis graph', () => {
  it('invites a first move in Chinese', () => {
    setStoredLocale('zh');
    const { container } = render(<ScoreWinrateGraph showScore showWinrate />);
    expect(container.textContent).toContain('下一手或打开 SGF，即可绘制胜率和目差图');
    expect(container.querySelector('[aria-label="分析图表。还没有已分析的着法。"]')).toBeTruthy();
  });

  it('names the slider and the quality marks in Korean', () => {
    setStoredLocale('ko');
    openReviewedGame();
    const { container } = render(<ScoreWinrateGraph showScore showWinrate />);
    const slider = container.querySelector('[role="slider"]')!;
    expect(slider.getAttribute('aria-label')).toBe(
      '분석 그래프 수 미리보기. 화살표 키로 수를 미리 보고 Enter로 고른 수로 이동합니다.'
    );
    expect(slider.getAttribute('aria-valuetext')).toBe('4수');
    expect(container.querySelector('[aria-label="수 평가 표시"]')).toBeTruthy();
    expect(formatMoveTime(5, 'ko')).toBe('5초');
    expect(formatAnalysisScoreLead(0, 'ja')).toBe('持碁');
    expect(formatAnalysisScoreLead(2.5, 'ja')).toBe('B+2.5');
  });
});

describe('the candidate list', () => {
  it('heads its columns and words its rows in Japanese', () => {
    setStoredLocale('ja');
    openReviewedGame();
    const coach = render(<CandidateMoveList hoveredKey={null} onHover={noop} />).container;
    expect(coach.querySelector('.candidate-list-head')!.textContent).toContain('評価');
    const first = coach.querySelector('.candidate-row')!;
    expect(first.getAttribute('aria-label')).toMatch(/^候補 1：Q16、.+。変化図を表示します。$/);
    expect(first.getAttribute('title')).toMatch(/^Q16 をプレビュー：/);
    cleanup();

    act(() => useGameStore.setState((state) => ({ settings: { ...state.settings, analysisExperience: 'pro' } })));
    const pro = render(<CandidateMoveList hoveredKey={null} onHover={noop} />).container;
    const head = pro.querySelector('.candidate-list-head')!;
    expect(within(head as HTMLElement).getByRole('button', { name: '黒勝率で並べ替え' })).toBeTruthy();
    expect(head.textContent).toContain('訪問数');
    expect(pro.textContent).not.toMatch(/B win|Visits/);
  });

  it('says why the list is empty in Korean', () => {
    setStoredLocale('ko');
    const { container } = render(<CandidateMoveList hoveredKey={null} onHover={noop} />);
    expect(container.textContent).toBe('분석을 켜면 여기서 수의 순위를 매깁니다.');
  });
});

describe('the notes panel', () => {
  it('reads the move, the analysis state and the empty note in Chinese', () => {
    setStoredLocale('zh');
    openGame();
    const { container } = render(<NotesPanel showInfo detailed={false} showNotes showShapeCoach={false} />);
    expect(container.textContent).toContain('第 1 手：黑 E5');
    expect(container.textContent).toContain('分析已关闭');
    expect(container.textContent).toContain('添加注释');
    expect(container.textContent).not.toMatch(/Move 1|Analysis off|Add a note/);
  });

  it('names the editor and its buttons in Korean', () => {
    setStoredLocale('ko');
    openGame();
    render(<NotesPanel showInfo={false} detailed={false} showNotes showShapeCoach={false} />);
    fireEvent.click(document.querySelector('[data-note-preview]')!);
    expect(screen.getByLabelText<HTMLTextAreaElement>('사용자 메모').placeholder).toBe('이 국면에 대한 메모를 쓰세요…');
    const save = document.querySelector<HTMLButtonElement>('[data-note-save="true"]')!;
    expect(save.getAttribute('aria-label')).toBe('메모 저장, 키보드 단축키 Enter, Control+S 또는 Command+S');
    expect(save.textContent).toBe('저장');
  });

  it('words the root position in Japanese', () => {
    const text = formatRootInfoText(
      {
        rootNode: { properties: {} },
        currentNode: { gameState: { komi: 6.5 }, properties: {} } as never,
        gameRules: 'japanese',
      },
      'ja'
    );
    expect(text).toBe('コミ：6.5\nルール：日本ルール\n');
  });

  it('names a ruleset the app wrote into the SGF in Japanese, and keeps a file\'s own as written', () => {
    const infoFor = (ru: string) =>
      formatRootInfoText(
        {
          rootNode: { properties: { RU: [ru] } },
          currentNode: { gameState: { komi: 6.5 }, properties: {} } as never,
          gameRules: 'japanese',
        },
        'ja'
      );
    // A new game writes RU[Japanese]; a Chinese file read back says RU[Chinese].
    expect(infoFor('Japanese')).toBe('コミ：6.5\nルール：日本ルール\n');
    expect(infoFor('chinese')).not.toContain('chinese');
    expect(infoFor('Chinese')).toBe(infoFor('chinese'));
    expect(infoFor('Ing')).toContain('応氏ルール');
    // A value the app does not write is the file's own.
    expect(infoFor('House rules')).toBe('コミ：6.5\nルール：House rules\n');
  });
});

describe('the game clock', () => {
  it('reads a clock and its pause button in Japanese', () => {
    setStoredLocale('ja');
    act(() =>
      useGameStore.setState((state) => ({
        settings: { ...state.settings, timerMainTimeMinutes: 10, timerByoLengthSeconds: 30, timerByoPeriods: 5 },
      }))
    );
    const { container } = render(<Timer />);
    const clock = container.querySelector('[data-timer-timeout], [aria-label]')!;
    expect(clock.getAttribute('aria-label')).toMatch(/^持ち時間、残り |^秒読み、残り /);
    expect(screen.getByRole('button', { name: /^タイマーを(再開|一時停止)$/ })).toBeTruthy();
  });

  it('says the clock is off in Korean', () => {
    setStoredLocale('ko');
    act(() =>
      useGameStore.setState((state) => ({
        settings: { ...state.settings, timerMainTimeMinutes: 0, timerByoPeriods: 0 },
      }))
    );
    const { container } = render(<Timer />);
    expect(container.textContent).toBe('끔');
    expect(container.querySelector('[aria-label="시계 꺼짐, 시간 설정 없음"]')).toBeTruthy();
    expect(describeKaTrainClock({ timeSeconds: 30, periodsRemaining: 2, timeout: false, isAiTurn: false }, false, 'ko')).toBe(
      '초읽기, 0:30 남음, 2회 남음'
    );
  });
});

describe('the scoring panel', () => {
  const score: ManualScoreEstimate = {
    rules: 'japanese',
    points: {
      black: { territory: 2, prisoners: 2, deadStones: 0, livingStones: 0, komi: 0, handicapBonus: 0, groupTax: 0 },
      white: { territory: 2, prisoners: 1, deadStones: 1, livingStones: 0, komi: 6.5, handicapBonus: 0, groupTax: 0 },
    },
    territory: [
      [1, 0, -1],
      [1, 0, -1],
      [0, 0, 0],
    ],
    blackTerritory: 2,
    whiteTerritory: 2,
    neutralPoints: 5,
    blackDeadStones: 1,
    whiteDeadStones: 0,
    blackScore: 4,
    whiteScore: 10.5,
    scoreLead: -6.5,
    result: 'W+6.5',
  };
  const scoreProps = {
    active: true,
    score,
    blackName: 'Lee',
    whiteName: 'Cho',
    deadStoneCount: 1,
    onToggle: noop,
    onClear: noop,
    onDone: noop,
  };

  it('shows the result, the breakdown and the help line in Chinese', () => {
    setStoredLocale('zh');
    const html = renderToStaticMarkup(<ManualScorePanel {...scoreProps} />);
    expect(html).toContain('aria-label="手动点目"');
    expect(html).toContain('W+6.5');
    expect(html).toContain('Cho 领先 6.5 目');
    expect(html).toContain('日本规则 · 数目法');
    for (const row of ['地', '提子', '死子', '贴目', '单官（不计）']) expect(html).toContain(`<span>${row}</span>`);
    expect(html).toContain('<span class="sr-only">黑方 </span>');
    expect(html).toContain('点击棋盘上的棋子以切换整块死活 · 已标记 1 颗死子');
    expect(html).not.toMatch(/Territory|Prisoners|Click board stones|White by/);
  });

  it('names the launcher and an even game in Korean', () => {
    setStoredLocale('ko');
    const launcher = renderToStaticMarkup(<ManualScorePanel {...scoreProps} active={false} shortcutLabel="S" />);
    expect(launcher).toContain('title="현재 국면 계가 (S)"');
    expect(launcher).toContain('aria-label="현재 국면 계가, 키보드 단축키 S"');
    const even = renderToStaticMarkup(
      <ManualScorePanel {...scoreProps} score={{ ...score, scoreLead: 0, result: 'Jigo' }} />
    );
    expect(even).toContain('무승부');
    expect(even).not.toContain('Jigo');
  });
});
