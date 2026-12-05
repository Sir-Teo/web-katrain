import { describe, expect, it } from 'vitest';
import { gradeDrillGuess } from '../src/utils/mistakeDrill';
import {
  computeGuidedReviewSummary,
  createGuidedReviewSession,
  currentGuidedReviewMoment,
  goToGuidedReviewMoment,
  guidedReviewCostText,
  guidedReviewFinishText,
  guidedReviewMergedText,
  guidedReviewPromptText,
  isGuidedReviewAsking,
  recordGuidedReviewAnswer,
  retryGuidedReviewMoment,
  selectGuidedReviewMoments,
  stepGuidedReviewLine,
} from '../src/utils/guidedReview';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { buildReviewedGame } from './helpers/reviewedGame';

/**
 * Twelve moves. Black throws away five points at move 5 and White seven at
 * move 8; Black's 2.5-point slip at move 11 is the smaller third moment.
 */
const game = () =>
  buildReviewedGame([
    { x: 3, y: 3, lead: 0.5, winRate: 0.52 },
    { x: 15, y: 15, lead: 0.5, winRate: 0.52 },
    { x: 15, y: 2, lead: 0.4, winRate: 0.51 },
    // The position before Black's blunder: the engine wants Q16, Black can
    // also get away with D16.
    { x: 2, y: 15, lead: 0.4, winRate: 0.51, next: [{ x: 15, y: 3, pointsLost: 0 }, { x: 3, y: 15, pointsLost: 0.4 }, { x: 9, y: 9, pointsLost: 4.6 }] },
    { x: 9, y: 9, lead: -4.6, winRate: 0.25 },
    { x: 10, y: 10, lead: -4.6, winRate: 0.25 },
    { x: 16, y: 9, lead: -4.5, winRate: 0.25 },
    { x: 2, y: 9, lead: 2.5, winRate: 0.6 },
    { x: 9, y: 2, lead: 2.5, winRate: 0.6 },
    { x: 9, y: 16, lead: 2.4, winRate: 0.6 },
    { x: 13, y: 13, lead: -0.1, winRate: 0.48 },
    { x: 5, y: 5, lead: -0.1, winRate: 0.48 },
  ]);

describe('choosing the moments for a guided review', () => {
  it('finds the key moments on the analysed line', () => {
    const { root } = game();
    const moments = selectGuidedReviewMoments({
      rootNode: root,
      activeBranchChildIds: {},
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      player: 'all',
      count: 3,
    });

    expect(moments.map((moment) => [moment.moveNumber, moment.player, moment.band])).toEqual([
      [5, 'black', 'mistake'],
      [8, 'white', 'blunder'],
      [11, 'black', 'inaccuracy'],
    ]);
    expect(moments[0]).toMatchObject({ nodeId: 'm5', parentNodeId: 'm4', moveLabel: 'K10', bestLabel: 'Q16' });
  });

  it('can look at one side only', () => {
    const { root } = game();
    const moments = selectGuidedReviewMoments({
      rootNode: root,
      activeBranchChildIds: {},
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      player: 'white',
      count: 5,
    });

    expect(moments.map((moment) => moment.moveNumber)).toEqual([8]);
  });

  it('summarises accuracy, bands and tags from the same report the Game Report uses', () => {
    const { root } = game();
    const summary = computeGuidedReviewSummary({
      rootNode: root,
      activeBranchChildIds: {},
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      result: 'W+1.5',
    });

    expect(summary.totalMoves).toBe(12);
    expect(summary.analyzedMoves).toBe(12);
    expect(summary.bands.black.total + summary.bands.white.total).toBe(12);
    expect(summary.bands.black.mistake).toBe(1);
    expect(summary.bands.white.blunder).toBe(1);
    expect(summary.report.stats.black.accuracy).toBeGreaterThan(0);
    expect(summary.tags.map((tag) => tag.id)).toContain('close-game');
  });
});

describe('the guided review session', () => {
  const start = () => {
    const { root, nodes } = game();
    const moments = selectGuidedReviewMoments({
      rootNode: root,
      activeBranchChildIds: {},
      thresholds: DEFAULT_EVAL_THRESHOLDS,
      player: 'all',
      count: 3,
    });
    const session = createGuidedReviewSession({ phase: 'summary', moments, readFirstBefore: false });
    return { root, nodes, session };
  };

  it('opens on the summary and asks nothing until the first moment', () => {
    const { session } = start();
    expect(session.phase).toBe('summary');
    expect(currentGuidedReviewMoment(session)).toBeNull();
    expect(isGuidedReviewAsking(session, 'm4')).toBe(false);
  });

  it('asks at the position before the move, grades with the drill grader, then moves on', () => {
    const { nodes, session: summary } = start();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;

    expect(moment.parentNodeId).toBe('m4');
    expect(isGuidedReviewAsking(session, 'm4')).toBe(true);
    expect(isGuidedReviewAsking(session, 'm5')).toBe(false);

    const parent = nodes[3]!;
    const verdict = gradeDrillGuess(parent, { x: 3, y: 15 }, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict, guess: { x: 3, y: 15 } });

    expect(verdict?.kind).toBe('good');
    expect(isGuidedReviewAsking(session, 'm4')).toBe(false);
    expect(session.solvedNodeIds).toEqual(['m5']);

    session = goToGuidedReviewMoment(session, session.index + 1);
    expect(currentGuidedReviewMoment(session)!.parentNodeId).toBe('m7');
    expect(isGuidedReviewAsking(session, 'm7')).toBe(true);
  });

  it('counts only a first answer as solved, even after Try again', () => {
    const { nodes, session: summary } = start();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    const miss = gradeDrillGuess(nodes[3]!, moment.played, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict: miss, guess: moment.played });
    expect(miss?.kind).toBe('miss');

    session = retryGuidedReviewMoment(session);
    expect(isGuidedReviewAsking(session, 'm4')).toBe(true);
    const best = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict: best, guess: { x: 15, y: 3 } });

    expect(best?.kind).toBe('best');
    expect(session.solvedNodeIds).toEqual([]);
    expect(session.attemptedNodeIds).toEqual(['m5']);
  });

  it('finishes after the last moment and says how it went', () => {
    const { session: summary } = start();
    let session = goToGuidedReviewMoment(summary, 2);
    session = recordGuidedReviewAnswer(session, { verdict: null, guess: null });
    session = goToGuidedReviewMoment(session, 3);

    expect(session.phase).toBe('done');
    expect(guidedReviewFinishText(session)).toBe('Review complete. You found a better move at 0 of 3 key moments.');
    expect(guidedReviewFinishText({ moments: [], solvedNodeIds: [], attemptedNodeIds: [] })).toBe(
      'No key mistakes at this level. Well played.'
    );
  });

  it('steps the engine line within its length', () => {
    const { session: summary } = start();
    let session = goToGuidedReviewMoment(summary, 0);
    const length = currentGuidedReviewMoment(session)!.pv.length;

    session = stepGuidedReviewLine(session, 1);
    expect(session.lineStep).toBe(0);
    for (let i = 0; i < 10; i++) session = stepGuidedReviewLine(session, 1);
    expect(session.lineStep).toBe(length - 1);
    for (let i = 0; i < 10; i++) session = stepGuidedReviewLine(session, -1);
    expect(session.lineStep).toBe(0);
    // A new moment starts with the line put away.
    expect(goToGuidedReviewMoment(session, 1).lineStep).toBeNull();
  });

  it('words the question, the cost and a merged fight plainly', () => {
    const { session } = start();
    const moment = session.moments[0]!;

    expect(guidedReviewPromptText(moment, 0, 3)).toBe(
      'Key moment 1 of 3 · Move 5, Black to play. What would you play?'
    );
    expect(guidedReviewCostText(moment)).toBe(
      'Black played K10 (Mistake): it gave up 5.0 points and 26% win rate. The engine plays Q16.'
    );
    expect(guidedReviewMergedText(moment)).toBeNull();
    expect(guidedReviewMergedText({ ...moment, mergedMoveNumbers: [41, 43] })).toBe(
      'The same fight also went wrong at moves 41 and 43.'
    );
  });
});
