import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';
import { ModelTierPickerView } from '../src/components/ModelTierPicker';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { describeHandicapPda } from '../src/utils/handicapAi';
import { searchAvailableSettings, searchSettings, SETTINGS_SEARCH_INDEX } from '../src/utils/settingsSearch';

/**
 * Settings below its headings, under each locale: the locale comes from the
 * store, as in the app, and every string goes through `useT`.
 */
const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  setStoredLocale('en');
});

describe('Settings, below the headings', () => {
  it('translates the General tab’s timer, input and rules controls in Simplified Chinese', () => {
    setStoredLocale('zh');
    const visible = text(renderToStaticMarkup(<SettingsModal onClose={noop} />));

    for (const phrase of ['基本用时（分）', '读秒次数', '手柄导航', '触摸振动', '载入 SGF 时快速解析', 'GIB / NGF 编码',
      '自动：先试 UTF-8，再试韩文', '变化图动画手数', '日本规则（KaTrain 默认）', '舒适']) {
      expect(visible).toContain(phrase);
    }
    for (const english of ['Main Time (min)', 'Gamepad Navigation', 'Load SGF Rewind', 'PV Animation Moves', 'KaTrain default']) {
      expect(visible).not.toContain(english);
    }
  });

  it('translates the AI and KataGo tab in Japanese', () => {
    setStoredLocale('ja');
    // The default bot is the rank strategy: it plays from the policy, so it has a rank instead of a think time.
    const html = renderToStaticMarkup(<SettingsModal onClose={noop} focusModel />);
    const visible = text(html);

    for (const phrase of ['戦略', '推定棋力', '級位', 'ネットワークの方策で打ちます', 'バックエンド', '確実な CPU 経路', 'おすすめ', '訪問数',
      '簡易検討の深さ', 'エンジンの詳細設定', 'モデルの URL', '重みをアップロード', '公式モデルのダウンロード',
      'ローカルの KataGo', '接続をテスト']) {
      expect(visible).toContain(phrase);
    }
    for (const english of ['Kyu Rank', 'Estimated strength', 'Reliable CPU path', 'Upload Weights', 'Test connection']) {
      expect(visible).not.toContain(english);
    }
    // Only the language menu's English option is marked English now.
    expect(html).not.toMatch(/<div[^>]* lang="en"/);
  });

  it('names the networks and their sizes in Korean', () => {
    setStoredLocale('ko');
    const html = renderToStaticMarkup(
      <ModelTierPickerView
        activeTier="quick"
        manifest={null}
        cached={new Set()}
        speed={null}
        download={null}
        error={null}
        onChoose={noop}
        onCancel={noop}
      />
    );
    const visible = text(html);
    for (const phrase of ['네트워크', '빠름', '균형', '강력', '이 사이트에 없음', '내려받은 네트워크는 오프라인에서도 쓸 수 있습니다.']) {
      expect(visible).toContain(phrase);
    }
    expect(visible).not.toContain('Not on this site');
  });

  it('explains KataHandicap’s search advantage in each language', () => {
    expect(describeHandicapPda(1.3)).toBe('Reads the position as if Black had 1.30 doublings more search.');
    expect(describeHandicapPda(-1.3, 'zh-TW')).toContain('白方');
    expect(describeHandicapPda(0, 'ja')).toBe('対等に読みます — ボットはふだんどおりに打ちます。');
  });
});

describe('Settings search in other languages', () => {
  const ids = (query: string, locale: AppLocaleId) => searchSettings(query, SETTINGS_SEARCH_INDEX, 8, locale).map((entry) => entry.id);

  it('finds a setting by the words on screen', () => {
    expect(ids('显示坐标', 'zh')).toContain('settings-show-coordinates');
    expect(ids('讀秒', 'zh-TW')).toContain('settings-byo-length');
    expect(ids('思考時間', 'ja')).toContain('settings-ai-think-time');
    expect(ids('방문 수', 'ko')).toContain('settings-katago-visits');
  });

  it('still answers to English words and keywords under another language', () => {
    expect(ids('coordinates', 'ja')).toContain('settings-show-coordinates');
    expect(ids('webgpu', 'zh')).toContain('settings-katago-backend');
    expect(ids('colorblind', 'ko')).toContain('settings-analysis-evaluation-theme');
  });

  it('filters by strategy the same way in every language', () => {
    expect(searchAvailableSettings('级位', 'rank', SETTINGS_SEARCH_INDEX, 8, 'zh').map((entry) => entry.id)).toContain('settings-ai-rank-kyu');
    expect(searchAvailableSettings('级位', 'simple', SETTINGS_SEARCH_INDEX, 8, 'zh')).toEqual([]);
  });

  it('gives each result the catalog key its control renders', () => {
    setStoredLocale('ja');
    const html = renderToStaticMarkup(<SettingsModal onClose={noop} />);
    // The results list only renders for a typed query; the index entries carry the key it renders.
    expect(SETTINGS_SEARCH_INDEX.find((entry) => entry.id === 'settings-katago-visits')?.labelKey).toBe('settings.visits');
    expect(html).toContain('placeholder="設定を検索"');
  });
});
