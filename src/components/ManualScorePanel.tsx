import React from 'react';
import { FaCalculator, FaChevronDown, FaChevronUp, FaMagic, FaTimes, FaUndo } from 'react-icons/fa';
import type { ManualScoreEstimate, ManualScorePoints } from '../utils/scoring';
import { groupTaxPerRegion, isAreaScoring, rulesOf } from '../utils/goRules';
import { mediaQueryMatches } from '../utils/mediaQuery';
import { useT } from '../i18n/useT';
import { translate, type PlainMessageKey } from '../i18n/translate';
import type { AppLocaleId } from '../types';

interface ManualScorePanelProps {
  active: boolean;
  disabled?: boolean;
  isCompact?: boolean;
  commandBarOffset?: boolean;
  docked?: boolean;
  hideLauncher?: boolean;
  scoreMode?: 'manual' | 'estimate';
  score: ManualScoreEstimate;
  blackName: string;
  whiteName: string;
  deadStoneCount: number;
  shortcutLabel?: string;
  onToggle: () => void;
  onAutoEstimate?: () => void;
  onUseManualScore?: () => void;
  canAutoEstimate?: boolean;
  estimateSource?: 'ownership' | 'playout' | null;
  onClear: () => void;
  onDone: () => void;
}

const formatScoreValue = (value: number): string => Number.isInteger(value) ? String(value) : value.toFixed(1);

/**
 * A coarse pointer with no hover has no mouse to click, so the help line names
 * the gesture the device actually has. Read once per mount rather than
 * subscribed, the way the notes panel does it: input capability does not
 * change under an open score panel.
 */
const TOUCH_ONLY_MEDIA = '(pointer: coarse) and (hover: none)';

/** A number in one column of the breakdown; `null` leaves that column empty. */
type ScoreBreakdownCell = { value: string; reader?: string; muted?: boolean } | null;
type ScoreBreakdownRow = { label: string; cells: [ScoreBreakdownCell, ScoreBreakdownCell] };

function formatScoreSourceLabel(
  scoreMode: 'manual' | 'estimate',
  estimateSource: 'ownership' | 'playout' | null,
  locale: AppLocaleId,
): string {
  if (scoreMode === 'manual') return translate(locale, 'scoring.source.manual');
  if (estimateSource === 'ownership') return translate(locale, 'scoring.source.ownership');
  if (estimateSource === 'playout') return translate(locale, 'scoring.source.playout');
  return translate(locale, 'scoring.source.estimate');
}

function formatScoreResultDetail(scoreLead: number, blackName: string, whiteName: string, locale: AppLocaleId): string {
  const points = formatScoreValue(Math.abs(scoreLead));
  if (scoreLead > 0) return translate(locale, 'scoring.result.by', { name: blackName, points });
  if (scoreLead < 0) return translate(locale, 'scoring.result.by', { name: whiteName, points });
  return translate(locale, 'scoring.result.even');
}

const ManualScorePanelView: React.FC<ManualScorePanelProps> = ({
  active,
  disabled = false,
  isCompact = false,
  commandBarOffset = false,
  docked = false,
  hideLauncher = false,
  scoreMode = 'manual',
  score,
  blackName,
  whiteName,
  deadStoneCount,
  shortcutLabel,
  onToggle,
  onAutoEstimate,
  onUseManualScore,
  canAutoEstimate = false,
  estimateSource = null,
  onClear,
  onDone,
}) => {
  const t = useT();
  const detailsId = React.useId();
  const detailsRef = React.useRef<HTMLDivElement>(null);
  // Docked (dashboard strip) and compact (mobile bottom bar) variants keep the
  // breakdown behind the Details toggle so the bar stays slim and the board keeps
  // its space; only the floating desktop panel opens expanded.
  const [showDetails, setShowDetails] = React.useState(!isCompact && !docked);
  const [isTouchOnly] = React.useState(() => mediaQueryMatches(TOUCH_ONLY_MEDIA));
  const showShortcutLabel = !!shortcutLabel && shortcutLabel !== 'Disabled';
  const scorePositionLabel = t('scoring.scorePosition');
  const scoreTitle = disabled
    ? t('scoring.finishEditing')
    : showShortcutLabel
      ? t('shortcut.title', { label: scorePositionLabel, shortcut: shortcutLabel ?? '' })
      : scorePositionLabel;
  const scoreLauncherLabel = showShortcutLabel
    ? t('shortcut.keyboardLabel', { label: scorePositionLabel, shortcut: shortcutLabel ?? '' })
    : scorePositionLabel;

  React.useEffect(() => {
    if (active) setShowDetails(!isCompact && !docked);
  }, [active, isCompact, docked]);

  React.useEffect(() => {
    if (!active || !isCompact || docked) return;
    const frame = window.requestAnimationFrame(() => {
      const details = detailsRef.current;
      const panel = details?.closest<HTMLElement>('.manual-score-panel');
      if (!details || !panel) return;
      panel.scrollTop = showDetails ? details.offsetTop : 0;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, docked, isCompact, showDetails]);

  if (!active) {
    // When the launcher lives elsewhere (e.g. the mobile bottom bar), render
    // nothing while idle so the board stays clear; the active scoring panel
    // still appears once scoring is on.
    if (hideLauncher) return null;
    if (docked) {
      // Match the Region/Insert board chips in the dashboard action strip; the
      // shortcut stays discoverable via the title/aria-label.
      return (
        <button
          type="button"
          className="board-chip"
          onClick={onToggle}
          disabled={disabled}
          title={scoreTitle}
          aria-label={scoreLauncherLabel}
        >
          <FaCalculator size={13} />
          <span className="bc-label">{t('scoring.score')}</span>
        </button>
      );
    }
    return (
      <button
        type="button"
        className={['manual-score-launch', commandBarOffset ? 'manual-score-offset' : ''].join(' ')}
        onClick={onToggle}
        disabled={disabled}
        title={scoreTitle}
        aria-label={scoreLauncherLabel}
      >
        <FaCalculator size={13} />
        <span>{t('scoring.score')}</span>
        {showShortcutLabel && !isCompact ? <kbd className="manual-score-shortcut">{shortcutLabel}</kbd> : null}
      </button>
    );
  }

  const leaderClass = score.scoreLead > 0 ? 'black' : score.scoreLead < 0 ? 'white' : 'jigo';
  const estimateTitle =
    estimateSource === 'ownership'
      ? t('scoring.estimate.ownership')
      : estimateSource === 'playout'
        ? t('scoring.estimate.playout')
        : t('scoring.estimate.none');
  const scoreSourceLabel = formatScoreSourceLabel(scoreMode, estimateSource, t.locale);
  const markedDeadLabel = t.plural('scoring.markedDead', deadStoneCount, { count: deadStoneCount });
  const resultDetailLabel = formatScoreResultDetail(score.scoreLead, blackName, whiteName, t.locale);
  // B+ and W+ are SGF notation every locale reads as written; only an even
  // result is a word.
  const resultLabel = score.result === 'Jigo' ? t('graph.jigo') : score.result;
  const blackReader = t('common.black');
  const whiteReader = t('common.white');
  const areaScoring = isAreaScoring(score.rules);
  // The B/W column heads are aria-hidden one-letter abbreviations, so a screen
  // reader heard "Territory 2 2" with no way to tell whose number was whose.
  // Each cell names its own column instead, and the empty half of a row is a
  // decorative dash rather than a "hyphen" read out as data.
  const pointsRow = (label: PlainMessageKey, key: keyof ManualScorePoints): ScoreBreakdownRow => ({
    label: t(label),
    cells: [
      { value: formatScoreValue(score.points.black[key] ?? 0), reader: blackReader },
      { value: formatScoreValue(score.points.white[key] ?? 0), reader: whiteReader },
    ],
  });
  const whitePointsRow = (label: PlainMessageKey, key: keyof ManualScorePoints): ScoreBreakdownRow => ({
    label: t(label), cells: [null, { value: formatScoreValue(score.points.white[key] ?? 0), reader: whiteReader }],
  });
  const breakdownRows: ScoreBreakdownRow[] = [
    pointsRow('scoring.row.territory', 'territory'),
    ...(areaScoring
      ? [pointsRow('scoring.row.livingStones', 'livingStones')]
      : [pointsRow('scoring.row.prisoners', 'prisoners'), pointsRow('scoring.row.deadStones', 'deadStones')]),
    ...(groupTaxPerRegion(score.rules) > 0 ? [pointsRow('scoring.row.groupTax', 'groupTax')] : []),
    ...(score.rules === 'aga-button' ? [pointsRow('scoring.row.button', 'button')] : []),
    whitePointsRow('scoring.row.komi', 'komi'),
    ...(score.points.white.handicapBonus > 0 ? [whitePointsRow('scoring.row.handicapBonus', 'handicapBonus')] : []),
    // Neutral points belong to neither player, so the row label already reads
    // correctly on its own ("Neutral 5") and naming a colour here would lie.
    { label: t('scoring.row.neutral'), cells: [{ value: String(score.neutralPoints), muted: true }, null] },
  ];
  return (
    <section className={['manual-score-panel', commandBarOffset ? 'manual-score-offset' : '', docked ? 'manual-score-docked' : '', isCompact && !docked ? 'manual-score-compact' : ''].join(' ')} aria-label={t('scoring.panelLabel')}>
      <div className="manual-score-header">
        <div className="manual-score-title">
          <FaCalculator size={13} />
          <span>{t('scoring.score')}</span>
        </div>
        <span className="manual-score-count" title={t('scoring.markedDeadTitle')}>
          {t('scoring.deadCount', { count: deadStoneCount })}
        </span>
        <button type="button" className="manual-score-icon" onClick={onDone} title={t('scoring.done')} aria-label={t('scoring.doneLabel')}>
          <FaTimes size={12} />
        </button>
      </div>

      <div className="manual-score-method" role="group" aria-label={t('scoring.method')}>
        <button
          type="button"
          className={scoreMode === 'estimate' ? 'active' : ''}
          aria-pressed={scoreMode === 'estimate'}
          onClick={onAutoEstimate}
          disabled={!onAutoEstimate || !canAutoEstimate}
          title={estimateTitle}
          data-score-estimate-source={estimateSource ?? 'none'}
        >
          <FaMagic size={11} />
          <span>{t('scoring.mode.estimate')}</span>
        </button>
        {/* Selected is not the same as unavailable. Disabling this while it was
            the active mode made the chosen half of the pair unfocusable and
            announced as dimmed, so the only mode a keyboard or screen-reader
            user could perceive was the one they had not picked. aria-pressed
            already carries the selection, and re-applying is a no-op. */}
        <button
          type="button"
          className={scoreMode === 'manual' ? 'active' : ''}
          aria-pressed={scoreMode === 'manual'}
          onClick={onUseManualScore}
          disabled={!onUseManualScore}
          title={t('scoring.mode.finalTitle')}
        >
          <span>{t('scoring.mode.final')}</span>
        </button>
      </div>

      <div className={['manual-score-result', leaderClass].join(' ')} role="status" aria-live="polite" aria-atomic="true">
        <span>
          {scoreMode === 'estimate' && <span className="manual-score-estimate-mark">≈</span>}
          {resultLabel}
        </span>
        <small data-manual-score-result-detail="true">{resultDetailLabel}</small>
      </div>

      <div className="manual-score-status" data-manual-score-status="true" aria-label={t('scoring.status')}>
        <div data-manual-score-status-item="mode" title={t('scoring.modeTitle', { mode: scoreSourceLabel })}>
          <span>{t('scoring.statusMode')}</span>
          <b>{scoreSourceLabel}</b>
        </div>
        <div data-manual-score-status-item="dead" title={t('scoring.markedDeadTitle')}>
          <span>{t('scoring.statusDead')}</span>
          <b>{deadStoneCount}</b>
        </div>
        <div data-manual-score-status-item="neutral" title={t('scoring.neutralTitle')}>
          <span>{t('scoring.statusNeutral')}</span>
          <b>{score.neutralPoints}</b>
        </div>
      </div>

      <div className="manual-score-totals">
        <div>
          <span className="manual-score-stone black" aria-hidden="true" />
          <span className="truncate">{blackName}</span>
          <strong>{formatScoreValue(score.blackScore)}</strong>
        </div>
        <div>
          <span className="manual-score-stone white" aria-hidden="true" />
          <span className="truncate">{whiteName}</span>
          <strong>{formatScoreValue(score.whiteScore)}</strong>
        </div>
      </div>

      <div ref={detailsRef} className="manual-score-details">
        <button
          type="button"
          className="manual-score-details-toggle"
          onClick={() => setShowDetails((value) => !value)}
          aria-expanded={showDetails}
          aria-controls={detailsId}
        >
          <span>{t('scoring.details')}</span>
          {showDetails ? <FaChevronUp size={11} /> : <FaChevronDown size={11} />}
        </button>
        <div id={detailsId} className="manual-score-breakdown" hidden={!showDetails}>
          <p className="manual-score-rules">
            {t(`rules.label.${rulesOf(score.rules).id}`)} · {areaScoring ? t('scoring.area') : t('scoring.territory')}
          </p>
          <div className="manual-score-breakdown-header" aria-hidden="true">
            <span />
            <b>{t('bottomBar.b')}</b>
            <b>{t('bottomBar.w')}</b>
          </div>
          {breakdownRows.map((row) => (
            <div key={row.label}>
              <span>{row.label}</span>
              {row.cells.map((cell, index) =>
                cell === null ? (
                  <b key={index} className="manual-score-muted" aria-hidden="true">-</b>
                ) : (
                  <b key={index} className={cell.muted ? 'manual-score-muted' : undefined}>
                    {cell.reader ? <span className="sr-only">{cell.reader} </span> : null}
                    {cell.value}
                  </b>
                ),
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="manual-score-actions">
        <button
          type="button"
          onClick={onAutoEstimate}
          disabled={!onAutoEstimate || !canAutoEstimate}
          title={estimateTitle}
          data-score-estimate-source={estimateSource ?? 'none'}
          className={scoreMode === 'estimate' ? 'active' : ''}
        >
          <FaMagic size={12} />
          <span>{t('scoring.auto')}</span>
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={deadStoneCount === 0}
          title={deadStoneCount === 0 ? t('scoring.clearNone') : t('scoring.clearTitle')}
        >
          <FaUndo size={12} />
          <span>{t('scoring.clear')}</span>
        </button>
        <button type="button" className="primary" onClick={onDone}>
          <FaTimes size={12} />
          <span>{t('scoring.done')}</span>
        </button>
      </div>

      <div className="manual-score-help" data-manual-score-help="true">
        {t(isTouchOnly ? 'scoring.help.tap' : 'scoring.help.click', { dead: markedDeadLabel })}
      </div>
    </section>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const ManualScorePanel = React.memo(ManualScorePanelView);
