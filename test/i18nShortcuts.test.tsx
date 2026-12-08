import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { KeyboardHelpModal } from '../src/components/KeyboardHelpModal';
import { ShortcutSettingsPanel } from '../src/components/ShortcutSettingsPanel';
import { en } from '../src/i18n/messages/en';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import {
  EDIT_TOOL_SHORTCUT_DEFINITIONS,
  SHORTCUT_DEFINITIONS,
  filterShortcutGroups,
  getShortcutGroups,
  shortcutDisplay,
  shortcutLabel,
} from '../src/utils/shortcuts';

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeAll(async () => {
  await Promise.all((['zh', 'zh-TW', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  setStoredLocale('en');
});

describe('shortcut names', () => {
  const definitions = [...SHORTCUT_DEFINITIONS, ...EDIT_TOOL_SHORTCUT_DEFINITIONS];

  it('has a catalog entry for every command, in the words the definition uses', () => {
    const catalog = en as Record<string, string>;
    for (const shortcut of definitions) {
      expect(catalog[`shortcuts.label.${shortcut.id}`], shortcut.id).toBe(shortcut.label);
    }
  });

  it('names a command in the reader’s language', () => {
    const pass = definitions.find((shortcut) => shortcut.id === 'pass')!;
    expect(shortcutLabel(pass)).toBe('Pass');
    expect(shortcutLabel(pass, 'ja')).toBe('パス');
    expect(shortcutLabel(definitions.find((shortcut) => shortcut.id === 'rotate-board')!, 'ko')).toBe('바둑판 회전');
    expect(shortcutDisplay(null, 'zh')).toBe('已停用');
  });

  it('finds a command by its translated name, and still by its English one', () => {
    const groups = getShortcutGroups({});
    const ids = (query: string, locale: AppLocaleId) =>
      filterShortcutGroups(groups, query, locale).flatMap((group) => group.shortcuts.map((shortcut) => shortcut.id));
    expect(ids('旋转棋盘', 'zh')).toContain('rotate-board');
    expect(ids('形勢判断', 'ja')).toContain('toggle-scoring');
    expect(ids('rotate', 'zh-TW')).toContain('rotate-board');
  });
});

describe('Settings shortcut editor', () => {
  it('renders in Traditional Chinese, down to the command names and groups', () => {
    setStoredLocale('zh-TW');
    const html = renderToStaticMarkup(<ShortcutSettingsPanel />);
    const visible = text(html);

    for (const phrase of ['快速鍵編輯器', '導覽', '上一手', '旋轉棋盤', '對局報告', '錄製', '停用', '重設']) {
      expect(visible).toContain(phrase);
    }
    expect(html).toContain('placeholder="搜尋快速鍵"');
    expect(html).toContain('aria-label="為「上一手」錄製快速鍵"');
    for (const english of ['Shortcut Editor', 'Previous move', 'Rotate board', 'Record shortcut for']) {
      expect(html).not.toContain(english);
    }
  });
});

describe('keyboard help', () => {
  it('lists the commands and their groups in the reader’s language', () => {
    setStoredLocale('ja');
    const visible = text(renderToStaticMarkup(<KeyboardHelpModal onClose={() => undefined} />));
    const pass = SHORTCUT_DEFINITIONS.find((shortcut) => shortcut.id === 'pass')!;
    const rotate = SHORTCUT_DEFINITIONS.find((shortcut) => shortcut.id === 'rotate-board')!;
    expect(visible).toContain(shortcutLabel(pass, 'ja'));
    expect(visible).toContain(shortcutLabel(rotate, 'ja'));
    expect(visible).not.toContain('Rotate board');
    expect(visible).not.toContain('Previous move');
  });
});
