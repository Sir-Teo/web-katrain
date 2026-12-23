import { mediaQueryMatches } from './mediaQuery';
import {
  DESKTOP_LAYOUT_MEDIA,
  DESKTOP_LAYOUT_MIN_HEIGHT,
  DESKTOP_LAYOUT_MIN_WIDTH,
  MOBILE_LAYOUT_MEDIA,
} from './layoutBreakpoints';

// Defined in layoutBreakpoints.ts so Node-side tooling can read them without
// the DOM; re-exported here because this is where the app looks for them.
export {
  DESKTOP_LAYOUT_MEDIA,
  DESKTOP_LAYOUT_MIN_HEIGHT,
  DESKTOP_LAYOUT_MIN_WIDTH,
  MOBILE_LAYOUT_MEDIA,
};

export function isDesktopLayoutSize(width: number, height: number): boolean {
  return width >= DESKTOP_LAYOUT_MIN_WIDTH && height >= DESKTOP_LAYOUT_MIN_HEIGHT;
}

export function isMobileLayoutSize(width: number, height: number): boolean {
  return !isDesktopLayoutSize(width, height);
}

export function isDesktopLayoutViewport(): boolean {
  if (typeof window === 'undefined') return true;
  return mediaQueryMatches(
    DESKTOP_LAYOUT_MEDIA,
    isDesktopLayoutSize(window.innerWidth, window.innerHeight)
  );
}

export function isMobileLayoutViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return mediaQueryMatches(
    MOBILE_LAYOUT_MEDIA,
    isMobileLayoutSize(window.innerWidth, window.innerHeight)
  );
}

/**
 * On a phone in portrait the board is width-limited, so the shell is left with
 * a tall band of empty space above and below it — measured at 35-38% of the
 * viewport on every current phone size. The match strip fills the top of that
 * band with the player/capture facts the bottom bar has to drop below 415px.
 *
 * The gate is derived from the viewport alone so it cannot oscillate: the
 * canvas gets about `height - MOBILE_BOARD_CHROME` and the board takes about
 * `width - MOBILE_BOARD_GUTTER`, so the spare band is `height - width - 166`.
 * Requiring 260px keeps the strip off viewports where it would have to steal
 * height from the board (tablet portrait, small landscape-ish phones).
 */
const MOBILE_MATCH_STRIP_MIN_SPARE = 260;

export function shouldShowMobileMatchStrip(width: number, height: number): boolean {
  if (isDesktopLayoutSize(width, height)) return false;
  // A phone on its side carries it in the column beside the board. The bounds
  // are that layout's in interface.css, and below 350px the column is full.
  if (width > height) return width >= 560 && height >= 350 && height <= 520;
  return height - width >= MOBILE_MATCH_STRIP_MIN_SPARE;
}

/**
 * Whether a phone in portrait should open live analysis as one compact row.
 *
 * The full analysis bar (engine line, four readouts, a row of chips) is about
 * 120px, and the candidate strip under the board another 52px. On an iPhone 13
 * with Safari's bars showing (390x664) that, with the player strip, left the
 * 19x19 board 203px wide -- under 11px a line. The compact row folds the
 * readouts and candidates into one 44px row, and the rest is a tap away.
 *
 * Same spare-band arithmetic as the match strip above: the board takes about
 * the width, the shell's fixed chrome about 166px, and what is left has to
 * hold the full bar, the candidate strip and the player strip (about 212px)
 * before the board would shrink. Landscape keeps its side rail.
 */
const MOBILE_FULL_ANALYSIS_CHROME = 212;
/** The stylesheet's phone tier (max-width: 640px) ends here. */
const MOBILE_COMPACT_ANALYSIS_MAX_WIDTH = 641;

export function shouldCompactMobileAnalysis(width: number, height: number): boolean {
  if (isDesktopLayoutSize(width, height)) return false;
  // Phones only: a tablet in portrait has the room for the full bar.
  if (width > height || width >= MOBILE_COMPACT_ANALYSIS_MAX_WIDTH) return false;
  return height - width - 166 < MOBILE_FULL_ANALYSIS_CHROME;
}
