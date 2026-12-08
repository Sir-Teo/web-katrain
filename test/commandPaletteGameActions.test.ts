import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/messages/en';
import { commandPaletteSource, LAYOUT_PATH } from './helpers/sourceFiles';

const registry = () => {
  const text = commandPaletteSource();
  // Guard the read: an empty file would fail every presence check below for
  // the wrong reason.
  expect(text).toContain('export function buildCommandPaletteCommands(');
  expect(text.length).toBeGreaterThan(1000);
  return text;
};

describe('command palette game actions', () => {
  it.each([
    ["id: 'pass'", 'palette.cmd.pass', 'Pass'],
    ["id: 'ai-move'", 'palette.cmd.aiMove', 'AI move'],
    ["id: 'rotate-board'", 'palette.cmd.rotateBoard', 'Rotate board'],
    ["id: 'resign'", 'palette.cmd.resign', 'Resign'],
  ] as const)('registers %s', (id, key, label) => {
    const text = registry();

    expect(text).toContain(id);
    expect(text).toContain(`label: t('${key}')`);
    expect(en[key]).toBe(label);
  });

  const playFromHereBlock = () => {
    const text = registry();
    const start = text.indexOf("id: 'play-from-here'");
    expect(start).toBeGreaterThan(-1);
    const end = text.indexOf("id: 'rotate-board'", start);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
  };

  /**
   * The handler is shared with the board control bar's "Play on" toggle, so it
   * lives outside the registry; these read it where it actually is.
   */
  const playFromHereHandler = () => {
    const source = readFileSync(LAYOUT_PATH, 'utf8');
    const start = source.indexOf('const handlePlayFromHere = useCallback(');
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('\n  }, [', start);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  };

  it('offers to continue the current position against the engine', () => {
    // Every other route to a bot game calls startNewGame first, so this is the
    // only one that keeps the position you are looking at.
    expect(playFromHereBlock()).toContain('run: () => handlePlayFromHere()');
    const handler = playFromHereHandler();
    expect(handler).toContain('useGameStore.getState().toggleAi(engineColor)');
    // A call, not a mention: a comment names startNewGame to say what this
    // deliberately does not do.
    expect(handler).not.toContain('startNewGame(');
  });

  it('reads the colour the engine already holds instead of the side to move', () => {
    // While the engine is thinking it IS the side to move, so deriving the
    // colour from currentPlayer would hand it the human's stones mid-turn.
    const handler = playFromHereHandler();
    expect(handler).toContain('isAiPlaying && aiColor');
    expect(handler).toContain("currentPlayer === 'black' ? 'white' : 'black'");
  });

  it('shares one handler with the board control bar so the two cannot drift', () => {
    const source = readFileSync(LAYOUT_PATH, 'utf8');
    expect(source).toContain('onPlayFromHere={handlePlayFromHere}');
    expect(source).toContain('engineOpponent={isAiPlaying ? aiColor : null}');
  });

  it('builds the list below every handler it is handed', () => {
    // The list receives its handlers as values, gathered into one object on
    // every render, so a handler declared below that object would be read in
    // its temporal dead zone and throw while the layout renders. handleResign
    // and handlePlayFromHere are declared late in the layout, which is why the
    // object sits low.
    const layout = readFileSync(LAYOUT_PATH, 'utf8');
    const call = layout.indexOf('const commandPaletteArgs: Parameters<typeof buildCommandPaletteCommands>[0] = {');
    expect(call).toBeGreaterThan(-1);
    expect(layout).toContain('buildCommandPaletteCommands(commandPaletteArgs)');
    const passed: string[] = layout.slice(call, layout.indexOf('\n  };', call)).match(/\b\w+(?=,)/g) ?? [];
    expect(passed).toContain('handleResign');
    for (const match of layout.matchAll(/\n {2}const (handle\w+) = /g)) {
      if (passed.includes(match[1]!)) expect(match.index, match[1]).toBeLessThan(call);
    }
  });
});
