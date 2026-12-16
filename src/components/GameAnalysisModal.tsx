import React, { useMemo, useState } from 'react';
import { FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { ENGINE_MAX_VISITS } from '../engine/katago/limits';
import {
  ANALYSIS_MIN_VISITS,
  ANALYSIS_VISIT_PRESETS,
  ANALYSIS_VISIT_SLIDER_MAX,
  ANALYSIS_VISIT_SLIDER_MIN,
  clampAnalysisVisits,
  formatVisitCount,
  mergeVisitPresets,
  sliderValueToVisitCount,
  visitCountToSliderValue,
  visitPresetLabel,
  visitSliderFillPercent,
} from '../utils/visitPresets';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { useT } from '../i18n/useT';

interface GameAnalysisModalProps {
  onClose: () => void;
}

const MAX_VISITS_ID = 'game-analysis-max-visits';
const LIMIT_MOVES_ID = 'game-analysis-limit-moves';
const START_MOVE_ID = 'game-analysis-start-move';
const END_MOVE_ID = 'game-analysis-end-move';
const MISTAKES_ONLY_ID = 'game-analysis-mistakes-only';
const STATUS_LABEL_ID = 'game-analysis-status-label';
const DEPTH_PRESETS_LABEL_ID = 'game-analysis-depth-presets-label';

export const GameAnalysisModal: React.FC<GameAnalysisModalProps> = ({ onClose }) => {
  const t = useT();
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const {
    currentNode,
    isGameAnalysisRunning,
    gameAnalysisType,
    gameAnalysisDone,
    gameAnalysisTotal,
    defaultVisits,
    startFullGameAnalysis,
    stopGameAnalysis,
  } = useGameStore(
    (state) => ({
      currentNode: state.currentNode,
      isGameAnalysisRunning: state.isGameAnalysisRunning,
      gameAnalysisType: state.gameAnalysisType,
      gameAnalysisDone: state.gameAnalysisDone,
      gameAnalysisTotal: state.gameAnalysisTotal,
      defaultVisits: state.settings.katagoVisits,
      startFullGameAnalysis: state.startFullGameAnalysis,
      stopGameAnalysis: state.stopGameAnalysis,
    }),
    shallow
  );

  const defaultStartMove = useMemo(() => currentNode.gameState.moveHistory.length, [currentNode]);
  const defaultMaxVisits = useMemo(() => clampAnalysisVisits(defaultVisits), [defaultVisits]);

  const [visits, setVisits] = useState<number>(defaultMaxVisits);
  // What is typed stays as typed until the field is left or the run starts.
  // Clamping each keystroke turned "5" into 16 before the zeros arrived, so
  // 500 read 1600, and a cleared field jumped straight back to its default.
  const [visitsDraft, setVisitsDraft] = useState<string | null>(null);
  const [useMoveRange, setUseMoveRange] = useState<boolean>(false);
  const [startMoveDraft, setStartMoveDraft] = useState<string>(() => String(defaultStartMove));
  const [endMoveDraft, setEndMoveDraft] = useState<string>('999');
  const [mistakesOnly, setMistakesOnly] = useState<boolean>(false);

  const isRunning = isGameAnalysisRunning && gameAnalysisType === 'full';
  const visitPresets = useMemo(
    () => mergeVisitPresets(ANALYSIS_VISIT_PRESETS, defaultMaxVisits),
    [defaultMaxVisits]
  );

  const clampInt = (v: string, fallback: number): number => {
    const n = Number.parseInt(v || String(fallback), 10);
    if (!Number.isFinite(n)) return fallback;
    return n;
  };

  const commitVisits = (): number => {
    const v = clampAnalysisVisits(visitsDraft === null ? visits : clampInt(visitsDraft, defaultMaxVisits));
    setVisits(v);
    setVisitsDraft(null);
    return v;
  };
  const commitStartMove = (): number => {
    const n = Math.max(0, clampInt(startMoveDraft, defaultStartMove));
    setStartMoveDraft(String(n));
    return n;
  };
  const commitEndMove = (): number => {
    const n = Math.max(0, clampInt(endMoveDraft, 999));
    setEndMoveDraft(String(n));
    return n;
  };

  const parsedVisitsDraft = visitsDraft === null ? visits : Number.parseInt(visitsDraft, 10);
  const visitsInvalid = visitsDraft !== null && (!Number.isFinite(parsedVisitsDraft) || parsedVisitsDraft < ANALYSIS_MIN_VISITS || parsedVisitsDraft > ENGINE_MAX_VISITS);
  const parsedStartMove = Number.parseInt(startMoveDraft, 10);
  const parsedEndMove = Number.parseInt(endMoveDraft, 10);
  const rangeInverted = useMoveRange && Number.isFinite(parsedStartMove) && Number.isFinite(parsedEndMove) && parsedStartMove > parsedEndMove;

  const onStart = () => {
    const v = commitVisits();
    const range = useMoveRange
      ? (() => {
          const from = commitStartMove();
          const to = commitEndMove();
          return (from <= to ? [from, to] : [to, from]) as [number, number];
        })()
      : null;
    startFullGameAnalysis({ visits: v, moveRange: range, mistakesOnly });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6 mobile-safe-inset mobile-safe-area-bottom">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="game-analysis-modal ui-panel rounded-lg shadow-xl w-[92vw] max-w-[28rem] max-h-[90dvh] overflow-hidden flex flex-col border"
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-analysis-title"
      >
        <div className="game-analysis-header flex items-center justify-between p-4 border-b border-[var(--ui-border)] ui-bar">
          <h2 id="game-analysis-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('gameAnalysis.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            title={t('common.close')}
            aria-label={t('gameAnalysis.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="game-analysis-body p-4 space-y-4 overflow-y-auto overscroll-contain">
          <div className="game-analysis-column space-y-4">
          <div className={['game-analysis-primary grid gap-3', isRunning ? 'grid-cols-2' : 'grid-cols-1'].join(' ')}>
            <div className="space-y-1">
              <label htmlFor={MAX_VISITS_ID} className="text-[var(--ui-text-muted)] block text-sm">{t('gameAnalysis.maxVisits')}</label>
              <input
                id={MAX_VISITS_ID}
                type="number"
                min={ANALYSIS_MIN_VISITS}
                max={ENGINE_MAX_VISITS}
                value={visitsDraft ?? visits}
                aria-invalid={visitsInvalid}
                onChange={(e) => setVisitsDraft(e.target.value)}
                onBlur={commitVisits}
                className={[
                  'w-full ui-input rounded p-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono',
                  visitsInvalid ? 'border-[var(--ui-danger)]' : '',
                ].join(' ')}
              />
              <p className="text-xs ui-text-faint">{t('gameAnalysis.defaultVisits', { count: defaultMaxVisits })}</p>
            </div>

            {isRunning && (
              <div className="space-y-1" data-game-analysis-progress="true">
                <div id={STATUS_LABEL_ID} className="text-[var(--ui-text-muted)] block text-sm">{t('gameAnalysis.progress')}</div>
                <div
                  className="w-full ui-surface rounded p-2 border border-[var(--ui-border)] text-sm font-mono"
                  role="status"
                  aria-labelledby={STATUS_LABEL_ID}
                >
                  {gameAnalysisDone}/{gameAnalysisTotal}
                </div>
                <div className="flex gap-2 mt-2">
                  <button
                    type="button"
                    className="flex-1 px-3 py-2 rounded bg-[var(--ui-surface-2)] hover:brightness-110 text-sm font-semibold"
                    onClick={() => stopGameAnalysis()}
                  >
                    {t('gameAnalysis.stop')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div
            className="pt-2 border-t border-[var(--ui-border)] space-y-2"
            role="group"
            aria-labelledby={DEPTH_PRESETS_LABEL_ID}
            data-game-analysis-visit-presets="true"
          >
            <div className="flex items-center justify-between gap-2">
              <div id={DEPTH_PRESETS_LABEL_ID} className="text-[var(--ui-text-muted)] text-sm">{t('gameAnalysis.presets')}</div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {visitPresets.map((preset) => {
                const active = visits === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={[
                      'rounded border px-2 py-2 text-left transition-colors',
                      active
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                        : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                    ].join(' ')}
                    onClick={() => {
                      setVisits(preset);
                      setVisitsDraft(null);
                    }}
                    aria-pressed={active}
                  >
                    <span className="block font-mono text-sm">{preset}</span>
                    <span className="block text-[0.625rem] font-semibold uppercase tracking-wide">
                      {visitPresetLabel(preset, defaultMaxVisits, t.locale)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="pt-1">
              <input
                type="range"
                min={ANALYSIS_VISIT_SLIDER_MIN}
                max={ANALYSIS_VISIT_SLIDER_MAX}
                step={0.01}
                value={visitCountToSliderValue(visits)}
                className="analysis-command-bar__depth-slider"
                aria-label={t('gameAnalysis.slider')}
                aria-valuetext={t.plural('gameAnalysis.visits', visits, { count: visits })}
                data-game-analysis-depth-slider="true"
                style={{ '--analysis-depth-fill': `${visitSliderFillPercent(visits)}%` } as React.CSSProperties}
                onChange={(event) => {
                  setVisits(sliderValueToVisitCount(Number.parseFloat(event.currentTarget.value)));
                  setVisitsDraft(null);
                }}
              />
              <div className="analysis-command-bar__depth-scale" aria-hidden="true">
                <span>{ANALYSIS_MIN_VISITS}</span>
                <span>{formatVisitCount(ENGINE_MAX_VISITS)}</span>
              </div>
            </div>
          </div>

          </div>
          <div className="game-analysis-column space-y-4">

          <div className="game-analysis-range pt-2 border-t border-[var(--ui-border)] space-y-3">
            <label
              htmlFor={LIMIT_MOVES_ID}
              className="flex min-h-11 cursor-pointer items-center justify-between text-[var(--ui-text-muted)] desktop-shell:min-h-0"
            >
              <span>{t('gameAnalysis.limit')}</span>
              <input
                id={LIMIT_MOVES_ID}
                type="checkbox"
                checked={useMoveRange}
                onChange={(e) => setUseMoveRange(e.target.checked)}
                className="toggle"
              />
            </label>

            <div className={['grid grid-cols-2 gap-3', useMoveRange ? '' : 'opacity-40'].join(' ')}>
              <div className="space-y-1">
                <label htmlFor={START_MOVE_ID} className="text-[var(--ui-text-muted)] block text-sm">{t('gameAnalysis.from')}</label>
                <input
                  id={START_MOVE_ID}
                  type="number"
                  min={0}
                  step={1}
                  disabled={!useMoveRange}
                  value={startMoveDraft}
                  aria-invalid={rangeInverted || (useMoveRange && Number.isFinite(parsedStartMove) && parsedStartMove < 0)}
                  onChange={(e) => setStartMoveDraft(e.target.value)}
                  onBlur={commitStartMove}
                  className={[
                    'w-full ui-input rounded p-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono disabled:opacity-60',
                    rangeInverted ? 'border-[var(--ui-danger)]' : '',
                  ].join(' ')}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={END_MOVE_ID} className="text-[var(--ui-text-muted)] block text-sm">{t('gameAnalysis.to')}</label>
                <input
                  id={END_MOVE_ID}
                  type="number"
                  min={0}
                  step={1}
                  disabled={!useMoveRange}
                  value={endMoveDraft}
                  aria-invalid={rangeInverted || (useMoveRange && Number.isFinite(parsedEndMove) && parsedEndMove < 0)}
                  onChange={(e) => setEndMoveDraft(e.target.value)}
                  onBlur={commitEndMove}
                  className={[
                    'w-full ui-input rounded p-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono disabled:opacity-60',
                    rangeInverted ? 'border-[var(--ui-danger)]' : '',
                  ].join(' ')}
                />
              </div>
            </div>
            <p className="text-xs ui-text-faint">
              {t('gameAnalysis.indexHint')}
            </p>
          </div>

          <div className="game-analysis-mistakes pt-2 border-t border-[var(--ui-border)]">
            <label
              htmlFor={MISTAKES_ONLY_ID}
              className="flex min-h-11 cursor-pointer items-center justify-between text-[var(--ui-text-muted)] desktop-shell:min-h-0"
            >
              <span>{t('gameAnalysis.mistakesOnly')}</span>
              <input
                id={MISTAKES_ONLY_ID}
                type="checkbox"
                checked={mistakesOnly}
                onChange={(e) => setMistakesOnly(e.target.checked)}
                className="toggle"
              />
            </label>
            <p className="text-xs ui-text-faint mt-2">
              {t('gameAnalysis.mistakesHint')}
            </p>
          </div>
          </div>
        </div>

        <div className="game-analysis-footer p-4 ui-bar flex justify-end gap-2 border-t border-[var(--ui-border)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-[var(--ui-surface-2)] hover:brightness-110 text-[var(--ui-text)] border border-[var(--ui-border)] rounded font-medium"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={onStart}
            className="px-4 py-2 ui-accent-bg hover:brightness-110 rounded font-medium"
          >
            {t('gameAnalysis.analyze')}
          </button>
        </div>
      </div>
    </div>
  );
};
