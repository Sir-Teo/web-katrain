// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { syncThemeColorMeta } from '../src/utils/themeColor';
import { PREFERS_DARK_MEDIA_QUERY } from '../src/utils/uiThemes';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

/**
 * A stand-in for the two document pieces the helper touches. The helper reads
 * its styles through doc.defaultView precisely so a caller can supply one.
 */
function fakeDocument(barColor: string, existing?: string) {
  const meta = existing === undefined ? null : { name: 'theme-color', content: existing };
  const created: Array<{ name: string; content: string }> = [];
  const appended: unknown[] = [];
  const doc = {
    documentElement: {},
    defaultView: {
      getComputedStyle: () => ({
        getPropertyValue: (prop: string) => (prop === '--ui-bar' ? barColor : ''),
      }),
    },
    querySelector: () => meta,
    createElement: () => {
      const el = { name: '', content: '' };
      created.push(el);
      return el;
    },
    head: { appendChild: (el: unknown) => appended.push(el) },
  };
  return { doc, meta, created, appended };
}

const run = (barColor: string, existing?: string) => {
  const parts = fakeDocument(barColor, existing);
  syncThemeColorMeta(parts.doc as unknown as Document);
  return parts;
};

describe('theme-color follows the chosen theme', () => {
  it('writes the current --ui-bar into the existing tag', () => {
    const { meta } = run('#141815', '#101827');
    expect(meta?.content).toBe('#141815');
  });

  it('trims what the cascade hands back', () => {
    const { meta } = run('  #f0f3f8  ', '#141815');
    expect(meta?.content).toBe('#f0f3f8');
  });

  it('leaves the shipped value alone before the stylesheet lands', () => {
    // An unresolved custom property reads as the empty string, and an empty
    // content attribute is worse than a stale one.
    const { meta } = run('', '#141815');
    expect(meta?.content).toBe('#141815');
  });

  it('adds the tag when a document has none', () => {
    const { created, appended } = run('#141815');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ name: 'theme-color', content: '#141815' });
    expect(appended).toEqual(created);
  });

  it('does nothing without a view to read styles from', () => {
    const doc = { documentElement: {}, defaultView: null } as unknown as Document;
    expect(() => syncThemeColorMeta(doc)).not.toThrow();
  });
});

describe('with the app’s stylesheets', () => {
  let removeSheets: () => void = () => undefined;
  beforeAll(preloadLayout, 60_000);
  beforeEach(() => {
    removeSheets = installAppStylesheets();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    removeSheets();
    act(() => {
      useGameStore.getState().updateSettings({ uiTheme: 'noir' });
    });
  });

  /** A theme's chrome colours, as the stylesheet resolves them. */
  const themeColors = (theme: string | null) => {
    if (theme) document.documentElement.dataset.uiTheme = theme;
    else delete document.documentElement.dataset.uiTheme;
    const root = document.documentElement;
    return { bar: computed(root, '--ui-bar'), bg: computed(root, '--ui-bg') };
  };
  const themeColorTag = () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;

  describe('the shipped values match the default theme', () => {
    it('paints the pre-JS chrome and the splash in the default theme', () => {
      // Nothing reads these until the app boots, so they have to be right on
      // their own: #101827 belonged to no theme at all.
      const { bar, bg } = themeColors(null);
      expect(bar).toMatch(/^#[0-9a-f]+$/i);
      expect(themeColors('noir')).toEqual({ bar, bg });
      const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
      expect(readFileSync('index.html', 'utf8')).toContain(`<meta name="theme-color" content="${bar}" />`);
      expect(manifest.theme_color).toBe(bar);
      expect(manifest.background_color).toBe(bg);
    });
  });

  describe('the app keeps the tag in step', () => {
    it('syncs on a theme change', async () => {
      await renderLayout();
      const bars = new Set<string>();
      for (const uiTheme of ['light', 'kaya', 'studio', 'noir'] as const) {
        act(() => {
          useGameStore.getState().updateSettings({ uiTheme });
        });
        const { bar } = themeColors(uiTheme);
        expect(themeColorTag(), uiTheme).toBe(bar);
        bars.add(bar);
      }
      expect(bars.size).toBeGreaterThan(1);
    }, 30_000);

    it('syncs when the device scheme flips under the system theme', async () => {
      // The 'system' listener re-resolves the theme, so it has to re-read too.
      const scheme = Object.assign(new EventTarget(), { matches: true, media: PREFERS_DARK_MEDIA_QUERY });
      const matchMedia = window.matchMedia.bind(window);
      vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
        query === PREFERS_DARK_MEDIA_QUERY ? (scheme as unknown as MediaQueryList) : matchMedia(query));
      await renderLayout();
      act(() => {
        useGameStore.getState().updateSettings({ uiTheme: 'system' });
      });
      expect(themeColorTag()).toBe(themeColors('noir').bar);

      scheme.matches = false;
      act(() => {
        scheme.dispatchEvent(new Event('change'));
      });
      expect(document.documentElement.dataset.uiTheme).toBe('light');
      expect(themeColorTag()).toBe(themeColors('light').bar);
    }, 30_000);
  });
});
