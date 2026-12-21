// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, render } from '@testing-library/react';
import React, { Profiler } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Timer } from '../src/components/Timer';
import { useDocumentFlag } from '../src/hooks/useDocumentFlag';
import { useGameStore } from '../src/store/gameStore';
import { createLibraryItem, loadLibrary, updateStoredLibrary } from '../src/utils/library';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, settle } from './helpers/renderLayout';

/**
 * The board, counted: it is memoised, so it renders again only when Layout
 * hands it new props -- which a new dead-stone set every move did.
 */
const board = vi.hoisted(() => ({ renders: 0 }));
vi.mock('../src/components/GoBoard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/GoBoard')>();
  const Counted = (props: React.ComponentProps<typeof actual.GoBoard>) => {
    board.renders += 1;
    return React.createElement(actual.GoBoard, props);
  };
  return { ...actual, GoBoard: React.memo(Counted) };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('page-wide style cost', () => {
  it('code rule: index.css keys page-level rules on <html> flags, never :has() on the root or body', () => {
    // Six such rules restyled the whole document on every DOM change: 4.9ms of
    // style recalculation per step through a game, 0.45ms without them.
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).not.toMatch(/:root(?:\[[^\]]*\])*:has\(/);
    expect(css).not.toMatch(/\bbody:has\(/);
  });

  it('code rule: no stylesheet ends a :has() selector in a bare `*`', () => {
    // `.settings-section > div:has(> .settings-row) > *` restyled every element
    // on the page whenever a node was inserted anywhere, Settings open or not:
    // 3.5ms per insertion on a desktop layout, 0.2ms without it.
    const sheets = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));
    expect(sheets.length).toBeGreaterThan(1);
    for (const sheet of sheets) {
      const css = readFileSync(`src/${sheet}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const offenders = [...css.matchAll(/[^{};]+(?=\{)/g)]
        .flatMap(([selectors]) => selectors.split(/,(?![^(]*\))/))
        .filter((selector) => /:has\(.*[\s>+~]\*\s*$/s.test(selector));
      expect(offenders, sheet).toEqual([]);
    }
  });

  it('puts a component’s flag on <html> while it is mounted, for those rules to key on', () => {
    const Flagged = ({ value }: { value: string | null }) => {
      useDocumentFlag('cost-probe', value);
      return null;
    };
    const view = render(<Flagged value="open" />);
    expect(document.documentElement.getAttribute('data-cost-probe')).toBe('open');
    view.rerender(<Flagged value={null} />);
    expect(document.documentElement.hasAttribute('data-cost-probe')).toBe(false);
    view.rerender(<Flagged value="closed" />);
    view.unmount();
    expect(document.documentElement.hasAttribute('data-cost-probe')).toBe(false);
  });
});

describe('re-renders per move', () => {
  beforeAll(preloadLayout, 60_000);

  it('renders the board once for a move, not again to replace an empty dead-stone set', async () => {
    // A new Set each move re-rendered the whole app a second time per step,
    // and redrew the stones with it.
    const { Layout } = await import('../src/components/Layout');
    await act(async () => {
      render(<Layout />);
    });
    await settle(5);
    act(() => {
      useGameStore.getState().playMove(3, 3);
    });
    await settle(5);

    board.renders = 0;
    act(() => {
      useGameStore.getState().playMove(15, 15);
    });
    await settle(5);
    expect(useGameStore.getState().moveHistory).toHaveLength(2);
    // Once, for the move itself; not a second time for an empty set.
    expect(board.renders).toBe(1);
  });

  it('keeps the clock display when a tick changes nothing', () => {
    // 142 commits in 10 idle seconds, from a 70ms tick: the clock ticks while
    // it is running, but looking at an earlier move charges no one, so every
    // tick there reads the same.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] });
    act(() => {
      useGameStore.getState().resetGame();
      useGameStore.getState().playMove(3, 3);
      useGameStore.getState().playMove(15, 15);
      useGameStore.getState().navigateBack();
      useGameStore.setState((state) => ({
        timerPaused: false,
        settings: { ...state.settings, timerMainTimeMinutes: 10, timerByoLengthSeconds: 30, timerByoPeriods: 5 },
      }));
    });
    let commits = 0;
    const view = render(
      <Profiler id="clock" onRender={() => (commits += 1)}>
        <Timer variant="status" />
      </Profiler>,
    );
    const shown = () => view.container.textContent;
    const before = shown();
    expect(before).toContain('10:00');

    commits = 0;
    // Two seconds of the 70ms tick, each tick on its own as in the browser.
    for (let elapsed = 0; elapsed < 2_000; elapsed += 70) {
      act(() => {
        vi.advanceTimersByTime(70);
      });
    }
    // About 28 ticks, and at most the first one committed.
    expect(shown()).toBe(before);
    expect(commits).toBeLessThanOrEqual(1);
    act(() => {
      useGameStore.setState({ timerPaused: true });
    });
  });
});

/** Count the read-write transactions opened on the fake database. */
function countWrites(idb: ReturnType<typeof createFakeIdb>) {
  const writes = { count: 0 };
  type Db = { transaction: (names: string | string[], mode?: string) => unknown };
  const factory = idb.factory as { open: (name?: string) => Record<string, unknown> };
  const open = factory.open;
  factory.open = (name) => {
    const request = open(name);
    let onsuccess: (() => void) | undefined;
    Object.defineProperty(request, 'onsuccess', {
      configurable: true,
      get: () => onsuccess,
      set: (handler: () => void) => {
        onsuccess = () => {
          const db = request.result as Db;
          const transaction = db.transaction.bind(db);
          db.transaction = (names, mode) => {
            if (mode === 'readwrite') writes.count += 1;
            return transaction(names, mode);
          };
          handler();
        };
      },
    });
    return request;
  };
  return writes;
}

describe('library writes', () => {
  it('skips rewriting the store when an update changed nothing', async () => {
    // Opening the Library cleared and re-put every record: 2.6s to rows at 3,000 games.
    const idb = createFakeIdb();
    const writes = countWrites(idb);
    vi.stubGlobal('indexedDB', idb.factory);
    await updateStoredLibrary((items) => ({ items: [createLibraryItem('Kept', '(;GM[1]FF[4]SZ[19];B[pd])', null), ...items], result: null }));
    expect(writes.count).toBeGreaterThan(0);

    writes.count = 0;
    await updateStoredLibrary((items) => ({ items, result: null }));
    expect(writes.count).toBe(0);
    expect((await loadLibrary()).map((item) => item.name)).toContain('Kept');
  });
});
