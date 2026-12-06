import React from 'react';
import { FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import type { Player } from '../types';
import { useGameStore } from '../store/gameStore';
import { MoveQualityIcon } from './MoveQualityIcon';
import {
  computeGuidedReviewSummary,
  currentGuidedReviewMoment,
  guidedReviewCostText,
  guidedReviewFinishText,
  guidedReviewMergedText,
  guidedReviewPromptText,
  isGuidedReviewAnswered,
  type GuidedReviewSession,
  type GuidedReviewSummary,
} from '../utils/guidedReview';
import { drillVerdictText, findNodeOnLine, isDrillSolved } from '../utils/mistakeDrill';
import { explainKeyMoment } from '../utils/momentExplanation';
import { KEY_MOMENT_COUNT_OPTIONS, type KeyMomentPlayerFilter } from '../utils/keyMoments';
import { MOVE_QUALITY_BAND_INFO, MOVE_QUALITY_BANDS } from '../utils/moveQuality';
import {
  formatStudentLevel,
  getEffectiveEvalThresholds,
  isStudentLevel,
  STUDENT_LEVELS,
  type StudentLevel,
} from '../utils/studentLevel';
import { formatGameInfoPlayer, readRootInfoValue } from '../utils/gameInfoDisplay';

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
  drillMistakes?: () => void;
  openReport?: () => void;
}

export interface GuidedReviewCardProps {
  session: GuidedReviewSession;
  summary: GuidedReviewSummary | null;
  playerNames: Record<Player, string>;
  studentLevel: StudentLevel;
  progress: { done: number; total: number } | null;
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

const ACTION_CLASS =
  'min-h-11 min-w-11 shrink-0 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-xs font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:opacity-45 disabled:cursor-not-allowed desktop-shell:min-h-8 lg:px-2.5';
const PRIMARY_CLASS =
  'min-h-11 min-w-11 shrink-0 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 text-xs font-semibold text-[var(--ui-accent)] hover:brightness-110 desktop-shell:min-h-8 lg:px-2.5';
const CLOSE_CLASS =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] desktop-shell:h-8 desktop-shell:w-8';
const SEGMENT_CLASS = (active: boolean) => [
  'min-h-11 min-w-11 px-2 text-xs font-semibold desktop-shell:min-h-8',
  active ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]',
].join(' ');

const PLAYER_FILTERS: Array<{ value: KeyMomentPlayerFilter; label: string }> = [
  { value: 'all', label: 'Both' },
  { value: 'black', label: 'Black' },
  { value: 'white', label: 'White' },
];

function formatAccuracy(accuracy: number | undefined): string {
  return typeof accuracy === 'number' && Number.isFinite(accuracy) ? `${Math.round(accuracy)}%` : '—';
}

const CloseButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className={CLOSE_CLASS} aria-label="Close game review" title="Close game review" onClick={onClick}>
    <FaTimes size={11} aria-hidden="true" />
  </button>
);

const Header: React.FC<{ title: string; onClose: () => void }> = ({ title, onClose }) => (
  <div className="flex items-center gap-2">
    <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ui-text)]" id="guided-review-title">{title}</h2>
    <CloseButton onClick={onClose} />
  </div>
);

const SummaryView: React.FC<Omit<GuidedReviewCardProps, 'onPosition' | 'placement' | 'progress'>> = ({
  session,
  summary,
  playerNames,
  studentLevel,
  actions,
}) => {
  const players: Player[] = session.player === 'all' ? ['black', 'white'] : [session.player];
  const partial = summary && summary.totalMoves > 0 && summary.analyzedMoves < summary.totalMoves;
  return (
    <>
      <Header title="Game review" onClose={actions.stop} />
      {summary && summary.analyzedMoves === 0 ? (
        <p className="text-xs text-[var(--ui-text-muted)]" role="status">
          No moves have been analyzed yet, so there is nothing to review.
        </p>
      ) : summary ? (
        <>
          <table className="guided-review-table w-full text-xs" data-guided-review-summary="true">
            <caption className="sr-only">Accuracy and move quality per player</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left font-semibold ui-text-faint">Move quality</th>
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
                <th scope="row" className="text-left font-semibold text-[var(--ui-text)]">Accuracy</th>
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
                      {MOVE_QUALITY_BAND_INFO[band].plural}
                    </span>
                  </th>
                  {players.map((player) => (
                    <td key={player} className="text-right font-mono text-[var(--ui-text)]">{summary.bands[player][band]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {summary.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Game tags">
              {summary.tags.map((tag) => (
                <li key={tag.id} className="guided-review-tag" title={tag.description}>{tag.label}</li>
              ))}
            </ul>
          )}
          {partial && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-[0.6875rem] text-[var(--ui-warning)]">
                Based on {summary.analyzedMoves} of {summary.totalMoves} moves; the rest were not analyzed.
              </p>
              <button type="button" className={ACTION_CLASS} onClick={actions.restartAnalysis}>Analyze the rest</button>
            </div>
          )}
        </>
      ) : null}

      <div className="guided-review-options flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center overflow-hidden rounded-md border border-[var(--ui-border)]" role="group" aria-label="Whose moves to review">
          {PLAYER_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              className={SEGMENT_CLASS(session.player === filter.value)}
              aria-pressed={session.player === filter.value}
              onClick={() => actions.setPlayer(filter.value)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-[var(--ui-text-muted)]">
          Moments
          <select
            className="min-h-11 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-1 text-[var(--ui-text)] desktop-shell:min-h-8"
            value={session.count}
            onChange={(event) => actions.setCount(Number(event.target.value))}
          >
            {KEY_MOMENT_COUNT_OPTIONS.map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-[var(--ui-text-muted)]" title="Moves are judged against what is reasonable at this level">
          Your level
          <select
            className="min-h-11 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-1 text-[var(--ui-text)] desktop-shell:min-h-8"
            value={studentLevel}
            aria-label="Your level, which sets how strictly moves are judged"
            onChange={(event) => {
              if (isStudentLevel(event.target.value)) actions.setLevel(event.target.value);
            }}
          >
            {STUDENT_LEVELS.map((level) => <option key={level} value={level}>{formatStudentLevel(level)}</option>)}
          </select>
        </label>
      </div>

      {session.moments.length > 0 ? (
        <>
          <div className="text-xs font-semibold text-[var(--ui-text)]">
            {session.moments.length} key moment{session.moments.length === 1 ? '' : 's'}
          </div>
          <ol className="guided-review-moments flex flex-col gap-1" aria-label="Key moments">
            {session.moments.map((moment, index) => (
              <li key={moment.nodeId}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-8"
                  onClick={() => actions.goTo(index)}
                >
                  <MoveQualityIcon band={moment.band} size={14} />
                  <span className="font-mono">Move {moment.moveNumber}</span>
                  <span className="text-[var(--ui-text-muted)]">
                    {moment.player === 'black' ? 'Black' : 'White'} · {MOVE_QUALITY_BAND_INFO[moment.band].label}
                  </span>
                  <span className="ml-auto font-mono text-[var(--ui-text-muted)]">−{moment.pointsLost.toFixed(1)}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : summary && summary.analyzedMoves > 0 ? (
        <p className="text-xs text-[var(--ui-text-muted)]" data-guided-review-empty="true">
          {guidedReviewFinishText(session)}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {session.moments.length > 0 ? (
          <button type="button" className={PRIMARY_CLASS} onClick={actions.begin} data-guided-review-start="true">
            Start review
          </button>
        ) : (
          <button type="button" className={ACTION_CLASS} onClick={actions.stop}>Close</button>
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
}) => {
  const moment = currentGuidedReviewMoment(session);
  if (!moment) return null;
  const total = session.moments.length;
  const answered = isGuidedReviewAnswered(session, moment);
  const answer = session.answers[moment.nodeId];
  const verdict = answer?.verdict ?? null;
  const last = session.index + 1 >= total;
  const merged = guidedReviewMergedText(moment);
  const lineLength = moment.pv.length;

  let status: React.ReactNode;
  if (!onPosition) {
    status = `Review paused at key moment ${session.index + 1} of ${total}.`;
  } else if (!answered) {
    status = (
      <>
        {guidedReviewPromptText(moment, session.index, total)}{' '}
        <span className="font-normal text-[var(--ui-text-muted)]">Engine hints are hidden until you answer.</span>
      </>
    );
  } else {
    status = verdict ? drillVerdictText(verdict) : `Shown without a guess. The engine plays ${moment.bestLabel}.`;
  }

  // Short labels: the answered strip's four actions have to share one row
  // on a phone, where each extra row is a row of board covered.
  const nextLabel = last ? 'Finish' : answered ? 'Next' : 'Skip';

  // Stepping the line, the strip shrinks to one row: the verdict and the
  // cost have been read, and the line's moves land anywhere on the board,
  // under a tall strip as readily as anywhere else.
  if (answered && onPosition && session.lineStep !== null && lineLength > 0) {
    const step = session.lineStep;
    return (
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Engine line" data-guided-review-line="true">
        <button
          type="button"
          className={ACTION_CLASS}
          aria-label="Previous move of the engine line"
          disabled={step <= 0}
          onClick={() => actions.stepLine(-1)}
        >
          ◀
        </button>
        <span className="font-mono text-xs tabular-nums text-[var(--ui-text)]" aria-live="polite">
          <span className="sr-only">Engine </span>Line {step + 1}/{lineLength}: {moment.pv[step]}
        </span>
        <button
          type="button"
          className={ACTION_CLASS}
          aria-label="Next move of the engine line"
          disabled={step >= lineLength - 1}
          onClick={() => actions.stepLine(1)}
        >
          ▶
        </button>
        <button type="button" className={ACTION_CLASS} onClick={() => actions.stepLine(null)} aria-label="Hide engine line">Hide</button>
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
              {isDrillSolved(verdict.kind) ? 'Found it. ' : 'Not quite. '}
            </span>
          ) : null}
          {status}
        </p>
        <CloseButton onClick={actions.stop} />
      </div>
      {answered && onPosition && (
        <div className="flex flex-col gap-1 text-xs text-[var(--ui-text)]" data-guided-review-cost="true">
          <p className="flex items-start gap-1.5">
            <MoveQualityIcon band={moment.band} size={14} style={{ marginTop: 1 }} />
            <span>{guidedReviewCostText(moment)}</span>
          </p>
          {merged && <p className="text-[var(--ui-text-muted)]">{merged}</p>}
          {explanation?.map((sentence) => (
            <p key={sentence} className="text-[var(--ui-text-muted)]" data-guided-review-explanation="true">{sentence}</p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {answered && onPosition && lineLength > 0 && (
          <button type="button" className={`${ACTION_CLASS} mr-auto`} onClick={() => actions.stepLine(1)} aria-label="Show the engine line">
            Show line
          </button>
        )}
        {!onPosition ? (
          <button type="button" className={PRIMARY_CLASS} onClick={actions.resume}>Resume</button>
        ) : !answered ? (
          <button type="button" className={ACTION_CLASS} onClick={actions.reveal}>Show me</button>
        ) : (
          <button type="button" className={ACTION_CLASS} onClick={actions.retry}>Try again</button>
        )}
        <button
          type="button"
          className={ACTION_CLASS}
          disabled={session.index === 0}
          onClick={() => actions.goTo(session.index - 1)}
        >
          Previous
        </button>
        <button type="button" className={answered ? PRIMARY_CLASS : ACTION_CLASS} onClick={() => actions.goTo(session.index + 1)}>
          {nextLabel}
        </button>
      </div>
    </>
  );
};

const FinishView: React.FC<Pick<GuidedReviewCardProps, 'session' | 'actions'>> = ({ session, actions }) => (
  <>
    <Header title="Game review" onClose={actions.stop} />
    <p className="text-xs text-[var(--ui-text)]" role="status" data-guided-review-finish="true">{guidedReviewFinishText(session)}</p>
    {session.moments.length > 0 && (
      <ol className="flex flex-col gap-1" aria-label="Key moments reviewed">
        {session.moments.map((moment, index) => {
          const answer = session.answers[moment.nodeId];
          const solved = session.solvedNodeIds.includes(moment.nodeId);
          const result = solved ? 'Found' : answer?.verdict ? 'Missed' : answer ? 'Shown' : 'Skipped';
          return (
            <li key={moment.nodeId}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-8"
                onClick={() => actions.goTo(index)}
              >
                <MoveQualityIcon band={moment.band} size={14} />
                <span className="font-mono">Move {moment.moveNumber}</span>
                <span className="text-[var(--ui-text-muted)]">{moment.moveLabel} → {moment.bestLabel}</span>
                <span className={`ml-auto font-semibold guided-review-result guided-review-result--${result.toLowerCase()}`}>{result}</span>
              </button>
            </li>
          );
        })}
      </ol>
    )}
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {actions.openReport && (
        <button type="button" className={ACTION_CLASS} onClick={actions.openReport}>Full report</button>
      )}
      {actions.drillMistakes && session.moments.length > 0 && (
        <button type="button" className={ACTION_CLASS} onClick={actions.drillMistakes}>Drill all mistakes</button>
      )}
      {session.moments.length > 0 && (
        <button type="button" className={ACTION_CLASS} onClick={() => actions.goTo(0)}>Review again</button>
      )}
      <button type="button" className={PRIMARY_CLASS} onClick={actions.stop}>Done</button>
    </div>
  </>
);

const AnalyzingView: React.FC<Pick<GuidedReviewCardProps, 'progress' | 'actions'>> = ({ progress, actions }) => {
  const total = progress?.total ?? 0;
  const done = progress?.done ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <>
      <Header title="Game review" onClose={actions.stop} />
      <p className="text-xs text-[var(--ui-text)]" role="status">
        Analyzing the game first{total > 0 ? ` — ${done} of ${total} positions` : '…'}
      </p>
      <div
        className="h-2 overflow-hidden rounded bg-[var(--ui-surface-2)]"
        role="progressbar"
        aria-label="Game review analysis"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${total} positions`}
      >
        <div className="h-full bg-[var(--ui-accent)]" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex justify-end">
        <button type="button" className={ACTION_CLASS} onClick={actions.stopAnalysis}>
          Stop and review what is done
        </button>
      </div>
    </>
  );
};

export const GuidedReviewCard: React.FC<GuidedReviewCardProps> = (props) => {
  const { session, placement = 'bottom' } = props;
  const isStrip = session.phase === 'moment';
  return (
    <section
      className={[
        'guided-review ui-panel border rounded-lg shadow-xl flex flex-col gap-2 p-3',
        isStrip ? `guided-review--strip guided-review--${placement}` : 'guided-review--card',
      ].join(' ')}
      aria-label="Game review"
      data-guided-review={session.phase}
    >
      {session.phase === 'analyzing' && <AnalyzingView progress={props.progress} actions={props.actions} />}
      {session.phase === 'summary' && <SummaryView {...props} />}
      {session.phase === 'moment' && <MomentView session={session} onPosition={props.onPosition} actions={props.actions} explanation={props.explanation} />}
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
    }),
    shallow
  );
  const { session, rootNode, activeBranchChildIds, treeVersion, settings } = state;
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
  const playerNames = React.useMemo<Record<Player, string>>(() => {
    const props = rootNode.properties ?? {};
    return {
      black: formatGameInfoPlayer(readRootInfoValue(props, 'PB'), readRootInfoValue(props, 'BR'), 'Black'),
      white: formatGameInfoPlayer(readRootInfoValue(props, 'PW'), readRootInfoValue(props, 'WR'), 'White'),
    };
  }, [rootNode]);
  const actions = React.useMemo<GuidedReviewCardActions>(() => {
    const store = useGameStore.getState;
    return {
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
      drillMistakes: () => {
        const side = store().guidedReview?.player ?? 'all';
        store().startMistakeDrill(side === 'all' ? 'both' : side);
      },
      openReport: onOpenGameReport
        ? () => {
            store().stopGuidedReview();
            onOpenGameReport();
          }
        : undefined,
    };
  }, [onOpenGameReport]);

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
    });
  }, [activeBranchChildIds, moment, rootNode, treeVersion]);

  if (!session) return null;
  return (
    <GuidedReviewCard
      session={session}
      summary={summary}
      playerNames={playerNames}
      studentLevel={isStudentLevel(settings.studentLevel) ? settings.studentLevel : '1d'}
      progress={{ done: state.gameAnalysisDone, total: state.gameAnalysisTotal }}
      onPosition={!!moment && moment.parentNodeId === state.currentNodeId}
      placement={placement}
      actions={actions}
      explanation={explanation}
    />
  );
};
