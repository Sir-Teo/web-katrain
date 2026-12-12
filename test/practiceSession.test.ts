import { describe, expect, it } from 'vitest';
import { practiceCard } from './helpers/practiceCardFixture';
import {
  currentPracticeCardId,
  initialPracticeSession,
  practiceLineMarkers,
  practiceSessionReducer,
  type PracticeSessionAction,
  type PracticeSessionState,
} from '../src/utils/practiceSession';

const A = practiceCard('a');
const B = practiceCard('b', { positionKey: 'key-b' });
const UNLISTED = { x: 3, y: 5 };

const run = (...actions: PracticeSessionAction[]): PracticeSessionState =>
  actions.reduce(practiceSessionReducer, initialPracticeSession);

const start: PracticeSessionAction = { type: 'start', queue: ['a', 'b'] };

describe('a practice session', () => {
  it('grades an accepted answer at once and moves on when rated', () => {
    const answered = run(start, { type: 'guess', card: A, point: { x: 2, y: 6 }, token: 1 });

    expect(answered).toMatchObject({ phase: 'answered', pending: null, guess: { x: 2, y: 6 } });
    expect(answered.verdict).toMatchObject({ kind: 'good', source: 'analysis' });

    const next = practiceSessionReducer(answered, { type: 'rated', id: 'a', outcome: 'good' });
    expect(next).toMatchObject({ phase: 'asking', index: 1, verdict: null, guess: null });
    expect(currentPracticeCardId(next)).toBe('b');
    expect(next.results).toEqual([{ id: 'a', outcome: 'good', solved: true }]);
  });

  it('holds an unlisted guess for a search, then grades it with the result', () => {
    const pending = run(start, { type: 'guess', card: A, point: UNLISTED, token: 7 });
    expect(pending).toMatchObject({ phase: 'asking', pending: { point: UNLISTED, token: 7 }, verdict: null });

    // A second tap while the first is searched changes nothing.
    expect(practiceSessionReducer(pending, { type: 'guess', card: A, point: { x: 4, y: 4 }, token: 8 })).toBe(pending);

    const good = practiceSessionReducer(pending, { type: 'evaluated', card: A, token: 7, evaluation: { ...UNLISTED, pointsLost: 0.4 } });
    expect(good.verdict).toMatchObject({ kind: 'good', source: 'search' });

    const bad = practiceSessionReducer(pending, { type: 'evaluated', card: A, token: 7, evaluation: { ...UNLISTED, pointsLost: 8 } });
    expect(bad.verdict).toMatchObject({ kind: 'miss', source: 'search' });
  });

  it('drops a result that arrives after the player asked to be shown', () => {
    const revealed = run(start, { type: 'guess', card: A, point: UNLISTED, token: 3 }, { type: 'reveal' });

    const late = practiceSessionReducer(revealed, { type: 'evaluated', card: A, token: 3, evaluation: { ...UNLISTED, pointsLost: 0 } });

    expect(late).toBe(revealed);
    expect(late).toMatchObject({ phase: 'answered', revealed: true, verdict: null });
    // Shown, not found: rating it Good still records it as unsolved.
    const rated = practiceSessionReducer(late, { type: 'rated', id: 'a', outcome: 'good' });
    expect(rated.results[0]).toEqual({ id: 'a', outcome: 'good', solved: false });
  });

  it('drops a result from an older search, or for a card no longer asked', () => {
    const pending = run(start, { type: 'guess', card: A, point: UNLISTED, token: 4 });

    expect(practiceSessionReducer(pending, { type: 'evaluated', card: A, token: 3, evaluation: { ...UNLISTED, pointsLost: 0 } })).toBe(pending);
    expect(practiceSessionReducer(pending, { type: 'evaluated', card: B, token: 4, evaluation: { ...UNLISTED, pointsLost: 0 } })).toBe(pending);
  });

  it('advances without counting an assisted lesson as an independent solve or miss', () => {
    const state = run(start, { type: 'lesson', id: A.id, outcome: 'again', solved: null });
    expect(state.results).toEqual([]);
    expect(state.index).toBe(1);
  });

  it('leaves failed or canceled guesses ungraded', () => {
    const pending = run(start, { type: 'guess', card: A, point: UNLISTED, token: 2 });

    const failed = practiceSessionReducer(pending, { type: 'evaluation-failed', card: A, token: 2, message: 'Could not evaluate that move: no model' });
    expect(failed).toMatchObject({ phase: 'asking', notice: 'Could not evaluate that move: no model' });
    expect(failed.verdict).toBeNull();

    const canceled = practiceSessionReducer(pending, { type: 'evaluation-canceled', token: 2 });
    expect(canceled).toMatchObject({ phase: 'asking', pending: null, guess: null });
  });

  it('keeps asking after an illegal point, saying why', () => {
    const state = run(start, { type: 'illegal', message: 'That point is not playable.' });

    expect(state).toMatchObject({ phase: 'asking', notice: 'That point is not playable.' });
    // The next guess clears it.
    expect(practiceSessionReducer(state, { type: 'guess', card: A, point: UNLISTED, token: 1 }).notice).toBeNull();
  });

  it('finishes after the last card, and the next round does not repeat one', () => {
    const done = run(
      start,
      { type: 'reveal' },
      { type: 'rated', id: 'a', outcome: 'again' },
      { type: 'guess', card: B, point: { x: 4, y: 4 }, token: 1 },
      { type: 'rated', id: 'b', outcome: 'good' },
    );
    expect(done.phase).toBe('done');
    expect(done.results.map((r) => [r.id, r.outcome, r.solved])).toEqual([['a', 'again', false], ['b', 'good', true]]);
    expect(done.asked).toEqual(['a', 'b']);

    const more = practiceSessionReducer(done, { type: 'start', queue: ['c'] });
    expect(more).toMatchObject({ phase: 'asking', index: 0, results: [], asked: ['a', 'b', 'c'] });
    expect(practiceSessionReducer(done, { type: 'start', queue: [] }).phase).toBe('done');
  });

  it('skips a deleted card in place', () => {
    const asking = run(start);
    const afterDelete = practiceSessionReducer(asking, { type: 'removed', id: 'a' });
    expect(currentPracticeCardId(afterDelete)).toBe('b');
    expect(afterDelete).toMatchObject({ phase: 'asking', index: 0 });

    const lastGone = practiceSessionReducer(afterDelete, { type: 'removed', id: 'b' });
    expect(lastGone.phase).toBe('done');
  });

  it('ignores a rating for a card that is not the one answered', () => {
    const answered = run(start, { type: 'reveal' });
    expect(practiceSessionReducer(answered, { type: 'rated', id: 'b', outcome: 'good' })).toBe(answered);
    expect(practiceSessionReducer(run(start), { type: 'rated', id: 'a', outcome: 'good' }).index).toBe(0);
  });
});

describe('the engine line on the reveal', () => {
  it('numbers the moves from the side to play, alternating', () => {
    expect(practiceLineMarkers(A)).toEqual([
      { x: 4, y: 4, number: 1, player: 'black' },
      { x: 2, y: 6, number: 2, player: 'white' },
      { x: 6, y: 2, number: 3, player: 'black' },
    ]);
  });

  it('keeps the first number on a point the line returns to, and stops at a pass', () => {
    const card = practiceCard('c', { position: { ...A.position, toPlay: 'white' }, line: ['E5', 'D5', 'E5', 'pass', 'C3'] });

    expect(practiceLineMarkers(card)).toEqual([
      { x: 4, y: 4, number: 1, player: 'white' },
      { x: 3, y: 4, number: 2, player: 'black' },
    ]);
  });
});
