import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('gamepad overlay guard', () => {
  it('cannot navigate the board behind modal and menu surfaces', () => {
    const source = readFileSync('src/components/Layout.tsx', 'utf8');
    const start = source.indexOf('const gamepadBlockedByOverlay = Boolean(');
    const end = source.indexOf('\n  );', start);
    const guard = source.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // Every dialog is on the dialog stack, so one flag covers them all; that
    // each one counts is checked against the store in dialogStore.test.ts.
    expect(source).toContain('const anyDialogOpen = useAnyDialogOpen();');
    for (const state of [
      'anyDialogOpen',
      'menuOpen',
      'viewMenuOpen',
      'isMobile && libraryOpen',
    ]) {
      expect(guard, state).toContain(state);
    }
    expect(source).toContain('!gamepadBlockedByOverlay');
  });

  it('leaves no dialog flag outside the stack for the guard to miss', () => {
    const source = readFileSync('src/components/Layout.tsx', 'utf8');
    // The dialogs this guard used to list by hand, one useState each.
    const stray = [...source.matchAll(
      /const \[(is\w+Open|saveToLibraryDialog|pendingResignPlayer|autoSaveRecovery|firstRunChooser|photoBoardInitialFile|newGamePreset)\b/g,
    )].map((match) => match[1]);
    expect(stray).toEqual([]);
  });
});
