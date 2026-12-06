import { describe, expect, it } from 'vitest';
import type { CandidateMove, GameNode, Player } from '../src/types';
import { describeMoveLabel, isMiss, isOnlyMove, labelMoves, moveLabelGap } from '../src/utils/moveLabels';
import { accuracyFromWeightedPointLoss } from '../src/utils/gameReport';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { scaleEvalThresholds } from '../src/utils/studentLevel';

const dan = DEFAULT_EVAL_THRESHOLDS;
const kyu20 = scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '20k');

const candidate = (x: number, order: number, relativePointsLost: number, visits = 10): CandidateMove => ({
  x, y: 3, winRate: 0.5, scoreLead: 0, visits, pointsLost: relativePointsLost, relativePointsLost, order, prior: 0.2,
});

/** A move at (x, 3) by `player` whose parent offered `candidates`. */
const entry = (args: { moveNumber: number; player: Player; x: number; pointsLost: number; candidates?: CandidateMove[]; parent?: GameNode; isTopMove?: boolean }) => {
  const parent = args.parent ?? ({ id: `p${args.moveNumber}`, analysis: { moves: args.candidates ?? [] } } as unknown as GameNode);
  const node = { id: `n${args.moveNumber}`, parent, move: { x: args.x, y: 3, player: args.player } } as unknown as GameNode;
  return { node, moveNumber: args.moveNumber, player: args.player, pointsLost: args.pointsLost, isTopMove: args.isTopMove };
};

describe('Only move', () => {
  it('is the engine’s move where every other move the search tried lost a Mistake or more', () => {
    const only = entry({ moveNumber: 10, player: 'black', x: 1, pointsLost: 0, isTopMove: true, candidates: [candidate(1, 0, 0), candidate(5, 1, 4.2), candidate(6, 2, 3.1)] });
    expect(moveLabelGap(dan)).toBe(3);
    expect(isOnlyMove(only, dan)).toBe(true);
  });

  it('is not when another move was nearly as good, or only one other was searched', () => {
    const easy = entry({ moveNumber: 10, player: 'black', x: 1, pointsLost: 0, isTopMove: true, candidates: [candidate(1, 0, 0), candidate(5, 1, 4.2), candidate(6, 2, 1.2)] });
    expect(isOnlyMove(easy, dan)).toBe(false);
    const unexplored = entry({ moveNumber: 10, player: 'black', x: 1, pointsLost: 0, isTopMove: true, candidates: [candidate(1, 0, 0), candidate(5, 1, 6), candidate(6, 2, 6, 0)] });
    expect(isOnlyMove(unexplored, dan)).toBe(false);
    const missed = entry({ moveNumber: 10, player: 'black', x: 5, pointsLost: 4.2, candidates: [candidate(1, 0, 0), candidate(5, 1, 4.2)] });
    expect(isOnlyMove(missed, dan)).toBe(false);
  });

  it('asks for a wider gap of a weaker student', () => {
    const only = entry({ moveNumber: 10, player: 'black', x: 1, pointsLost: 0, isTopMove: true, candidates: [candidate(1, 0, 0), candidate(5, 1, 4.2)] });
    expect(moveLabelGap(kyu20)).toBeGreaterThan(9);
    expect(isOnlyMove(only, kyu20)).toBe(false);
    expect(describeMoveLabel('onlyMove', dan)).toBe('Found the one move that held: every other move lost 3 points or more.');
  });
});

describe('Miss', () => {
  const opponentMistake = (lost: number) => entry({ moveNumber: 20, player: 'white', x: 2, pointsLost: lost });
  const reply = (previous: ReturnType<typeof entry>, lost: number) =>
    entry({ moveNumber: 21, player: 'black', x: 3, pointsLost: lost, parent: previous.node });

  it('is a reply that gave back half or more of the opponent’s Mistake', () => {
    const previous = opponentMistake(6);
    expect(isMiss(reply(previous, 3.5), previous, dan)).toBe(true);
  });

  it('is not a reply that kept most of it, nor one after a small slip', () => {
    const previous = opponentMistake(6);
    expect(isMiss(reply(previous, 2), previous, dan)).toBe(false);
    const slip = opponentMistake(2);
    expect(isMiss(reply(slip, 2), slip, dan)).toBe(false);
    // At 20 kyu a 6-point loss is not yet a Mistake to punish.
    expect(isMiss(reply(previous, 3.5), previous, kyu20)).toBe(false);
  });

  it('labels a line’s moves, a Miss taking precedence', () => {
    const previous = opponentMistake(6);
    const labels = labelMoves([previous, reply(previous, 4)], dan);
    expect([...labels.entries()]).toEqual([['n21', 'miss']]);
  });
});

describe('the report’s accuracy formula', () => {
  it('takes a quarter of what is left for each point of weighted loss', () => {
    expect(accuracyFromWeightedPointLoss(0)).toBe(100);
    expect(accuracyFromWeightedPointLoss(1)).toBe(75);
    expect(accuracyFromWeightedPointLoss(2)).toBeCloseTo(56.25);
    expect(accuracyFromWeightedPointLoss(4)).toBeCloseTo(31.64, 2);
    expect(accuracyFromWeightedPointLoss(-1)).toBe(100);
  });
});
