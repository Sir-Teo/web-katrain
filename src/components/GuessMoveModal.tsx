import React, { useMemo, useState } from 'react';
import { FaTimes, FaEye, FaArrowRight, FaBook, FaFolderOpen } from 'react-icons/fa';
import { useGameStore } from '../store/gameStore';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { StaticBoard, type StaticBoardMarker } from './StaticBoard';
import { useT } from '../i18n/useT';
import {
  buildGuessPositions,
  guessVerdict,
  scoreGuess,
  type GuessOutcome,
  type GuessPlayerFilter,
} from '../utils/guessMove';

interface GuessMoveModalProps {
  onClose: () => void;
  onBrowseProGames: () => void;
  onOpenSgf: () => void;
}

const COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

const gtpLabel = (x: number, y: number, size: number): string =>
  `${COLUMN_LETTERS[x] ?? '?'}${size - y}`;

const FILTERS = [
  { id: 'both', label: 'guess.filter.both' },
  { id: 'black', label: 'common.black' },
  { id: 'white', label: 'common.white' },
] as const satisfies ReadonlyArray<{ id: GuessPlayerFilter; label: string }>;

const toneColor = (tone: 'success' | 'warning' | 'danger'): string =>
  tone === 'success'
    ? 'var(--ui-success, #38a169)'
    : tone === 'warning'
      ? 'var(--ui-warning, #d69e2e)'
      : 'var(--ui-danger, #e53e3e)';

export const GuessMoveModal: React.FC<GuessMoveModalProps> = ({ onClose, onBrowseProGames, onOpenSgf }) => {
  useEscapeToClose(onClose);
  const t = useT();
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();

  const rootNode = useGameStore((s) => s.rootNode);
  const treeVersion = useGameStore((s) => s.treeVersion);

  const [filter, setFilter] = useState<GuessPlayerFilter>('both');
  const positions = useMemo(
    () => {
      // treeVersion captures in-place edits to the loaded game while open.
      void treeVersion;
      return buildGuessPositions(rootNode, filter);
    },
    [rootNode, filter, treeVersion],
  );

  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<'guess' | 'revealed'>('guess');
  const [guess, setGuess] = useState<{ x: number; y: number } | null>(null);
  const [outcome, setOutcome] = useState<GuessOutcome | null>(null);
  const [stats, setStats] = useState({ attempts: 0, correct: 0 });

  // Keep the index valid as the position list changes (player filter, edits).
  const safeIndex = positions.length === 0 ? 0 : Math.min(index, positions.length - 1);
  if (safeIndex !== index) {
    setIndex(safeIndex);
    setPhase('guess');
    setGuess(null);
    setOutcome(null);
  }

  const current = positions[safeIndex] ?? null;
  const size = current?.board.length ?? rootNode.gameState.board.length;
  const isLast = positions.length > 0 && safeIndex >= positions.length - 1;

  const resetRound = (nextIndex: number) => {
    setIndex(nextIndex);
    setPhase('guess');
    setGuess(null);
    setOutcome(null);
  };

  const changeFilter = (next: GuessPlayerFilter) => {
    setFilter(next);
    resetRound(0);
    setStats({ attempts: 0, correct: 0 });
  };

  const handleGuess = (x: number, y: number) => {
    if (!current || phase !== 'guess') return;
    // Every point is a click target; a tap on a stone is a slip, not a guess,
    // and used to be graded "Off the mark" and counted.
    if (current.board[y]?.[x]) return;
    const result = scoreGuess(current.expected, x, y);
    setGuess({ x, y });
    setOutcome(result);
    setPhase('revealed');
    setStats((s) => ({ attempts: s.attempts + 1, correct: s.correct + (result.correct ? 1 : 0) }));
  };

  const handleShowAnswer = () => {
    if (!current || phase !== 'guess') return;
    setGuess(null);
    setOutcome(null);
    setPhase('revealed');
  };

  const handleNext = () => {
    if (isLast) return;
    resetRound(safeIndex + 1);
  };

  const markers: StaticBoardMarker[] = [];
  if (current && phase === 'revealed') {
    markers.push({
      x: current.expected.x,
      y: current.expected.y,
      color: 'rgba(56, 161, 105, 0.92)',
      textColor: '#ffffff',
    });
    if (guess && (guess.x !== current.expected.x || guess.y !== current.expected.y)) {
      markers.push({ x: guess.x, y: guess.y, kind: 'circle', color: 'rgba(229, 62, 62, 0.95)' });
    }
  }

  const accuracy = stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;
  const verdict = outcome ? guessVerdict(outcome, t.locale) : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guess-move-title"
        data-guess-move-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="guess-move-header ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="guess-move-title" className="text-lg font-semibold text-[var(--ui-text)]">
            {t('guess.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('guess.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        {positions.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
            <div className="space-y-1.5">
              <h3 className="font-semibold text-[var(--ui-text)]">{t('guess.emptyTitle')}</h3>
              <p className="max-w-sm text-sm text-[var(--ui-text-muted)]">
                {t('guess.emptyBody')}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={onBrowseProGames}
                className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft,var(--ui-surface-2))] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
              >
                <span className="inline-flex items-center gap-2"><FaBook aria-hidden="true" /> {t('guess.browsePro')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenSgf}
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
              >
                <span className="inline-flex items-center gap-2"><FaFolderOpen aria-hidden="true" /> {t('guess.openSgf')}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="guess-move-body flex-1 space-y-4 overflow-y-auto p-4" data-guess-move-phase={phase}>
              <div className="guess-move-toolbar flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-[var(--ui-text-muted)]" data-guess-move-prompt="true">
                  {phase === 'guess' && current
                    ? t(current.expected.player === 'black' ? 'guess.promptBlack' : 'guess.promptWhite', { move: current.moveNumber })
                    : t('guess.result')}
                </p>
                <div className="inline-flex overflow-hidden rounded-lg border border-[var(--ui-border)]" role="group" aria-label={t('guess.filterLabel')}>
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => changeFilter(f.id)}
                      aria-pressed={filter === f.id}
                      className={`min-h-11 px-3 py-1 text-xs font-semibold ${
                        filter === f.id
                          ? 'bg-[var(--ui-accent-soft,var(--ui-surface-2))] text-[var(--ui-text)]'
                          : 'bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]'
                      }`}
                    >
                      {t(f.label)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="guess-move-board mx-auto w-full max-w-[340px]">
                {current && (
                  <StaticBoard
                    board={current.board}
                    lastMove={current.lastMove}
                    markers={markers}
                    onPointClick={phase === 'guess' ? handleGuess : undefined}
                    ariaLabel={t('guess.boardLabel', { move: current.moveNumber })}
                  />
                )}
              </div>

              {phase === 'revealed' && current && (
                <div className="space-y-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-2)] p-3 text-sm" data-guess-move-result="true">
                  {verdict ? (
                    <div className="text-base font-semibold" style={{ color: toneColor(verdict.tone) }}>
                      {verdict.label}
                    </div>
                  ) : (
                    <div className="text-base font-semibold text-[var(--ui-text-muted)]">{t('guess.revealed')}</div>
                  )}
                  <div className="flex justify-between text-[var(--ui-text)]">
                    <span>{t('guess.actual')}</span>
                    <span className="font-mono font-semibold">
                      {t(current.expected.player === 'black' ? 'common.black' : 'common.white')} {gtpLabel(current.expected.x, current.expected.y, size)}
                    </span>
                  </div>
                  {guess && (
                    <div className="flex justify-between text-[var(--ui-text-muted)]">
                      <span>{t('guess.yours')}</span>
                      <span className="font-mono">{gtpLabel(guess.x, guess.y, size)}</span>
                    </div>
                  )}
                  {outcome && !outcome.correct && (
                    <div className="flex justify-between text-[var(--ui-text-muted)]">
                      <span>{t('guess.distance')}</span>
                      <span>{t.plural('guess.lines', outcome.distance, { count: outcome.distance })}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-between text-xs text-[var(--ui-text-muted)]" data-guess-move-stats="true">
                <span>{t('guess.position', { index: safeIndex + 1, total: positions.length })}</span>
                {stats.attempts > 0 && (
                  <span>{t('guess.correctStats', { correct: stats.correct, attempts: stats.attempts, percent: accuracy })}</span>
                )}
              </div>
            </div>

            <div className="guess-move-footer ui-bar flex flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] px-4 py-3">
              {phase === 'guess' ? (
                <button
                  type="button"
                  onClick={handleShowAnswer}
                  aria-label={t('guess.showAnswer')}
                  className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
                >
                  <span className="inline-flex items-center gap-2">
                    <FaEye aria-hidden="true" />
                    <span className="guess-move-label-full">{t('guess.showAnswer')}</span>
                    <span className="guess-move-label-compact">{t('guess.answer')}</span>
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleNext}
                disabled={isLast}
                aria-label={isLast ? t('guess.endOfGame') : t('guess.nextMove')}
                className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft,var(--ui-surface-2))] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:opacity-60"
                data-guess-move-next="true"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="guess-move-label-full">{isLast ? t('guess.endOfGame') : t('guess.nextMove')}</span>
                  <span className="guess-move-label-compact">{isLast ? t('guess.end') : t('guess.next')}</span>
                  <FaArrowRight aria-hidden="true" />
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

GuessMoveModal.displayName = 'GuessMoveModal';
