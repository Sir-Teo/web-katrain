// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PracticeSessionView, type PracticeSessionViewProps } from '../src/components/PracticeModal';
import { ProgressModal, ProgressReport } from '../src/components/ProgressModal';
import { LineChart } from '../src/components/ProgressCharts';
import { TournamentModal } from '../src/components/TournamentModal';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import { useTournamentStore } from '../src/store/tournamentStore';
import { KOMI, type AppLocaleId } from '../src/types';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { parsePracticeCardsFile, replayPracticePosition } from '../src/utils/practiceCards';
import { addLocalDays, describePracticeBox, describePracticeDue } from '../src/utils/practiceScheduler';
import { initialPracticeSession, practiceSessionReducer, type PracticeSessionAction } from '../src/utils/practiceSession';
import { computeProgressStats, type LevelPoint } from '../src/utils/progressStats';
import type { ReviewPlayerStats, ReviewSummary } from '../src/utils/reviewSummary';
import { formatKyuRank } from '../src/utils/tournament';
import { practiceCard, PRACTICE_NOW } from './helpers/practiceCardFixture';

/**
 * Practice, the rank ladder and Progress under a locale: each dialog rendered
 * in Japanese or Chinese and in Korean, read the way a player would read it.
 */
const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeAll(async () => {
  await Promise.all((['zh', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

describe('Practice in the reader’s language', () => {
  const card = practiceCard('a');
  const other = practiceCard('b', { positionKey: 'key-b' });
  const session = (...actions: PracticeSessionAction[]) =>
    [{ type: 'start', queue: ['a', 'b'] } as PracticeSessionAction, ...actions].reduce(practiceSessionReducer, initialPracticeSession);
  const view = (overrides: Partial<PracticeSessionViewProps> = {}) =>
    renderToStaticMarkup(
      <PracticeSessionView
        status="ready"
        started
        cards={[card, other]}
        card={card}
        position={replayPracticePosition(card.position)}
        session={session()}
        now={PRACTICE_NOW}
        location="indexeddb"
        message={null}
        confirmingDelete={false}
        onGuess={noop}
        onReveal={noop}
        onRate={noop}
        onMore={noop}
        onDelete={noop}
        onExport={noop}
        onImport={noop}
        onClose={noop}
        {...overrides}
      />,
    );

  it('asks the question, names the card and labels the board in Japanese', () => {
    setStoredLocale('ja');
    const html = view();

    expect(text(html)).toContain('黒番です。最善手を見つけてください。');
    expect(text(html)).toContain('カード 1/2 · 新規');
    // Where the card came from is translated; its game's title and date are content.
    expect(text(html)).toContain('悪手の練習で間違えた局面 · Club league, round 3 · 2026-05-30 · 41 手目');
    expect(html).toContain('aria-label="練習の局面、黒番。矢印キーでカーソルを動かし、Enter で打ちます。"');
    expect(text(html)).toContain('答えを見る');
    expect(text(html)).toContain('書き出し');
    expect(html).toContain('title="すべての練習カードを JSON ファイルに保存します"');
    expect(html).toContain('aria-label="このカードを削除"');
    expect(text(html)).not.toMatch(/Find the best move|Show answer|Export|Import|Card 1 of 2/);
  });

  it('reveals the answer and says when each rating brings the card back, in Japanese', () => {
    setStoredLocale('ja');
    const html = view({ session: session({ type: 'guess', card, point: { x: 2, y: 6 }, token: 1 }) });

    expect(html).toContain('エンジンの手順：<span class="font-mono">E5 C3 G7</span>');
    expect(text(html)).toContain('実戦：J1、7.0 目の損（×）。');
    expect(html).toContain('aria-label="できた：次は明日"');
    expect(html).toContain('aria-label="もう一度：次は明日"');
    expect(text(html)).not.toMatch(/Engine line|In the game|comes back/);

    const shown = view({ session: session({ type: 'reveal' }) });
    expect(text(shown)).toContain('エンジンの手は E5 です。');
  });

  it('sums up a round, offers the next set and counts its topics in Korean', () => {
    setStoredLocale('ko');
    const done = session(
      { type: 'reveal' },
      { type: 'rated', id: 'a', outcome: 'again' },
      { type: 'guess', card: other, point: { x: 4, y: 4 }, token: 1 },
      { type: 'rated', id: 'b', outcome: 'good' },
    );
    const rescheduled = [card, other].map((c) => ({ ...c, schedule: { ...c.schedule, box: 1, reviews: 1, dueAt: addLocalDays(PRACTICE_NOW, 1) } }));

    const finished = view({ session: done, card: null, position: null, cards: rescheduled, onSetChange: noop, onStartSet: noop });
    expect(text(finished)).toContain('이번 연습 완료: 2장 중 1장 정답');
    expect(text(finished)).toContain('복습할 카드를 모두 마쳤습니다. 다음 카드는 내일 다시 나옵니다.');
    // The set bar between rounds.
    expect(text(finished)).toContain('카드 수');
    expect(text(finished)).toContain('모든 주제');
    expect(text(finished)).toContain('실수 훈련에서 놓친 국면 (2)');
    expect(text(finished)).toContain('복습할 카드 전체, 최대 5장');
    expect(text(finished)).toContain('이 묶음으로 시작');
    expect(text(finished)).toContain('닫기');

    const withMore = view({ session: done, card: null, position: null, cards: [...rescheduled, practiceCard('c', { positionKey: 'key-c' })] });
    expect(text(withMore)).toContain('복습할 카드가 더 있습니다.');
    expect(text(withMore)).toContain('5장 더 연습하기');
    expect(text(withMore)).not.toMatch(/Round complete|Practice 5 more|Everything due/);
  });

  it('explains an empty deck and a browser that keeps nothing, in Korean', () => {
    setStoredLocale('ko');
    const empty = view({ cards: [], card: null, position: null, session: initialPracticeSession });
    expect(text(empty)).toContain('아직 연습 카드가 없습니다');
    expect(text(empty)).toContain('‘이 국면 기억하기’');
    expect(text(view({ location: 'memory' }))).toContain('새로 고침하면 카드가 사라집니다');
  });

  it('words the schedule and the file errors in the locale, and keeps English as it was', () => {
    expect(describePracticeDue(addLocalDays(PRACTICE_NOW, 3), PRACTICE_NOW, 'ja')).toBe('3 日後');
    expect(describePracticeDue(addLocalDays(PRACTICE_NOW, 1), PRACTICE_NOW, 'ko')).toBe('내일');
    expect(describePracticeDue(addLocalDays(PRACTICE_NOW, 7), PRACTICE_NOW)).toBe('in 7 days');
    expect(describePracticeBox(3, 'ko')).toBe('상자 3/5');
    expect(describePracticeBox(3)).toBe('Box 3 of 5');
    expect(() => parsePracticeCardsFile('{"items":[]}', PRACTICE_NOW, 'ko')).toThrow('연습 카드 파일이 아닙니다.');
    expect(() => parsePracticeCardsFile('{"items":[]}')).toThrow('Not a practice card file.');
  });
});

describe('the rank ladder and the gauntlet in the reader’s language', () => {
  const resetRuns = () => {
    useTournamentStore.getState().reset();
    useTournamentStore.getState().resetGauntlet();
  };
  beforeEach(resetRuns);
  afterEach(resetRuns);

  it('sets up a ladder and previews a gauntlet in Chinese', () => {
    setStoredLocale('zh');
    render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);

    expect(screen.getByRole('heading', { name: '系列对局' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭系列对局' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '段位阶梯' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '黑方' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '白方' })).toBeTruthy();
    const start = screen.getByRole('combobox', { name: '起始对手' }) as HTMLSelectElement;
    expect(start.selectedOptions[0]?.textContent).toBe('12级');
    expect([...start.options].map((option) => option.textContent)).toContain('1段');
    expect(screen.getByRole('button', { name: '开始阶梯挑战' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '连战' }));
    expect(screen.getByRole('combobox', { name: '你的棋力' })).toBeTruthy();
    expect(screen.getByText('难度')).toBeTruthy();
    expect(screen.getByText('与我水平相当')).toBeTruthy();
    expect(screen.getByText('对手水平均衡，其中一位比你强。')).toBeTruthy();
    expect(screen.getByText('对手：13级 → 12级 → 12级 → 11级')).toBeTruthy();
    expect(screen.getByRole('button', { name: '开始连战' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Rank ladder|Difficulty|Opponents:|Start gauntlet/);
  });

  it('shows a ladder game underway and how to report it, in Chinese', () => {
    setStoredLocale('zh');
    act(() => {
      useTournamentStore.getState().startLadder({ boardSize: 9, userColor: 'black', komi: KOMI, handicap: 0, startKyu: 12 });
      useTournamentStore.getState().beginGame();
    });
    render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);

    expect(screen.getByText('下一位对手')).toBeTruthy();
    expect(screen.getByText('9×9 · 你执黑')).toBeTruthy();
    expect(screen.getByText('胜–负')).toBeTruthy();
    expect(screen.getByText('对局中：对手 12级')).toBeTruthy();
    expect(screen.getByRole('button', { name: '我赢了' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '我输了' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '继续对局' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '结束挑战' })).toBeTruthy();
  });

  it('follows a gauntlet round by round, and sums up a lost run, in Korean', () => {
    setStoredLocale('ko');
    act(() => {
      useTournamentStore.getState().startGauntlet({ boardSize: 9, userColor: 'white', komi: KOMI, handicap: 0, baseKyu: 12, preset: 'match' });
      useTournamentStore.getState().beginGauntletGame();
      useTournamentStore.getState().recordGauntletResult('win');
    });
    const { unmount } = render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);

    expect(screen.getByRole('button', { name: '연속 대국' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('모두 네 판입니다. 한 판이라도 지면 끝나고, 네 판을 모두 이기면 통과합니다.')).toBeTruthy();
    expect(screen.getByText('승')).toBeTruthy();
    expect(screen.getByText('2국')).toBeTruthy();
    expect(screen.getByText('9×9 · 내가 백 · 1/4승')).toBeTruthy();
    expect(screen.getByRole('button', { name: '2국: 12급 상대와 대국' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '포기' })).toBeTruthy();
    unmount();

    act(() => useTournamentStore.getState().retireGauntlet());
    render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);
    fireEvent.click(screen.getByRole('button', { name: '연속 대국' }));
    expect(screen.getByText('연속 대국 종료')).toBeTruthy();
    expect(screen.getByText('4판 중 1판을 이겼습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '지우기' })).toBeTruthy();
    expect(screen.getByText('쉽게')).toBeTruthy();
  });

  it('writes ranks short in the locale, and as before in English', () => {
    expect(formatKyuRank(12, 'ko')).toBe('12급');
    expect(formatKyuRank(-2, 'ja')).toBe('3段');
    expect(formatKyuRank(12)).toBe('12k');
    expect(formatKyuRank(-2)).toBe('3d');
  });
});

describe('Progress in the reader’s language', () => {
  const side = (losses: number[], accuracy: number): ReviewPlayerStats => ({
    moves: losses.length,
    accuracy,
    totalPtLoss: losses.reduce((a, b) => a + b, 0),
    phases: {
      opening: { moves: losses.length, accuracy, totalPtLoss: losses.reduce((a, b) => a + b, 0) },
      middleGame: { moves: 0, accuracy: null, totalPtLoss: 0 },
      endgame: { moves: 0, accuracy: null, totalPtLoss: 0 },
    },
    losses,
    onlyMoves: 0,
    misses: 0,
  });
  const summary = (key: string, day: number, studentSide: 'black' | null = 'black'): ReviewSummary => ({
    key,
    version: 1,
    libraryItemId: null,
    title: `Game ${key}`,
    black: 'Me',
    white: 'Rival',
    date: null,
    playedAt: Date.UTC(2026, 10, day),
    result: null,
    boardSize: 19,
    moveCount: 4,
    reviewedAt: Date.UTC(2026, 11, 1),
    source: 'batch',
    studentSide,
    stats: { black: side([0, 4], 70 + day), white: side([0, 0], 99) },
    puzzles: { onlyMove: 0, missed: 1, missedTags: { ko: 1 } },
  });
  const level: LevelPoint[] = [
    { at: Date.UTC(2026, 10, 2), inverseRank: 15, rank: '6k', label: 'Me' },
    { at: Date.UTC(2026, 10, 9), inverseRank: 14, rank: '5k', label: 'Me' },
  ];

  it('titles, labels and sums up every chart in Japanese', () => {
    setStoredLocale('ja');
    const stats = computeProgressStats([summary('a', 1), summary('b', 5), summary('c', 9)], {
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      perspective: 'student',
      locale: 'ja',
    });
    const html = renderToStaticMarkup(<ProgressReport stats={stats} level={level} perspective="student" onPracticeTag={noop} />);

    for (const phrase of [
      '正確度',
      '1 手あたりの損失',
      '100 手あたりの悪手',
      '悪手と大悪手',
      '段階ごとの正確度',
      '序盤',
      '100 手あたりのミス',
      '疑問手',
      '石の色別',
      '対局ごとの正確度',
      '約 5級',
      '間違えた局面のテーマ',
      'コウを練習',
      '表で表示',
    ]) {
      expect(text(html), phrase).toContain(phrase);
    }
    expect(html).toContain('<title>序盤：75.0%</title>');
    expect(text(html)).not.toMatch(/Accuracy|Show as table|Missed positions|Practice ko|about 5k/);
  });

  it('says why games were left out, in Korean', () => {
    setStoredLocale('ko');
    const stats = computeProgressStats([summary('a', 1), summary('b', 5), summary('c', 9, null)], {
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      perspective: 'student',
      locale: 'ko',
    });
    const html = renderToStaticMarkup(<ProgressReport stats={stats} level={[]} perspective="student" onPracticeTag={noop} />);
    expect(text(html)).toContain('내가 어느 쪽이었는지 알 수 없어 1판을 집계에서 뺐습니다.');
    expect(text(html)).toContain('‘This was me’를 고르세요');
    expect(text(html)).toContain('패 연습');
  });

  it('opens on Korean chrome and points an empty view to Batch review', async () => {
    setStoredLocale('ko');
    render(<ProgressModal onClose={noop} />);

    const dialog = screen.getByRole('dialog', { name: '진행 상황' });
    expect(within(dialog).getByRole('button', { name: '진행 상황 닫기' })).toBeTruthy();
    expect(await within(dialog).findByText('먼저 대국 몇 판을 복기하세요')).toBeTruthy();
    expect(within(dialog).getByText(/최소 3판이 필요합니다\. 아직 복기한 대국이 없습니다\./)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '일괄 복기 열기' })).toBeTruthy();
  });

  it('summarizes a line chart for screen readers in Chinese', () => {
    setStoredLocale('zh');
    const html = renderToStaticMarkup(
      <LineChart
        title="准确度"
        valueHeader="准确度"
        yDomain={[0, 100]}
        yTicks={[{ value: 0, label: '0%' }]}
        points={[
          { at: Date.UTC(2026, 10, 1), value: 70, display: '70.0%', label: 'Game a' },
          { at: Date.UTC(2026, 10, 9), value: 71, display: '71.0%', label: 'Game b' },
        ]}
      />,
    );
    expect(text(html)).toMatch(/2 个数据点，从 .+ 到 .+；最新为 71\.0%。/);
    expect(text(html)).toContain('以表格显示');
    expect(text(html)).toContain('日期');
    expect(html).toMatch(/<title>Game b，.+：71\.0%<\/title>/);
  });
});
