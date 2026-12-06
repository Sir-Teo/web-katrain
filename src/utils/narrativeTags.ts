import type { Player } from '../types';

// Chips summarizing how a game ended (resignation, time, a close or lopsided
// margin), read from the SGF result alone so library and pro-game cards can
// show them without analysis.

type NarrativeTagTone = 'good' | 'bad' | 'neutral';

interface NarrativeTag {
  id: string;
  label: string;
  tone: NarrativeTagTone;
  title: string;
}

interface ParsedResult {
  winner: Player | 'draw' | null;
  margin: number | null; // points, when the result is a numeric margin
  byResign: boolean;
  byTime: boolean;
  isVoid: boolean;
}

const RESULT_RE = /^([BW])\+(R|T|F|\d+(?:\.\d+)?)/i;

export function parseResultString(re?: string | null): ParsedResult {
  const empty: ParsedResult = { winner: null, margin: null, byResign: false, byTime: false, isVoid: false };
  if (!re || typeof re !== 'string') return empty;
  const trimmed = re.trim();
  if (!trimmed) return empty;
  const lower = trimmed.toLowerCase();
  if (lower === 'draw' || lower === '0' || lower === 'jigo') {
    return { ...empty, winner: 'draw' };
  }
  if (lower === 'void' || lower === '?') {
    return { ...empty, isVoid: true };
  }
  const match = RESULT_RE.exec(trimmed);
  if (!match) return empty;
  const winner: Player = match[1]!.toUpperCase() === 'B' ? 'black' : 'white';
  const detail = match[2]!.toUpperCase();
  if (detail === 'R') return { winner, margin: null, byResign: true, byTime: false, isVoid: false };
  if (detail === 'T') return { winner, margin: null, byResign: false, byTime: true, isVoid: false };
  if (detail === 'F') return { winner, margin: null, byResign: false, byTime: false, isVoid: false };
  const margin = Number.parseFloat(detail);
  return { winner, margin: Number.isFinite(margin) ? margin : null, byResign: false, byTime: false, isVoid: false };
}

const BLOWOUT_MARGIN = 25;
const CLOSE_MARGIN = 2;

/** Metadata-only tags derivable from the SGF result string alone. */
export function tagsFromResult(re?: string | null): NarrativeTag[] {
  const parsed = parseResultString(re);
  const tags: NarrativeTag[] = [];
  if (parsed.winner === 'draw') {
    tags.push({ id: 'draw', label: 'Draw', tone: 'neutral', title: 'The game was a draw (jigo).' });
    return tags;
  }
  if (parsed.margin != null) {
    if (parsed.margin >= BLOWOUT_MARGIN) {
      tags.push({ id: 'blowout', label: 'Blowout', tone: 'neutral', title: `Decided by ${parsed.margin} points.` });
    } else if (parsed.margin <= CLOSE_MARGIN) {
      tags.push({ id: 'close', label: 'Close', tone: 'neutral', title: `Decided by only ${parsed.margin} points.` });
    }
  } else if (parsed.byResign) {
    tags.push({ id: 'resign', label: 'Resignation', tone: 'neutral', title: 'The game ended by resignation.' });
  } else if (parsed.byTime) {
    tags.push({ id: 'time', label: 'Time', tone: 'neutral', title: 'The game was decided on time.' });
  }
  return tags;
}

export function narrativeTagToneClass(tone: NarrativeTagTone): string {
  switch (tone) {
    case 'good':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500';
    case 'bad':
      return 'border-rose-500/40 bg-rose-500/10 text-rose-500';
    default:
      return 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)]';
  }
}
