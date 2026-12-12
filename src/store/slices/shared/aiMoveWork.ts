/**
 * Whose move it is, and the AI's work towards one: its scheduled replies,
 * the generation that cancels them, and which moves the engine plays for
 * itself. The AI slice owns the searching; play, analysis and the game
 * lifecycle all cancel it or wait on it.
 */
import { gameEndedByPasses } from '../../../utils/button';
import type { Player, GameNode } from '../../../types';
import { analysisQueue } from '../../../utils/analysisQueue';
import { currentTranslator } from '../../../i18n/useT';
import type { GameStoreGet, StoreNotification } from '../types';

export const aiMoveWork = {
  // AI replies have their own timers and ownership. Cancellation must invalidate
  // the caller too, otherwise its rejected promise can schedule the move again.
  generation: 0,
  /** Whether the AI search in flight is a one-off request, not the opponent's reply. */
  isOnDemand: false,
};

export const scheduledAiMoveTimers = new Set<ReturnType<typeof setTimeout>>();

const clearScheduledAiMoves = (): void => {
  for (const timer of scheduledAiMoveTimers) clearTimeout(timer);
  scheduledAiMoveTimers.clear();
};

export const cancelAiMoveWork = (): void => {
  aiMoveWork.generation++;
  clearScheduledAiMoves();
  analysisQueue.cancelGroup('ai-move');
};

export const scheduleAiMoveTask = (get: GameStoreGet, run: () => void, delayMs: number, onPositionChanged?: () => void): void => {
  const generation = aiMoveWork.generation;
  const node = get().currentNode;
  const position = node.gameState;
  const timer = setTimeout(() => {
    scheduledAiMoveTimers.delete(timer);
    if (generation !== aiMoveWork.generation) return;
    const current = get().currentNode;
    if (current.id === node.id && current.gameState === position) run();
    else onPositionChanged?.();
  }, delayMs);
  scheduledAiMoveTimers.add(timer);
};

// Moves the engine plays for itself -- the AI opponent, its heuristic
// fallback, selfplay and the set-up position generator -- run inside
// asEngineMove. Everything else is the player's hand.
let engineMoveDepth = 0;

export const asEngineMove = <T,>(play: () => T): T => {
  engineMoveDepth += 1;
  try {
    return play();
  } finally {
    engineMoveDepth -= 1;
  }
};

/**
 * Whether a move or pass from the player has to wait for the AI's reply.
 *
 * Neither playMove nor passTurn asked whose turn it was, so a second Pass (or
 * P) while the AI thought was recorded as the AI's pass and ended the game on
 * a move it never chose, and a board click placed a stone in its colour. Only
 * at the end of the line: an earlier position the player stepped back to is
 * one the AI will not answer, and trying a variation there stays allowed.
 */
export const isAwaitingAiReply = (state: { isAiPlaying: boolean; aiColor: Player | null; currentPlayer: Player; currentNode: GameNode; settings?: { gameRules: import('../../../types').GameRules } }) =>
  engineMoveDepth === 0
  && state.isAiPlaying
  && state.aiColor === state.currentPlayer
  && state.currentNode.children.length === 0
  // Two passes ended the game: the AI will not move again, and play on
  // (dispute, resumption) is the player's to choose.
  && !gameEndedByPasses(state.currentNode.gameState.moveHistory, state.settings?.gameRules)
  && !state.currentNode.endState;

/**
 * Refuse the player's move on the AI's turn -- and make sure a reply is on
 * its way. Stepping forward onto the end of the line (Redo after an Undo that
 * dropped the AI's search) left the AI to move with nothing scheduled, so the
 * refusal alone would have stalled the game for good.
 */
export const refuseWhileAwaitingAi = (
  set: (partial: { notification: StoreNotification }) => void,
  get: () => { isAiThinking: boolean; scheduleAiMove: (delayMs?: number) => void }
) => {
  set({ notification: { message: currentTranslator()('store.play.aiToMove'), type: 'info' } });
  const state = get();
  if (!state.isAiThinking && scheduledAiMoveTimers.size === 0) state.scheduleAiMove(0);
};
