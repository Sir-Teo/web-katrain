import type { AppLocaleId, Player } from '../types';
import { translate, translatePlural } from '../i18n/translate';
import type { MoveReportEntry, PlayerReportStats } from './gameReport';

export type GameTagId =
  | 'epic-comeback'
  | 'missed-win'
  | 'rollercoaster'
  | 'close-game'
  | 'marathon'
  | 'perfect-play';

/**
 * The numbers and side a tag's description is written from, kept so the
 * description can be written again in another language.
 */
export type GameTagFacts = {
  count?: number;
  percent?: number;
  player?: Player;
};

export type GameTag = {
  id: GameTagId;
  /** English, as the Game Report shows it; `describeGameTag` for another language. */
  label: string;
  description: string;
  facts: GameTagFacts;
};

/** A tag's label and description in `locale`. */
export function describeGameTag(
  tag: Pick<GameTag, 'id' | 'facts'>,
  locale: AppLocaleId = 'en'
): { label: string; description: string } {
  const { count = 0, percent = 0, player = 'black' } = tag.facts;
  const side = translate(locale, player === 'black' ? 'common.black' : 'common.white');
  switch (tag.id) {
    case 'marathon':
      return {
        label: translate(locale, 'gameTag.marathon'),
        description: translate(locale, 'gameTag.marathon.description', { count }),
      };
    case 'close-game':
      return {
        label: translate(locale, 'gameTag.closeGame'),
        description: translatePlural(locale, 'gameTag.closeGame.description', count, { count }),
      };
    case 'epic-comeback':
      return {
        label: translate(locale, 'gameTag.epicComeback'),
        description: translate(locale, 'gameTag.epicComeback.description', { player: side, percent }),
      };
    case 'missed-win':
      return {
        label: translate(locale, 'gameTag.missedWin'),
        description: translate(locale, 'gameTag.missedWin.description', { player: side, percent }),
      };
    case 'rollercoaster':
      return {
        label: translate(locale, 'gameTag.rollercoaster'),
        description: translate(locale, 'gameTag.rollercoaster.description', { count }),
      };
    case 'perfect-play':
      return {
        label: translate(locale, 'gameTag.perfectPlay'),
        description: translate(locale, 'gameTag.perfectPlay.description', { player: side, percent }),
      };
  }
}

const englishTag = (id: GameTagId, facts: GameTagFacts): GameTag => ({ id, ...describeGameTag({ id, facts }), facts });

export type GameTagsInput = {
  /** Move report entries in move order (as produced by computeGameReport). */
  entries: MoveReportEntry[];
  stats: Record<Player, PlayerReportStats>;
  boardSize: number;
  moveCount: number;
  /** SGF result string, e.g. "B+R", "W+3.5". */
  result?: string;
};

const COMEBACK_WIN_RATE = 0.1;
const LEAD_CHANGE_LOW = 0.4;
const LEAD_CHANGE_HIGH = 0.6;
const ROLLERCOASTER_LEAD_CHANGES = 4;
const CLOSE_GAME_MARGIN = 2.5;
const MIN_MOVE_FOR_SWING_TAGS = 20;
const PERFECT_ACCURACY = 96;
const PERFECT_MAX_POINT_LOSS = 2.5;
const PERFECT_MIN_MOVES = 30;
/** Fraction of moves that must be analyzed before swing tags are trusted. */
const MIN_ANALYSIS_COVERAGE = 0.6;

export const parseResultWinner = (result?: string): Player | null => {
  const trimmed = result?.trim().toUpperCase() ?? '';
  if (trimmed.startsWith('B+')) return 'black';
  if (trimmed.startsWith('W+')) return 'white';
  return null;
};

export const parseResultMargin = (result?: string): number | null => {
  const match = /^[BW]\+(\d+(?:\.\d+)?)$/.exec(result?.trim().toUpperCase() ?? '');
  return match ? Number(match[1]) : null;
};

const winRateFor = (player: Player, blackWinRate: number): number =>
  player === 'black' ? blackWinRate : 1 - blackWinRate;

const countLeadChanges = (entries: MoveReportEntry[]): number => {
  // Count 40%/60% band crossings so jitter around 50% is not a "lead change".
  let side: 'black' | 'white' | null = null;
  let changes = 0;
  for (const entry of entries) {
    const wr = entry.winRateAfter;
    const next = wr >= LEAD_CHANGE_HIGH ? 'black' : wr <= LEAD_CHANGE_LOW ? 'white' : null;
    if (!next) continue;
    if (side && next !== side) changes += 1;
    side = next;
  }
  return changes;
};

/**
 * Derives Kifubara-style descriptive tags for a finished, analyzed game.
 * Tags based on win-rate swings require enough analysis coverage; tags based
 * on the game record itself (marathon, close game) do not.
 */
export function computeGameTags(input: GameTagsInput): GameTag[] {
  const { entries, stats, boardSize, moveCount, result } = input;
  const tags: GameTag[] = [];
  const winner = parseResultWinner(result);
  const margin = parseResultMargin(result);

  if (moveCount >= Math.round(boardSize * boardSize * 0.7)) {
    tags.push(englishTag('marathon', { count: moveCount }));
  }

  if (margin !== null && margin <= CLOSE_GAME_MARGIN) {
    tags.push(englishTag('close-game', { count: margin }));
  }

  const hasCoverage =
    moveCount > 0 && entries.length >= Math.max(10, Math.floor(moveCount * MIN_ANALYSIS_COVERAGE));

  if (hasCoverage && winner) {
    const midGameEntries = entries.filter((entry) => entry.moveNumber >= MIN_MOVE_FOR_SWING_TAGS);
    const winnerLow = midGameEntries.reduce(
      (min, entry) => Math.min(min, winRateFor(winner, entry.winRateAfter)),
      1
    );
    if (winnerLow <= COMEBACK_WIN_RATE) {
      const loser: Player = winner === 'black' ? 'white' : 'black';
      tags.push(englishTag('epic-comeback', { player: winner, percent: Math.round(winnerLow * 100) }));
      tags.push(englishTag('missed-win', { player: loser, percent: Math.round((1 - winnerLow) * 100) }));
    }
  }

  if (hasCoverage) {
    const leadChanges = countLeadChanges(entries);
    if (leadChanges >= ROLLERCOASTER_LEAD_CHANGES) {
      tags.push(englishTag('rollercoaster', { count: leadChanges }));
    }

    for (const player of ['black', 'white'] as const) {
      const playerStats = stats[player];
      if (
        playerStats.numMoves >= PERFECT_MIN_MOVES &&
        (playerStats.accuracy ?? 0) >= PERFECT_ACCURACY &&
        (playerStats.maxPtLoss ?? Number.POSITIVE_INFINITY) <= PERFECT_MAX_POINT_LOSS
      ) {
        tags.push(englishTag('perfect-play', { player, percent: Math.round(playerStats.accuracy ?? 0) }));
        break;
      }
    }
  }

  return tags;
}
