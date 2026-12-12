import { parseGtpMove } from '../lib/gtp';
import type { BoardSize, Player } from '../types';
import type { DrillGuessEvaluation } from './mistakeDrill';
import { gradePracticeGuess, isPracticeSolved, practiceGuessNeedsEvaluation, type PracticeCard, type PracticeVerdict } from './practiceCards';
import type { PracticeOutcome } from './practiceScheduler';

/**
 * One sitting of practice: a short queue of cards, each asked, answered (or
 * shown), and rated Again or Good.
 *
 * A reducer rather than state spread through the dialog, for the same reason
 * the drill keeps its session in the store: the evaluation of a guess is
 * asynchronous, and whether a late result still applies -- the player may
 * have asked to be shown, rated the card or closed the dialog by then -- is a
 * rule worth testing without rendering anything. Each search carries a token;
 * a result whose token is not the one pending is dropped.
 */

type PracticePoint = { x: number; y: number };

interface PracticeSessionResult {
  id: string;
  outcome: PracticeOutcome;
  solved: boolean;
}

export interface PracticeSessionState {
  /** Card ids in the order they are asked this round. */
  queue: string[];
  index: number;
  phase: 'asking' | 'answered' | 'done';
  guess: PracticePoint | null;
  /** A guess sent for a search, and the token its result must carry. */
  pending: { point: PracticePoint; token: number } | null;
  verdict: PracticeVerdict | null;
  /** The answer was shown without a guess. */
  revealed: boolean;
  /** A short message for the player: an illegal point, an engine failure. */
  notice: string | null;
  results: PracticeSessionResult[];
  /** Every card asked since the dialog opened, so "5 more" does not repeat one. */
  asked: string[];
}

export type PracticeSessionAction =
  | { type: 'start'; queue: string[] }
  | { type: 'guess'; card: PracticeCard; point: PracticePoint; token: number }
  | { type: 'illegal'; message: string }
  | { type: 'evaluated'; card: PracticeCard; token: number; evaluation: DrillGuessEvaluation }
  | { type: 'evaluation-failed'; card: PracticeCard; token: number; message: string }
  | { type: 'evaluation-canceled'; token: number }
  | { type: 'reveal' }
  | { type: 'rated'; id: string; outcome: PracticeOutcome }
  | { type: 'lesson'; id: string; outcome: PracticeOutcome; solved: boolean | null }
  | { type: 'removed'; id: string };

export const initialPracticeSession: PracticeSessionState = {
  queue: [],
  index: 0,
  phase: 'done',
  guess: null,
  pending: null,
  verdict: null,
  revealed: false,
  notice: null,
  results: [],
  asked: [],
};

const freshQuestion = { guess: null, pending: null, verdict: null, revealed: false, notice: null } as const;

/** The card id being asked, or null between rounds. */
export function currentPracticeCardId(state: PracticeSessionState): string | null {
  return state.phase === 'done' ? null : state.queue[state.index] ?? null;
}

/** Whether a guess on this card is graded at once or needs a search first. */
export function practiceGuessIsImmediate(card: PracticeCard, point: PracticePoint): boolean {
  return !practiceGuessNeedsEvaluation(card, point);
}

const answered = (state: PracticeSessionState, card: PracticeCard, point: PracticePoint, evaluation?: DrillGuessEvaluation | null, notice: string | null = null): PracticeSessionState => ({
  ...state,
  phase: 'answered',
  guess: point,
  pending: null,
  verdict: gradePracticeGuess(card, point, evaluation),
  revealed: false,
  notice,
});

const advance = (state: PracticeSessionState): PracticeSessionState => {
  const index = state.index + 1;
  if (index >= state.queue.length) return { ...state, ...freshQuestion, index, phase: 'done' };
  return { ...state, ...freshQuestion, index, phase: 'asking' };
};

export function practiceSessionReducer(state: PracticeSessionState, action: PracticeSessionAction): PracticeSessionState {
  switch (action.type) {
    case 'start': {
      if (action.queue.length === 0) return { ...state, ...freshQuestion, queue: [], index: 0, phase: 'done' };
      const asked = [...state.asked, ...action.queue.filter((id) => !state.asked.includes(id))];
      return { ...state, ...freshQuestion, queue: action.queue, index: 0, phase: 'asking', results: [], asked };
    }
    case 'guess': {
      if (state.phase !== 'asking' || state.pending) return state;
      if (currentPracticeCardId(state) !== action.card.id) return state;
      if (practiceGuessIsImmediate(action.card, action.point)) return answered(state, action.card, action.point);
      return { ...state, guess: action.point, pending: { point: action.point, token: action.token }, notice: null };
    }
    case 'illegal':
      return state.phase === 'asking' && !state.pending ? { ...state, notice: action.message } : state;
    case 'evaluated':
    case 'evaluation-failed': {
      // Stale: the player moved on, asked to be shown, or this is an older search.
      if (!state.pending || state.pending.token !== action.token) return state;
      if (currentPracticeCardId(state) !== action.card.id) return state;
      return action.type === 'evaluated'
        ? answered(state, action.card, state.pending.point, action.evaluation)
        : { ...state, pending: null, guess: null, notice: action.message };
    }
    case 'evaluation-canceled':
      if (!state.pending || state.pending.token !== action.token) return state;
      return { ...state, guess: null, pending: null };
    case 'reveal':
      if (state.phase !== 'asking') return state;
      return { ...state, ...freshQuestion, phase: 'answered', revealed: true };
    case 'rated': {
      if (state.phase !== 'answered' || currentPracticeCardId(state) !== action.id) return state;
      const solved = !state.revealed && !!state.verdict && isPracticeSolved(state.verdict.kind);
      return advance({ ...state, results: [...state.results, { id: action.id, outcome: action.outcome, solved }] });
    }
    case 'lesson': {
      if (currentPracticeCardId(state) !== action.id || state.phase !== 'asking') return state;
      if (action.solved === null) return advance(state);
      return advance({ ...state, results: [...state.results, { id: action.id, solved: action.solved, outcome: action.outcome }] });
    }
    case 'removed': {
      const at = state.queue.indexOf(action.id);
      if (at < 0) return state;
      const queue = state.queue.filter((id) => id !== action.id);
      if (at > state.index || state.phase === 'done') return { ...state, queue };
      if (at < state.index) return { ...state, queue, index: state.index - 1 };
      // The card being asked: the next one takes its place.
      if (state.index >= queue.length) return { ...state, ...freshQuestion, queue, phase: 'done' };
      return { ...state, ...freshQuestion, queue, phase: 'asking' };
    }
  }
}

interface PracticeLineMarker {
  x: number;
  y: number;
  /** 1 for the engine's move, then its continuation. */
  number: number;
  player: Player;
}

/**
 * The engine's line as numbered points for the reveal. A point the line
 * comes back to (after a capture) keeps its first number, which is the one a
 * reader can follow on a board that does not replay captures; the line stops
 * at a pass, past which the numbers no longer alternate.
 */
export function practiceLineMarkers(card: PracticeCard, maxMoves = 8): PracticeLineMarker[] {
  const size = card.position.boardSize as BoardSize;
  const markers: PracticeLineMarker[] = [];
  const seen = new Set<string>();
  let player: Player = card.position.toPlay;
  for (const [index, label] of card.line.slice(0, maxMoves).entries()) {
    const parsed = parseGtpMove(label, size);
    if (!parsed || parsed.kind !== 'move') break;
    const key = `${parsed.x},${parsed.y}`;
    if (!seen.has(key)) {
      seen.add(key);
      markers.push({ x: parsed.x, y: parsed.y, number: index + 1, player });
    }
    player = player === 'black' ? 'white' : 'black';
  }
  return markers;
}
