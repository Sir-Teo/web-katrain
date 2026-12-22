import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { currentGuidedReviewMoment } from '../src/utils/guidedReview';
import { isReadFirstHiding } from '../src/utils/readFirst';
import { parseSgf } from '../src/utils/sgf';
import type { GameNode } from '../src/types';
import type { getBrowserKataGoEngineClient } from '../src/engine/katago/client';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const humanMoveLikelihoods = vi.hoisted(() => vi.fn());
vi.mock('../src/engine/katago/client', async (original) => ({
  ...(await original<typeof import('../src/engine/katago/client')>()),
  getBrowserKataGoEngineClient: () => ({ humanMoveLikelihoods }),
}));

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

describe('the guided review weighted for the student\'s level', () => {
  type Ask = ReturnType<typeof getBrowserKataGoEngineClient>['humanMoveLikelihoods'];
  const answer = (fn: Ask) => humanMoveLikelihoods.mockImplementation(fn);
  const settings = s().settings;

  beforeEach(() => {
    s().resetGame();
    useGameStore.setState({
      isAnalysisMode: false, notification: null, readFirst: null, guidedReview: null, mistakeDrill: null,
      settings: { ...settings, humanSlEnabled: true, engineSource: 'browser', studentLevel: '5k' },
    });
  });
  afterEach(() => {
    humanMoveLikelihoods.mockReset();
    useGameStore.setState({ settings, guidedReview: null });
  });

  it('asks about the mistakes at the two ranks, then reorders and moves the board to the new first moment', async () => {
    const line = loadReviewedGame();
    // Everyone at both ranks plays the first moment's move; only the student's
    // rank plays the others.
    const first = line[5]!.move!;
    const ask = answer(async ({ positions }) =>
      positions.map(({ move }) => (move.x === first.x && move.y === first.y ? [Math.log(0.01), Math.log(0.9)] : [Math.log(0.5), Math.log(0.01)])));
    s().startGuidedReview({ count: 3 });
    expect(s().guidedReview).toMatchObject({ phase: 'summary', levelRanking: 'running' });

    await vi.waitFor(() => expect(s().guidedReview!.levelRanking).toBe('done'));
    expect(ask.mock.calls[0]![0].profiles).toEqual(['rank_5k', 'rank_4d']);
    const session = s().guidedReview!;
    expect(session.moments.find((m) => m.moveNumber === 5)?.levelChance?.own).toBeCloseTo(0.01);
    expect(session.moments.find((m) => m.moveNumber === 5)?.rank).toBe(session.moments.length);
    expect(s().currentNode.id).toBe(session.moments[0]!.parentNodeId);
    expect(isReadFirstHiding(s().readFirst, session.moments[0]!.parentNodeId)).toBe(true);
  });

  it('leaves the order alone once the questions have begun, but keeps what it learned', async () => {
    loadReviewedGame();
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answer(async ({ positions }) => {
      await gate;
      return positions.map(() => [Math.log(0.4), Math.log(0.1)]);
    });
    s().startGuidedReview();
    const before = s().guidedReview!.moments.map((m) => m.nodeId);
    s().goToGuidedReviewMoment(1);
    const at = s().currentNode.id;
    release();
    await vi.waitFor(() => expect(s().guidedReview!.levelRanking).toBe('done'));
    expect(s().guidedReview).toMatchObject({ phase: 'moment', index: 1 });
    expect(s().guidedReview!.moments.map((m) => m.nodeId)).toEqual(before);
    expect(s().guidedReview!.moments[1]!.levelChance?.stronger).toBeCloseTo(0.1);
    expect(s().currentNode.id).toBe(at);
  });

  it('keeps the plain order and says so when the network cannot be asked', async () => {
    loadReviewedGame();
    answer(async () => { throw new Error('no network'); });
    s().startGuidedReview();
    const before = s().guidedReview!.moments;
    await vi.waitFor(() => expect(s().guidedReview!.levelRanking).toBe('failed'));
    expect(s().guidedReview!.moments).toEqual(before);
  });

  it('asks nothing without the human network, or before being told to on another engine', () => {
    const ask = answer(async () => []);
    useGameStore.setState({ settings: { ...s().settings, humanSlEnabled: false } });
    loadReviewedGame();
    s().startGuidedReview();
    s().stopGuidedReview();
    useGameStore.setState({ settings: { ...s().settings, humanSlEnabled: true, engineSource: 'embedded' } });
    s().startGuidedReview();
    expect(ask).not.toHaveBeenCalled();
    expect(s().guidedReview!.levelRanking).toBeUndefined();
  });
});
