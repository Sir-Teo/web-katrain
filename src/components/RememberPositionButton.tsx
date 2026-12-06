import React from 'react';
import { useGameStore } from '../store/gameStore';
import { Icon } from './dashboard/icons';

export const REMEMBER_POSITION_LABEL = 'Remember this position';
export const REMEMBER_POSITION_NEEDS_ANALYSIS = 'Analyze this position first to save it for practice';

/**
 * "Remember this position": keeps the position on the board as a practice
 * card, graded against its analysis, so it comes back on a schedule.
 *
 * Self-contained and store-reading, like `TenukiRow`, because the desktop
 * dashboard and the mobile panel keep separate markup and this control sits in
 * both. Disabled until the position has analysis: a card is graded against the
 * engine's candidates, and one without them could only say "wrong".
 */
const RememberPositionButtonView: React.FC<{ variant: 'dashboard' | 'panel' }> = ({ variant }) => {
  // Node analysis mutates in place, so readiness is read through the store: a
  // flag, which flips once, rather than every analysis update.
  const ready = useGameStore((state) => (state.currentNode.analysis?.moves?.length ?? 0) > 0);
  const rememberPosition = useGameStore((state) => state.rememberPosition);
  const title = ready ? `${REMEMBER_POSITION_LABEL} — save it to Practice` : REMEMBER_POSITION_NEEDS_ANALYSIS;

  return (
    <button
      type="button"
      className={variant === 'dashboard' ? 'pbtn pico' : 'panel-icon-button'}
      onClick={() => rememberPosition()}
      disabled={!ready}
      title={title}
      aria-label={REMEMBER_POSITION_LABEL}
      data-remember-position="true"
    >
      <Icon name="bookmark" size={variant === 'dashboard' ? 13 : 12} />
    </button>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const RememberPositionButton = React.memo(RememberPositionButtonView);
