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
export const RememberPositionButton: React.FC<{ variant: 'dashboard' | 'panel' }> = ({ variant }) => {
  const currentNode = useGameStore((state) => state.currentNode);
  const treeVersion = useGameStore((state) => state.treeVersion);
  const rememberPosition = useGameStore((state) => state.rememberPosition);

  // Node analysis mutates in place; treeVersion bumps whenever it changes.
  void treeVersion;
  const ready = (currentNode.analysis?.moves?.length ?? 0) > 0;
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
