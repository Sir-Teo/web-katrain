import type { GameNode, Player } from '../types';
import { RANK_ESTIMATE_GRID, combineCurves, estimateRank, type RankCurve, type RankEstimate } from './rankEstimate';
import { readLocalStorage, writeLocalStorage } from './storage';

/**
 * Playing-level readings the player kept as their own, across games.
 *
 * One game's reading is rough (see rankEstimate.ts); the curves of several
 * games add up to a steadier one, because the moves of all of them are judged
 * together. Only curves are stored, never the game, so this stays small and
 * says nothing about what was played.
 */
export const RANK_HISTORY_KEY = 'web-katrain:rank-history:v1';
export const RANK_HISTORY_MAX = 40;
/** The combined reading uses the most recent games, so it follows improvement. */
export const RANK_HISTORY_RECENT = 10;

export interface RankHistoryEntry {
  /** One per game and side: saving the same game again replaces it. */
  id: string;
  savedAt: string;
  /** Who played, as the game record names them. */
  label: string;
  side: Player;
  curve: RankCurve;
}

const isNumberArray = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every((v) => typeof v === 'number' && Number.isFinite(v));

function parseEntry(value: unknown): RankHistoryEntry | null {
  if (!value || typeof value !== 'object') return null;
  const e = value as Record<string, unknown>;
  const curve = e.curve as Record<string, unknown> | undefined;
  if (typeof e.id !== 'string' || typeof e.savedAt !== 'string' || typeof e.label !== 'string') return null;
  if (e.side !== 'black' && e.side !== 'white') return null;
  if (!curve || typeof curve.moves !== 'number' || !Number.isFinite(curve.moves) || curve.moves < 0) return null;
  // A reading made on another grid cannot be added to this one's.
  if (!isNumberArray(curve.grid, RANK_ESTIMATE_GRID.length) || curve.grid.some((g, i) => g !== RANK_ESTIMATE_GRID[i])) return null;
  if (!isNumberArray(curve.logLikelihood, RANK_ESTIMATE_GRID.length)) return null;
  return {
    id: e.id,
    savedAt: e.savedAt,
    label: e.label,
    side: e.side,
    curve: { grid: RANK_ESTIMATE_GRID, logLikelihood: curve.logLikelihood, moves: curve.moves },
  };
}

/** Newest first. Unreadable entries are dropped rather than failing the list. */
export function loadRankHistory(read: (key: string) => string | null = readLocalStorage): RankHistoryEntry[] {
  const raw = read(RANK_HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(parseEntry).filter((e): e is RankHistoryEntry => e !== null);
  } catch {
    return [];
  }
}

function persist(entries: RankHistoryEntry[], write: (key: string, value: string) => boolean): RankHistoryEntry[] {
  const kept = entries.slice(0, RANK_HISTORY_MAX);
  write(RANK_HISTORY_KEY, JSON.stringify(kept.map((e) => ({ ...e, curve: { grid: [...e.curve.grid], logLikelihood: [...e.curve.logLikelihood], moves: e.curve.moves } }))));
  return kept;
}

export function saveRankHistoryEntry(
  entry: RankHistoryEntry,
  io: { read?: (key: string) => string | null; write?: (key: string, value: string) => boolean } = {},
): RankHistoryEntry[] {
  const current = loadRankHistory(io.read);
  return persist([entry, ...current.filter((e) => e.id !== entry.id)], io.write ?? writeLocalStorage);
}

export function removeRankHistoryEntry(
  id: string,
  io: { read?: (key: string) => string | null; write?: (key: string, value: string) => boolean } = {},
): RankHistoryEntry[] {
  return persist(loadRankHistory(io.read).filter((e) => e.id !== id), io.write ?? writeLocalStorage);
}

/** The reading from the most recent kept games together, with how many went in. */
export function combinedRankEstimate(entries: readonly RankHistoryEntry[], recent = RANK_HISTORY_RECENT): { estimate: RankEstimate | null; games: number } {
  const used = entries.slice(0, recent);
  const combined = combineCurves(used.map((e) => e.curve));
  return { estimate: combined ? estimateRank(combined) : null, games: used.length };
}

/**
 * A stable id for one side of a game: the players, the date and the first
 * moves, so reopening the same record finds its entry again.
 */
export function rankHistoryId(root: GameNode, line: readonly GameNode[], side: Player): string {
  const prop = (key: string) => root.properties?.[key]?.[0] ?? '';
  const opening = line
    .slice(1, 31)
    .map((n) => (n.move ? `${n.move.player[0]}${n.move.x},${n.move.y}` : ''))
    .join(';');
  let hash = 2166136261;
  const text = `${prop('PB')}|${prop('PW')}|${prop('DT')}|${root.gameState.board.length}|${opening}`;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${hash.toString(36)}:${side}`;
}
