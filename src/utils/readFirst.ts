import { isAnswerHidden, type MistakeDrillSession } from './mistakeDrill';

/**
 * Read-first: look at the position yourself before the engine tells you.
 *
 * With it on, every position keeps its engine hints -- candidates, top-move
 * circles, the policy heatmap, ownership, the "best move" readouts -- hidden
 * until a move has been played from it (or the toggle is switched off). Going
 * back to a position you played from shows what the engine thought of the
 * choice you committed to; a position you merely stepped onto stays quiet.
 * The guided review switches it on for each key moment, which is how it asks
 * "what would you play?" without the answer sitting on the board.
 *
 * Kept in the session only, not in settings: a hint-hiding mode that survived
 * a reload would look exactly like analysis that had stopped working.
 */
export interface ReadFirstState {
  /** Positions a move has been played from, whose hints are back on show. */
  revealedNodeIds: readonly string[];
}

/** Enough for any game and its variations; the oldest reveals fall off first. */
const MAX_REVEALED_NODES = 2000;

export function isReadFirstHiding(readFirst: ReadFirstState | null | undefined, nodeId: string): boolean {
  return !!readFirst && !readFirst.revealedNodeIds.includes(nodeId);
}

export function revealReadFirstNode(readFirst: ReadFirstState | null, nodeId: string): ReadFirstState | null {
  if (!readFirst || readFirst.revealedNodeIds.includes(nodeId)) return readFirst;
  return { revealedNodeIds: [...readFirst.revealedNodeIds, nodeId].slice(-MAX_REVEALED_NODES) };
}

/** Puts a position's hints away again, for a question that is asked a second time. */
export function concealReadFirstNode(readFirst: ReadFirstState | null, nodeId: string): ReadFirstState | null {
  if (!readFirst || !readFirst.revealedNodeIds.includes(nodeId)) return readFirst;
  return { revealedNodeIds: readFirst.revealedNodeIds.filter((id) => id !== nodeId) };
}

/**
 * The one question every surface that shows engine guidance asks: may it show
 * this position's hints?
 *
 * Built on the drill's own gate rather than beside it. `isAnswerHidden` is what
 * the drill and the punish quiz already route every panel through -- board,
 * candidate list, tiles, metric strip, readouts -- so read-first only adds one
 * more reason for that gate to close, and a surface wired for one is wired for
 * all of them.
 */
export function areEngineHintsHidden(
  state: {
    mistakeDrill: MistakeDrillSession | null;
    punishQuizArmedNodeId?: string | null;
    readFirst?: ReadFirstState | null;
  },
  nodeId: string
): boolean {
  return isAnswerHidden(state, nodeId) || isReadFirstHiding(state.readFirst, nodeId);
}
