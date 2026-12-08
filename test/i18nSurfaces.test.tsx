// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FirstRunChooserView } from '../src/components/FirstRunChooser';
import { GameReportModal } from '../src/components/GameReportModal';
import { GuidedReviewCard, type GuidedReviewCardActions } from '../src/components/GuidedReviewCard';
import { MobileHome } from '../src/components/MobileHome';
import { NewGameModal, type AiConfigValues } from '../src/components/NewGameModal';
import { SettingsModal } from '../src/components/SettingsModal';
import { LanguageSwitcher } from '../src/components/layout/LanguageSwitcher';
import { MenuDrawer } from '../src/components/layout/MenuDrawer';
import { loadLocaleCatalog, resolveRenderedLocale, translatePlural } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import { normalizeStoredSettings } from '../src/store/settingsPersistence';
import type { AppLocaleId } from '../src/types';
import { describeFirstRunSettings, getFirstRunOption } from '../src/utils/firstRun';
import {
  computeGuidedReviewSummary,
  createGuidedReviewSession,
  currentGuidedReviewMoment,
  goToGuidedReviewMoment,
  recordGuidedReviewAnswer,
  selectGuidedReviewMoments,
} from '../src/utils/guidedReview';
import { APP_LOCALE_OPTIONS, getAppLocaleHtmlLang, SWITCHER_LOCALE_OPTIONS } from '../src/utils/locales';
import { gradeDrillGuess } from '../src/utils/mistakeDrill';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import {
  computeGameReport,
  describeReportSwing,
  formatPolicyRank,
  getPhaseLabel,
  getReportStudyFocus,
  sortMoveReportEntries,
} from '../src/utils/gameReport';
import { renderLayout } from './helpers/layoutDom';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

/**
 * The surfaces read the locale from the store, the way the app sets it, and
 * render through `useT`. Catalogs are loaded up front: in the app the first
 * render is English until they arrive, which i18nTranslate.test covers.
 */
const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

const noop = () => undefined;

const menuProps = {
  open: true as const,
  onClose: noop,
  onQuickNewGame: noop,
  onNewGame: noop,
  onSave: noop,
  onSaveToLibrary: noop,
  onLoad: noop,
  onScanBoard: noop,
  onCopy: noop,
  onCopyText: noop,
  onCopyShareLink: noop,
  onCopyBoardImage: noop,
  onPaste: noop,
  onSettings: noop,
  onCommandPalette: noop,
  onKeyboardHelp: noop,
  onAbout: noop,
};

const homeProps = {
  open: true,
  blackName: 'Shin Jinseo',
  whiteName: 'Ke Jie',
  boardSize: 19,
  moveCount: 12,
  totalMoveCount: 42,
  engineMeta: 'Ready · WebGPU',
  recentItems: [],
  onClose: noop,
  onQuickNewGame: noop,
  onNewGame: noop,
  onLessons: noop,
  onOpenSgf: noop,
  onScanBoard: noop,
  onSaveToLibrary: noop,
  onCopySgf: noop,
  onPasteSgf: noop,
  onOpenLibrary: noop,
  onOpenReport: noop,
  onOpenSettings: noop,
  onOpenRecent: noop,
};

const reviewActions: GuidedReviewCardActions = {
  begin: noop,
  goTo: noop,
  reveal: noop,
  retry: noop,
  resume: noop,
  stepLine: noop,
  stop: noop,
  setPlayer: noop,
  setCount: noop,
  setLevel: noop,
  stopAnalysis: noop,
  restartAnalysis: noop,
  drillMistakes: noop,
  openReport: noop,
};

const reviewSetUp = () => {
  const { root, nodes } = reviewedTwelveMoveGame();
  const args = { rootNode: root, activeBranchChildIds: {}, thresholds: DEFAULT_EVAL_THRESHOLDS };
  const moments = selectGuidedReviewMoments({ ...args, player: 'all', count: 3 });
  const summary = computeGuidedReviewSummary({ ...args, result: 'W+1.5' });
  const session = createGuidedReviewSession({ phase: 'summary', moments, readFirstBefore: false });
  return { nodes, summary, session };
};

const renderReview = (
  session: ReturnType<typeof reviewSetUp>['session'],
  summary: ReturnType<typeof reviewSetUp>['summary'] | null,
  explanation?: string[]
) =>
  renderToStaticMarkup(
    <GuidedReviewCard
      session={session}
      summary={summary}
      playerNames={{ black: 'Student', white: 'Rival' }}
      studentLevel="5k"
      progress={{ done: 4, total: 13 }}
      onPosition
      explanation={explanation}
      actions={reviewActions}
    />
  );

/** Visible text, with markup dropped. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

describe('the language switchers', () => {
  it('offer only the languages the app is translated into', () => {
    expect(SWITCHER_LOCALE_OPTIONS.map((locale) => locale.value)).toEqual(['en', 'zh', 'zh-TW', 'ko', 'ja']);
    // The stored setting still accepts the rest, so an earlier choice loads.
    expect(APP_LOCALE_OPTIONS.length).toBeGreaterThan(SWITCHER_LOCALE_OPTIONS.length);

    const settingsHtml = renderToStaticMarkup(<SettingsModal onClose={noop} />);
    const settingsSelect = settingsHtml.slice(settingsHtml.indexOf('id="settings-app-locale"'));
    const settingsOptions = [...settingsSelect.slice(0, settingsSelect.indexOf('</select>')).matchAll(/<option value="([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect(settingsOptions).toEqual(['en', 'zh', 'zh-TW', 'ko', 'ja']);

    const menuHtml = renderToStaticMarkup(<MenuDrawer {...menuProps} appLocale="en" onLocaleChange={noop} />);
    const menuSelect = menuHtml.slice(menuHtml.indexOf('id="menu-app-locale"'));
    const menuOptions = [...menuSelect.slice(0, menuSelect.indexOf('</select>')).matchAll(/<option value="([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect(menuOptions).toEqual(['en', 'zh', 'zh-TW', 'ko', 'ja']);

    // The desktop menu only renders once opened; it lists the same set.
    const switcher = render(<LanguageSwitcher appLocale="en" onLocaleChange={noop} />);
    fireEvent.click(switcher.container.querySelector('[data-language-switcher-button="true"]')!);
    const desktopOptions = [...switcher.container.querySelectorAll('[role="option"]')].map((option) =>
      option.getAttribute('data-language-option'));
    expect(desktopOptions).toEqual(['en', 'zh', 'zh-TW', 'ko', 'ja']);
  });

  it('label themselves in the language on screen', () => {
    setStoredLocale('ja');
    const html = renderToStaticMarkup(<LanguageSwitcher appLocale="ja" onLocaleChange={noop} />);

    expect(html).toContain('data-current-locale="ja"');
    expect(html).toContain('aria-label="JA、言語：日本語"');
    expect(html).toContain('title="言語：日本語"');
  });
});

describe('a stored language with no translation', () => {
  it('survives loading the settings', () => {
    // Offered by the switcher before it only listed translated languages; a
    // player who picked it must not lose the choice.
    expect(normalizeStoredSettings({ appLocale: 'fr' })?.appLocale).toBe('fr');
    expect(normalizeStoredSettings({ appLocale: 'de' })?.appLocale).toBe('de');
  });

  it('renders English, and the switcher says English rather than pretending', () => {
    setStoredLocale('fr');
    expect(resolveRenderedLocale('fr')).toBe('en');
    // What Layout writes into <html lang>.
    expect(getAppLocaleHtmlLang(resolveRenderedLocale('fr'))).toBe('en');

    const switcher = renderToStaticMarkup(<LanguageSwitcher appLocale="fr" onLocaleChange={noop} />);
    expect(switcher).toContain('data-current-locale="en"');
    expect(switcher).toContain('aria-label="EN, language: English"');
    expect(switcher).toContain('French has no translation yet, so the app is shown in English.');

    const menu = renderToStaticMarkup(<MenuDrawer {...menuProps} appLocale="fr" onLocaleChange={noop} />);
    expect(menu).toContain('French is not translated yet');
    expect(menu).toMatch(/<option value="en" lang="en" selected="">English<\/option>/);
    expect(menu).not.toContain('value="fr"');

    const home = renderToStaticMarkup(<MobileHome {...homeProps} />);
    expect(home).toContain('Continue board');
    expect(home).toContain('Shin Jinseo vs Ke Jie');

    // Nothing rewrote the stored choice.
    expect(useGameStore.getState().settings.appLocale).toBe('fr');
  });

  it('marks the page with the rendered language, not the stored one', async () => {
    // A screen reader reads <html lang>: English copy announced with a French
    // voice is what a stored-but-untranslated choice used to produce.
    setStoredLocale('fr');
    await renderLayout();
    expect(document.documentElement.lang).toBe('en');
    cleanup();

    setStoredLocale('ja');
    await renderLayout();
    expect(document.documentElement.lang).toBe(getAppLocaleHtmlLang('ja'));
  }, 30_000);
});

describe('translated surfaces', () => {
  it('asks the first-run question in Simplified Chinese', () => {
    setStoredLocale('zh');
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} />);

    expect(html).toContain('欢迎使用 Web KaTrain');
    expect(html).toContain('你对围棋了解多少？');
    expect(html).toContain('围棋新手');
    expect(html).toContain('段位棋手');
    expect(html).toContain('aria-label="跳过欢迎问题"');
    expect(html).toContain('>跳过</button>');
    // Test hooks are untouched.
    expect(html).toContain('data-first-run-choice="dan"');
    expect(html).toContain('data-first-run-skip="true"');
    expect(html).not.toContain('Welcome to Web KaTrain');

    expect(describeFirstRunSettings(getFirstRunOption('new').settings, 'zh')).toBe(
      '已设为简洁界面、教练式分析，并按20级的水平评判着法。可随时在“设置”中更改。'
    );
  });

  it('asks it in Traditional Chinese when reopened', () => {
    setStoredLocale('zh-TW');
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} reopened />);

    expect(html).toContain('選擇你的程度');
    expect(html).toContain('>取消</button>');
    expect(describeFirstRunSettings(getFirstRunOption('dan').settings, 'zh-TW')).toContain('1段');
  });

  it('lays out the phone home screen in Japanese', () => {
    setStoredLocale('ja');
    const html = renderToStaticMarkup(
      <MobileHome {...homeProps} onPractice={noop} practiceCardCount={4} practiceDueCount={2} quickNewGameHandicap={2} />
    );

    expect(html).toContain('Shin Jinseo 対 Ke Jie');
    expect(html).toContain('対局を続ける');
    expect(html).toContain('クイック新規対局');
    expect(html).toContain('19路盤・既定の設定');
    expect(html).toContain('aria-label="盤面に戻る"');
    expect(html).toContain('aria-label="開始または再開"');
    expect(html).toContain('aria-label="練習、復習するカード 2 枚"');
    expect(html).toContain('19路盤・2子局');
    expect(html).toContain('準備完了');
    expect(html).not.toContain('Continue board');
    expect(html).toContain('data-mobile-home="true"');
  });

  it('runs the guided review in Korean, from summary to verdict', () => {
    setStoredLocale('ko');
    const { nodes, summary, session } = reviewSetUp();

    const summaryText = text(renderReview(session, summary));
    expect(summaryText).toContain('대국 복기');
    expect(summaryText).toContain('핵심 장면 3개');
    expect(summaryText).toContain('실착');
    expect(summaryText).toContain('박빙');
    expect(summaryText).toContain('5급');
    expect(summaryText).toContain('복기 시작');

    const asking = goToGuidedReviewMoment(session, 0);
    expect(text(renderReview(asking, null))).toContain('핵심 장면 1/3 · 5수째, 흑 차례입니다. 어디에 두시겠어요? 답할 때까지');

    const moment = currentGuidedReviewMoment(asking)!;
    const verdict = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    const answered = recordGuidedReviewAnswer(asking, { verdict, guess: { x: 15, y: 3 } });
    const explanation = [
      translatePlural('ko', 'moment.reply.capture.white', 1, { move: 'K10', reply: 'R5', at: 'R4', count: '1' }),
    ];
    const html = renderReview(answered, null, explanation);
    expect(text(html)).toContain('찾았습니다. Q16 — 엔진의 최선수입니다. 정답!');
    expect(text(html)).toContain('흑이 K10에 두었습니다(실착). 5.0집과 승률 26% 손해입니다.');
    // A whole sentence in the card's language, so no English island around it.
    expect(text(html)).toContain('K10 이후, 백은 최선의 응수인 R5 착점으로 R4의 흑돌 1개를 따냅니다.');
    expect(html).not.toMatch(/lang="en"[^>]*data-guided-review-explanation|data-guided-review-explanation[^>]*lang="en"/);
    expect(html).toContain('data-guided-review-cost="true"');
  });

  it('closes the guided review in Simplified Chinese without a space between sentences', () => {
    setStoredLocale('zh');
    const { session } = reviewSetUp();
    const done = goToGuidedReviewMoment(session, session.moments.length);
    const html = renderReview(done, null);

    expect(text(html)).toContain('复盘完成：展示了 3 个关键时刻。');
    expect(text(html)).toContain('已跳过');
    // The result's class stays the English id the stylesheet knows.
    expect(html).toContain('guided-review-result--skipped');
  });

  it('opens the game report in Japanese', () => {
    // The store holds no game, so this is the report's frame and empty state.
    // It renders through a portal, onto the page rather than into its parent.
    setStoredLocale('ja');
    render(<GameReportModal onClose={noop} setReportHoverMove={noop} />);
    const visible = text(document.body.innerHTML);
    expect(visible).toContain('対局レポート');
    expect(visible).toContain('対局解析のまとめ');
    expect(visible).toContain('検討する手がありません');
    expect(visible).toContain('完了');
    expect(visible).not.toContain('Game Analysis Summary');
    expect(visible).not.toContain('No moves to review');
  });

  it('words the report figures in the reader\'s language', () => {
    const { nodes } = reviewedTwelveMoveGame();
    const report = computeGameReport({ currentNode: nodes[nodes.length - 1]!, thresholds: DEFAULT_EVAL_THRESHOLDS });
    const worst = sortMoveReportEntries(report.moveEntries, 'loss')[0]!;
    expect(describeReportSwing(worst, 'zh')).toMatch(/^(黑方|白方)/);
    expect(describeReportSwing(worst, 'zh')).not.toMatch(/[A-Za-z]{3,}/);
    expect(getPhaseLabel('endgame', 'ja')).toBe('ヨセ');
    expect(formatPolicyRank(undefined, 'ko')).toBe('순위 외');
    const focus = getReportStudyFocus({ reportsByPhase: { all: report }, locale: 'zh-TW' })!;
    for (const line of [focus.issueLabel, focus.beginnerTip, focus.proTip]) {
      expect(line).not.toMatch(/\b(Review|Replay|Filter|Tighten|Fix)\b/);
    }
  });

  it('opens Settings in Simplified Chinese at the top level, deeper controls marked as English', () => {
    setStoredLocale('zh');
    const html = renderToStaticMarkup(<SettingsModal onClose={noop} onChooseLevel={noop} />);
    const visible = text(html);

    for (const phrase of ['设置', '常规', 'AI/引擎', '快捷键', '使用体验', '外观', '显示坐标', '棋盘主题',
      '默认棋盘大小', '界面主题', '音效', '重新选择你的水平…']) {
      expect(visible).toContain(phrase);
    }
    expect(html).toContain('aria-label="关闭设置"');
    expect(html).toContain('placeholder="搜索设置"');
    for (const english of ['Show Coordinates', 'Appearance', 'Default Board Size', 'Sound Effects']) {
      expect(visible).not.toContain(english);
    }
    // The Input section's controls are not translated yet, and say so.
    expect(html).toMatch(/>输入<\/h3><div class="mt-4 space-y-4" lang="en">/);
  });

  it('sets up a new game in Japanese, the expert strategy knobs marked as English', () => {
    setStoredLocale('ja');
    const settings = useGameStore.getState().settings;
    const html = renderToStaticMarkup(
      <NewGameModal
        onClose={noop}
        onStart={noop}
        defaultKomi={6.5}
        defaultRules="japanese"
        defaultBoardSize={19}
        defaultHandicap={2}
        defaultInfo={{ blackName: '', whiteName: '', blackRank: '', whiteRank: '', event: '', date: '', place: '', gameName: '' }}
        defaultAiConfig={{ ...settings, opponent: 'white' } as AiConfigValues}
        defaultTimerConfig={{ mode: 'byo-yomi', mainTimeMinutes: 10, byoLengthSeconds: 30, byoPeriods: 5 }}
        defaultSetupPosition={{ enabled: false, untilMove: 100, targetAdvantage: 20 }}
        teachModeOn={false}
      />
    );
    const visible = text(html);

    for (const phrase of ['新規対局', '対局者と対局情報', 'あなたの名前（黒）', 'AI の名前（白）', 'コミ', '置き石',
      '星に置きます。白から打ちます。', 'AI が白', 'あなたは黒番です。', '打ちながら教えて', '持ち時間',
      '10 分 + 5 × 30 秒', '持ち時間の後、30 秒の秒読みが 5 回。', 'キャンセル', '開始']) {
      expect(visible).toContain(phrase);
    }
    for (const english of ['Players & game info', 'Handicap Stones', 'You play as', 'Teach me as I play', 'No timer', 'Cancel']) {
      expect(visible).not.toContain(english);
    }
    // What is still English says so, for screen readers and the browser.
    expect(html).toMatch(/<p class="text-xs ui-text-faint" lang="en">/);
    expect(html).toContain('role="radiogroup" aria-label="Choose a bot" lang="en"');
    expect(html).toMatch(/<div class="hidden" lang="en"><label for="new-game-ai-strategy"/);
  });
});
