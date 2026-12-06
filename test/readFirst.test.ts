import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  areEngineHintsHidden,
  concealReadFirstNode,
  isReadFirstHiding,
  revealReadFirstNode,
} from '../src/utils/readFirst';
import type { MistakeDrillSession } from '../src/utils/mistakeDrill';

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
    const source = readFileSync('src/utils/readFirst.ts', 'utf8');
    expect(source).toContain('isAnswerHidden(state, nodeId) || isReadFirstHiding(state.readFirst, nodeId)');
  });
});
