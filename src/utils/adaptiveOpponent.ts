import type { Player } from '../types';

/**
 * The human-style bot as a ladder: after each finished game against it, it
 * moves one rank toward the player -- up after the player wins, down after
 * they lose -- so it settles where the player wins about half the time. Only
 * plain `rank_` profiles take part; a pre-AlphaGo or pro-year profile is a
 * style the player picked, and stays put.
 */

const RANKS = [
  '9d', '8d', '7d', '6d', '5d', '4d', '3d', '2d', '1d',
  '1k', '2k', '3k', '4k', '5k', '6k', '7k', '8k', '9k', '10k',
  '11k', '12k', '13k', '14k', '15k', '16k', '17k', '18k', '19k', '20k',
];

/** Who won a result such as `B+R`, `W+3.5` or `B+T`; null for a draw, void or anything else. */
export function winnerOf(result: string | null | undefined): Player | null {
  const match = /^\s*([BW])\+/i.exec(result ?? '');
  if (!match) return null;
  return match[1]!.toUpperCase() === 'B' ? 'black' : 'white';
}

/**
 * The bot's next profile, or null when this result changes nothing: the bot
 * did not play one side, the profile is not a plain rank, nobody won, or the
 * bot is already at the end of the range in that direction.
 */
export function adaptedProfile(profile: string, result: string | null | undefined, aiColor: Player | null): string | null {
  const winner = winnerOf(result);
  if (!winner || !aiColor) return null;
  const match = /^rank_(\d{1,2}[kd])$/.exec(profile);
  if (!match) return null;
  const index = RANKS.indexOf(match[1]!);
  if (index < 0) return null;
  // RANKS runs strongest first: a stronger bot is a lower index.
  const next = winner === aiColor ? index + 1 : index - 1;
  if (next < 0 || next >= RANKS.length) return null;
  return `rank_${RANKS[next]}`;
}
