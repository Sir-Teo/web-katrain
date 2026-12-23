import type { Player } from '../types';

/**
 * A ghost stone waiting for its second tap. It has no time limit: for as long
 * as the ghost is on the board, tapping it places the stone. It used to lapse
 * after three seconds, and a slower second tap started over without a word.
 * The board drops it when the position changes (`nodeId`) or a tap lands
 * elsewhere.
 */
export type TapConfirmPoint = {
  x: number;
  y: number;
  player: Player;
  nodeId: string;
};

type TapConfirmAction =
  | { type: 'commit' }
  | { type: 'preview'; pending: TapConfirmPoint };

export function getTapConfirmAction(
  pending: TapConfirmPoint | null,
  point: { x: number; y: number },
  player: Player,
  nodeId: string
): TapConfirmAction {
  if (
    pending &&
    pending.x === point.x &&
    pending.y === point.y &&
    pending.player === player &&
    pending.nodeId === nodeId
  ) {
    return { type: 'commit' };
  }

  return {
    type: 'preview',
    pending: {
      x: point.x,
      y: point.y,
      player,
      nodeId,
    },
  };
}

/**
 * The first ghost stone says what it is waiting for.
 *
 * A tap on a phone shows a ghost stone with a check mark and places nothing,
 * and nothing said that a second tap on the same point places it: a first
 * game began with taps that seemed to do nothing. "Tap again to place" goes
 * beside the first ghost stone, once; after that the check mark carries it.
 */
export const TAP_CONFIRM_HINT_KEY = 'web-katrain:tap-confirm-hint:v1';

type HintStorage = Pick<Storage, 'getItem' | 'setItem'>;

let tapConfirmHintClaimedThisPage = false;

/** True the first time ever (or, without storage, the first time this page). */
export function claimTapConfirmHint(storage: HintStorage | null): boolean {
  if (tapConfirmHintClaimedThisPage) return false;
  tapConfirmHintClaimedThisPage = true;
  try {
    if (!storage) return true;
    if (storage.getItem(TAP_CONFIRM_HINT_KEY) === 'seen') return false;
    storage.setItem(TAP_CONFIRM_HINT_KEY, 'seen');
    return true;
  } catch {
    return true;
  }
}

/** For tests: forget this page's claim. */
export function resetTapConfirmHintForTests(): void {
  tapConfirmHintClaimedThisPage = false;
}
