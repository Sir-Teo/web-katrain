// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshTab, renderApp } from './helpers/renderApp';
import {
  MAX_RECENT_COMMANDS,
  RECENT_COMMANDS_STORAGE_KEY,
  addRecentCommandId,
  normalizeCommandQuery,
  orderCommandsByRecency,
  readRecentCommandIds,
  scoreCommandMatch,
  writeRecentCommandIds,
} from '../src/utils/commandPalette';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

describe('command palette search', () => {
  const saveCopy = {
    label: 'Save copy to library',
    category: 'File',
    id: 'save-library',
    shortcut: 'Ctrl+Shift+S',
    keywords: ['archive', 'collection'],
  };
  const matches = (query: string) => scoreCommandMatch(saveCopy, query) !== null;

  it('normalizes surrounding whitespace and case', () => {
    expect(normalizeCommandQuery('  Save Copy  ')).toBe('save copy');
  });

  it('matches multi-word queries in any order', () => {
    expect(matches('library save')).toBe(true);
    expect(matches('collection copy')).toBe(true);
  });

  it('matches shortcuts whether users include plus signs or spaces', () => {
    expect(matches('ctrl+shift+s')).toBe(true);
    expect(matches('ctrl shift s')).toBe(true);
  });

  it('requires every query token to match', () => {
    expect(matches('save photo')).toBe(false);
  });

  it('scores label hits before incidental keyword matches', () => {
    const shapeCoach = scoreCommandMatch({
      id: 'toggle-shape-coach',
      label: 'Show Shape Coach',
      category: 'Analysis',
      keywords: ['pattern', 'study'],
    }, 'shape');
    const fastDepth = scoreCommandMatch({
      id: 'set-live-mcts-depth-16',
      label: 'Set live analysis depth: Fast',
      category: 'Analysis',
      keywords: ['Quick shape checks with minimal waiting.'],
    }, 'shape');

    expect(shapeCoach).not.toBeNull();
    expect(fastDepth).not.toBeNull();
    expect(shapeCoach!).toBeLessThan(fastDepth!);
  });

  it('keeps shortcut hits ranked as strong direct matches', () => {
    const shortcutScore = scoreCommandMatch({
      id: 'save-library',
      label: 'Save copy to library',
      category: 'File',
      shortcut: 'Ctrl+Shift+S',
      keywords: ['archive', 'collection'],
    }, 'ctrl shift s');
    const keywordScore = scoreCommandMatch({
      id: 'toggle-shortcut-display',
      label: 'Show shortcut labels',
      category: 'View',
      keywords: ['ctrl shift s'],
    }, 'ctrl shift s');

    expect(shortcutScore).not.toBeNull();
    expect(keywordScore).not.toBeNull();
    expect(shortcutScore!).toBeLessThan(keywordScore!);
  });

  it('exposes Shape Coach as a searchable learning command', async () => {
    await freshTab();
    await renderApp();
    const optionsFor = async (query: string) => {
      const box = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 5_000 });
      await act(async () => {
        fireEvent.change(box, { target: { value: query } });
      });
      return screen.queryAllByRole('option').map((option) => option.getAttribute('aria-label') ?? '');
    };
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    });

    // Found by what a learner would type, not only by its name.
    for (const query of ['shape coach', 'move names', 'joseki', 'sensei']) {
      expect((await optionsFor(query)).some((label) => /^(Show|Hide) Shape Coach,/.test(label)), query).toBe(true);
    }

    // It names what it will do, and running it flips the name.
    const before = (await optionsFor('shape coach')).find((label) => label.includes('Shape Coach'))!;
    const option = screen.getAllByRole('option').find((element) => element.getAttribute('aria-label') === before)!;
    await act(async () => {
      fireEvent.click(option);
    });
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    });
    const after = (await optionsFor('shape coach')).find((label) => label.includes('Shape Coach'))!;
    const name = (label: string) => label.split(',')[0];
    expect(new Set([name(before), name(after)])).toEqual(new Set(['Show Shape Coach', 'Hide Shape Coach']));
    cleanup();
    await freshTab();
  }, 20_000);
});

describe('command palette recency', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps the most recent command first and drops duplicates', () => {
    expect(addRecentCommandId('b', ['a'])).toEqual(['b', 'a']);
    expect(addRecentCommandId('a', ['b', 'a', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('remembers only a handful, oldest falling off', () => {
    let ids: string[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) ids = addRecentCommandId(id, ids);

    expect(ids).toHaveLength(MAX_RECENT_COMMANDS);
    expect(ids[0]).toBe('f');
    expect(ids).not.toContain('a');
  });

  it('round-trips through storage', () => {
    writeRecentCommandIds(['x', 'y']);
    expect(readRecentCommandIds()).toEqual(['x', 'y']);
  });

  it('survives corrupt stored data', () => {
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, '{not json');
    expect(readRecentCommandIds()).toEqual([]);

    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, '{"a":1}');
    expect(readRecentCommandIds()).toEqual([]);
  });

  it('lifts recent commands to the front, keeping the rest in order', () => {
    const commands = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

    expect(orderCommandsByRecency(commands, ['c', 'a']).map((c) => c.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('leaves the list alone when nothing has been used yet', () => {
    const commands = [{ id: 'a' }, { id: 'b' }];

    expect(orderCommandsByRecency(commands, []).map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('skips a remembered command that is not currently available', () => {
    const commands = [{ id: 'a' }, { id: 'b' }];

    expect(orderCommandsByRecency(commands, ['gone', 'b']).map((c) => c.id)).toEqual(['b', 'a']);
  });
});

describe('a reader who spells the other way', () => {
  // The app's own copy is held to one dialect by copyDialect.test.ts, so the
  // other spelling found nothing at all. Measured against the live palette
  // before this: "analyse" 0 results, "analyze" 3; "colour" 0, "color" 1.
  it('rewrites British spellings to the ones the labels use', () => {
    expect(normalizeCommandQuery('Analyse')).toBe('analyze');
    expect(normalizeCommandQuery('analysed')).toBe('analyzed');
    expect(normalizeCommandQuery('analysing')).toBe('analyzing');
    expect(normalizeCommandQuery('Colour')).toBe('color');
    expect(normalizeCommandQuery('favourite')).toBe('favorite');
    expect(normalizeCommandQuery('centre')).toBe('center');
    expect(normalizeCommandQuery('customise')).toBe('customize');
    expect(normalizeCommandQuery('grey')).toBe('gray');
  });

  it('leaves alone the words that are the same in both', () => {
    // "analyses" is the noun the app itself uses -- "cached analyses" -- and
    // rewriting it would lose that.
    expect(normalizeCommandQuery('analysis')).toBe('analysis');
    expect(normalizeCommandQuery('analyses')).toBe('analyses');
    expect(normalizeCommandQuery('analyze')).toBe('analyze');
    expect(normalizeCommandQuery('color')).toBe('color');
  });

  it('finds the command either way round', () => {
    const analyze = { label: 'Analyze without the top move', category: 'Analysis' };
    expect(scoreCommandMatch(analyze, 'analyse')).not.toBeNull();
    expect(scoreCommandMatch(analyze, 'analyse')).toBe(scoreCommandMatch(analyze, 'analyze'));

    const theme = { label: 'Set board theme: Flat Color', category: 'Appearance' };
    expect(scoreCommandMatch(theme, 'colour')).toBe(scoreCommandMatch(theme, 'color'));
  });

  it('still refuses a query that matches nothing', () => {
    expect(scoreCommandMatch({ label: 'Resign', category: 'Game' }, 'analyse')).toBeNull();
  });
});

