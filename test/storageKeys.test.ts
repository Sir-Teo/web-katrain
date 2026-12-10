// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { Layout } from '../src/components/Layout';
import { useGameStore } from '../src/store/gameStore';
import { DESKTOP_VIEWPORT, freshTab, PHONE_VIEWPORT, renderApp, setViewport } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(path) ? [path] : [];
  });

const files = sources('src').map((path) => ({ path, source: readFileSync(path, 'utf8') }));

const STORED_KEY = /^web-katrain:[\w.-]+:v\d+$/;

/** Play a move, change a setting, and leave the page: what writes storage. */
const useTheApp = async () => {
  await act(async () => {
    useGameStore.getState().playMove(3, 3);
    useGameStore.getState().updateSettings({ soundEnabled: !useGameStore.getState().settings.soundEnabled });
    // Leaving the page writes the recovery copy at once, not half a second on.
    window.dispatchEvent(new Event('pagehide'));
  });
};

/** Make `localStorage` and `sessionStorage` throw on access, as a browser blocking site data does. */
const blockStorage = (): (() => void) => {
  const targets = [...new Set<object>([window, globalThis])];
  const restore: Array<() => void> = [];
  for (const target of targets) {
    for (const name of ['localStorage', 'sessionStorage'] as const) {
      const original = Object.getOwnPropertyDescriptor(target, name);
      Object.defineProperty(target, name, {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
      restore.push(() => {
        if (original) Object.defineProperty(target, name, original);
        else Reflect.deleteProperty(target, name);
      });
    }
  }
  return () => restore.reverse().forEach((undo) => undo());
};

/**
 * The site is served from a github.io user domain, where localStorage is shared
 * with every other project on it, so every key this app stores carries the
 * `web-katrain:` prefix. It also carries a version, because a stored value that
 * changes meaning has nowhere else to say so.
 */
describe('storage, as the app uses it', () => {
  afterEach(() => {
    cleanup();
  });
  afterAll(async () => {
    useGameStore.getState().resetGame();
    await freshTab();
  });

  it.each([
    ['desktop', DESKTOP_VIEWPORT],
    ['phone', PHONE_VIEWPORT],
  ] as const)('keys everything it stores web-katrain:<name>:v<n>, in the %s shell', async (_, viewport) => {
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(viewport);
    await useTheApp();

    const keys = [
      ...Object.keys(localStorage),
      ...Object.keys(sessionStorage),
    ];
    // The panels' open state, the settings, the recovery copy and the tab's id
    // are among them.
    expect(keys.length).toBeGreaterThanOrEqual(8);
    expect(keys.some((key) => key.includes('tab_auto_saved_game'))).toBe(true);
    expect(keys.filter((key) => !STORED_KEY.test(key))).toEqual([]);
  }, 30_000);

  it('starts, plays and saves when storage throws on access', async () => {
    // A browser that blocks site data makes the property itself throw (see
    // blockedStorage.test.ts). Every read and write goes through
    // utils/storage, which turns that into "nothing stored".
    await freshTab();
    useGameStore.getState().resetGame();
    setViewport(DESKTOP_VIEWPORT);
    const unblock = blockStorage();
    try {
      expect(() => window.localStorage, 'storage is blocked for this test').toThrow();
      const view = render(createElement(Layout));
      await waitFor(() => {
        if (!view.container.querySelector('.wk-dashboard')) throw new Error('the shell has not loaded');
      }, { timeout: 10_000 });
      await useTheApp();
      expect(useGameStore.getState().currentNode.move).not.toBeNull();
      expect(view.container.querySelector('.wk-dashboard')).not.toBeNull();
    } finally {
      unblock();
    }
  }, 30_000);
});

/*
 * The checks above see what one session writes. The code also stores the
 * library, the practice deck, the ladders and a dozen panel choices on paths
 * no test here walks, and the way it reaches storage is a property of the
 * code itself; only the code shows all of it.
 */
describe('stored keys', () => {
  it('code rule: every key the code stores is namespaced and versioned', () => {
    const suspicious: string[] = [];
    for (const { path, source } of files) {
      if (path.endsWith('storage.ts')) continue;
      for (const match of source.matchAll(/(?:localStorage|sessionStorage)\.(?:get|set|remove)Item\(\s*'([^']+)'/g)) {
        suspicious.push(`${path}: ${match[1]}`);
      }
      // Only constants that actually reach localStorage. An IndexedDB record id
      // is namespaced by the database it lives in, and a URL fragment key is
      // not storage at all.
      for (const match of source.matchAll(/const (\w*KEY)\s*=\s*'([^']+)'/g)) {
        const [, name, key] = match as unknown as [string, string, string];
        const reachesStorage = new RegExp(
          `(?:read|write|remove)(?:Local|Session)Storage\\(\\s*${name}\\b`,
        ).test(source);
        if (!reachesStorage) continue;
        if (STORED_KEY.test(key)) continue;
        suspicious.push(`${path}: ${key}`);
      }
      // And a key written straight into a helper call, which the rendered
      // check above caught and this sweep did not.
      for (const match of source.matchAll(/(?:read|write|remove)(?:Local|Session)Storage\(\s*'([^']+)'/g)) {
        if (!STORED_KEY.test(match[1]!)) suspicious.push(`${path}: ${match[1]}`);
      }
    }

    expect(suspicious, 'these keys are not web-katrain:<name>:v<n>').toEqual([]);
  });

  it('code rule: storage is reached through the guarded helpers', () => {
    // A blocked-site-data browser makes `localStorage` a throwing getter, not a
    // missing one, so every access goes through utils/storage — which is also
    // the only place that knows how to fall back.
    const raw = files
      .filter(({ path }) => !path.endsWith('storage.ts'))
      .flatMap(({ path, source }) =>
        [...source.matchAll(/(?:window\.)?(?:localStorage|sessionStorage)\.\w+\(/g)]
          .map((match) => `${path}: ${match[0]}`));

    expect(raw, 'use readLocalStorage / writeLocalStorage instead').toEqual([]);
  });

  it('code rule: the sweep reads enough of the app to be checking anything', () => {
    const keys = files.flatMap(({ source }) => [...source.matchAll(/'(web-katrain:[^']+)'/g)].map((m) => m[1]!));

    expect(new Set(keys).size).toBeGreaterThanOrEqual(25);
  });
});
