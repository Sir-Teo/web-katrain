import { describe, expect, it } from 'vitest';
import type { AnalysisResult, CandidateMove, GameNode, GameState } from '../src/types';
import {
  classifyDrillGuess,
  drillGuessNeedsEvaluation,
  drillPointsLostFromSearch,
  drillReferenceScoreLead,
  drillVerdictText,
  gradeDrillGuess,
  isDrillSolved,
} from '../src/utils/mistakeDrill';

const EMPTY_BOARD: GameState['board'] = Array.from({ length: 19 }, () => Array<null>(19).fill(null));

const candidate = (x: number, y: number, pointsLost: number, order: number, scoreLead = 0): CandidateMove => ({
  x,
  y,
  winRate: 0.5,
  scoreLead,
  visits: 100,
  pointsLost,
  order,
});

const parentWith = (moves: CandidateMove[], rootScoreLead = 10): GameNode => {
  const analysis: AnalysisResult = { rootScoreLead, rootWinRate: 0.5, territory: [[0]], moves };
  return {
    id: 'parent',
    parent: null,
    children: [],
    move: null,
    gameState: { board: EMPTY_BOARD, currentPlayer: 'black', moveHistory: [], capturedBlack: 0, capturedWhite: 0, komi: 6.5 },
    analysis,
  };
};

// D16 is the engine's move, Q16 a listed near-equal, K10 the move played.
const parent = () => parentWith([candidate(3, 3, 0, 0, 10.4), candidate(15, 3, 0.4, 1, 10), candidate(9, 9, 4, 2, 6)]);
const PLAYED = { x: 9, y: 9 };
const UNLISTED = { x: 2, y: 16 }; // C3: not in the candidate list

describe('a guess the review never searched', () => {
  it('is the one that needs a search, and only that one', () => {
    const moves = parent().analysis!.moves;

    expect(drillGuessNeedsEvaluation(moves, UNLISTED, PLAYED)).toBe(true);
    expect(drillGuessNeedsEvaluation(moves, { x: 3, y: 3 }, PLAYED)).toBe(false); // the engine's move
    expect(drillGuessNeedsEvaluation(moves, { x: 15, y: 3 }, PLAYED)).toBe(false); // listed
    expect(drillGuessNeedsEvaluation(moves, PLAYED, PLAYED)).toBe(false); // the mistake itself
    expect(drillGuessNeedsEvaluation([], UNLISTED, PLAYED)).toBe(false); // nothing to grade against
  });

  it('counts as solved when the search finds it within the close-enough margin', () => {
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED, { ...UNLISTED, pointsLost: 0.7 })!;

    expect(verdict.kind).toBe('good');
    expect(verdict.guessPointsLost).toBeCloseTo(0.7);
    expect(verdict.source).toBe('search');
    expect(isDrillSolved(verdict.kind)).toBe(true);
    expect(drillVerdictText(verdict)).toBe('C3 gives up 0.7 points (quick search) — good enough. The engine plays D16.');
  });

  it('is a miss when the search finds it no better than the move played', () => {
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED, { ...UNLISTED, pointsLost: 8.2 })!;

    expect(verdict.kind).toBe('miss');
    expect(verdict.guessPointsLost).toBeCloseTo(8.2);
    expect(drillVerdictText(verdict)).toBe('C3 still loses 8.2 (quick search). The engine plays D16.');
  });

  it('is better, but not solved, when it improves on the mistake by a real margin', () => {
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED, { ...UNLISTED, pointsLost: 3 })!;

    expect(verdict.kind).toBe('better');
    expect(isDrillSolved(verdict.kind)).toBe(false);
    expect(drillVerdictText(verdict)).toContain('loses 3.0 (quick search) instead of 6.0');
  });

  it('ignores a search that was measured for a different point', () => {
    // A result that lands after the player moved on, or belongs to an earlier
    // guess, must not grade this one.
    const stale = { x: 16, y: 16, pointsLost: 0.1 };
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED, stale)!;

    expect(verdict.kind).toBe('miss');
    expect(verdict.guessPointsLost).toBeNull();
    expect(verdict.source).toBeUndefined();
    expect(drillVerdictText(verdict)).toContain('did not consider');
  });

  it('never lets a search override the deeper candidate list', () => {
    const verdict = gradeDrillGuess(parent(), { x: 15, y: 3 }, 6, PLAYED, { x: 15, y: 3, pointsLost: 9 })!;

    expect(verdict.kind).toBe('good');
    expect(verdict.guessPointsLost).toBeCloseTo(0.4);
    expect(verdict.source).toBeUndefined();
  });

  it('cannot turn replaying the mistake into an answer', () => {
    const verdict = gradeDrillGuess(parent(), PLAYED, 6, PLAYED, { ...PLAYED, pointsLost: 0 })!;

    expect(verdict.kind).toBe('miss');
  });

  it('still needs to beat the move played to be good enough', () => {
    // Played lost 0.6; a searched 0.9 is within the margin but worse.
    const verdict = gradeDrillGuess(parent(), UNLISTED, 0.6, PLAYED, { ...UNLISTED, pointsLost: 0.9 })!;

    expect(verdict.kind).toBe('miss');
  });

  it('keeps the old signature working for callers that never search', () => {
    // The guided review calls the four-argument form.
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED)!;

    expect(verdict).toEqual({
      kind: 'miss',
      guessLabel: 'C3',
      bestLabel: 'D16',
      guessPointsLost: null,
      playedPointsLost: 6,
    });
  });
});

describe('a position remembered without a move played', () => {
  it('accepts only answers within the margin, with nothing to be "better" than', () => {
    const moves = parent().analysis!.moves;

    expect(classifyDrillGuess({ moves, guess: UNLISTED, playedPointsLost: null, evaluation: { ...UNLISTED, pointsLost: 0.8 } })?.kind).toBe('good');
    expect(classifyDrillGuess({ moves, guess: UNLISTED, playedPointsLost: null, evaluation: { ...UNLISTED, pointsLost: 2.5 } })?.kind).toBe('miss');
    expect(classifyDrillGuess({ moves, guess: { x: 9, y: 9 }, playedPointsLost: null })?.kind).toBe('miss');
  });
});

describe('turning a search into points lost', () => {
  it('measures against the best candidate rather than the root average', () => {
    const analysis = { rootScoreLead: 10, moves: [candidate(3, 3, 0, 0, 10.4), candidate(4, 4, 1, 1, 9.4)] };

    expect(drillReferenceScoreLead(analysis)).toBeCloseTo(10.4);
    expect(drillReferenceScoreLead({ rootScoreLead: 10, moves: [] })).toBeCloseTo(10);
    expect(drillReferenceScoreLead({ rootScoreLead: Number.NaN, moves: [] })).toBeNull();
  });

  it('reads both leads from Black and charges the loss to whoever played the guess', () => {
    // Black to move: the lead falling from +10.4 to +7.4 cost Black three points.
    expect(drillPointsLostFromSearch({ mover: 'black', referenceScoreLead: 10.4, scoreLeadAfterGuess: 7.4 })).toBeCloseTo(3);
    // White to move: Black's lead rising from -2 to +1 cost White three points.
    expect(drillPointsLostFromSearch({ mover: 'white', referenceScoreLead: -2, scoreLeadAfterGuess: 1 })).toBeCloseTo(3);
    // And a guess the search likes better than the reference is a negative loss.
    expect(drillPointsLostFromSearch({ mover: 'white', referenceScoreLead: -2, scoreLeadAfterGuess: -2.5 })).toBeCloseTo(-0.5);
  });

  it('reports a guess the search scores above the engine move as giving up nothing', () => {
    const verdict = gradeDrillGuess(parent(), UNLISTED, 6, PLAYED, { ...UNLISTED, pointsLost: -0.4 })!;

    expect(verdict.kind).toBe('good');
    expect(drillVerdictText(verdict)).toBe('C3 gives up nothing (quick search). The engine plays D16.');
  });
});
