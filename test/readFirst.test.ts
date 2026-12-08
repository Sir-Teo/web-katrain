import { describe, expect, it, vi } from 'vitest';
import {
  areEngineHintsHidden,
  concealReadFirstNode,
  isReadFirstHiding,
  revealReadFirstNode,
} from '../src/utils/readFirst';
import { isAnswerHidden, type MistakeDrillSession } from '../src/utils/mistakeDrill';

// The drill's own gate, watched (and otherwise left to do its work) so a test
// can tell whether read-first asks it or keeps a copy of its rules.
vi.mock('../src/utils/mistakeDrill', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/mistakeDrill')>();
  return { ...actual, isAnswerHidden: vi.fn(actual.isAnswerHidden) };
});

describe('read-first', () => {
  it('hides every position until a move is played from it', () => {
    const on = { revealedNodeIds: [] };
    expect(isReadFirstHiding(on, 'a')).toBe(true);

    const afterMove = revealReadFirstNode(on, 'a');
    expect(isReadFirstHiding(afterMove, 'a')).toBe(false);
    // The position the move led to is a new question.
    expect(isReadFirstHiding(afterMove, 'b')).toBe(true);
  });

  it('hides nothing while off', () => {
    expect(isReadFirstHiding(null, 'a')).toBe(false);
    expect(revealReadFirstNode(null, 'a')).toBeNull();
  });

  it('can put a position’s hints away again for a second attempt', () => {
    const revealed = revealReadFirstNode({ revealedNodeIds: [] }, 'a');
    expect(isReadFirstHiding(concealReadFirstNode(revealed, 'a'), 'a')).toBe(true);
  });

  it('does not grow without bound', () => {
    let state = { revealedNodeIds: [] as readonly string[] };
    for (let i = 0; i < 2500; i++) state = revealReadFirstNode(state, `n${i}`)!;
    expect(state.revealedNodeIds.length).toBeLessThanOrEqual(2000);
    expect(isReadFirstHiding(state, 'n2499')).toBe(false);
  });
});

describe('areEngineHintsHidden', () => {
  const asking: MistakeDrillSession = {
    mistakes: [{ nodeId: 'mistake', parentNodeId: 'before', moveNumber: 3, player: 'black', pointsLost: 5, played: { x: 1, y: 1 } }],
    index: 0,
    phase: 'asking',
    verdict: null,
    revealed: false,
    solvedIds: [],
    side: 'both',
  };

  it('closes for a drill, a punish quiz and read-first alike', () => {
    expect(areEngineHintsHidden({ mistakeDrill: asking }, 'before')).toBe(true);
    expect(areEngineHintsHidden({ mistakeDrill: null, punishQuizArmedNodeId: 'q' }, 'q')).toBe(true);
    expect(areEngineHintsHidden({ mistakeDrill: null, readFirst: { revealedNodeIds: [] } }, 'x')).toBe(true);
    expect(areEngineHintsHidden({ mistakeDrill: null, readFirst: { revealedNodeIds: ['x'] } }, 'x')).toBe(false);
    expect(areEngineHintsHidden({ mistakeDrill: null, readFirst: null }, 'x')).toBe(false);
  });

  it('is the drill’s gate with one more reason to close, not a copy of it', () => {
    const drillGate = vi.mocked(isAnswerHidden);
    const state = { mistakeDrill: null, punishQuizArmedNodeId: null, readFirst: null };
    // Whatever the drill's gate decides is what this says, for the same
    // state and position -- a reason added there closes this too.
    drillGate.mockReturnValueOnce(true);
    expect(areEngineHintsHidden(state, 'x')).toBe(true);
    expect(drillGate).toHaveBeenLastCalledWith(state, 'x');
    drillGate.mockReturnValueOnce(false);
    expect(areEngineHintsHidden(state, 'x')).toBe(false);
    // And read-first closes it where the drill's gate is open.
    drillGate.mockReturnValueOnce(false);
    expect(areEngineHintsHidden({ ...state, readFirst: { revealedNodeIds: [] } }, 'x')).toBe(true);
  });
});
