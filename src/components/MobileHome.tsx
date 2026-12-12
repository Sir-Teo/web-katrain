import React from 'react';
import {
  FaBook,
  FaCamera,
  FaChartLine,
  FaClipboard,
  FaCog,
  FaCopy,
  FaFolderOpen,
  FaGamepad,
  FaGraduationCap,
  FaPlay,
  FaBolt,
  FaSave,
  FaTimes,
  FaThLarge,
  FaLayerGroup,
} from 'react-icons/fa';
import { practiceActionLabel, practiceDueBadgeText } from '../hooks/usePracticeDue';
import { formatRecentLibraryFileDetail } from '../utils/library';
import type { RecentGame } from '../utils/recentGames';
import { formatGamepadLabel } from '../utils/gamepadLabel';
import { getQuickNewGameWarning } from '../utils/quickNewGame';
import type { BoardSize } from '../types';
import { isInsideOtherDialog } from '../utils/keyboardTarget';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useT } from '../i18n/useT';
import type { PlainMessageKey, Translator } from '../i18n/translate';

interface MobileHomeProps {
  open: boolean;
  blackName: string;
  whiteName: string;
  boardSize: number;
  moveCount: number;
  /** Moves in the current line, so the home screen can tell a loaded game from an untouched board. */
  totalMoveCount: number;
  engineMeta: string;
  gamepadName?: string | null;
  gamepadCount?: number;
  recentItems: RecentGame[];
  /** 'featured' when the list is the bundled games, not the player's own. */
  recentKind?: 'recent' | 'featured';
  onClose: () => void;
  onGamepadNavigationDisable?: () => void;
  quickNewGameBoardSize?: BoardSize;
  quickNewGameHandicap?: number;
  onQuickNewGame: () => void;
  onNewGame: () => void;
  onLessons?: () => void;
  /** Opens Practice; the row shows once the player has cards to practise. */
  onPractice?: () => void;
  practiceDueCount?: number;
  practiceCardCount?: number;
  onOpenSgf: () => void;
  onScanBoard: () => void;
  onSaveToLibrary: () => void;
  onCopySgf: () => void;
  onPasteSgf: () => void;
  onOpenLibrary: () => void;
  onOpenReport: () => void;
  onOpenSettings: () => void;
  onOpenRecent: (item: RecentGame) => void;
}

interface HomeActionProps {
  label: string;
  compactLabel?: string;
  icon: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
  hint?: string;
  title?: string;
  ariaLabel?: string;
  /** A short count at the row's end, e.g. "3 due"; decorative, so say it in ariaLabel too. */
  badge?: string | null;
}

const HomeAction: React.FC<HomeActionProps> = ({ label, compactLabel, icon, onClick, primary, hint, title, ariaLabel, badge }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={ariaLabel}
    data-home-primary={primary || undefined}
    className={[
      'min-h-12 w-full px-3 py-3 text-left transition-colors touch-manipulation',
      'flex items-center gap-3',
      primary
        ? 'border-l-2 border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
        : 'text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]',
    ].join(' ')}
  >
    <span
      className={[
        'mobile-home-action-icon grid h-9 w-9 shrink-0 place-items-center',
        primary ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-text-muted)]',
      ].join(' ')}
      aria-hidden="true"
    >
      {icon}
    </span>
    <span className="mobile-home-action-copy min-w-0 flex-1">
      <span className="mobile-home-action-label-full block truncate text-sm font-semibold">{label}</span>
      {compactLabel ? (
        <span className="mobile-home-action-label-compact hidden text-xs font-semibold">{compactLabel}</span>
      ) : null}
      {hint ? <span className="mobile-home-action-hint mt-0.5 block truncate text-[0.6875rem]">{hint}</span> : null}
    </span>
    {badge ? <span className="practice-due-badge" aria-hidden="true">{badge}</span> : null}
  </button>
);

/**
 * The engine's state word, the first part of `engineMeta`. The status summary
 * that writes it is shared with the rest of the app, which is still English, so
 * it is matched here rather than rewritten there; an unknown word is shown as is.
 */
const ENGINE_STATE_KEYS: Record<string, PlainMessageKey> = {
  Ready: 'home.engine.ready',
  Loading: 'home.engine.loading',
  Error: 'home.engine.error',
  Idle: 'home.engine.idle',
};

function translateEngineState(t: Translator, state: string): string {
  const fallback = / fallback$/.exec(state);
  const base = fallback ? state.slice(0, fallback.index) : state;
  const key = ENGINE_STATE_KEYS[base];
  if (!key) return state;
  return fallback ? t('home.engine.fallback', { state: t(key) }) : t(key);
}

export const MobileHome: React.FC<MobileHomeProps> = ({
  open,
  blackName,
  whiteName,
  boardSize,
  moveCount,
  totalMoveCount,
  engineMeta,
  gamepadName,
  gamepadCount = 0,
  recentItems,
  recentKind = 'recent',
  onClose,
  onGamepadNavigationDisable,
  quickNewGameBoardSize = 19,
  quickNewGameHandicap = 0,
  onQuickNewGame,
  onNewGame,
  onLessons,
  onPractice,
  practiceDueCount = 0,
  practiceCardCount = 0,
  onOpenSgf,
  onScanBoard,
  onSaveToLibrary,
  onCopySgf,
  onPasteSgf,
  onOpenLibrary,
  onOpenReport,
  onOpenSettings,
  onOpenRecent,
}) => {
  const t = useT();
  const homeRef = React.useRef<HTMLDivElement>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  useEscapeToClose(onClose, open);

  // On a first visit there is nothing to continue: the board is empty and
  // "Continue Board" was the accented primary anyway. Lead with starting a
  // game until a game exists, and say Open Board for what is really a way
  // back to an untouched board.
  const hasGameToContinue = totalMoveCount > 0;

  React.useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusableSelector = [
      'a[href]:not([tabindex="-1"])',
      'button:not([disabled]):not([tabindex="-1"])',
      'input:not([disabled]):not([tabindex="-1"])',
      'select:not([disabled]):not([tabindex="-1"])',
      'textarea:not([disabled]):not([tabindex="-1"])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const focusCloseButton = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });
    const keepFocusInHome = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const home = homeRef.current;
      if (!home) return;
      // A dialog opened on top of this overlay owns the keyboard until it
      // closes. This listener runs in the capture phase on the document, so it
      // sees Tab before that dialog's own trap does, reads focus as "outside
      // the home", and hauls it back here -- which is what happened to the
      // auto-save restore prompt, whose two buttons the user could not Tab
      // between on any phone.
      if (isInsideOtherDialog(event.target, home) || isInsideOtherDialog(document.activeElement, home)) return;
      const focusableElements = Array.from(home.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || !home.contains(activeElement))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (activeElement === last || !home.contains(activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', keepFocusInHome, true);
    return () => {
      window.cancelAnimationFrame(focusCloseButton);
      document.removeEventListener('keydown', keepFocusInHome, true);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [open]);

  /**
   * The stylesheet drops the PWA install banner to the screen edge while this
   * overlay is up, so it stops floating over the action list -- but it keys off
   * `:root[data-mobile-home='open']`, and nothing set that. The attribute below
   * lives on this element as `data-mobile-home="true"`, which the rule cannot
   * see and would not match anyway. The banner covered a recent-games row on
   * every phone-width screen, exactly what the rule was written to prevent.
   */
  React.useEffect(() => {
    const root = document.documentElement;
    if (!open) {
      root.removeAttribute('data-mobile-home');
      return;
    }
    root.dataset.mobileHome = 'open';
    return () => {
      root.removeAttribute('data-mobile-home');
    };
  }, [open]);

  if (!open) return null;

  const compactGamepadName = gamepadName ? formatGamepadLabel(gamepadName, 18) : null;
  const hasMultipleGamepads = gamepadCount > 1;
  const gamepadStatusText = hasMultipleGamepads
    ? t('home.gamepad.multiple', { name: gamepadName ?? '', count: gamepadCount })
    : t('home.gamepad.single', { name: gamepadName ?? '' });
  const quickNewGameWarning = getQuickNewGameWarning(quickNewGameBoardSize, quickNewGameHandicap, t.locale);
  const practiceLabel = t('home.action.practice');

  return (
    <div
      ref={homeRef}
      className="fixed inset-0 z-[45] desktop-shell:hidden ui-bg mobile-safe-inset mobile-safe-area-bottom"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-home-title"
      data-mobile-home="true"
    >
      <div className="flex h-full min-h-0 flex-col">
        <header className="ui-bar border-b border-[var(--ui-border)] px-3 py-2">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <span className="goban-mark" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h2 id="mobile-home-title" className="truncate text-base font-bold text-[var(--ui-text)]">Web KaTrain</h2>
              <div className="truncate text-xs ui-text-muted">
                {t('home.players', { black: blackName, white: whiteName })}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {compactGamepadName && (
                <button
                  type="button"
                  className="ui-control relative grid place-items-center rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] shadow-sm hover:bg-[var(--ui-accent)] hover:text-[var(--ui-accent-contrast)] disabled:pointer-events-none disabled:opacity-70"
                  onClick={onGamepadNavigationDisable}
                  title={gamepadStatusText}
                  aria-label={gamepadStatusText}
                  data-mobile-gamepad-status="connected"
                  data-mobile-gamepad-label={compactGamepadName}
                  data-mobile-gamepad-count={gamepadCount || 1}
                  disabled={!onGamepadNavigationDisable}
                >
                  <FaGamepad aria-hidden="true" />
                  {hasMultipleGamepads && (
                    <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full border border-[var(--ui-panel)] bg-[var(--ui-accent)] px-1 text-[0.5625rem] font-bold leading-none text-[var(--ui-accent-contrast)]">
                      {gamepadCount}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                ref={closeButtonRef}
                className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                onClick={onClose}
                aria-label={t('home.returnToBoard')}
                title={t('home.returnToBoard')}
              >
                <FaTimes aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {/* A div: the app's own <main> is behind this dialog, and a page gets one. */}
        <div
          className="mobile-home-main flex-1 overflow-y-auto px-3 py-3"
          style={{
            paddingBottom: '0.75rem',
            scrollPaddingBottom: '0.75rem',
          }}
        >
          <section className="mobile-home-summary border-y border-[var(--ui-border)] py-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('home.stat.board')}</div>
                <div className="mt-1 text-sm font-semibold">{boardSize}×{boardSize}</div>
              </div>
              <div className="border-x border-[var(--ui-border)] px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('home.stat.move')}</div>
                <div className="mt-1 text-sm font-semibold">
                  #{moveCount}
                  {hasGameToContinue ? <span className="ui-text-faint"> / {totalMoveCount}</span> : null}
                </div>
              </div>
              <div className="px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('home.stat.engine')}</div>
                <div className="mt-1 truncate text-sm font-semibold">{translateEngineState(t, engineMeta.split(' · ')[0] || 'Idle')}</div>
              </div>
            </div>
          </section>

          <section
            className="mobile-home-actions mobile-home-actions--primary mt-3 border-y border-[var(--ui-border)]"
            aria-label={t('home.section.start')}
          >
            <HomeAction
              label={t(hasGameToContinue ? 'home.action.continueBoard' : 'home.action.openBoard')}
              compactLabel={t(hasGameToContinue ? 'home.action.continueBoard.short' : 'home.action.openBoard.short')}
              icon={<FaThLarge />}
              onClick={onClose}
              primary={hasGameToContinue}
            />
            <HomeAction
              label={t('home.action.quickNewGame')}
              compactLabel={t('home.action.quickNewGame.short')}
              icon={<FaBolt />}
              onClick={onQuickNewGame}
              hint={t('home.hint.quickNewGame', { size: quickNewGameBoardSize })}
              title={quickNewGameWarning}
              ariaLabel={quickNewGameWarning}
              primary={!hasGameToContinue}
            />
            <HomeAction label={t('home.action.newGame')} compactLabel={t('home.action.newGame.short')} icon={<FaPlay />} onClick={onNewGame} />
            {onLessons && (
              <HomeAction
                label={t('home.action.learnGo')}
                compactLabel={t('home.action.learnGo.short')}
                icon={<FaGraduationCap />}
                onClick={onLessons}
                hint={t('home.hint.learnGo')}
              />
            )}
            {/* Only once there is something in it: on a first visit an empty
                Practice would be one more row between the player and a game. */}
            {onPractice && practiceCardCount > 0 && (
              <HomeAction
                label={practiceLabel}
                compactLabel={t('home.action.practice.short')}
                icon={<FaLayerGroup />}
                onClick={onPractice}
                hint={t(practiceDueCount > 0 ? 'home.hint.practiceDue' : 'home.hint.practiceNone')}
                ariaLabel={practiceActionLabel(practiceLabel, practiceDueCount, t.locale)}
                badge={practiceDueBadgeText(practiceDueCount, t.locale)}
              />
            )}
            <HomeAction label={t('home.action.openGame')} compactLabel={t('home.action.openGame.short')} icon={<FaFolderOpen />} onClick={onOpenSgf} />
            <HomeAction
              label={t('home.action.photoBoard')}
              compactLabel={t('home.action.photoBoard.short')}
              icon={<FaCamera />}
              onClick={onScanBoard}
              hint={t('home.hint.photoBoard')}
            />
            <HomeAction label={t('home.action.pasteSgf')} compactLabel={t('home.action.pasteSgf.short')} icon={<FaClipboard />} onClick={onPasteSgf} />
          </section>

          {recentItems.length > 0 && (
            <section className="mobile-home-recent mt-4">
              <div className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide ui-text-faint">{t(recentKind === 'featured' ? 'home.heading.featured' : 'home.heading.recent')}</div>
              <div className="space-y-2">
                {recentItems.slice(0, 3).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className="min-h-12 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-left hover:bg-[var(--ui-surface-2)]"
                    onClick={() => onOpenRecent(item)}
                  >
                    {/* Two lines rather than one, because a game name is
                        "Lee Sedol vs Gu Li - 7th Chinese League A, round 2" and
                        one truncated line on a phone shows the players and
                        nothing that tells two games of theirs apart. The title
                        covers the rest, and a pointer that can hover. */}
                    <div className="line-clamp-2 text-sm font-semibold text-[var(--ui-text)]" title={item.name || undefined}>{item.name || t('home.recent.untitled')}</div>
                    <div className="mt-1 truncate text-xs ui-text-faint">
                      {formatRecentLibraryFileDetail(item, recentKind, t.locale)}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="mobile-home-manage mt-4">
            <div className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide ui-text-faint">{t('home.heading.manage')}</div>
            <div
              className="mobile-home-actions mobile-home-actions--secondary border-y border-[var(--ui-border)]"
              aria-label={t('home.section.manage')}
            >
              <HomeAction label={t('home.action.saveCopy')} compactLabel={t('home.action.saveCopy.short')} icon={<FaSave />} onClick={onSaveToLibrary} />
              <HomeAction label={t('home.action.copySgf')} compactLabel={t('home.action.copySgf.short')} icon={<FaCopy />} onClick={onCopySgf} />
              <HomeAction label={t('home.action.library')} compactLabel={t('home.action.library.short')} icon={<FaBook />} onClick={onOpenLibrary} />
              <HomeAction label={t('home.action.report')} compactLabel={t('home.action.report.short')} icon={<FaChartLine />} onClick={onOpenReport} />
              <HomeAction label={t('home.action.settings')} compactLabel={t('home.action.settings.short')} icon={<FaCog />} onClick={onOpenSettings} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

MobileHome.displayName = 'MobileHome';
