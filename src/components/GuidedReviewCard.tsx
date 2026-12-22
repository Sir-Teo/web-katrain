import { reviewGameKey } from '../utils/reviewGameTree';
import { reviewRole } from '../utils/reviewRole';
import { lessonModel } from '../utils/playOut';
import { buildPracticeCard } from '../utils/practiceCards';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { openDialog } from '../store/dialogStore';
import { usePracticeStore } from '../store/practiceStore';
import { ReviewRolePicker } from './ReviewRolePicker';
import React from 'react';
import { FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import type { Player } from '../types';
import { gameReviewHasWork, useGameStore } from '../store/gameStore';
import { MoveLabelIcon, MoveQualityIcon } from './MoveQualityIcon';
import { MOVE_LABELS, describeMoveLabel } from '../utils/moveLabels';
import { DEFAULT_EVAL_THRESHOLDS } from '../utils/nodeAnalysis';
import {
  computeGuidedReviewSummary,
  currentGuidedReviewMoment,
  guidedReviewCostText,
  guidedReviewFinishText,
  guidedReviewLevelChanceText,
  guidedReviewMergedText,
  guidedReviewPromptText,
  isGuidedReviewAnswered,
  type GuidedReviewSession,
  type GuidedReviewSummary,
} from '../utils/guidedReview';
import { drillVerdictText, findNodeOnLine, isDrillSolved } from '../utils/mistakeDrill';
import { explainKeyMoment } from '../utils/momentExplanation';
import { KEY_MOMENT_COUNT_OPTIONS, type KeyMomentPlayerFilter } from '../utils/keyMoments';
import { strongerRank } from '../utils/levelMistakes';
import { MOVE_QUALITY_BANDS } from '../utils/moveQuality';
import { describeGameTag } from '../utils/gameTags';
import { useT } from '../i18n/useT';
import type { GameReviewPhase } from '../utils/progressiveReview';
import type { PlainMessageKey } from '../i18n/translate';
import {
  formatStudentLevel,
  getEffectiveEvalThresholds,
  isStudentLevel,
  scaleEvalThresholds,
  STUDENT_LEVELS,
  type StudentLevel,
} from '../utils/studentLevel';
import { formatGameInfoPlayer, readRootInfoValue } from '../utils/gameInfoDisplay';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import { canOfferStrongReview, reviewSourceOf, type ReviewSource } from '../utils/reviewNetwork';
import { askForStrongReview, lookUpStrongNetwork, useReviewNetwork } from '../store/reviewNetworkStore';
import { ACTION_CLASS, CLOSE_CLASS, PRIMARY_CLASS } from './guidedReviewStyles';

/**
 * The guided review's face: a summary, then one key moment at a time, then a
 * finish screen. Drawn over the board by `GoBoard`, because the board is where
 * the student answers -- on a phone the review tab and the board are separate
 * screens, and a question asked anywhere else could not be answered.
 *
 * The summary and finish screens are cards over the board (the board is not
 * being used then); a moment is a strip on the half of the board away from the
 * move in question, so the area the answer is in stays clear.
 */

export interface GuidedReviewCardActions {
  playOut?: (index?: number) => void;
  begin: () => void;
  goTo: (index: number) => void;
  reveal: () => void;
  retry: () => void;
  resume: () => void;
  stepLine: (delta: number | null) => void;
  stop: () => void;
  setPlayer: (player: KeyMomentPlayerFilter) => void;
  setCount: (count: number) => void;
  setLevel: (level: StudentLevel) => void;
  stopAnalysis: () => void;
  restartAnalysis: () => void;
  /** Asks the human network which mistakes suit the level; absent when it is not set up. */
  rankForLevel?: () => void;
  /** Offers the Strong network for a review a small one did; absent when there is none to offer. */
  chooseStrong?: () => void;
  drillMistakes?: () => void;
  openReport?: () => void;
  sendFeedback?: () => void;
}

interface GuidedReviewCardProps {
  session: GuidedReviewSession;
  summary: GuidedReviewSummary | null;
  playerNames: Record<Player, string>;
  studentLevel: StudentLevel;
  /**
   * The student-scaled ladder the review grades on, for the move labels'
   * help text; the level's scaling of the default ladder when absent.
   */
  thresholds?: readonly number[];
  /** The analysis run's progress; `phase` is "Review game"'s, when that is the run. */
  progress: { done: number; total: number; phase?: GameReviewPhase | null } | null;
  /**
   * True when every move is graded but some key moves still carry only the
   * first pass's shallow search (the review was stopped before its second phase).
   */
  preliminary?: boolean;
  /** What produced the figures the summary shows. */
  source?: ReviewSource | null;
  /** True when the board shows the position the current moment asks about. */
  onPosition: boolean;
  /** Where a moment strip sits: on the half of the board away from the move. */
  placement?: 'top' | 'bottom';
  actions: GuidedReviewCardActions;
  /**
   * Why the current moment mattered, from engine facts (utils/momentExplanation),
   * shown once it is answered.
   */
  explanation?: readonly string[];
}

const SEGMENT_CLASS = (active: boolean) => [
  'min-h-11 min-w-11 px-2 text-xs font-semibold desktop-shell:min-h-8',
  active ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]',
].join(' ');

const PLAYER_FILTERS: Array<{ value: KeyMomentPlayerFilter; label: PlainMessageKey }> = [
  { value: 'all', label: 'review.filter.both' },
  { value: 'black', label: 'common.black' },
  { value: 'white', label: 'common.white' },
];

const sideKey = (player: Player): PlainMessageKey => (player === 'black' ? 'common.black' : 'common.white');

function formatAccuracy(accuracy: number | undefined): string {
  return typeof accuracy === 'number' && Number.isFinite(accuracy) ? `${Math.round(accuracy)}%` : '—';
}

const CloseButton: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const t = useT();
  return (
    <button type="button" className={CLOSE_CLASS} aria-label={t('review.close')} title={t('review.close')} onClick={onClick}>
      <FaTimes size={11} aria-hidden="true" />
    </button>
  );
};

const Header: React.FC<React.PropsWithChildren<{ title: string; onClose: () => void }>> = ({ title, onClose, children }) => (
  <div className="flex items-center gap-2">
    <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ui-text)]" id="guided-review-title">{title}</h2>
    {children}
    <CloseButton onClick={onClose} />
  </div>
);

/** Names the network behind the figures, and says when it is too weak to lean on. */
const ReviewSourceLine: React.FC<{ source: ReviewSource | null; onChooseStrong?: () => void }> = ({ source, onChooseStrong }) => {
  const t = useT();
  if (!source) return null;
  const rough = source.kind === 'tier' && source.rough;
  const text = source.kind === 'file'
    ? t('review.network.file')
    : source.kind === 'model'
      ? t('review.network.by', { network: source.name })
      : t(source.rough ? 'review.network.rough' : 'review.network.by', { network: t(`modelTier.${source.tier}`) });
  return (
    <div className="flex flex-wrap items-center gap-2" data-guided-review-source={rough ? 'rough' : source.kind}>
      <p className={`min-w-0 flex-1 text-[0.6875rem] ${rough ? 'text-[var(--ui-warning)]' : 'text-[var(--ui-text-muted)]'}`}>{text}</p>
      {rough && onChooseStrong && (
        <button type="button" className={ACTION_CLASS} onClick={onChooseStrong}>{t('review.network.useStrong')}</button>
      )}
    </div>
  );
};

/** Says whether the moments are ordered for the student's level, or offers to do it. */
const LevelRankingLine: React.FC<{
  ranking: GuidedReviewSession['levelRanking'];
  level: StudentLevel;
  onRank?: () => void;
}> = ({ ranking, level, onRank }) => {
  const t = useT();
  if (!ranking && !onRank) return null;
  const { count, unit } = strongerRank(level);
  const stronger = t(`level.${unit}`, { count });
  return (
    <div className="flex flex-wrap items-center gap-2" data-guided-review-level-ranking={ranking ?? 'offered'} role="status">
      <p className="min-w-0 flex-1 text-[0.6875rem] text-[var(--ui-text-muted)]">
        {t(ranking ? `review.levelRanking.${ranking}` : 'review.levelRanking.offer', { stronger })}
      </p>
      {onRank && (!ranking || ranking === 'failed') && (
        <button type="button" className={ACTION_CLASS} onClick={onRank}>
          {t(ranking ? 'review.action.tryAgain' : 'review.levelRanking.start')}
        </button>
      )}
    </div>
  );
};

const SummaryView: React.FC<Omit<GuidedReviewCardProps, 'onPosition' | 'placement' | 'progress'>> = ({
  session,
  summary,
  playerNames,
  studentLevel,
  actions,
  preliminary = false,
  source = null,
  thresholds = scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, studentLevel),
}) => {
  const t = useT();
  const players: Player[] = session.player === 'all' ? ['black', 'white'] : [session.player];
  const partial = summary && summary.totalMoves > 0 && summary.analyzedMoves < summary.totalMoves;
  return (
    <>
      <Header title={t('review.title')} onClose={actions.stop}>
        {!!session.moments.length && actions.playOut && (
          <button type="button" className={PRIMARY_CLASS} onClick={() => actions.playOut?.()} data-play-out-start="true">
            {t('playOut.title')}
          </button>
        )}
      </Header>
      {summary && summary.analyzedMoves === 0 ? (
        <p className="text-xs text-[var(--ui-text-muted)]" role="status">
          {t('review.nothingAnalyzed')}
        </p>
      ) : summary ? (
        <>
          <table className="guided-review-table w-full text-xs" data-guided-review-summary="true">
            <caption className="sr-only">{t('review.table.caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left font-semibold ui-text-faint">{t('review.table.moveQuality')}</th>
                {players.map((player) => (
                  <th key={player} scope="col" className="text-right font-semibold text-[var(--ui-text)]">
                    <span className={`guided-review-stone guided-review-stone--${player}`} aria-hidden="true" />
                    {playerNames[player]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className="text-left font-semibold text-[var(--ui-text)]">{t('review.table.accuracy')}</th>
                {players.map((player) => (
                  <td key={player} className="text-right font-mono text-sm font-semibold text-[var(--ui-text)]">
                    {formatAccuracy(summary.report.stats[player].accuracy)}
                  </td>
                ))}
              </tr>
              {MOVE_QUALITY_BANDS.map((band) => (
                <tr key={band} data-guided-review-band={band}>
                  <th scope="row" className="text-left font-normal text-[var(--ui-text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <MoveQualityIcon band={band} size={13} />
                      {t(`moveQuality.heading.${band}`)}
                    </span>
                  </th>
                  {players.map((player) => (
                    <td key={player} className="text-right font-mono text-[var(--ui-text)]">{summary.bands[player][band]}</td>
                  ))}
                </tr>
              ))}
              {MOVE_LABELS.map((label) => (
                <tr key={label} data-guided-review-label={label}>
                  <th scope="row" className="text-left font-normal text-[var(--ui-text-muted)]">
                    <span className="inline-flex items-center gap-1.5" title={describeMoveLabel(label, thresholds, t.locale)}>
                      <MoveLabelIcon label={label} size={13} />
                      {t(`moveLabel.heading.${label}`)}
                    </span>
                  </th>
                  {players.map((player) => (
                    <td key={player} className="text-right font-mono text-[var(--ui-text)]">{summary.labels[player][label]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {summary.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={t('review.tags')}>
              {summary.tags.map((tag) => {
                const text = describeGameTag(tag, t.locale);
                return <li key={tag.id} className="guided-review-tag" title={text.description}>{text.label}</li>;
              })}
            </ul>
          )}
          <ReviewSourceLine source={source} onChooseStrong={actions.chooseStrong} />
          {partial && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-[0.6875rem] text-[var(--ui-warning)]">
                {t('review.partial', { analyzed: summary.analyzedMoves, total: summary.totalMoves })}
              </p>
              <button type="button" className={ACTION_CLASS} onClick={actions.restartAnalysis}>{t('review.analyzeRest')}</button>
            </div>
          )}
          {!partial && preliminary && (
            <div className="flex flex-wrap items-center gap-2" data-guided-review-preliminary="true">
              <p className="min-w-0 flex-1 text-[0.6875rem] text-[var(--ui-warning)]">{t('review.preliminary')}</p>
              <button type="button" className={ACTION_CLASS} onClick={actions.restartAnalysis}>{t('review.finishKeyMoves')}</button>
            </div>
          )}
        </>
      ) : null}

      <div className="guided-review-options flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center overflow-hidden rounded-md border border-[var(--ui-border)]" role="group" aria-label={t('review.whoseMoves')}>
          {PLAYER_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              className={SEGMENT_CLASS(session.player === filter.value)}
              aria-pressed={session.player === filter.value}
              onClick={() => actions.setPlayer(filter.value)}
            >
              {t(filter.label)}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-[var(--ui-text-muted)]">
          {t('review.momentsLabel')}
          <select
            className="min-h-11 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-1 text-[var(--ui-text)] desktop-shell:min-h-8"
            value={session.count}
            onChange={(event) => actions.setCount(Number(event.target.value))}
          >
            {KEY_MOMENT_COUNT_OPTIONS.map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-[var(--ui-text-muted)]" title={t('review.level.title')}>
          {t('review.level')}
          <select
            className="min-h-11 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-1 text-[var(--ui-text)] desktop-shell:min-h-8"
            value={studentLevel}
            aria-label={t('review.level.label')}
            onChange={(event) => {
              if (isStudentLevel(event.target.value)) actions.setLevel(event.target.value);
            }}
          >
            {STUDENT_LEVELS.map((level) => <option key={level} value={level}>{formatStudentLevel(level, t.locale)}</option>)}
          </select>
        </label>
      </div>

      <ReviewRolePicker />
      {session.moments.length > 0 ? (
        <>
          <div className="text-xs font-semibold text-[var(--ui-text)]">
            {t.plural('review.momentCount', session.moments.length, { count: session.moments.length })}
          </div>
          <LevelRankingLine ranking={session.levelRanking} level={studentLevel} onRank={actions.rankForLevel} />
          <ol className="guided-review-moments flex flex-col gap-1" aria-label={t('review.momentList')}>
            {session.moments.map((moment, index) => (
              <li key={moment.nodeId}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-8"
                  onClick={() => actions.goTo(index)}
                >
                  <MoveQualityIcon band={moment.band} size={14} />
                  <span className="font-mono">{t('review.moveNumber', { number: moment.moveNumber })}</span>
                  <span className="text-[var(--ui-text-muted)]">
                    {t(sideKey(moment.player))} · {t(`moveQuality.label.${moment.band}`)}
                  </span>
                  <span className="ml-auto font-mono text-[var(--ui-text-muted)]">−{moment.pointsLost.toFixed(1)}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : summary && summary.analyzedMoves > 0 ? (
        <p className="text-xs text-[var(--ui-text-muted)]" data-guided-review-empty="true">
          {guidedReviewFinishText(session, t.locale)}
        </p>
      ) : null}

      <div className="guided-summary-footer flex flex-wrap items-center justify-end gap-2">
        {session.moments.length > 0 ? (
          <button type="button" className={PRIMARY_CLASS} onClick={actions.begin} data-guided-review-start="true">
            {t('review.start')}
          </button>
        ) : (
          <button type="button" className={ACTION_CLASS} onClick={actions.stop}>{t('review.closeAction')}</button>
        )}
      </div>
    </>
  );
};

const MomentView: React.FC<Omit<GuidedReviewCardProps, 'summary' | 'playerNames' | 'studentLevel' | 'progress'>> = ({
  session,
  onPosition,
  actions,
  explanation,
  thresholds = DEFAULT_EVAL_THRESHOLDS,
}) => {
  const t = useT();
  const moment = currentGuidedReviewMoment(session);
  if (!moment) return null;
  const total = session.moments.length;
  const answered = isGuidedReviewAnswered(session, moment);
  const answer = session.answers[moment.nodeId];
  const verdict = answer?.verdict ?? null;
  const last = session.index + 1 >= total;
  const merged = guidedReviewMergedText(moment, t.locale);
  const levelChance = session.levelChances ? guidedReviewLevelChanceText(moment, session.levelChances.level, t.locale) : null;
  const lineLength = moment.pv.length;

  let status: React.ReactNode;
  if (!onPosition) {
    status = t('review.paused', { index: session.index + 1, total });
  } else if (session.pendingGuess) {
    status = t('drill.evaluating');
  } else if (!answered) {
    status = (
      <>
        {guidedReviewPromptText(moment, session.index, total, t.locale)}{t.sentenceGap}
        <span className="font-normal text-[var(--ui-text-muted)]">{t('review.hintsHidden')}</span>
      </>
    );
  } else {
    status = verdict ? drillVerdictText(verdict, t.locale) : t('review.shownWithoutGuess', { move: moment.bestLabel });
  }

  // Short labels: the answered strip's four actions have to share one row
  // on a phone, where each extra row is a row of board covered.
  const nextLabel = t(last ? 'review.action.finish' : answered ? 'review.action.next' : 'review.action.skip');

  // Stepping the line, the strip shrinks to one row: the verdict and the
  // cost have been read, and the line's moves land anywhere on the board,
  // under a tall strip as readily as anywhere else.
  if (answered && onPosition && session.lineStep !== null && lineLength > 0) {
    const step = session.lineStep;
    return (
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('review.line.group')} data-guided-review-line="true">
        <button
          type="button"
          className={ACTION_CLASS}
          aria-label={t('review.line.previous')}
          disabled={step <= 0}
          onClick={() => actions.stepLine(-1)}
        >
          ◀
        </button>
        {/* Spoken and shown as two whole phrases rather than a hidden word
            spliced in front of the visible one: where "Engine" goes, and
            whether a space follows it, differs by language. */}
        <span className="font-mono text-xs tabular-nums text-[var(--ui-text)]" aria-live="polite">
          <span className="sr-only">{t('review.line.positionSpoken', { step: step + 1, total: lineLength, move: moment.pv[step] ?? '' })}</span>
          <span aria-hidden="true">{t('review.line.position', { step: step + 1, total: lineLength, move: moment.pv[step] ?? '' })}</span>
        </span>
        <button
          type="button"
          className={ACTION_CLASS}
          aria-label={t('review.line.next')}
          disabled={step >= lineLength - 1}
          onClick={() => actions.stepLine(1)}
        >
          ▶
        </button>
        <button type="button" className={ACTION_CLASS} onClick={() => actions.stepLine(null)} aria-label={t('review.line.hideLabel')}>{t('review.line.hide')}</button>
        <button type="button" className={`${PRIMARY_CLASS} ml-auto`} onClick={() => actions.goTo(session.index + 1)}>{nextLabel}</button>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-xs font-semibold text-[var(--ui-text)]" role="status" data-guided-review-status="true">
          {answered && verdict && onPosition ? (
            <span className={`guided-review-verdict guided-review-verdict--${isDrillSolved(verdict.kind) ? 'solved' : 'missed'}`}>
              {t(isDrillSolved(verdict.kind) ? 'review.found' : 'review.notQuite')}
            </span>
          ) : null}
          {answered && verdict && onPosition ? t.sentenceGap : null}
          {status}
        </p>
        <CloseButton onClick={actions.stop} />
      </div>
      {answered && onPosition && (
        <div className="flex flex-col gap-1 text-xs text-[var(--ui-text)]" data-guided-review-cost="true">
          <p className="flex items-start gap-1.5">
            <MoveQualityIcon band={moment.band} size={14} style={{ marginTop: 1 }} />
            <span>{guidedReviewCostText(moment, t.locale)}</span>
          </p>
          {moment.label && (
            <p className="flex items-start gap-1.5" data-guided-review-move-label={moment.label}>
              <MoveLabelIcon label={moment.label} size={14} style={{ marginTop: 1 }} />
              <span>
                <span className="font-semibold">{t(`moveLabel.label.${moment.label}`)}</span>
                {t.sentenceGap}
                <span className="text-[var(--ui-text-muted)]">{describeMoveLabel(moment.label, thresholds, t.locale)}</span>
              </span>
            </p>
          )}
          {merged && <p className="text-[var(--ui-text-muted)]">{merged}</p>}
          {levelChance && <p className="text-[var(--ui-text-muted)]" data-guided-review-level-chance="true">{levelChance}</p>}
          {/* Whole-sentence templates per case (moment.* in the catalogs), so
              they read in the reader's language like the rest of the card. */}
          {explanation?.map((sentence) => (
            <p key={sentence} className="text-[var(--ui-text-muted)]" data-guided-review-explanation="true">
              {sentence}
            </p>
          ))}
        </div>
      )}
      <div className="guided-review-actions flex flex-wrap items-center justify-end gap-1.5">
        {onPosition && !session.pendingGuess && actions.playOut && (
          <button type="button" className={ACTION_CLASS} onClick={() => actions.playOut?.(session.index)}>{t('playOut.title')}</button>
        )}
        {answered && onPosition && lineLength > 0 && (
          <button type="button" className={`${ACTION_CLASS} mr-auto`} onClick={() => actions.stepLine(1)} aria-label={t('review.line.showLabel')}>
            {t('review.line.show')}
          </button>
        )}
        {!onPosition ? (
          <button type="button" className={PRIMARY_CLASS} onClick={actions.resume}>{t('review.action.resume')}</button>
        ) : !answered ? (
          <button type="button" className={ACTION_CLASS} onClick={actions.reveal}>{t('review.action.showMe')}</button>
        ) : (
          <button type="button" className={ACTION_CLASS} onClick={actions.retry}>{t('review.action.tryAgain')}</button>
        )}
        <button
          type="button"
          className={ACTION_CLASS}
          disabled={session.index === 0}
          onClick={() => actions.goTo(session.index - 1)}
        >
          {t('review.action.previous')}
        </button>
        <button type="button" className={answered ? PRIMARY_CLASS : ACTION_CLASS} onClick={() => actions.goTo(session.index + 1)}>
          {nextLabel}
        </button>
      </div>
    </>
  );
};

const FinishView: React.FC<Pick<GuidedReviewCardProps, 'session' | 'actions'>> = ({ session, actions }) => {
  const t = useT();
  return (
    <>
      <Header title={t('review.title')} onClose={actions.stop} />
      <p className="text-xs text-[var(--ui-text)]" role="status" data-guided-review-finish="true">{guidedReviewFinishText(session, t.locale)}</p>
      {session.moments.length > 0 && (
        <ol className="flex flex-col gap-1" aria-label={t('review.reviewedList')}>
          {session.moments.map((moment, index) => {
            const answer = session.answers[moment.nodeId];
            const solved = session.solvedNodeIds.includes(moment.nodeId);
            // The id styles the result; only the text is translated.
            const result = solved ? 'found' : answer?.verdict ? 'missed' : answer ? 'shown' : 'skipped';
            return (
              <li key={moment.nodeId}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-8"
                  onClick={() => actions.goTo(index)}
                >
                  <MoveQualityIcon band={moment.band} size={14} />
                  <span className="font-mono">{t('review.moveNumber', { number: moment.moveNumber })}</span>
                  <span className="text-[var(--ui-text-muted)]">{moment.moveLabel} → {moment.bestLabel}</span>
                  <span className={`ml-auto font-semibold guided-review-result guided-review-result--${result}`}>{t(`review.result.${result}`)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {actions.sendFeedback && (
          <button type="button" className={`${ACTION_CLASS} mr-auto`} onClick={actions.sendFeedback}>{t('feedback.title')}</button>
        )}
        {actions.openReport && (
          <button type="button" className={ACTION_CLASS} onClick={actions.openReport}>{t('review.fullReport')}</button>
        )}
        {actions.drillMistakes && session.moments.length > 0 && (
          <button type="button" className={ACTION_CLASS} onClick={actions.drillMistakes}>{t('review.drillAll')}</button>
        )}
        {session.moments.length > 0 && (
          <button type="button" className={ACTION_CLASS} onClick={() => actions.goTo(0)}>{t('review.again')}</button>
        )}
        <button type="button" className={PRIMARY_CLASS} onClick={actions.stop}>{t('review.done')}</button>
      </div>
    </>
  );
};

const AnalyzingView: React.FC<Pick<GuidedReviewCardProps, 'progress' | 'actions'>> = ({ progress, actions }) => {
  const t = useT();
  const total = progress?.total ?? 0;
  const done = progress?.done ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const phase = progress?.phase ?? null;
  const status = total <= 0
    ? t('review.analyzing.waiting')
    : phase === 'pass'
      ? t('review.analyzing.pass', { done, total })
      : phase === 'keyMoves'
        ? t('review.analyzing.keyMoves', { done, total })
        : t('review.analyzing.progress', { done, total });
  return (
    <>
      <Header title={t('review.title')} onClose={actions.stop} />
      <p className="text-xs text-[var(--ui-text)]" role="status" data-guided-review-phase={phase ?? undefined}>
        {status}
      </p>
      <div
        className="h-2 overflow-hidden rounded bg-[var(--ui-surface-2)]"
        role="progressbar"
        aria-label={t('review.analyzing.bar')}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={t('review.analyzing.value', { done, total })}
      >
        <div className="h-full bg-[var(--ui-accent)]" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex justify-end">
        <button type="button" className={ACTION_CLASS} onClick={actions.stopAnalysis}>
          {t('review.analyzing.stop')}
        </button>
      </div>
    </>
  );
};

/**
 * The board's offer to review a game just loaded from an SGF, a strip like a
 * moment's: one action, the same "Review game" as everywhere else, and a way
 * to say no. It starts nothing by itself; a review is a minute or more of the
 * engine's time.
 */
export const GameReviewOffer: React.FC<{ onReview: () => void; onDismiss: () => void; placement?: 'top' | 'bottom' }> = ({
  onReview,
  onDismiss,
  placement = 'bottom',
}) => {
  const t = useT();
  return (
    <section
      className={`guided-review ui-panel border rounded-lg shadow-xl flex flex-col gap-2 p-3 guided-review--strip guided-review--${placement}`}
      aria-label={t('review.offer.title')}
      data-review-offer="true"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[var(--ui-text)]">{t('review.offer.title')}</h2>
          <p className="text-xs text-[var(--ui-text-muted)]">{t('review.offer.body')}</p>
        </div>
        <button type="button" className={CLOSE_CLASS} onClick={onDismiss} aria-label={t('review.offer.dismiss')} title={t('review.offer.dismiss')}>
          <FaTimes aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full"><ReviewRolePicker /></div>
        <button type="button" className={PRIMARY_CLASS} onClick={onReview} data-review-offer-start="true">
          {t('review.offer.start')}
        </button>
        <button type="button" className={ACTION_CLASS} onClick={onDismiss}>
          {t('review.offer.dismiss')}
        </button>
      </div>
    </section>
  );
};

export const GuidedReviewCard: React.FC<GuidedReviewCardProps> = (props) => {
  const { session, placement = 'bottom' } = props;
  const t = useT();
  const isStrip = session.phase === 'moment';
  return (
    <section
      className={[
        'guided-review ui-panel border rounded-lg shadow-xl flex flex-col gap-2 p-3',
        isStrip ? `guided-review--strip guided-review--${placement}` : 'guided-review--card',
      ].join(' ')}
      aria-label={t('review.title')}
      data-guided-review={session.phase}
    >
      {session.phase === 'analyzing' && <AnalyzingView progress={props.progress} actions={props.actions} />}
      {session.phase === 'summary' && <SummaryView {...props} />}
      {session.phase === 'moment' && (
        <MomentView
          session={session}
          onPosition={props.onPosition}
          actions={props.actions}
          explanation={props.explanation}
          thresholds={props.thresholds ?? scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, props.studentLevel)}
        />
      )}
      {session.phase === 'done' && <FinishView session={session} actions={props.actions} />}
    </section>
  );
};

/**
 * The card wired to the store. `GoBoard` renders it while a review runs and
 * says where a moment strip should sit.
 */
export const GuidedReviewOverlay: React.FC<{
  placement: 'top' | 'bottom';
  onOpenGameReport?: () => void;
}> = ({ placement, onOpenGameReport }) => {
  const state = useGameStore(
    (s) => ({
      session: s.guidedReview,
      currentNodeId: s.currentNode.id,
      rootNode: s.rootNode,
      activeBranchChildIds: s.activeBranchChildIds,
      treeVersion: s.treeVersion,
      settings: s.settings,
      gameAnalysisDone: s.gameAnalysisDone,
      gameAnalysisTotal: s.gameAnalysisTotal,
      gameAnalysisPhase: s.gameAnalysisPhase,
      engineModelName: s.engineModelName,
    }),
    shallow
  );
  const { session, rootNode, activeBranchChildIds, treeVersion, settings, engineModelName } = state;
  const t = useT();
  const needsSummary = session?.phase === 'summary';
  const summary = React.useMemo(() => {
    void treeVersion;
    if (!needsSummary) return null;
    return computeGuidedReviewSummary({
      rootNode,
      activeBranchChildIds,
      thresholds: getEffectiveEvalThresholds(settings),
      result: readRootInfoValue(rootNode.properties ?? {}, 'RE') || undefined,
    });
  }, [activeBranchChildIds, needsSummary, rootNode, settings, treeVersion]);
  // Read when the summary is drawn, like the summary itself: whether some key
  // moves still carry only the first pass (the review was stopped early).
  const preliminary = React.useMemo(() => {
    void treeVersion;
    void activeBranchChildIds;
    void settings;
    return needsSummary && gameReviewHasWork(useGameStore.getState());
  }, [activeBranchChildIds, needsSummary, settings, treeVersion]);
  const source = React.useMemo(() => {
    void treeVersion;
    return needsSummary ? reviewSourceOf(getCurrentLineNodes(rootNode, activeBranchChildIds), settings, engineModelName) : null;
  }, [activeBranchChildIds, engineModelName, needsSummary, rootNode, settings, treeVersion]);
  const canOfferStrong = needsSummary && source?.kind === 'tier' && canOfferStrongReview(settings, engineModelName);
  const strongServed = useReviewNetwork((s) => s.entry !== null);
  React.useEffect(() => {
    if (canOfferStrong) void lookUpStrongNetwork();
  }, [canOfferStrong]);
  const playerNames = React.useMemo<Record<Player, string>>(() => {
    const props = rootNode.properties ?? {};
    return {
      black: formatGameInfoPlayer(readRootInfoValue(props, 'PB'), readRootInfoValue(props, 'BR'), t('common.black')),
      white: formatGameInfoPlayer(readRootInfoValue(props, 'PW'), readRootInfoValue(props, 'WR'), t('common.white')),
    };
  }, [rootNode, t]);
  const canRankForLevel = settings.humanSlEnabled;
  const actions = React.useMemo<GuidedReviewCardActions>(() => {
    const store = useGameStore.getState;
    return {
      playOut: (index) => {
        const game = store();
        const review = game.guidedReview;
        if (!review) return;
        const cards = usePracticeStore.getState().cards;
        const key = reviewGameKey(game.rootNode);
        const role = reviewRole(game.rootNode);
        const model = lessonModel(game.settings);
        const supported = new Set(cards.filter(c => c.source.gameId === key && !c.suspended &&
          c.evidence?.model === model).map(c => c.source.moveNumber));
        const priority = (m: typeof review.moments[number]) =>
          (m.player === role ? 2 : 0) + Number(supported.has(m.moveNumber));
        const moment = index === undefined
          ? [...review.moments].sort((a, b) => priority(b) - priority(a) || a.rank - b.rank)[0]
          : review.moments[index];
        if (!moment) return;
        const node = findNodeOnLine(game.rootNode, game.activeBranchChildIds, moment.parentNodeId);
        if (!node) return;
        const card = buildPracticeCard({
          node, rootNode: game.rootNode, rules: game.settings.gameRules, origin: 'remembered',
          played: { ...moment.played, pointsLost: moment.pointsLost }, now: Date.now(),
        });
        if (!card) return;
        const previous = cards.find(c => c.positionKey === card.positionKey && !c.suspended);
        useStudyDialogs.getState().playOut({ ...card, history: previous?.history },
          review.attemptedNodeIds.includes(moment.nodeId));
      },
      begin: () => store().goToGuidedReviewMoment(0),
      goTo: (index) => store().goToGuidedReviewMoment(index),
      reveal: () => store().revealGuidedReview(),
      retry: () => store().retryGuidedReview(),
      resume: () => store().resumeGuidedReview(),
      stepLine: (delta) => store().stepGuidedReviewLine(delta),
      stop: () => store().stopGuidedReview(),
      setPlayer: (player) => store().setGuidedReviewOptions({ player }),
      setCount: (count) => store().setGuidedReviewOptions({ count }),
      setLevel: (studentLevel) => {
        store().updateSettings({ studentLevel });
        store().setGuidedReviewOptions({});
      },
      stopAnalysis: () => store().stopGameAnalysis(),
      restartAnalysis: () => store().startGuidedReview(),
      rankForLevel: canRankForLevel ? () => store().rankGuidedReviewForLevel() : undefined,
      drillMistakes: () => {
        const side = store().guidedReview?.player ?? 'all';
        store().startMistakeDrill(side === 'all' ? 'both' : side);
      },
      sendFeedback: () => openDialog('feedback'),
      openReport: onOpenGameReport
        ? () => {
            store().stopGuidedReview();
            onOpenGameReport();
          }
        : undefined,
    };
  }, [canRankForLevel, onOpenGameReport]);

  const moment = session ? currentGuidedReviewMoment(session) : null;
  const explanation = React.useMemo(() => {
    void treeVersion;
    if (!moment) return [];
    const parent = findNodeOnLine(rootNode, activeBranchChildIds, moment.parentNodeId);
    if (!parent) return [];
    const played = findNodeOnLine(rootNode, activeBranchChildIds, moment.nodeId);
    return explainKeyMoment({
      moment,
      boardBefore: parent.gameState.board,
      boardAfter: played?.gameState.board,
      reply: (played?.analysis?.moves.find((m) => m.order === 0) ?? played?.analysis?.moves[0])?.pv,
      territoryBefore: parent.analysis?.territory,
      territoryAfter: played?.analysis?.territory,
    }, 2, t.locale);
  }, [activeBranchChildIds, moment, rootNode, t.locale, treeVersion]);

  if (!session) return null;
  return (
    <GuidedReviewCard
      session={session}
      summary={summary}
      playerNames={playerNames}
      studentLevel={isStudentLevel(settings.studentLevel) ? settings.studentLevel : '1d'}
      thresholds={getEffectiveEvalThresholds(settings)}
      progress={{ done: state.gameAnalysisDone, total: state.gameAnalysisTotal, phase: state.gameAnalysisPhase }}
      preliminary={preliminary}
      source={source}
      onPosition={!!moment && moment.parentNodeId === state.currentNodeId}
      placement={placement}
      actions={canOfferStrong && strongServed ? { ...actions, chooseStrong: askForStrongReview } : actions}
      explanation={explanation}
    />
  );
};
