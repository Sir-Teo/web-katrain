import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AnalysisExperienceToggle } from '../src/components/AnalysisExperienceToggle';
import { MobileTabBar } from '../src/components/layout/MobileTabBar';
import { RememberPositionButton } from '../src/components/RememberPositionButton';
import { ReviewGameEntryView } from '../src/components/ReviewGameEntry';
import { TenukiRow } from '../src/components/TenukiRow';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId, CandidateMove } from '../src/types';
import { computeTenukiValue, summarizeTenukiRow, type TenukiAnalysisState } from '../src/utils/tenukiValue';

/**
 * The analysis sidebar's shared controls under a locale: the detail toggle,
 * the Review game entry, play-elsewhere and remember-position, which sit in
 * both the desktop dashboard and the phone panel; and the phone's tab bar
 * under them.
 */
const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  setStoredLocale('en');
});

const noop = () => undefined;

describe('the analysis sidebar controls under a locale', () => {
  it('names the detail toggle and its two levels in Japanese', () => {
    setStoredLocale('ja');
    const html = renderToStaticMarkup(<AnalysisExperienceToggle />);
    expect(html).toContain('aria-label="解析の詳しさ"');
    expect(html).toContain('>コーチ<');
    expect(html).toContain('>プロ<');
    expect(html).not.toContain('Analysis detail');
  });

  it('shows the Review game entry and its progress in Chinese', () => {
    setStoredLocale('zh');
    const idle = renderToStaticMarkup(
      <ReviewGameEntryView
        variant="panel"
        status="idle"
        readFirst={false}
        onReview={noop}
        onToggleReadFirst={noop}
        onEndReview={noop}
      />,
    );
    expect(idle).toContain('复盘本局');
    expect(idle).toContain('先自己想');
    expect(idle).toContain('找出决定胜负的时刻，问你当时会怎么下。');

    const analyzing = renderToStaticMarkup(
      <ReviewGameEntryView
        variant="dashboard"
        status="analyzing"
        progress={{ done: 31, total: 100, phase: 'keyMoves' }}
        readFirst
        onReview={noop}
        onToggleReadFirst={noop}
        onEndReview={noop}
      />,
    );
    expect(analyzing).toContain('关键手… 31%');
    expect(analyzing).toContain('结束复盘');
    expect(analyzing).toContain('>更多<');
    expect(analyzing).not.toMatch(/Review game|Read first|End review/);
  });

  it('labels play-elsewhere and remember-position in Korean', () => {
    setStoredLocale('ko');
    const tenuki = renderToStaticMarkup(<TenukiRow />);
    expect(tenuki).toContain('손뺄 수 있을까?');
    expect(tenuki).toContain('먼저 이 국면을 분석하세요.');
    const remember = renderToStaticMarkup(<RememberPositionButton variant="dashboard" />);
    expect(remember).toContain('aria-label="이 국면 기억하기"');
    expect(remember).toContain('title="연습에 저장하려면 먼저 이 국면을 분석하세요"');
  });

  it('names the phone tabs and counts the notes badge in Japanese', () => {
    setStoredLocale('ja');
    const html = renderToStaticMarkup(<MobileTabBar activeTab="board" onTabChange={noop} commentBadge={3} />);
    expect(html).toContain('aria-label="主な画面"');
    expect(html).toContain('>碁盤<');
    expect(html).toContain('>ライブラリ<');
    expect(html).toContain('aria-label="検討、コメント 3 件"');
    expect(html).not.toMatch(/>(Board|Tree|Review|Library)</);
  });

  it('prices the point in Traditional Chinese, with the opponent’s reply as its own sentence', () => {
    const tenuki: TenukiAnalysisState = {
      nodeId: 'n1',
      status: 'ready',
      sideToMove: 'black',
      value: computeTenukiValue({ sideToMove: 'black', scoreLeadNow: 4, scoreLeadAfterPass: -6 }),
      followUp: { x: 15, y: 3, order: 0 } as CandidateMove,
      afterPass: null,
    };
    const row = summarizeTenukiRow({ tenuki, hasAnalysis: true, formatPoint: () => 'Q16', locale: 'zh-TW' });
    expect(row.buttonLabel).toBe('可以脫先嗎？');
    expect(row.summary).toBe('先下這裡大約價值 10.0 目。對手會下 Q16。');
    expect(summarizeTenukiRow({ tenuki, hasAnalysis: true, formatPoint: () => 'Q16' }).summary).toBe(
      'Playing here first is worth about 10.0 points. Opponent takes Q16.',
    );
  });
});
