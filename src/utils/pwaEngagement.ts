import { PWA_INSTALL_ENGAGEMENT_MOVES } from './pwa';

/**
 * Store transitions that count as using the app, for the deferred install
 * card (see `markPwaInstallEngaged` in pwa.ts). Saving and opening games are
 * reported where they happen; these two are only visible as changes to the
 * game store, so they are read from consecutive snapshots of it.
 */

export type PwaEngagementReason = 'moves-played' | 'analysis-finished';

export interface PwaEngagementSnapshot {
  rootNode: object;
  currentNode: { parent: object | null };
  treeVersion: number;
  isGameAnalysisRunning: boolean;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
}

/**
 * A move added to the game on the board, by the player or the engine.
 *
 * Stepping forward through moves that already exist also lands on a child of
 * the previous position, but leaves the tree as it was; a new move is the one
 * that also changes the tree. A loaded game replaces the root, so the moves it
 * brings are not counted as played.
 */
export function isNewMovePlayed(next: PwaEngagementSnapshot, prev: PwaEngagementSnapshot): boolean {
  return (
    next.rootNode === prev.rootNode &&
    next.treeVersion > prev.treeVersion &&
    next.currentNode !== prev.currentNode &&
    next.currentNode.parent === prev.currentNode
  );
}

/** A whole-game review that ran to the end rather than being stopped. */
export function isGameAnalysisFinished(next: PwaEngagementSnapshot, prev: PwaEngagementSnapshot): boolean {
  return (
    prev.isGameAnalysisRunning &&
    !next.isGameAnalysisRunning &&
    next.gameAnalysisTotal > 0 &&
    next.gameAnalysisDone >= next.gameAnalysisTotal
  );
}

/**
 * A store listener (`(state, previous)`, as zustand calls it) that reports the
 * first sign of use and then stays quiet.
 */
export function createPwaEngagementTracker(
  onEngaged: (reason: PwaEngagementReason) => void,
  movesNeeded = PWA_INSTALL_ENGAGEMENT_MOVES,
): (next: PwaEngagementSnapshot, prev: PwaEngagementSnapshot) => void {
  let movesPlayed = 0;
  let reported = false;
  const report = (reason: PwaEngagementReason) => {
    if (reported) return;
    reported = true;
    onEngaged(reason);
  };
  return (next, prev) => {
    if (reported) return;
    if (isGameAnalysisFinished(next, prev)) {
      report('analysis-finished');
      return;
    }
    if (isNewMovePlayed(next, prev)) {
      movesPlayed += 1;
      if (movesPlayed >= movesNeeded) report('moves-played');
    }
  };
}
