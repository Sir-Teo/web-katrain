import { describe, expect, it } from 'vitest';
import type { AnalysisResult, CandidateMove, GameNode, Player } from '../src/types';
import { computeNodePointsLost, computeNodeScoreLoss, playedEngineTopMove } from '../src/utils/nodeAnalysis';
import { classifyNodeMoveQuality } from '../src/utils/moveQuality';

/**
 * The engine's own first choice loses nothing. The positions before and after
 * a move are searched apart, so the score can dip across the engine's top
 * move; that dip belongs to the search (or an earlier move), not to the move.
 */

const candidate = (x: number, y: number, order: number, pointsLost = 0): CandidateMove => ({
  x, y, order, pointsLost, winRate: 0.5, scoreLead: 0, visits: 100,
});

const analysis = (rootScoreLead: number, moves: CandidateMove[] = []): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead,
  moves,
  territory: [],
  policy: undefined,
  ownershipStdev: undefined,
});

/** A parent and the child reached by `player` at (x, y). */
const step = (args: {
  player: Player;
  at: [number, number];
  before: number | null;
  after: number | null;
  candidates: CandidateMove[];
}): GameNode => {
  const parent = {
    id: 'parent', parent: null, children: [], move: null,
    analysis: args.before === null ? null : analysis(args.before, args.candidates),
  } as unknown as GameNode;
  const child = {
    id: 'child', parent, children: [], move: { x: args.at[0], y: args.at[1], player: args.player },
    analysis: args.after === null ? null : analysis(args.after),
  } as unknown as GameNode;
  parent.children.push(child);
  return child;
};

const top = [candidate(3, 3, 0), candidate(15, 15, 1, 1.5)];

describe("a move's points lost", () => {
  it('charges nothing for the engine’s top move when the score dips across it', () => {
    const node = step({ player: 'black', at: [3, 3], before: 2, after: -3, candidates: top });
    expect(playedEngineTopMove(node)).toBe(true);
    expect(computeNodeScoreLoss(node)).toBe(0);
    expect(computeNodePointsLost(node)).toBe(0);
    expect(classifyNodeMoveQuality(node, [12, 6, 3, 1.5, 0.5, 0])).toBe('best');
  });

  it('charges the dip to any other move', () => {
    const node = step({ player: 'black', at: [15, 15], before: 2, after: -3, candidates: top });
    expect(playedEngineTopMove(node)).toBe(false);
    expect(computeNodePointsLost(node)).toBe(5);
    expect(classifyNodeMoveQuality(node, [12, 6, 3, 1.5, 0.5, 0])).toBe('mistake');
  });

  it('keeps a gain across the top move', () => {
    const node = step({ player: 'black', at: [3, 3], before: 2, after: 4, candidates: top });
    expect(computeNodePointsLost(node)).toBe(-2);
  });

  it('reads the score from White’s side for White’s move', () => {
    // Black's lead rises from -2 to 3: White lost five points.
    const elsewhere = step({ player: 'white', at: [15, 15], before: -2, after: 3, candidates: top });
    expect(computeNodePointsLost(elsewhere)).toBe(5);
    const engineMove = step({ player: 'white', at: [3, 3], before: -2, after: 3, candidates: top });
    expect(computeNodePointsLost(engineMove)).toBe(0);
  });

  it('falls back to the parent search’s estimate before the next position is analysed', () => {
    const node = step({ player: 'black', at: [15, 15], before: 2, after: null, candidates: top });
    expect(computeNodeScoreLoss(node)).toBeNull();
    expect(computeNodePointsLost(node)).toBe(1.5);
  });

  it('knows nothing of a move whose position before it was never analysed', () => {
    const node = step({ player: 'black', at: [3, 3], before: null, after: -3, candidates: [] });
    expect(playedEngineTopMove(node)).toBe(false);
    expect(computeNodePointsLost(node)).toBeNull();
  });
});
