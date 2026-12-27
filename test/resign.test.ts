import { describe, expect, it, vi } from 'vitest';
import { generateNativeMove } from '../src/engine/katago/embeddedGtp';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

vi.mock('../src/engine/katago/embeddedGtp', () => ({ generateNativeMove: vi.fn() }));

describe('GameStore resign', () => {
  it('sets endState + root RE and stops AI', () => {
    const store = useGameStore.getState();
    store.resetGame();

    // Simulate an in-progress AI game without triggering engine calls.
    useGameStore.setState({ isAiPlaying: true, aiColor: 'black' });

    store.resign();

    const state = useGameStore.getState();
    expect(state.currentPlayer).toBe('black');
    expect(state.currentNode.endState).toBe('W+R');
    expect(state.rootNode.properties?.RE?.[0]).toBe('W+R');
    expect(state.isAiPlaying).toBe(false);
    expect(state.aiColor).toBe(null);
  });

  it('uses the opponent of currentPlayer as winner', () => {
    const store = useGameStore.getState();
    store.resetGame();

    store.playMove(3, 3);
    expect(useGameStore.getState().currentPlayer).toBe('white');

    store.resign();
    expect(useGameStore.getState().currentNode.endState).toBe('B+R');
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('B+R');
  });

  it('can resign a frozen player from a confirmation flow', () => {
    const store = useGameStore.getState();
    store.resetGame();
    store.playMove(3, 3);
    expect(useGameStore.getState().currentPlayer).toBe('white');

    store.resign('black');
    expect(useGameStore.getState().currentNode.endState).toBe('W+R');
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('W+R');
  });

  it('does not overwrite the result the game already records', () => {
    const store = useGameStore.getState();
    store.resetGame();
    store.playMove(3, 3);
    store.resign();
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('B+R');

    // A step back and a second resignation used to flip the record to W+R.
    store.navigateBack();
    store.resign();
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('B+R');
  });

  it('stops a resigning engine when playing on from a recorded game', async () => {
    const state = useGameStore.getState;
    const settings = state().settings;
    vi.useFakeTimers();
    try {
      state().loadGame(parseSgf('(;GM[1]SZ[9]RE[W+2.5];B[cc])'));
      state().navigateEnd();
      useGameStore.setState({
        settings: { ...settings, engineSource: 'embedded', embeddedPlay: true, aiStrategy: 'default' },
      });
      vi.mocked(generateNativeMove).mockResolvedValue({ kind: 'genmove', vertex: 'resign', elapsedMs: 10 });
      state().toggleAi('white');
      // An opponent left on after resigning would be asked to play again by the watchdog.
      await vi.advanceTimersByTimeAsync(3_000);
      expect(generateNativeMove).toHaveBeenCalledTimes(1);
      expect(state().isAiThinking).toBe(false);
      expect(state().isAiPlaying).toBe(false);
      expect(state().aiColor).toBeNull();
      expect(state().currentNode.endState).toBeFalsy();
      expect(state().rootNode.properties?.RE).toEqual(['W+2.5']);
    } finally {
      state().resetGame();
      useGameStore.setState({ settings });
      vi.useRealTimers();
    }
  });
});
