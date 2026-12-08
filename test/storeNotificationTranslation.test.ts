import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The game store's own messages, raised by real store actions with the reader's
 * language chosen: the store reads it when the message is raised, as the
 * batch review does, so a toast says what happened in the language on screen.
 */

const analyzeMock = vi.fn();

vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(),
    getEngineInfo: () => ({ backend: 'test', modelName: 'test-model', backendNote: null }),
  }),
  isKataGoCanceledError: (err: unknown) =>
    !!err && typeof err === 'object' && (err as { kataGoCanceled?: boolean }).kataGoCanceled === true,
}));

import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import { analysisQueue } from '../src/utils/analysisQueue';
import { parseSgf } from '../src/utils/sgf';
import type { AppLocaleId } from '../src/types';

const s = () => useGameStore.getState();
const message = () => s().notification?.message;

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 300; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for store state');
};

// White's eighth move fills its own last liberty: a single-stone suicide, which
// no ruleset loads, so it and the two moves after it are left out.
const SUICIDE_AT_MOVE_8 =
  '(;GM[1]FF[4]SZ[19]KM[6.5]' +
  ';B[ba];W[ss];B[ab];W[sr];B[cb];W[rs];B[bc]' +
  ';W[bb]' +
  ';B[aa];W[ca])';

beforeAll(async () => {
  await Promise.all((['zh', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

beforeEach(() => {
  analyzeMock.mockReset();
  analysisQueue.cancelWhere(() => true, 'test reset');
  analysisQueue.clearCache();
  s().resetGame();
  useGameStore.setState({ notification: null, sgfLoadWarning: null, isEditMode: false, isTeachMode: false });
});

afterEach(() => {
  setStoredLocale('en');
  useGameStore.setState({ isEditMode: false, isTeachMode: false, notification: null });
});

describe('the game store’s messages in the reader’s language', () => {
  it('turns edit mode on in Chinese', () => {
    setStoredLocale('zh');
    s().toggleEditMode();

    expect(message()).toBe('编辑模式：可以摆放棋子、添加标签和标记。');
  });

  it('counts the branch nodes it prunes and copies, in Korean', () => {
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee];B[cc];W[gg])(;W[ff];B[gc]))'));
    s().navigateStart();
    s().navigateForward();
    s().navigateForward();
    setStoredLocale('ko');

    s().copyCurrentBranch();
    expect(message()).toBe('분기를 복사했습니다(노드 3개).');

    s().pruneCurrentBranch();
    expect(message()).toBe('현재 수순을 남기고 다른 분기의 노드 2개를 지웠습니다.');
  });

  it('picks the plural for the count, and English still says one node', () => {
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee];B[cc];W[gg])(;W[ff]))'));
    s().navigateStart();
    s().navigateForward();
    s().navigateForward();
    s().navigateForward();
    s().navigateForward();

    s().copyCurrentBranch();
    expect(message()).toBe('Copied branch (1 node).');

    setStoredLocale('zh');
    s().navigateBack();
    s().navigateBack();
    s().toggleBranchCollapse();
    expect(message()).toBe('已将 2 手折叠成一个分支。');
  });

  it('quotes a pinned line’s stored name in Korean', () => {
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[dd];W[ee])'));
    s().navigateEnd();
    setStoredLocale('ko');

    s().pinCurrentVariation();

    // The label is the pin's stored name, the same in every language.
    expect(s().pinnedVariations[0]?.label).toBe('Move 2 W E5');
    expect(message()).toBe('‘Move 2 W E5’ 수순을 고정했습니다.');
  });

  it('asks for analysis before a practice card, in Chinese', () => {
    s().playMove(3, 3);
    setStoredLocale('zh');

    s().rememberPosition();

    expect(message()).toBe('请先分析这个局面——练习卡要对照引擎的候选着手来评分。');
  });

  it('explains a teaching undo in Korean', async () => {
    // On 19x19 whatever the tests before left open: (0,0) is A19.
    s().loadGame(parseSgf('(;GM[1]FF[4]SZ[19])'));
    useGameStore.setState({ isTeachMode: true, isAnalysisMode: true, isAiPlaying: false });
    s().updateSettings({ teachNumUndoPrompts: [1, 1, 1, 1, 0, 0] });
    const scoreLead = (lead: number) => ({
      rootWinRate: 0.5,
      rootScoreLead: lead,
      rootVisits: 100,
      moves: [{ x: 15, y: 15, order: 0, winRate: 0.5, scoreLead: lead, visits: 60, pointsLost: 0 }],
      ownership: new Array(19 * 19).fill(0),
    });
    s().playMove(15, 3);
    s().playMove(3, 15);
    s().currentNode.analysis = { ...scoreLead(10), territory: [] } as never;
    analyzeMock.mockResolvedValue(scoreLead(-5));
    const before = s().currentNode;
    setStoredLocale('ko');

    s().playMove(0, 0);
    await s().runAnalysis();
    await waitFor(() => s().currentNode.id === before.id);

    expect(message()).toBe('지도 무르기: A19(15.0집 손해).');
  });

  it('says why an SGF did not load whole, in Chinese and in Korean', () => {
    setStoredLocale('zh');
    s().loadGame(parseSgf(SUICIDE_AT_MOVE_8));
    expect(s().sgfLoadWarning).toBe('第 8 手（白 B18）是单子自杀，任何规则都不允许。这手及其后的 2 手没有载入。');

    setStoredLocale('ko');
    s().loadGame(parseSgf('(;GM[1]FF[4]SZ[19];B[pd];W[dp];B[pp]'));
    expect(s().sgfLoadWarning).toBe('이 파일은 대국이 끝나기 전에 잘려 있습니다. 읽을 수 있는 부분을 열었습니다.');
  });

  it('names the human-style bot’s next rank in Korean', () => {
    s().updateSettings({ aiStrategy: 'human', humanSlProfile: 'rank_5k', humanSlAdaptive: true });
    setStoredLocale('ko');

    expect(s().adaptHumanBotToResult('B+R', 'white')).toBe('다음 대국에서는 사람 같은 AI의 기력이 4급(으)로 올라갑니다.');
  });
});
