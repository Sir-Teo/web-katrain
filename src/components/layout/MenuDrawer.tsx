import React from 'react';
import {
  FaTimes,
  FaPlay,
  FaSave,
  FaFolderOpen,
  FaCog,
  FaAlignLeft,
  FaCopy,
  FaImage,
  FaLink,
  FaPaste,
  FaKeyboard,
  FaHome,
  FaCamera,
  FaInfoCircle,
  FaBook,
  FaBolt,
  FaSearch,
  FaTrophy,
  FaGraduationCap,
  FaBalanceScale,
  FaBullseye,
  FaRedo,
  FaPuzzlePiece,
  FaLayerGroup,
  FaDownload,
  FaTasks,
  FaChartLine,
} from 'react-icons/fa';
import { practiceActionLabel, practiceDueBadgeText } from '../../hooks/usePracticeDue';
import { APP_BUILD_LABEL, APP_COMMIT_URL } from '../../utils/appInfo';
import { useEscapeToClose } from '../../hooks/useEscapeToClose';
import { useShortcutLabels } from '../../hooks/useShortcutLabels';
import { formatRecentLibraryFileDetail } from '../../utils/library';
import type { RecentGame } from '../../utils/recentGames';
import { getQuickNewGameWarning } from '../../utils/quickNewGame';
import { getUntranslatedStoredLocale, SWITCHER_LOCALE_OPTIONS } from '../../utils/locales';
import { useT } from '../../i18n/useT';
import { isStandalonePwa, requestPwaInstall } from '../../utils/pwa';
import { loadLocaleCatalog, resolveRenderedLocale } from '../../i18n/translate';
import type { AppLocaleId, BoardSize } from '../../types';

const MENU_DRAWER_SHORTCUT_IDS = ['new-game', 'save-sgf', 'save-library', 'open-sgf', 'copy-sgf', 'paste-sgf', 'command-palette', 'settings-modal', 'keyboard-help'] as const;

const menuActionGrid = 'grid grid-cols-2 overflow-hidden rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel)]';
const menuAction = 'flex min-h-11 min-w-0 w-full items-center gap-2 bg-[var(--ui-panel)] px-3 py-2 text-left hover:bg-[var(--ui-surface-2)]';

interface MenuDrawerProps {
  open: boolean;
  onClose: () => void;
  initialFocusInputMode?: 'pointer' | 'keyboard';
  onHome?: () => void;
  onQuickNewGame: () => void;
  onNewGame: () => void;
  onSave: () => void;
  saveLabel?: string;
  onSaveToLibrary: () => void;
  onLoad: () => void;
  onScanBoard: () => void;
  onScoreQuiz?: () => void;
  onRankLadder?: () => void;
  onProGames?: () => void;
  onLessons?: () => void;
  onGuessMove?: () => void;
  onDrillMistakes?: () => void;
  /** Opens Practice, the spaced-repetition cards. */
  onPractice?: () => void;
  /** Cards due now, shown as a badge on the Practice action. */
  practiceDueCount?: number;
  /** Opens Batch review, the queue of games reviewed in the background. */
  onBatchReview?: () => void;
  /** Opens Progress, the figures across reviewed games. */
  onProgress?: () => void;
  onProblem?: () => void;
  onCopy: () => void;
  onCopyText: () => void;
  onCopyShareLink: () => void;
  onCopyBoardImage: () => void;
  onPaste: () => void;
  onSettings: () => void;
  onCommandPalette: () => void;
  onKeyboardHelp: () => void;
  onAbout: () => void;
  appLocale?: AppLocaleId;
  onLocaleChange?: (locale: AppLocaleId) => void;
  quickNewGameBoardSize?: BoardSize;
  quickNewGameHandicap?: number;
  recentItems?: RecentGame[];
  /** 'featured' when the list is the bundled games, not the player's own. */
  recentKind?: 'recent' | 'featured';
  onOpenRecent?: (item: RecentGame) => void;
}

export const MenuDrawer: React.FC<MenuDrawerProps> = ({
  open,
  onClose,
  initialFocusInputMode = 'keyboard',
  onHome,
  onQuickNewGame,
  onNewGame,
  onSave,
  saveLabel = 'Save SGF',
  onSaveToLibrary,
  onLoad,
  onScanBoard,
  onScoreQuiz,
  onRankLadder,
  onProGames,
  onLessons,
  onGuessMove,
  onDrillMistakes,
  onPractice,
  practiceDueCount = 0,
  onBatchReview,
  onProgress,
  onProblem,
  onCopy,
  onCopyText,
  onCopyShareLink,
  onCopyBoardImage,
  onPaste,
  onSettings,
  onCommandPalette,
  onKeyboardHelp,
  onAbout,
  appLocale = 'en',
  onLocaleChange,
  quickNewGameBoardSize = 19,
  quickNewGameHandicap = 0,
  recentItems = [],
  recentKind = 'recent',
  onOpenRecent,
}) => {
  const shortcutLabels = useShortcutLabels(MENU_DRAWER_SHORTCUT_IDS);
  const quickNewGameWarning = getQuickNewGameWarning(quickNewGameBoardSize, quickNewGameHandicap);
  const t = useT();
  // As in LanguageSwitcher: the select shows the language on screen, and a
  // stored language with no translation yet is named underneath instead.
  const renderedLocale = resolveRenderedLocale(appLocale);
  const untranslatedLocale = getUntranslatedStoredLocale(appLocale);
  const localeNote = untranslatedLocale
    ? t('language.untranslatedShort', { name: untranslatedLocale.label })
    : renderedLocale !== 'en'
      ? t('language.draftShort')
      : null;
  const drawerRef = React.useRef<HTMLDivElement>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const focusInputModeRef = React.useRef<'pointer' | 'keyboard'>('keyboard');
  const [focusInputMode, setFocusInputMode] = React.useState<'pointer' | 'keyboard'>('keyboard');
  const [showScrollHint, setShowScrollHint] = React.useState(false);
  const updateScrollHint = React.useCallback(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    setShowScrollHint(drawer.scrollTop + drawer.clientHeight < drawer.scrollHeight - 4);
  }, []);
  useEscapeToClose(onClose, open);

  React.useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const updateFocusInputMode = (mode: 'pointer' | 'keyboard') => {
      focusInputModeRef.current = mode;
      setFocusInputMode(mode);
    };
    updateFocusInputMode(initialFocusInputMode);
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
      updateScrollHint();
    });

    const notePointerInput = () => updateFocusInputMode('pointer');
    const keepFocusInDrawer = (event: KeyboardEvent) => {
      updateFocusInputMode('keyboard');
      if (event.key !== 'Tab' || event.defaultPrevented) return;

      const drawer = drawerRef.current;
      if (!drawer) return;
      const focusableElements = Array.from(drawer.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) => element.getClientRects().length > 0);
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }

      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || !drawer.contains(activeElement))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (activeElement === last || !drawer.contains(activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('pointerdown', notePointerInput, true);
    document.addEventListener('keydown', keepFocusInDrawer, true);
    return () => {
      window.cancelAnimationFrame(focusCloseButton);
      document.removeEventListener('pointerdown', notePointerInput, true);
      document.removeEventListener('keydown', keepFocusInDrawer, true);
      if (previouslyFocused?.isConnected) {
        const restoredMode = focusInputModeRef.current;
        const clearRestoredFocusOrigin = () => {
          previouslyFocused.classList.remove('menu-drawer-pointer-focus');
          previouslyFocused.removeAttribute('data-menu-restored-focus-origin');
          previouslyFocused.removeEventListener('blur', clearRestoredFocusOrigin);
          document.removeEventListener('keydown', clearRestoredFocusOrigin, true);
          document.removeEventListener('pointerdown', clearRestoredFocusOrigin, true);
        };
        previouslyFocused.classList.toggle('menu-drawer-pointer-focus', restoredMode === 'pointer');
        previouslyFocused.setAttribute('data-menu-restored-focus-origin', restoredMode);
        previouslyFocused.addEventListener('blur', clearRestoredFocusOrigin);
        document.addEventListener('keydown', clearRestoredFocusOrigin, true);
        document.addEventListener('pointerdown', clearRestoredFocusOrigin, true);
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [initialFocusInputMode, open, updateScrollHint]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="menu-title" data-menu-focus-origin={focusInputMode}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={drawerRef}
        className="absolute left-0 top-0 h-full w-[90vw] max-w-sm ui-panel border-r shadow-xl px-3 pt-0 pb-3 overflow-y-auto overscroll-contain mobile-safe-inset mobile-safe-area-bottom"
        data-menu-drawer-panel="true"
        onScroll={updateScrollHint}
      >
        {/* A sticky header sticks inside its scroller's padding, so with the
            panel's 12px top padding it rode 12px down with the menu scrolling
            through the gap above it. The panel has no top padding; the header
            carries it, with the notch inset the panel's padding used to drop. */}
        <div
          className="sticky top-0 z-10 -mx-3 mb-3 flex items-start justify-between gap-3 border-b border-[var(--ui-border)] bg-[var(--ui-panel)] px-3 pb-3"
          style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
          data-menu-header="true"
        >
          <div className="min-w-0">
            <h2 className="text-lg font-semibold" id="menu-title">
              Menu
            </h2>
            <div className="mt-1 text-[0.6875rem] ui-text-faint">
              {APP_COMMIT_URL ? (
                <a
                  href={APP_COMMIT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block max-w-full truncate hover:text-[var(--ui-text)]"
                  title={`Open build commit: ${APP_BUILD_LABEL}`}
                  aria-label={`Open build commit ${APP_BUILD_LABEL}`}
                  data-menu-build-link="true"
                >
                  {APP_BUILD_LABEL}
                </a>
              ) : (
                <span className="block max-w-full truncate">{APP_BUILD_LABEL}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            ref={closeButtonRef}
            className={[
              'ui-control grid shrink-0 place-items-center rounded-lg ui-text-muted hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
              focusInputMode === 'pointer' ? 'menu-drawer-pointer-focus' : '',
            ].join(' ')}
            onClick={onClose}
            aria-label="Close menu"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <nav className="space-y-4" aria-label="Main menu" data-menu-nav="true">
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">Game</div>
            <div className={menuActionGrid} data-menu-action-grid="game">
              {onHome && (
                <button
                  type="button"
                  className={menuAction}
                  onClick={() => {
                    onHome();
                    onClose();
                  }}
                  aria-label="Open home"
                >
                  <span className="flex items-center gap-2">
                    <FaHome aria-hidden="true" /> Home
                  </span>
                </button>
              )}
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onQuickNewGame();
                  onClose();
                }}
                aria-label={quickNewGameWarning}
                title={quickNewGameWarning}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaBolt className="shrink-0" aria-hidden="true" /> Quick new game
                </span>
                <span className="mobile-shortcut-hint text-xs ui-text-faint">Defaults</span>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onNewGame();
                  onClose();
                }}
                aria-label={`New game, keyboard shortcut ${shortcutLabels['new-game']}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaPlay className="shrink-0" aria-hidden="true" /> New game
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['new-game']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onSave();
                  onClose();
                }}
                aria-label={`${saveLabel}, keyboard shortcut ${shortcutLabels['save-sgf']}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaSave className="shrink-0" aria-hidden="true" /> {saveLabel}
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['save-sgf']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onSaveToLibrary();
                  onClose();
                }}
                aria-label={`Save a copy to Library, keyboard shortcut ${shortcutLabels['save-library']}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaBook className="shrink-0" aria-hidden="true" /> Save copy to library
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['save-library']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onLoad();
                  onClose();
                }}
                aria-label={`Open game (SGF, board photo or model weights), keyboard shortcut ${shortcutLabels['open-sgf']}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaFolderOpen className="shrink-0" aria-hidden="true" /> Open game
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['open-sgf']}</kbd>
              </button>
              <button
                type="button"
                className={menuAction}
                onClick={() => {
                  onScanBoard();
                  onClose();
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaCamera className="shrink-0" aria-hidden="true" /> Board from photo
                </span>
              </button>
            </div>
          </div>
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">Edit</div>
            <div className={menuActionGrid} data-menu-action-grid="edit">
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onCopy();
                  onClose();
                }}
                aria-label={`Copy SGF, keyboard shortcut ${shortcutLabels['copy-sgf']}`}
              >
                <span className="flex items-center gap-2">
                  <FaCopy aria-hidden="true" /> Copy SGF
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['copy-sgf']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onPaste();
                  onClose();
                }}
                aria-label={`Paste SGF or OGS URL, keyboard shortcut ${shortcutLabels['paste-sgf']}`}
              >
                <span className="flex items-center gap-2">
                  <FaPaste aria-hidden="true" /> Paste SGF / OGS
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['paste-sgf']}</kbd>
              </button>
              {/* A phone had no way to send anyone a position at all: the
                  share link and the board image were in the command palette
                  and nowhere else, and pasting a board into a message is more
                  of a phone job than a desktop one. */}
              <button
                type="button"
                className={menuAction}
                onClick={() => {
                  onCopyShareLink();
                  onClose();
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaLink className="shrink-0" aria-hidden="true" /> Copy share link
                </span>
              </button>
              <button
                type="button"
                className={menuAction}
                onClick={() => {
                  onCopyBoardImage();
                  onClose();
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaImage className="shrink-0" aria-hidden="true" /> Copy board image
                </span>
              </button>
              {/* Spans the row: the label is longer than any above it, and a
                  fifth item in a two-column grid would otherwise sit beside a
                  gap. */}
              <button
                type="button"
                className={`${menuAction} col-span-2`}
                onClick={() => {
                  onCopyText();
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <FaAlignLeft aria-hidden="true" /> Copy position as text
                </span>
              </button>
            </div>
          </div>
          {(onLessons || onScoreQuiz || onRankLadder || onProGames || onGuessMove || onProblem || onDrillMistakes || onPractice || onBatchReview || onProgress) && (
            <div>
              <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">Study &amp; practice</div>
              <div className={menuActionGrid} data-menu-action-grid="study">
                {onLessons && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onLessons();
                      onClose();
                    }}
                  >
                    <FaGraduationCap aria-hidden="true" /> Learn Go
                  </button>
                )}
                {onScoreQuiz && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onScoreQuiz();
                      onClose();
                    }}
                  >
                    <FaBalanceScale aria-hidden="true" /> Score quiz
                  </button>
                )}
                {onDrillMistakes && (
                  <button
                    type="button"
                    className={menuAction}
                    title="Replay your mistakes with the answer hidden and find a better move"
                    onClick={() => {
                      onDrillMistakes();
                      onClose();
                    }}
                  >
                    <FaRedo aria-hidden="true" /> Drill mistakes
                  </button>
                )}
                {onPractice && (
                  <button
                    type="button"
                    className={menuAction}
                    title="Positions you missed or saved, back on a schedule"
                    aria-label={practiceActionLabel('Practice', practiceDueCount)}
                    data-menu-practice="true"
                    onClick={() => {
                      onPractice();
                      onClose();
                    }}
                  >
                    <FaLayerGroup aria-hidden="true" /> Practice
                    {practiceDueBadgeText(practiceDueCount) && (
                      <span className="practice-due-badge ml-auto" aria-hidden="true">{practiceDueBadgeText(practiceDueCount)}</span>
                    )}
                  </button>
                )}
                {onBatchReview && (
                  <button
                    type="button"
                    className={menuAction}
                    title="Review several games in the background and keep their puzzles"
                    onClick={() => {
                      onBatchReview();
                      onClose();
                    }}
                  >
                    <FaTasks aria-hidden="true" /> Batch review
                  </button>
                )}
                {onProgress && (
                  <button
                    type="button"
                    className={menuAction}
                    title="Accuracy, mistakes and level across your reviewed games"
                    onClick={() => {
                      onProgress();
                      onClose();
                    }}
                  >
                    <FaChartLine aria-hidden="true" /> Progress
                  </button>
                )}
                {onGuessMove && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onGuessMove();
                      onClose();
                    }}
                  >
                    <FaBullseye aria-hidden="true" /> Guess the move
                  </button>
                )}
                {onProblem && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onProblem();
                      onClose();
                    }}
                  >
                    <FaPuzzlePiece aria-hidden="true" /> Problem practice
                  </button>
                )}
                {onRankLadder && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onRankLadder();
                      onClose();
                    }}
                  >
                    <FaTrophy aria-hidden="true" /> Rank ladder
                  </button>
                )}
                {onProGames && (
                  <button
                    type="button"
                    className={menuAction}
                    onClick={() => {
                      onProGames();
                      onClose();
                    }}
                  >
                    <FaBook aria-hidden="true" /> Pro game library
                  </button>
                )}
              </div>
            </div>
          )}
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">Settings</div>
            <label htmlFor="menu-app-locale" className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded">
              <span className="flex min-w-0 flex-col">
                <span className="text-sm text-[var(--ui-text)]">{t('language.heading')}</span>
                {localeNote ? <span className="text-xs ui-text-faint truncate">{localeNote}</span> : null}
              </span>
              <select
                id="menu-app-locale"
                value={renderedLocale}
                onChange={(event) => {
                  const locale = event.target.value as AppLocaleId;
                  void loadLocaleCatalog(locale);
                  onLocaleChange?.(locale);
                }}
                className="ui-input min-h-11 max-w-[9rem] rounded border px-2 py-1 text-sm text-[var(--ui-text)]"
                data-menu-locale="true"
              >
                {/* Native names: whoever needs this list most is someone who
                    cannot read the language the menu is in. */}
                {SWITCHER_LOCALE_OPTIONS.map((locale) => (
                  <option key={locale.value} value={locale.value} lang={locale.htmlLang}>
                    {locale.nativeLabel}
                  </option>
                ))}
              </select>
            </label>
            <div className={menuActionGrid} data-menu-action-grid="settings">
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onCommandPalette();
                  onClose();
                }}
                aria-label={`Open command palette, keyboard shortcut ${shortcutLabels['command-palette']}`}
              >
                <span className="flex items-center gap-2">
                  <FaSearch aria-hidden="true" /> Command palette
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['command-palette']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onSettings();
                  onClose();
                }}
                aria-label={`Open settings, keyboard shortcut ${shortcutLabels['settings-modal']}`}
              >
                <span className="flex items-center gap-2">
                  <FaCog aria-hidden="true" /> Settings
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['settings-modal']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onKeyboardHelp();
                  onClose();
                }}
                aria-label={`Open keyboard shortcuts, keyboard shortcut ${shortcutLabels['keyboard-help']}`}
              >
                <span className="flex items-center gap-2">
                  <FaKeyboard aria-hidden="true" /> Keyboard shortcuts
                </span>
                <kbd className="mobile-shortcut-hint text-xs ui-text-faint">{shortcutLabels['keyboard-help']}</kbd>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onAbout();
                  onClose();
                }}
                aria-label="Open about dialog"
              >
                <span className="flex items-center gap-2">
                  <FaInfoCircle aria-hidden="true" /> About
                </span>
                <span className="text-xs ui-text-faint">Build</span>
              </button>
              {/* The install card leaves on its own after a few seconds; this
                  keeps it reachable. Dispatched inside the click, so the
                  browser's own prompt still counts it as the user's. */}
              {!isStandalonePwa() && (
                <button
                  type="button"
                  className={`${menuAction} col-span-2`}
                  onClick={() => {
                    requestPwaInstall();
                    onClose();
                  }}
                  data-menu-install-app="true"
                >
                  <span className="flex items-center gap-2">
                    <FaDownload aria-hidden="true" /> Install app
                  </span>
                </button>
              )}
            </div>
          </div>
        </nav>

        {recentItems.length > 0 && onOpenRecent && (
          <div className="mt-2 border-t border-[var(--ui-border)] pt-2 space-y-2" data-menu-recent="true">
            <div className="text-xs ui-text-faint px-3 uppercase tracking-wide">{recentKind === 'featured' ? 'Famous games' : 'Recent'}</div>
            <div className="space-y-1">
              {recentItems.slice(0, 3).map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className="w-full text-left px-3 py-2 rounded hover:bg-[var(--ui-surface-2)] text-sm text-[var(--ui-text)]"
                  onClick={() => {
                    onOpenRecent(item);
                    onClose();
                  }}
                >
                  <div className="truncate">{item.name || 'Untitled game'}</div>
                  <div className="text-[0.6875rem] ui-text-faint">
                    {formatRecentLibraryFileDetail(item, recentKind)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div
        className={[
          'pointer-events-none absolute bottom-0 left-0 h-10 w-[90vw] max-w-sm',
          'bg-gradient-to-t from-[var(--ui-panel)] via-[var(--ui-panel)]/80 to-transparent',
          'transition-opacity duration-150',
          showScrollHint ? 'opacity-100' : 'opacity-0',
        ].join(' ')}
        aria-hidden="true"
        data-menu-scroll-hint="true"
      />
    </div>
  );
};
