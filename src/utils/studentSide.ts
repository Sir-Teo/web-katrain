import type { GameNode, Player } from '../types';
import { rankHistoryId, type RankHistoryEntry } from './rankHistory';

/**
 * Which side of a game was the person studying it, for the puzzles taken from
 * it and the progress figures. In order of how sure the app can be:
 *
 * 1. **This was me**: the Playing Level card kept one side of this very game.
 * 2. **OGS username**: the name OGS sync last used plays one side.
 * 3. **A name kept before**: one side's player is someone the person marked
 *    "This was me" in another game.
 *
 * Otherwise nobody knows, and callers count both sides.
 */
export type StudentSideReason = 'this-was-me' | 'ogs' | 'name';

const normalizeName = (name: string): string => name.trim().toLowerCase();

/** "Ann (3k)" as the Playing Level card labels a player, back to "ann". */
const nameFromLabel = (label: string): string => normalizeName(label.replace(/\s*\([^)]*\)\s*$/, ''));

const GENERIC_NAMES = new Set(['black', 'white', '']);

export function decideStudentSide(args: {
  root: GameNode;
  line: readonly GameNode[];
  rankHistory: readonly RankHistoryEntry[];
  ogsUsername: string | null;
}): { side: Player | null; reason: StudentSideReason | null } {
  const ids = new Set(args.rankHistory.map((entry) => entry.id));
  const marked = (['black', 'white'] as const).filter((side) => ids.has(rankHistoryId(args.root, args.line, side)));
  if (marked.length === 1) return { side: marked[0]!, reason: 'this-was-me' };

  const names: Record<Player, string> = {
    black: normalizeName(args.root.properties?.PB?.[0] ?? ''),
    white: normalizeName(args.root.properties?.PW?.[0] ?? ''),
  };
  const matching = (wanted: ReadonlySet<string>): Player | null => {
    const sides = (['black', 'white'] as const).filter((side) => !GENERIC_NAMES.has(names[side]) && wanted.has(names[side]));
    return sides.length === 1 ? sides[0]! : null;
  };

  const ogs = args.ogsUsername ? normalizeName(args.ogsUsername) : '';
  if (ogs) {
    const side = matching(new Set([ogs]));
    if (side) return { side, reason: 'ogs' };
  }

  const kept = new Set(args.rankHistory.map((entry) => nameFromLabel(entry.label)).filter((name) => !GENERIC_NAMES.has(name)));
  const side = matching(kept);
  return side ? { side, reason: 'name' } : { side: null, reason: null };
}
