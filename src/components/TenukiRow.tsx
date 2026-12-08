import React from 'react';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';
import { summarizeTenukiRow } from '../utils/tenukiValue';
import { formatMoveLabel } from './layout/ui-utils';

/**
 * "Can I play elsewhere?" -- the question a player actually asks over the board.
 * The engine settles it by evaluating the same position after the side to move
 * passes, which hands the point to the opponent; the gap between the two leads
 * prices it.
 *
 * On demand rather than always-on: it costs a second full search, so it is a
 * button the reader presses, not another number that appears unbidden.
 *
 * Self-contained and store-reading, like `ScoreWinrateGraph`, because the
 * desktop dashboard and the mobile panel keep separate markup by design and
 * this control should not be written twice to sit in both.
 */
const TenukiRowView: React.FC<{
  className?: string;
  /**
   * Controls that share the row: on the phone panel every band of height is
   * spent, so a small position-level action rides here instead of adding one.
   */
  trailing?: React.ReactNode;
}> = ({ className, trailing }) => {
  const t = useT();
  const tenukiDescriptionId = React.useId();
  const currentNode = useGameStore((state) => state.currentNode);
  // Node analysis mutates in place, so whether there is any is read through the
  // store: a flag, which flips once, rather than every analysis update.
  const hasAnalysis = useGameStore(
    (state) => !!state.currentNode.analysis && Number.isFinite(state.currentNode.analysis.rootScoreLead)
  );
  const tenukiAnalysis = useGameStore((state) => state.tenukiAnalysis);
  const analyzeTenuki = useGameStore((state) => state.analyzeTenuki);

  const row = summarizeTenukiRow({
    tenuki: tenukiAnalysis?.nodeId === currentNode.id ? tenukiAnalysis : null,
    hasAnalysis,
    formatPoint: (x, y) => formatMoveLabel(x, y, currentNode.gameState.board.length),
    locale: t.locale,
  });

  return (
    <div
      className={[
        'mt-1.5 flex items-center gap-2 border-t border-[var(--ui-border)] pt-1.5',
        className ?? '',
      ].join(' ')}
      data-analysis-tenuki="true"
      data-analysis-tenuki-status={row.status}
    >
      <button
        type="button"
        className="panel-action-button"
        onClick={() => analyzeTenuki()}
        disabled={row.disabled}
        title={row.disabledReason ?? t('tenuki.title')}
        // Named by what it shows, which also carries its busy state; a fixed
        // aria-label hid "Checking..." and did not match the visible text.
        aria-describedby={tenukiDescriptionId}
      >
        {row.buttonLabel}
      </button>
      <div id={tenukiDescriptionId} className="min-w-0 flex-1 text-[0.6875rem] ui-text-faint">{row.summary}</div>
      {trailing}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const TenukiRow = React.memo(TenukiRowView);
