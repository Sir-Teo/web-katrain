import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SETTINGS_STORAGE_KEY } from '../src/store/settingsPersistence';
import { PREFERS_DARK_MEDIA_QUERY, UI_THEME_OPTIONS, resolveUiTheme } from '../src/utils/uiThemes';

const html = readFileSync('index.html', 'utf8');
const script = html.match(/<script data-theme-bootstrap>([\s\S]*?)<\/script>/)?.[1] ?? '';

/** Run index.html's inline script against a stored value and a colour-scheme preference. */
function bootstrap(stored: string | null, prefersDark: boolean | null, throwOnRead = false) {
  const attributes = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => {
      if (throwOnRead) throw new Error('blocked');
      return key === SETTINGS_STORAGE_KEY ? stored : null;
    },
  };
  const window = prefersDark === null
    ? {}
    : { matchMedia: (query: string) => ({ matches: query === PREFERS_DARK_MEDIA_QUERY && prefersDark }) };
  const document = { documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) } };
  new Function('localStorage', 'window', 'document', script)(localStorage, window, document);
  return { theme: attributes.get('data-ui-theme'), density: attributes.get('data-ui-density') };
}

describe('the saved theme applies before React paints', () => {
  it('is an inline script in the head, ahead of the app bundle', () => {
    expect(script).not.toBe('');
    expect(html.indexOf('data-theme-bootstrap')).toBeLessThan(html.indexOf('</head>'));
    expect(html.indexOf('data-theme-bootstrap')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    expect(script).toContain(`'${SETTINGS_STORAGE_KEY}'`);
  });

  it('applies a saved theme and density', () => {
    expect(bootstrap(JSON.stringify({ uiTheme: 'light', uiDensity: 'large' }), true)).toEqual({ theme: 'light', density: 'large' });
    expect(bootstrap(JSON.stringify({ uiTheme: 'kaya' }), false)).toEqual({ theme: 'kaya', density: 'comfortable' });
  });

  it('knows every theme the app offers', () => {
    for (const { value } of UI_THEME_OPTIONS) {
      expect(bootstrap(JSON.stringify({ uiTheme: value }), false).theme).toBe(resolveUiTheme(value, false));
      expect(bootstrap(JSON.stringify({ uiTheme: value }), true).theme).toBe(resolveUiTheme(value, true));
    }
  });

  it('resolves System against the device, dark when it cannot tell', () => {
    expect(bootstrap(null, false).theme).toBe('light');
    expect(bootstrap(null, true).theme).toBe('noir');
    expect(bootstrap(null, null).theme).toBe('noir');
  });

  it('ignores anything it does not recognise', () => {
    expect(bootstrap(JSON.stringify({ uiTheme: 'nope', uiDensity: 7 }), false)).toEqual({ theme: 'light', density: 'comfortable' });
    expect(bootstrap('{not json', true).theme).toBe('noir');
    expect(bootstrap('[]', false).theme).toBe('light');
    expect(bootstrap(null, false, true).theme).toBe('light');
  });
});
