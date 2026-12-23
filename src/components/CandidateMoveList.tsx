import React, { useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { OpeningBookMoves } from './OpeningBookMoves';
import { copyTextToClipboard } from '../utils/clipboard';
import { currentTranslator, useT } from '../i18n/useT';
import { translate } from '../i18n/translate';
import { areEngineHintsHidden, isReadFirstHiding } from '../utils/readFirst';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import type { AppLocaleId, CandidateMove } from '../types';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../utils/nodeAnalysis';
import { evalColorToCss, getKaTrainEvalColors } from '../utils/katrainTheme';
import { formatBoardMoveLabel } from '../lib/gtp';
import {
  formatCandidatePointsLost,
  formatCandidateScore,
  formatCandidateVisits,
  formatCandidateWinRate,
} from '../utils/candidateMoveFormat';

/**
 * The engine's candidates as a list, not as circles on the board.
 *
 * The board already says which moves the engine likes and roughly how much, in
 * the place where that matters. What it cannot do is let you read five moves
 * against each other: the labels are sized to fit inside a stone, they carry at
 * most two numbers, and half of them are hidden behind the position. Comparing
 * the top move's score with the fourth's meant hovering each one in turn and
 * remembering the last.
 *
 * Hovering a row lays that move's variation on the board, which is the same
 * thing hovering the point does. Clicking the row that is already on the board
 * plays the move -- which on a touchscreen, where no hover arrives first, makes
 * it tap to preview and tap again to commit.
 */

interface CandidateMoveListProps {
  /** `${x},${y}` of the row whose variation is on the board, or null. */
  hoveredKey: string | null;
  /** Put a candidate's variation on the board (null clears it). */
  onHover: (move: CandidateMove | null) => void;
  /** How many rows to show before the list scrolls. */
  maxRows?: number;
}

const moveKey = (move: CandidateMove) => `${move.x},${move.y}`;

type SortKey = 'rank' | 'win' | 'score' | 'lost' | 'visits' | 'prior' | 'stdev';

/**
 * Column order for a sort: the engine's rank, or the column's own value
 * best-first for the side to play. Win rate and score are Black's, so with
 * White to play the highest figure is White's worst move and went on top.
 */
const sortCandidates = (moves: CandidateMove[], key: SortKey, toPlay: 'black' | 'white'): CandidateMove[] => {
  if (key === 'rank') return moves;
  const forMover = toPlay === 'white' ? -1 : 1;
  const value = (m: CandidateMove): number => {
    switch (key) {
      case 'win': return forMover * m.winRate;
      case 'score': return forMover * m.scoreLead;
      case 'lost': return -m.pointsLost;
      case 'visits': return m.visits;
      case 'prior': return m.prior ?? -1;
      case 'stdev': return -(m.scoreStdev ?? Infinity);
    }
  };
  return [...moves].sort((a, b) => value(b) - value(a) || a.order - b.order);
};

const formatPrior = (prior: number | undefined): string =>
  typeof prior === 'number' && Number.isFinite(prior) ? `${(prior * 100).toFixed(prior >= 0.1 ? 0 : 1)}%` : '—';

const formatStdev = (stdev: number | undefined): string =>
  typeof stdev === 'number' && Number.isFinite(stdev) ? `±${stdev.toFixed(1)}` : '—';

/**
 * Coach wording for a candidate: the quality word and what the move costs.
 *
 * `pointsLost` is measured against the position's own evaluation, not against
 * the top candidate, so "N points behind the best move" was wrong whenever the
 * search had found something better than it first thought: F3 read "0.3
 * behind the best" beside a G2 1.9 points ahead of it, and a zero-cost move
 * that was not the top one read as "the engine's top choice".
 */
const coachQualityText = (quality: string, pointsLost: number, locale: AppLocaleId): string => {
  const lost = Number.isFinite(pointsLost) ? Math.max(0, pointsLost) : 0;
  if (lost < 0.05) return translate(locale, 'candidates.coach.free', { quality });
  return translate(locale, 'candidates.coach.cost', { quality, points: lost.toFixed(1) });
};

const CandidateMoveListView: React.FC<CandidateMoveListProps> = ({ hoveredKey, onHover, maxRows = 8 }) => {
  const { moves, nodeId, toPlay, drillHidesAnswer, readFirstHides, boardSize, playMove, passTurn, trainerTheme, thresholds, analysisExperience, isAnalysisMode, topK, lowVisits, addPvVariation } = useGameStore(
    (state) => ({
      moves: state.currentNode.analysis?.moves ?? null,
      nodeId: state.currentNode.id,
      toPlay: state.currentNode.gameState.currentPlayer,
      topK: state.settings.katagoTopK,
      lowVisits: state.settings.trainerLowVisits,
      addPvVariation: state.addPvVariation,
      // A drill asking about this position is asking for exactly this list,
      // and read-first keeps it back until the student has made their move.
      drillHidesAnswer: areEngineHintsHidden(state, state.currentNode.id),
      readFirstHides: isReadFirstHiding(state.readFirst, state.currentNode.id),
      boardSize: state.currentNode.gameState.board.length,
      playMove: state.playMove,
      passTurn: state.passTurn,
      trainerTheme: state.settings.trainerTheme,
      thresholds: getEffectiveEvalThresholds(state.settings),
      analysisExperience: state.settings.analysisExperience,
      isAnalysisMode: state.isAnalysisMode,
    }),
    shallow
  );

  const t = useT();
  const evalColors = useMemo(() => getKaTrainEvalColors(trainerTheme), [trainerTheme]);
  /**
   * The board fades a candidate the search has barely looked at, and Settings
   * promises it does ("Candidates searched fewer times than this are drawn
   * faded: the engine has barely looked at them, so their numbers are rough").
   * This list did not, so a move read once sat beside the top move with the
   * same weight -- and once the columns became sortable, sorting by Score put
   * its noise at the top. Same rule as `GoBoard`, including the exemption for
   * the engine's own pick, which is the best reading available however thin.
   */
  const lowVisitsThreshold = Math.max(1, lowVisits);
  const evalThresholds = thresholds.length > 0 ? thresholds : DEFAULT_EVAL_THRESHOLDS;
  const isPro = analysisExperience === 'pro';
  const qualityLabels = [
    t('moveQuality.label.blunder'),
    t('moveQuality.label.mistake'),
    t('moveQuality.label.inaccuracy'),
    t('candidates.quality.slight'),
    t('moveQuality.label.good'),
    t('moveQuality.label.best'),
  ] as const;
  const goodLabel = t('moveQuality.label.good');
  const [sortKey, setSortKey] = useState<SortKey>('rank');
  // Pro can open two more columns: the policy prior and the score's spread.
  // Off by default so the narrow panel keeps its four figures readable.
  const [detail, setDetail] = useState(false);
  const showDetail = isPro && detail;
  // One row at a time may open its principal variation as text.
  const [openPv, setOpenPv] = useState<{ nodeId: string; key: string } | null>(null);
  const pvOpenKey = openPv?.nodeId === nodeId ? openPv.key : null;
  const pvListId = React.useId();
  // The row a mouse is over, as of the event that said so. `hoveredKey` is
  // the row the board shows as of the last render, and a click that lands
  // before the hover it follows has been drawn -- a quick click on a slow
  // machine -- read it as unhovered and only previewed the move.
  const pointerOverRef = useRef<string | null>(null);
  const clearPreviewOnBlur = (event: React.FocusEvent<HTMLButtonElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.parentElement?.contains(event.relatedTarget)) onHover(null);
  };

  // The list used to stop at 24 rows whatever Settings said; the engine
  // itself is asked for up to 50.
  const visibleCap = Math.max(1, Math.min(Number.isFinite(topK) ? topK : 10, 50));
  const rows = useMemo(() => {
    if (drillHidesAnswer) return [];
    const visibleMoves = (moves ?? []).filter(move => (move.x >= 0 && move.y >= 0) || (move.x === -1 && move.y === -1)).slice(0, visibleCap);
    return sortCandidates(visibleMoves, isPro ? sortKey : 'rank', toPlay);
  }, [drillHidesAnswer, isPro, moves, sortKey, toPlay, visibleCap]);

  const sortButton = (key: SortKey, label: string, title: string) => (
    <button
      type="button"
      className={`cl-num cl-sort${sortKey === key ? ' is-sorted' : ''}`}
      onClick={() => setSortKey(sortKey === key ? 'rank' : key)}
      title={t('candidates.sortTitle', { title })}
      aria-label={t('candidates.sortBy', { label: label.toLowerCase() })}
      aria-pressed={sortKey === key}
    >
      {label}
    </button>
  );

  if (rows.length === 0) {
    // Three different nothings. Saying "no candidates" while a drill is
    // deliberately withholding them would blame the engine for the silence.
    const emptyText = readFirstHides
      ? t('candidates.empty.readFirst')
      : drillHidesAnswer
      ? t('candidates.empty.drill')
      : isAnalysisMode
        ? t('candidates.empty.none')
        : t('candidates.empty.off');
    return <div className="px-3 py-2 text-[0.6875rem] ui-text-faint">{emptyText}</div>;
  }

  return (
    <div
      className="candidate-list"
      data-analysis-experience={analysisExperience}
      data-candidate-detail={showDetail ? 'true' : 'false'}
      data-candidate-sort={isPro ? sortKey : 'rank'}
      style={{ maxHeight: `calc(${maxRows} * var(--candidate-row-height, 1.75rem) + 1.5rem)` }}
    >
      <div className="candidate-list-head">
        <span className="cl-rank" aria-hidden="true">#</span>
        <span className="cl-move">
          <span aria-hidden="true">{t('candidates.head.move')}</span>
          {isPro && (
            <button
              type="button"
              className={`cl-detail-toggle${showDetail ? ' is-on' : ''}`}
              onClick={() => setDetail((v) => !v)}
              aria-pressed={showDetail}
              aria-label={showDetail ? t('candidates.detail.hideLabel') : t('candidates.detail.showLabel')}
              title={showDetail ? t('candidates.detail.hideTitle') : t('candidates.detail.showTitle')}
            >
              {showDetail ? '−' : '+'}
            </button>
          )}
        </span>
        {isPro ? (
          <>
            {sortButton('win', t('candidates.col.win'), t('candidates.col.winTitle'))}
            {sortButton('score', t('candidates.col.score'), t('candidates.col.scoreTitle'))}
            {sortButton('lost', t('candidates.col.lost'), t('candidates.col.lostTitle'))}
            {sortButton('visits', t('candidates.col.visits'), t('candidates.col.visitsTitle'))}
            {showDetail && sortButton('prior', t('candidates.col.prior'), t('candidates.col.priorTitle'))}
            {showDetail && sortButton('stdev', t('candidates.col.std'), t('candidates.col.stdTitle'))}
          </>
        ) : (
          <span className="cl-quality" aria-hidden="true">{t('candidates.head.quality')}</span>
        )}
      </div>
      <ul className="candidate-list-rows">
        {rows.map((move, index) => {
          const key = moveKey(move);
          const label = move.x < 0 || move.y < 0 ? t('nav.pass') : formatBoardMoveLabel(move, boardSize);
          const cls = getEvaluationClass(move.pointsLost, evalThresholds, evalColors.length);
          const dot = evalColorToCss(evalColors[cls] ?? evalColors[evalColors.length - 1]!);
          const rank = Number.isFinite(move.order) && move.order >= 0 ? move.order + 1 : index + 1;
          const uncertain = move.order !== 0 && move.visits < lowVisitsThreshold;
          const uncertainNote = uncertain
            ? t.plural('candidates.uncertain', move.visits, { visits: formatCandidateVisits(move.visits) })
            : null;
          const isPreviewed = hoveredKey === key;
          const coachText = coachQualityText(qualityLabels[cls] ?? goodLabel, move.pointsLost, t.locale);
          const figures = {
            move: label,
            win: formatCandidateWinRate(move.winRate),
            score: formatCandidateScore(move.scoreLead),
          };
          const hasPv = (move.pv?.length ?? 0) > 1;
          const pvId = `${pvListId}-pv-${move.x}-${move.y}`;
          return (
            <li key={key}>
              <div
                className={`candidate-row-group${hasPv ? ' has-pv' : ''}`}
                onPointerEnter={event => {
                  if (event.pointerType === 'touch') return;
                  pointerOverRef.current = `${nodeId}:${key}`;
                  onHover(move);
                }}
                onPointerLeave={event => {
                  if (event.pointerType === 'touch') return;
                  if (pointerOverRef.current === `${nodeId}:${key}`) pointerOverRef.current = null;
                  onHover(null);
                }}
              >
                <button
                  type="button"
                  data-candidate-uncertain={uncertain ? 'true' : undefined}
                  className={`candidate-row${hoveredKey === key ? ' is-active' : ''}${uncertain ? ' is-uncertain' : ''}`}
                  // Touch focus and compatibility mouse events arrive before
                  // click. Previewing there made the very first tap play it.
                  onFocus={event => { if (event.currentTarget.matches(':focus-visible')) onHover(move); }}
                  onBlur={clearPreviewOnBlur}
                  // A list redrawn under a resting mouse gets no pointerenter,
                  // and its click only previewed. A press says as much.
                  onPointerDown={event => {
                    if (event.pointerType !== 'touch') pointerOverRef.current = `${nodeId}:${key}`;
                  }}
                  onClick={() => {
                    // A row plays its move, but only once it is the row on the
                    // board: with a mouse that is already true by the time the
                    // click lands, and on a touchscreen -- where there is no
                    // hover to arrive first -- it makes the first tap show the
                    // variation and the second commit to it. Same shape as the
                    // board's own tap-to-confirm, without needing to ask what
                    // kind of pointer this is.
                    if (hoveredKey !== key && pointerOverRef.current !== `${nodeId}:${key}`) {
                      onHover(move);
                      return;
                    }
                    pointerOverRef.current = null;
                    onHover(null);
                    if (move.x === -1 && move.y === -1) passTurn();
                    else playMove(move.x, move.y);
                  }}
                  title={t.sentences(
                    isPro
                      ? t(isPreviewed ? 'candidates.row.playPro' : 'candidates.row.previewPro', {
                          ...figures,
                          visits: formatCandidateVisits(move.visits),
                        })
                      : t(isPreviewed ? 'candidates.row.playCoach' : 'candidates.row.previewCoach', {
                          move: label,
                          coach: coachText,
                        }),
                    uncertainNote
                  )}
                  aria-label={t.sentences(
                    isPro
                      ? t('candidates.row.ariaPro', {
                          ...figures,
                          rank,
                          lost: formatCandidatePointsLost(move.pointsLost),
                        })
                      : t('candidates.row.ariaCoach', { rank, move: label, coach: coachText }),
                    uncertainNote,
                    isPreviewed ? t('candidates.row.playIt') : t('candidates.row.showVariation')
                  )}
                >
                  <span className="cl-rank">{rank}</span>
                  <span className="cl-move">
                    <span className="cl-dot" style={{ backgroundColor: dot }} aria-hidden="true" />
                    {label}
                  </span>
                  {isPro ? (
                    <>
                      <span className="cl-num">{formatCandidateWinRate(move.winRate)}</span>
                      <span className="cl-num">{formatCandidateScore(move.scoreLead)}</span>
                      <span className="cl-num cl-lost">{formatCandidatePointsLost(move.pointsLost)}</span>
                      <span className="cl-num ui-text-faint">{formatCandidateVisits(move.visits)}</span>
                      {showDetail && <span className="cl-num ui-text-faint">{formatPrior(move.prior)}</span>}
                      {showDetail && <span className="cl-num ui-text-faint">{formatStdev(move.scoreStdev)}</span>}
                    </>
                  ) : (
                    <span className="cl-quality">{qualityLabels[cls] ?? goodLabel}</span>
                  )}
                </button>
                {hasPv && (
                  <button
                    type="button"
                    className={`cl-pv-toggle${pvOpenKey === key ? ' is-open' : ''}`}
                    aria-expanded={pvOpenKey === key}
                    aria-controls={pvId}
                    aria-label={
                      pvOpenKey === key
                        ? t('candidates.pv.hideLabel', { move: label })
                        : t('candidates.pv.showLabel', { move: label })
                    }
                    title={pvOpenKey === key ? t('candidates.pv.hideTitle') : t('candidates.pv.showTitle')}
                    onFocus={event => { if (event.currentTarget.matches(':focus-visible')) onHover(move); }}
                    onBlur={clearPreviewOnBlur}
                    onClick={() => setOpenPv(pvOpenKey === key ? null : { nodeId, key })}
                  >
                    ›
                  </button>
                )}
              </div>
              {hasPv && (
                <div
                  id={pvId}
                  hidden={pvOpenKey !== key}
                  className={pvOpenKey === key ? 'cl-pv' : undefined}
                  data-candidate-pv={pvOpenKey === key ? key : undefined}
                >
                  {pvOpenKey === key && move.pv && (
                    <>
                      <span className="cl-pv-line">
                        {move.pv.map((step, stepIndex) => (
                          <span key={`${step}-${stepIndex}`} className="cl-pv-step">{step}</span>
                        ))}
                      </span>
                      <span className="cl-pv-actions">
                        <button
                          type="button"
                          className="cl-pv-action"
                          onClick={() => {
                            void copyTextToClipboard(move.pv!.join(' ')).then((ok) =>
                              useGameStore.setState({ notification: { message: currentTranslator()(ok ? 'toast.variationCopied' : 'toast.variationCopyFailed'), type: ok ? 'success' : 'error' } })
                            );
                          }}
                        >
                          {t('candidates.pv.copy')}
                        </button>
                        <button type="button" className="cl-pv-action" onClick={() => addPvVariation(move.pv ?? [])}>
                          {t('candidates.pv.keep')}
                        </button>
                      </span>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const CandidateMoveList = React.memo((props: CandidateMoveListProps) => (
  <>
    <OpeningBookMoves />
    <CandidateMoveListView {...props} />
  </>
));
CandidateMoveList.displayName = 'CandidateMoveList';
