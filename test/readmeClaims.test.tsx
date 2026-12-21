import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';

/**
 * The README enumerates things the code decides, and both had drifted: the AI
 * strategy list omitted `human` entirely, and the offline line still described
 * the precache as it was before it was trimmed to one WASM build and the
 * default board only.
 */
const readme = readFileSync('README.md', 'utf8');
const serviceWorker = readFileSync('public/sw.js', 'utf8');

/** Every strategy Settings offers in its AI strategy picker. */
const strategiesInCode = (): string[] => {
  const html = renderToStaticMarkup(<SettingsModal onClose={() => undefined} focusModel />);
  const select = /<select[^>]*id="settings-ai-strategy"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1];
  expect(select, 'AI strategy picker not rendered').toBeDefined();
  const values = [...select!.matchAll(/<option[^>]*value="([a-z]+)"/g)].map((m) => m[1]!).sort();
  expect(values.length).toBeGreaterThan(10);
  return values;
};

describe('the README describes the app that exists', () => {
  it('names every AI strategy the app offers', () => {
    const documented = new Set([...readme.matchAll(/`([a-z]+)`/g)].map((m) => m[1]!));
    const missing = strategiesInCode().filter((name) => !documented.has(name));

    expect(missing, `strategies the README never names: ${missing.join(', ')}`).toEqual([]);
  });

  it('does not promise more offline caching than the service worker does', () => {
    // The native engine, its relaxed SIMD build and the threaded TensorFlow.js backend.
    const precache = serviceWorker.slice(
      serviceWorker.indexOf('const PRECACHE_URLS'),
      serviceWorker.indexOf('];', serviceWorker.indexOf('const PRECACHE_URLS')),
    );
    expect(precache.match(/\.wasm'/g) ?? []).toHaveLength(3);
    expect(precache).toContain('./native/katago.wasm');
    expect(precache).toContain('./native/katago-relaxed.wasm');

    // Scoped to the sentence about the service worker: elsewhere the README
    // talks about the build copying all three builds into `public/tfjs/`,
    // which is still true.
    const offline = readme.slice(readme.indexOf('The production service worker precaches'));
    // Markdown wraps the sentence across lines, so compare on one line.
    const bullet = offline.slice(0, offline.indexOf('\n\n')).replace(/\s+/g, ' ');
    expect(bullet).toContain('KataGo C++ module');
    expect(bullet).toContain('relaxed SIMD');
    expect(bullet).toContain('the one TensorFlow.js WASM build this deployment can run');
    expect(bullet).not.toMatch(/WASM files|board assets are cached/);
  });
});
