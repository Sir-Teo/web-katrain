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
import type { IconType } from 'react-icons';
import { practiceDueBadgeText } from '../../hooks/usePracticeDue';
import { buildStudyMenuItems } from '../dashboard/studyMenu';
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

const STUDY_ICONS: Record<string, IconType> = {
  lessons: FaGraduationCap,
  'score-quiz': FaBalanceScale,
  'drill-mistakes': FaRedo,
  practice: FaLayerGroup,
  'batch-review': FaTasks,
  progress: FaChartLine,
  'guess-move': FaBullseye,
  problems: FaPuzzlePiece,
  'rank-ladder': FaTrophy,
  'pro-games': FaBook,
};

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
  /** Layout's save action: to the Library file the game came from, or a download. */
  saveLabel?: 'Save to Library' | 'Save SGF';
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
  const t = useT();
  const quickNewGameWarning = getQuickNewGameWarning(quickNewGameBoardSize, quickNewGameHandicap, t.locale);
  const withShortcut = (label: string, id: (typeof MENU_DRAWER_SHORTCUT_IDS)[number]) =>
    t('shortcut.keyboardLabel', { label, shortcut: shortcutLabels[id] });
  const saveText = saveLabel === 'Save to Library' ? t('save.toLibrary') : t('dashboard.saveSgf');
  // The same list, in the same order, as the desktop Study menu.
  const studyItems = buildStudyMenuItems({
    onLessons,
    onScoreQuiz,
    onDrillMistakes,
    onPractice,
    practiceDueCount,
    onBatchReview,
    onProgress,
    onGuessMove,
    onProblem,
    onRankLadder,
    onProGames,
  }, t.locale);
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
              {t('topBar.menu')}
            </h2>
            <div className="mt-1 text-[0.6875rem] ui-text-faint">
              {APP_COMMIT_URL ? (
                <a
                  href={APP_COMMIT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block max-w-full truncate hover:text-[var(--ui-text)]"
                  title={t('dashboard.view.buildTitle', { build: APP_BUILD_LABEL })}
                  aria-label={t('dashboard.view.buildLabel', { build: APP_BUILD_LABEL })}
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
            aria-label={t('menu.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <nav className="space-y-4" aria-label={t('menu.nav')} data-menu-nav="true">
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">{t('menu.group.game')}</div>
            <div className={menuActionGrid} data-menu-action-grid="game">
              {onHome && (
                <button
                  type="button"
                  className={menuAction}
                  onClick={() => {
                    onHome();
                    onClose();
                  }}
                  aria-label={t('menu.openHome')}
                >
                  <span className="flex items-center gap-2">
                    <FaHome aria-hidden="true" /> {t('menu.home')}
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
                  <FaBolt className="shrink-0" aria-hidden="true" /> {t('home.action.quickNewGame')}
                </span>
                <span className="mobile-shortcut-hint text-xs ui-text-faint">{t('menu.defaults')}</span>
              </button>
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onNewGame();
                  onClose();
                }}
                aria-label={withShortcut(t('home.action.newGame'), 'new-game')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaPlay className="shrink-0" aria-hidden="true" /> {t('home.action.newGame')}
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
                aria-label={withShortcut(saveText, 'save-sgf')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaSave className="shrink-0" aria-hidden="true" /> {saveText}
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
                aria-label={withShortcut(t('menu.saveCopy'), 'save-library')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaBook className="shrink-0" aria-hidden="true" /> {t('home.action.saveCopy')}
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
                aria-label={withShortcut(t('dashboard.openGame'), 'open-sgf')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaFolderOpen className="shrink-0" aria-hidden="true" /> {t('home.action.openGame')}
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
                  <FaCamera className="shrink-0" aria-hidden="true" /> {t('home.action.photoBoard')}
                </span>
              </button>
            </div>
          </div>
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">{t('menu.group.edit')}</div>
            <div className={menuActionGrid} data-menu-action-grid="edit">
              <button
                type="button"
                className={`${menuAction} justify-between`}
                onClick={() => {
                  onCopy();
                  onClose();
                }}
                aria-label={withShortcut(t('home.action.copySgf'), 'copy-sgf')}
              >
                <span className="flex items-center gap-2">
                  <FaCopy aria-hidden="true" /> {t('home.action.copySgf')}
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
                aria-label={withShortcut(t('menu.pasteSgf'), 'paste-sgf')}
              >
                <span className="flex items-center gap-2">
                  <FaPaste aria-hidden="true" /> {t('home.action.pasteSgf')}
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
                  <FaLink className="shrink-0" aria-hidden="true" /> {t('dashboard.file.copyLink')}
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
                  <FaImage className="shrink-0" aria-hidden="true" /> {t('dashboard.file.copyImage')}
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
                  <FaAlignLeft aria-hidden="true" /> {t('dashboard.file.copyText')}
                </span>
              </button>
            </div>
          </div>
          {studyItems.length > 0 && (
            <div>
              <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">{t('menu.group.study')}</div>
              <div className={menuActionGrid} data-menu-action-grid="study">
                {studyItems.map((item) => {
                  const Icon = STUDY_ICONS[item.id] ?? FaBook;
                  const badge = item.id === 'practice' ? practiceDueBadgeText(practiceDueCount, t.locale) : null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={menuAction}
                      title={item.title}
                      aria-label={item.ariaLabel}
                      data-menu-practice={item.id === 'practice' ? 'true' : undefined}
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                    >
                      <Icon aria-hidden="true" /> {item.label}
                      {badge && (
                        <span className="practice-due-badge ml-auto" aria-hidden="true">{badge}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div>
            <div className="px-3 text-xs uppercase tracking-wide ui-text-faint mb-2">{t('home.action.settings')}</div>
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
                aria-label={withShortcut(t('menu.openCommandPalette'), 'command-palette')}
              >
                <span className="flex items-center gap-2">
                  <FaSearch aria-hidden="true" /> {t('dashboard.commandPalette')}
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
                aria-label={withShortcut(t('menu.openSettings'), 'settings-modal')}
              >
                <span className="flex items-center gap-2">
                  <FaCog aria-hidden="true" /> {t('home.action.settings')}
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
                aria-label={withShortcut(t('menu.openShortcuts'), 'keyboard-help')}
              >
                <span className="flex items-center gap-2">
                  <FaKeyboard aria-hidden="true" /> {t('dashboard.help.shortcuts')}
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
                aria-label={t('menu.openAbout')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FaInfoCircle className="shrink-0" aria-hidden="true" /> <span className="min-w-0">{t('topBar.about')}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-xs ui-text-faint">{t('topBar.build')}</span>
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
                    <FaDownload aria-hidden="true" /> {t('menu.installApp')}
                  </span>
                </button>
              )}
            </div>
          </div>
        </nav>

        {recentItems.length > 0 && onOpenRecent && (
          <div className="mt-2 border-t border-[var(--ui-border)] pt-2 space-y-2" data-menu-recent="true">
            <div className="text-xs ui-text-faint px-3 uppercase tracking-wide">{recentKind === 'featured' ? t('home.heading.featured') : t('home.heading.recent')}</div>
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
                  <div className="truncate">{item.name || t('home.recent.untitled')}</div>
                  <div className="text-[0.6875rem] ui-text-faint">
                    {formatRecentLibraryFileDetail(item, recentKind, t.locale)}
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
