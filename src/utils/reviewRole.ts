import type { GameNode, Player } from '../types';
import { mainLineNodes, reviewGameKey } from './reviewGameTree';
import { decideStudentSide } from './studentSide';
import { loadRankHistory } from './rankHistory';
import { OGS_SYNC_USERNAME_STORAGE_KEY } from './ogsSync';
import { readLocalStorage, writeLocalStorage } from './storage';

export type ReviewRole = Player | 'study';

// A per-game override also works before a summary exists. An explicit study
// choice must win over a later username match or rank estimate.
const storageKey = (key: string) => `web-katrain:review-role.${key}:v1`;
const memory = new Map<string, ReviewRole>();

export function savedReviewRole(key: string): ReviewRole | null {
  const role = memory.get(key) ?? readLocalStorage(storageKey(key));
  return role === 'black' || role === 'white' || role === 'study' ? role : null;
}

export function saveReviewRole(key: string, role: ReviewRole): void {
  if (writeLocalStorage(storageKey(key), role)) memory.delete(key);
  else memory.set(key, role);
}

export function reviewRole(root: GameNode): ReviewRole {
  return savedReviewRole(reviewGameKey(root)) ?? decideStudentSide({
    root,
    line: mainLineNodes(root),
    rankHistory: loadRankHistory(),
    ogsUsername: readLocalStorage(OGS_SYNC_USERNAME_STORAGE_KEY),
  }).side ?? 'study';
}
