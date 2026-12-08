import { translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId, Player } from '../types';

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
export function tagsFromResult(re?: string | null, locale: AppLocaleId = 'en'): NarrativeTag[] {
  const parsed = parseResultString(re);
  const tags: NarrativeTag[] = [];
  const tag = (id: string, label: string, title: string) => tags.push({ id, label, tone: 'neutral', title });
  if (parsed.winner === 'draw') {
    tag('draw', translate(locale, 'resultTag.draw'), translate(locale, 'resultTag.draw.title'));
    return tags;
  }
  if (parsed.margin != null) {
    const count = parsed.margin;
    if (count >= BLOWOUT_MARGIN) {
      tag('blowout', translate(locale, 'resultTag.blowout'), translatePlural(locale, 'resultTag.blowout.title', count, { count }));
    } else if (count <= CLOSE_MARGIN) {
      tag('close', translate(locale, 'resultTag.close'), translatePlural(locale, 'resultTag.close.title', count, { count }));
    }
  } else if (parsed.byResign) {
    tag('resign', translate(locale, 'resultTag.resign'), translate(locale, 'resultTag.resign.title'));
  } else if (parsed.byTime) {
    tag('time', translate(locale, 'resultTag.time'), translate(locale, 'resultTag.time.title'));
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
