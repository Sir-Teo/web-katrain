import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { OPEN_GAME_NOTIFICATION } from '../src/utils/notificationQueue';

/**
 * An error holds the toast slot until it is dismissed, so the next message
 * waits behind it. For opening games that was wrong: open a broken file, then
 * another, and the first file's error stayed up while the second's waited --
 * the reader was told about the wrong file. Every open now reports under one
 * operation, so each attempt's message replaces the last one's.
 */
describe('what opening a game reports', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGameStore.setState({ notification: null });
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useGameStore.setState({ notification: null });
  });

  const report = (message: string, type: 'error' | 'success') =>
    useGameStore.setState({ notification: { message, type, operationId: OPEN_GAME_NOTIFICATION } });

  it('replaces the last failed open with the next one', () => {
    report('Could not open "first.sgf". Invalid SGF.', 'error');
    report('Could not open "second.sgf". Invalid SGF.', 'error');
    expect(useGameStore.getState().notification?.message).toBe('Could not open "second.sgf". Invalid SGF.');
  });

  it('clears a failed open once a game does open', () => {
    report('Could not open "first.sgf". Invalid SGF.', 'error');
    report('Loaded "second.sgf".', 'success');
    expect(useGameStore.getState().notification?.message).toBe('Loaded "second.sgf".');
  });

  it('leaves an unrelated error in place', () => {
    useGameStore.setState({ notification: { message: 'Failed to save game to Library.', type: 'error' } });
    report('Loaded "second.sgf".', 'success');
    expect(useGameStore.getState().notification?.message).toBe('Failed to save game to Library.');
  });
});

describe('every way of opening a game reports under that operation', () => {
  const layout = readFileSync('src/components/Layout.tsx', 'utf8');
  const between = (start: string, end: string) => {
    const from = layout.indexOf(start);
    expect(from, start).toBeGreaterThan(-1);
    return layout.slice(from, layout.indexOf(end, from));
  };

  it.each([
    ['a file from disk or the Library', 'const loadLocalSgfText = async', 'const handleCopySgf = async'],
    ['pasted text, a launched file and a Recent game', 'const handleOpenSgfFromText = useCallback', 'const handlePasteEvent'],
    ['a drop on the board', 'const handleAppDrop = async', 'useEffect(() => () => {'],
  ])('%s', (_name, start, end) => {
    const handlers = between(start, end);
    expect(handlers).toContain('toastOpen(');
    expect(handlers).not.toMatch(/(?<![A-Za-z_.])toast\(/);
  });

  it('includes the warning a file raises as it loads', () => {
    expect(between('const sgfLoadWarning = useGameStore', '}, [sgfLoadWarning')).toContain('toastOpen(sgfLoadWarning');
  });

  it('keeps that warning in the message of an open that waits on the Library', () => {
    // A collection's games are written to the Library before the open says
    // anything; the warning, said alone meanwhile, would then be replaced.
    for (const [start, end] of [
      ['const loadLocalSgfText = async', 'const handleFileChange = async'],
      ['const handleOpenSgfFromText = useCallback', 'const handleOpenLaunchFile = async'],
    ] as const) {
      const handler = between(start, end);
      expect(handler).toMatch(/loadGame\(parsed\);\s*const loadWarning = takeSgfLoadWarning\(\);/);
      expect(handler.indexOf('takeSgfLoadWarning()')).toBeLessThan(handler.indexOf('await importCollectionNotice('));
      expect(handler).toContain('+ collectionNotice + loadWarning,');
    }
  });

  it('includes opening from the Library panel', () => {
    const panel = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    expect(panel.match(/OPEN_GAME_NOTIFICATION\)/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
