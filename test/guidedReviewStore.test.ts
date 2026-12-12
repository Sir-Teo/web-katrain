import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { currentGuidedReviewMoment } from '../src/utils/guidedReview';
import { isReadFirstHiding } from '../src/utils/readFirst';
import { parseSgf } from '../src/utils/sgf';
import type { GameNode } from '../src/types';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const s = () => useGameStore.getState();
const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/**
 * Loads the shared twelve-move game through the store and gives every node
 * the fixture's analysis, so the review finds the game already analysed and
 * goes straight to its summary.
 */
const loadReviewedGame = (): GameNode[] => {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`)
    .join('');
  s().loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]RE[W+1.5]${moves})`));
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = node.analysis;
  });
  return line;
};

describe('the guided review in the store', () => {
  beforeEach(() => {
    s().resetGame();
    useGameStore.setState({ isAnalysisMode: false, notification: null, readFirst: null, guidedReview: null, mistakeDrill: null });
  });

  it('opens on the summary with the board already at the first key moment', () => {
    const line = loadReviewedGame();
    s().navigateStart();
    s().startGuidedReview();

    const session = s().guidedReview!;
    expect(session.phase).toBe('summary');
    expect(session.moments.map((moment) => moment.moveNumber)).toEqual([5, 8, 11]);
    // Not move 0: the position before move 5, with its answer withheld.
    expect(s().currentNode.id).toBe(line[4]!.id);
    expect(isReadFirstHiding(s().readFirst, line[4]!.id)).toBe(true);
  });

  it('takes an answer at the moment, reveals the hints, then moves on', () => {
    const line = loadReviewedGame();
    s().startGuidedReview();
    s().goToGuidedReviewMoment(0);
    expect(currentGuidedReviewMoment(s().guidedReview)?.moveNumber).toBe(5);

    s().answerGuidedReview(15, 3); // the engine's own move
    const answer = s().guidedReview!.answers[line[5]!.id];
    expect(answer?.verdict?.kind).toBe('best');
    expect(isReadFirstHiding(s().readFirst, line[4]!.id)).toBe(false);

    s().stepGuidedReviewLine(1);
    expect(s().guidedReview!.lineStep).toBe(0);

    s().goToGuidedReviewMoment(1);
    expect(s().currentNode.id).toBe(line[7]!.id);
    expect(isReadFirstHiding(s().readFirst, line[7]!.id)).toBe(true);
    expect(s().guidedReview!.lineStep).toBeNull();
  });

  it('checks unlisted moves and discards late evaluations after switching moments', async () => {
    const line = loadReviewedGame();
    s().startGuidedReview();
    s().goToGuidedReviewMoment(0);
    const result = { x: 1, y: 1, pointsLost: 0.3 };
    const evaluate = vi.spyOn(s(), 'evaluateGuess').mockResolvedValue(result);
    try {
      s().answerGuidedReview(1, 1);
      expect(s().guidedReview?.pendingGuess).toEqual({ x: 1, y: 1 });
      s().goToGuidedReviewMoment(1);
      await Promise.resolve();
      expect(s().guidedReview?.answers).toEqual({});
      expect(s().guidedReview?.pendingGuess).toBeNull();
      s().goToGuidedReviewMoment(0);
      s().answerGuidedReview(1, 1);
      await Promise.resolve();
      expect(s().guidedReview?.answers[line[5]!.id]?.verdict?.kind).toBe('good');
    } finally {
      evaluate.mockRestore();
    }
  });

  it('ignores a board click away from the moment it is asking about', () => {
    const line = loadReviewedGame();
    s().startGuidedReview();
    s().goToGuidedReviewMoment(0);
    s().jumpToNode(line[2]!);
    s().answerGuidedReview(15, 3);

    expect(s().guidedReview!.answers).toEqual({});
  });

  it('puts read-first back as it found it when the review ends', () => {
    loadReviewedGame();
    s().startGuidedReview();
    expect(s().readFirst).not.toBeNull();
    s().stopGuidedReview();
    expect(s().guidedReview).toBeNull();
    expect(s().readFirst).toBeNull();

    s().setReadFirst(true);
    s().startGuidedReview();
    s().stopGuidedReview();
    expect(s().readFirst).not.toBeNull();
  });

  it('hands the board to a drill started from the finish screen', () => {
    loadReviewedGame();
    s().startGuidedReview();
    s().goToGuidedReviewMoment(3);
    expect(s().guidedReview!.phase).toBe('done');

    s().startMistakeDrill('both');
    expect(s().mistakeDrill).not.toBeNull();
    expect(s().guidedReview).toBeNull();
  });

  it('reveals a read-first position once a move is played from it', () => {
    const line = loadReviewedGame();
    s().setReadFirst(true);
    s().jumpToNode(line[4]!);
    expect(isReadFirstHiding(s().readFirst, line[4]!.id)).toBe(true);

    s().playMove(3, 15);
    expect(isReadFirstHiding(s().readFirst, line[4]!.id)).toBe(false);
    s().setReadFirst(false);
    expect(s().readFirst).toBeNull();
  });
});
