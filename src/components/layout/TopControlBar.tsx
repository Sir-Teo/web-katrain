import React from 'react';
import {
  FaBars,
  FaChevronDown,
  FaCopy,
  FaFolderOpen,
  FaVolumeUp,
  FaVolumeMute,
  FaPaste,
  FaSlidersH,
  FaPlay,
  FaPlus,
  FaSearch,
  FaStop,
  FaSyncAlt,
  FaTimes,
  FaCog,
  FaSave,
  FaKeyboard,
  FaTools,
  FaCamera,
  FaCheck,
  FaTrash,
  FaInfoCircle,
  FaBook,
  FaBolt,
  FaPalette,
  FaBalanceScale,
  FaBroom,
  FaChartLine,
  FaCrosshairs,
  FaFastForward,
  FaBorderAll,
  FaFileAlt,
  FaGraduationCap,
  FaLayerGroup,
  FaRandom,
  FaRedoAlt,
  FaSearchPlus,
} from 'react-icons/fa';
import type { GameSettings, RegionOfInterest } from '../../types';
import type { AnalysisControlsState } from './types';
import { EngineStatusBadge, IconButton } from './ui';
import { Timer } from '../Timer';
import { BOARD_THEME_OPTIONS, getBoardTheme } from '../../utils/boardThemes';
import { restoreFocusIfUnclaimed } from '../../utils/focusRestore';
import { UI_THEME_OPTIONS } from '../../utils/uiThemes';
import { useShortcutLabels } from '../../hooks/useShortcutLabels';
import { useBackGestureToClose } from '../../hooks/useEscapeToClose';
import { isFullscreenActive, subscribeFullscreenChange, toggleAppFullscreen } from '../../utils/fullscreen';
import { getQuickNewGameWarning } from '../../utils/quickNewGame';
import { getLayoutSurfaces } from '../../utils/layoutPreset';
import type { InsertProgress } from '../../utils/insertMode';
import { useLiveEvaluation } from '../../store/derivedSelectors';
import { formatResultScoreLead } from '../../utils/manualScore';
import { summarizePointsLost } from '../../utils/analysisSummary';
import { useT } from '../../i18n/useT';

/**
 * The evaluation badges. They follow live analysis, so they read the store
 * themselves: the bar around them stays put while the figures refine.
 */
const EvaluationBadges: React.FC = () => {
  const t = useT();
  const { winRate, scoreLead, pointsLost } = useLiveEvaluation();
  const winRateLabel = typeof winRate === 'number' ? `${(winRate * 100).toFixed(1)}%` : null;
  const scoreLeadLabel = typeof scoreLead === 'number' ? formatResultScoreLead(scoreLead) : null;
  const pointsLostLabel = typeof pointsLost === 'number' ? summarizePointsLost(pointsLost, t.locale).label : null;
  return (
    <div className="hidden 2xl:flex items-center gap-1.5 text-xs shrink-0">
      {winRateLabel && (
        <div className="px-2 py-0.5 rounded-md ui-success-soft border text-[var(--ui-success)] font-medium">
          {t('topBar.blackWin', { value: winRateLabel })}
        </div>
      )}
      {scoreLeadLabel && (
        <div className="px-2 py-0.5 rounded-md bg-[var(--ui-warning-soft)] border border-[var(--ui-warning)] text-[var(--ui-warning)] font-medium">
          {t('topBar.score', { value: scoreLeadLabel })}
        </div>
      )}
      {pointsLostLabel && (
        <div className="px-2 py-0.5 rounded-md ui-danger-soft border text-[var(--ui-danger)] font-medium">
          Δ {pointsLostLabel}
        </div>
      )}
    </div>
  );
};

const TOP_CONTROL_SHORTCUT_IDS = [
  'settings-modal',
  'command-palette',
  'keyboard-help',
  'copy-sgf',
  'paste-sgf',
  'new-game',
  'save-sgf',
  'save-library',
  'open-sgf',
  'toggle-analysis',
  'toggle-children',
  'toggle-eval',
  'toggle-hints',
  'toggle-policy',
  'toggle-territory',
  'toggle-coordinates',
  'toggle-sound',
  'toggle-next-move-preview',
  'toggle-move-numbers',
  'fullscreen',
  'continuous-analysis',
  'analysis-extra',
  'analysis-equalize',
  'analysis-sweep',
  'analysis-alternative',
  'select-region',
  'reset-analysis',
  'ai-move',
  'escape',
  'rotate-board',
  'toggle-insert',
  'selfplay',
  'game-analysis-modal',
  'game-report-modal',
  'tsumego-frame-modal',
] as const;

type TopControlShortcutId = (typeof TOP_CONTROL_SHORTCUT_IDS)[number];

const VIEW_MENU_UI_THEME_ID = 'top-control-ui-theme';
const VIEW_MENU_BOARD_THEME_ID = 'top-control-board-theme';

interface TopControlBarProps {
  settings: GameSettings;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  updateSettings: (partial: Partial<GameSettings>) => void;
  regionOfInterest: RegionOfInterest | null;
  setRegionOfInterest: (r: null) => void;
  isInsertMode: boolean;
  insertProgress: InsertProgress;
  isEditMode: boolean;
  isAnalysisMode: boolean;
  toggleAnalysisMode: () => void;
  engineDot: string;
  viewMenuOpen: boolean;
  setViewMenuOpen: (v: boolean) => void;
  // Analysis actions
  analyzeExtra: (action: 'extra' | 'equalize' | 'sweep' | 'alternative' | 'without-top' | 'stop') => void;
  startSelectRegionOfInterest: () => void;
  cancelSelectRegionOfInterest: () => void;
  isSelectingRegionOfInterest: boolean;
  resetCurrentAnalysis: () => void;
  clearAnalysisCache: () => void;
  canStopAnalysis?: boolean;
  canResetAnalysis?: boolean;
  canClearAnalysisCache?: boolean;
  toggleInsertMode: () => void;
  selfplayToEnd: () => void;
  toggleContinuousAnalysis: () => void;
  makeAiMove: () => void;
  rotateBoard: () => void;
  toggleTeachMode: () => void;
  isTeachMode: boolean;
  // Game analysis
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  stopGameAnalysis: () => void;
  setIsGameAnalysisOpen: (v: boolean) => void;
  setIsGameReportOpen: (v: boolean) => void;
  onOpenTsumegoFrame: () => void;
  // Menu callbacks
  onOpenMenu: (inputMode: 'pointer' | 'keyboard') => void;
  onQuickNewGame: () => void;
  onNewGame: () => void;
  onSaveSgf: () => void;
  /** Layout's save action: to the Library file the game came from, or a download. */
  saveTitle?: 'Save to Library' | 'Save SGF';
  onSaveToLibrary: () => void;
  onLoadSgf: () => void;
  onCopySgf: () => void;
  onPasteSgf: () => void;
  onScanBoard: () => void;
  onSettings: () => void;
  onCommandPalette: () => void;
  onKeyboardHelp: () => void;
  onAbout: () => void;
  engineMeta?: string | null;
  engineMetaTitle?: string;
  engineError?: string | null;
  isMobile?: boolean;
  /** True while the analysis command bar is showing its own engine status. */
  analysisCommandBarVisible?: boolean;
}

export const TopControlBar: React.FC<TopControlBarProps> = ({
  settings,
  updateControls,
  updateSettings,
  regionOfInterest,
  setRegionOfInterest,
  isInsertMode,
  insertProgress,
  isEditMode,
  isAnalysisMode,
  toggleAnalysisMode,
  engineDot,
  viewMenuOpen,
  setViewMenuOpen,
  analyzeExtra,
  startSelectRegionOfInterest,
  cancelSelectRegionOfInterest,
  isSelectingRegionOfInterest,
  resetCurrentAnalysis,
  clearAnalysisCache,
  canStopAnalysis = false,
  canResetAnalysis = false,
  canClearAnalysisCache = false,
  toggleInsertMode,
  selfplayToEnd,
  toggleContinuousAnalysis,
  makeAiMove,
  rotateBoard,
  toggleTeachMode,
  isTeachMode,
  isGameAnalysisRunning,
  gameAnalysisType,
  startQuickGameAnalysis,
  startFastGameAnalysis,
  stopGameAnalysis,
  setIsGameAnalysisOpen,
  setIsGameReportOpen,
  onOpenTsumegoFrame,
  onOpenMenu,
  onQuickNewGame,
  onNewGame,
  onSaveSgf,
  saveTitle = 'Save SGF',
  onSaveToLibrary,
  onLoadSgf,
  onCopySgf,
  onPasteSgf,
  onScanBoard,
  onSettings,
  onCommandPalette,
  onKeyboardHelp,
  onAbout,
  engineMeta = null,
  engineMetaTitle,
  engineError,
  isMobile = false,
  analysisCommandBarVisible = false,
}) => {
  const t = useT();
  const topIconClass = 'ui-control';
  const shortcutLabels = useShortcutLabels(TOP_CONTROL_SHORTCUT_IDS);
  const withShortcut = (label: string, id: TopControlShortcutId) =>
    t('shortcut.title', { label, shortcut: shortcutLabels[id] });
  const saveControlTitle = withShortcut(
    saveTitle === 'Save to Library' ? t('save.toLibrary') : t('dashboard.saveSgf'),
    'save-sgf',
  );
  const quickNewGameTitle = getQuickNewGameWarning(settings.defaultBoardSize, settings.defaultHandicap, t.locale);
  // Simple leaves "Review game" (on the Review tab) the one way into analysis.
  const analysisShortcuts = getLayoutSurfaces(settings.layoutPreset).analysisShortcuts;
  // Simple keeps the board theme in Settings rather than the top bar.
  const headerPowerTools = getLayoutSurfaces(settings.layoutPreset).headerPowerTools;
  const boardThemeIndex = BOARD_THEME_OPTIONS.findIndex((theme) => theme.value === settings.boardTheme);
  const activeBoardThemeIndex = boardThemeIndex >= 0 ? boardThemeIndex : 0;
  const activeBoardThemeOption = BOARD_THEME_OPTIONS[activeBoardThemeIndex] ?? BOARD_THEME_OPTIONS[0]!;
  const nextBoardThemeOption =
    BOARD_THEME_OPTIONS[(activeBoardThemeIndex + 1) % BOARD_THEME_OPTIONS.length] ?? activeBoardThemeOption;
  const activeBoardTheme = getBoardTheme(activeBoardThemeOption.value);
  const boardThemeCycleLabel = t('topBar.boardThemeCycle', {
    current: t(`theme.board.${activeBoardThemeOption.value}`),
    next: t(`theme.board.${nextBoardThemeOption.value}`),
  });
  const mobileHeaderToggleClass = [
    topIconClass,
    'relative flex items-center justify-center rounded-md transition-colors touch-manipulation',
    'border border-transparent bg-transparent text-[var(--ui-text-muted)]',
    'hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
  ].join(' ');
  const viewMenuButtonRef = React.useRef<HTMLButtonElement>(null);
  const mobileToolsPanelRef = React.useRef<HTMLDivElement>(null);
  const mobileToolsCloseRef = React.useRef<HTMLButtonElement>(null);
  const mobileToolsInputModeRef = React.useRef<'pointer' | 'keyboard'>('keyboard');
  const [mobileToolsInputMode, setMobileToolsInputMode] = React.useState<'pointer' | 'keyboard'>('keyboard');
  const [mobileMenuInputMode, setMobileMenuInputMode] = React.useState<'pointer' | 'keyboard'>('keyboard');
  const viewPopoverId = React.useId();
  const viewPopoverTitleId = React.useId();
  const mobileToolsTitleId = React.useId();
  const [isFullscreen, setIsFullscreen] = React.useState(() => {
    if (typeof document === 'undefined') return false;
    return isFullscreenActive();
  });

  React.useEffect(() => {
    if (mobileMenuInputMode !== 'pointer') return;
    const restoreKeyboardFocusStyles = () => setMobileMenuInputMode('keyboard');
    document.addEventListener('keydown', restoreKeyboardFocusStyles, { capture: true, once: true });
    return () => document.removeEventListener('keydown', restoreKeyboardFocusStyles, true);
  }, [mobileMenuInputMode]);

  const updateMobileToolsInputMode = React.useCallback((mode: 'pointer' | 'keyboard') => {
    mobileToolsInputModeRef.current = mode;
    setMobileToolsInputMode(mode);
  }, []);

  /** See BottomControlBar: the mobile tools sheet needs the back gesture for
   *  the same reason, and its capture-phase key handler cannot ask for it. */
  const closeViewMenuWithFocus = React.useCallback((
    restoreFocus = false,
    inputMode?: 'pointer' | 'keyboard',
  ) => {
    if (inputMode) updateMobileToolsInputMode(inputMode);
    setViewMenuOpen(false);
    if (restoreFocus && typeof window !== 'undefined') {
      window.setTimeout(() => restoreFocusIfUnclaimed(viewMenuButtonRef.current), 0);
    }
  }, [setViewMenuOpen, updateMobileToolsInputMode]);

  useBackGestureToClose(
    React.useCallback(() => closeViewMenuWithFocus(true, 'pointer'), [closeViewMenuWithFocus]),
    isMobile && viewMenuOpen,
  );

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const handle = () => setIsFullscreen(isFullscreenActive());
    return subscribeFullscreenChange(handle);
  }, []);

  React.useEffect(() => {
    if (!viewMenuOpen) return;
    const focusableSelector = [
      'a[href]:not([tabindex="-1"])',
      'button:not([disabled]):not([tabindex="-1"])',
      'input:not([disabled]):not([tabindex="-1"])',
      'select:not([disabled]):not([tabindex="-1"])',
      'textarea:not([disabled]):not([tabindex="-1"])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    let focusCloseButton = 0;
    if (isMobile && viewMenuOpen) {
      focusCloseButton = window.requestAnimationFrame(() => {
        mobileToolsCloseRef.current?.focus({ preventScroll: true });
      });
    }
    const handlePointerDown = () => {
      if (isMobile && viewMenuOpen) updateMobileToolsInputMode('pointer');
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isMobile && viewMenuOpen) updateMobileToolsInputMode('keyboard');
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (viewMenuOpen) closeViewMenuWithFocus(true, 'keyboard');
        return;
      }
      if (event.key !== 'Tab' || event.defaultPrevented || !isMobile || !viewMenuOpen) return;

      const panel = mobileToolsPanelRef.current;
      if (!panel) return;
      const focusableElements = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }

      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || !panel.contains(activeElement))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (activeElement === last || !panel.contains(activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      if (focusCloseButton) window.cancelAnimationFrame(focusCloseButton);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [
    closeViewMenuWithFocus,
    isMobile,
    updateMobileToolsInputMode,
    viewMenuOpen,
  ]);

  React.useEffect(() => {
    if (!isMobile || viewMenuOpen || mobileToolsInputModeRef.current !== 'pointer') return;
    const trigger = viewMenuButtonRef.current;
    if (!trigger) return;
    const clearPointerFocus = () => updateMobileToolsInputMode('keyboard');
    trigger.addEventListener('blur', clearPointerFocus);
    document.addEventListener('keydown', clearPointerFocus, true);
    document.addEventListener('pointerdown', clearPointerFocus, true);
    return () => {
      trigger.removeEventListener('blur', clearPointerFocus);
      document.removeEventListener('keydown', clearPointerFocus, true);
      document.removeEventListener('pointerdown', clearPointerFocus, true);
    };
  }, [isMobile, mobileToolsInputMode, updateMobileToolsInputMode, viewMenuOpen]);

  const toggleFullscreen = () => {
    if (typeof document === 'undefined') return;
    void toggleAppFullscreen().catch(() => {});
  };
  const cycleBoardTheme = () => updateSettings({ boardTheme: nextBoardThemeOption.value });
  const closeViewMenu = () => setViewMenuOpen(false);
  const closeMobileToolsAfterAction = () => {
    closeViewMenuWithFocus(true, mobileToolsInputModeRef.current);
  };
  const closeViewMenuIfMobile = () => {
    if (isMobile) closeViewMenuWithFocus(true, mobileToolsInputModeRef.current);
  };

  /**
   * A menu toggle reads its state from a leading check, the way every other
   * view menu does. The old rows spelled it out in faint grey ("on · K"),
   * which is the same colour whether it is on or off — you had to read the
   * word to know. `aria-pressed` already announces the state, so the label
   * says what the row is, once.
   */
  const viewToggleRow = ({ label, on, shortcut, onToggle, icon, disabled, extraClass }: {
    label: string;
    on: boolean;
    shortcut?: string;
    onToggle: () => void;
    icon?: React.ReactNode;
    disabled?: boolean;
    extraClass?: string;
  }) => (
    <button
      type="button"
      className={[
        'view-toggle w-full px-3 py-2 text-left flex items-center justify-between',
        disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-[var(--ui-surface-2)]',
        extraClass ?? '',
      ].filter(Boolean).join(' ')}
      disabled={disabled}
      aria-pressed={on}
      aria-label={shortcut ? t('shortcut.label', { label, shortcut }) : label}
      onClick={() => { onToggle(); closeViewMenuIfMobile(); }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="view-toggle-mark" aria-hidden="true">{on ? <FaCheck size={11} /> : null}</span>
        {icon}
        <span className="truncate">{label}</span>
      </span>
      {shortcut ? <span className="view-toggle-key text-xs ui-text-faint">{shortcut}</span> : null}
    </button>
  );
  const desktopViewMenu = (
    <div className="grid grid-cols-2" data-mobile-tools-view-grid="true">
      {/* Settings column */}
      <div className="flex flex-col border-r border-[var(--ui-border)]">
        {viewToggleRow({
          label: t('topBar.fullscreen'),
          on: isFullscreen,
          shortcut: shortcutLabels.fullscreen,
          onToggle: toggleFullscreen,
        })}
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { closeViewMenu(); onCommandPalette(); }}
        >
          <span className="flex items-center gap-2"><FaSearch /> {t('dashboard.commandPalette')}</span><span className="text-xs ui-text-faint">{shortcutLabels['command-palette']}</span>
        </button>
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { closeViewMenu(); onSettings(); }}
        >
          <span className="flex items-center gap-2"><FaCog /> {t('home.action.settings')}</span><span className="text-xs ui-text-faint">{shortcutLabels['settings-modal']}</span>
        </button>
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { closeViewMenu(); onKeyboardHelp(); }}
        >
          <span className="flex items-center gap-2"><FaKeyboard /> {t('dashboard.help.shortcuts')}</span><span className="text-xs ui-text-faint">{shortcutLabels['keyboard-help']}</span>
        </button>
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { closeViewMenu(); onAbout(); }}
        >
          <span className="flex items-center gap-2"><FaInfoCircle /> {t('topBar.about')}</span><span className="text-xs ui-text-faint">{t('topBar.build')}</span>
        </button>
        <div className="mobile-tools-redundant h-px bg-[var(--ui-border)] w-full" />
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { onCopySgf(); closeViewMenuIfMobile(); }}
        >
          <span className="flex items-center gap-2"><FaCopy /> {t('home.action.copySgf')}</span><span className="text-xs ui-text-faint">{shortcutLabels['copy-sgf']}</span>
        </button>
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { closeViewMenu(); onPasteSgf(); }}
        >
          <span className="flex items-center gap-2"><FaPaste /> {t('home.action.pasteSgf')}</span><span className="text-xs ui-text-faint">{shortcutLabels['paste-sgf']}</span>
        </button>
        <button type="button"
          className="mobile-tools-redundant w-full px-3 py-2 text-left hover:bg-[var(--ui-surface-2)] flex items-center justify-between"
          onClick={() => { onScanBoard(); closeViewMenu(); }}
        >
          <span className="flex items-center gap-2"><FaCamera /> {t('home.action.photoBoard')}</span>
        </button>
        <div className="mobile-tools-redundant h-px bg-[var(--ui-border)] w-full" />
        {viewToggleRow({
          label: t('dashboard.view.coordinates'),
          on: settings.showCoordinates,
          shortcut: shortcutLabels['toggle-coordinates'],
          onToggle: () => updateSettings({ showCoordinates: !settings.showCoordinates }),
        })}
        {viewToggleRow({
          label: t('topBar.nextMovePreview'),
          on: settings.showNextMovePreview,
          shortcut: shortcutLabels['toggle-next-move-preview'],
          onToggle: () => updateSettings({ showNextMovePreview: !settings.showNextMovePreview }),
        })}
        {viewToggleRow({
          label: t('topBar.moveNumbers'),
          on: settings.showMoveNumbers,
          shortcut: shortcutLabels['toggle-move-numbers'],
          onToggle: () => updateSettings({ showMoveNumbers: !settings.showMoveNumbers }),
        })}
        {viewToggleRow({
          label: t('topBar.boardControls'),
          on: settings.showBoardControls,
          onToggle: () => updateSettings({ showBoardControls: !settings.showBoardControls }),
        })}
        {viewToggleRow({
          label: t('topBar.analysisBar'),
          on: settings.showAnalysisBar,
          onToggle: () => updateSettings({ showAnalysisBar: !settings.showAnalysisBar }),
        })}
        {viewToggleRow({
          label: t('topBar.sound'),
          on: settings.soundEnabled,
          shortcut: shortcutLabels['toggle-sound'],
          onToggle: () => updateSettings({ soundEnabled: !settings.soundEnabled }),
          icon: settings.soundEnabled ? <FaVolumeUp /> : <FaVolumeMute />,
          extraClass: 'mobile-tools-redundant',
        })}
      </div>

      {/* Overlays and Themes column */}
      <div className="flex flex-col">
        <div className="px-3 py-2 text-xs font-semibold text-[var(--ui-text-muted)] uppercase tracking-wider bg-[var(--ui-surface-2)]">{t('settings.section.overlays')}</div>
        {viewToggleRow({
          label: t('overlay.children'),
          on: settings.analysisShowChildren,
          shortcut: shortcutLabels['toggle-children'],
          onToggle: () => updateControls({ analysisShowChildren: !settings.analysisShowChildren }),
        })}
        {viewToggleRow({
          label: t('overlay.dots'),
          on: settings.analysisShowEval,
          shortcut: shortcutLabels['toggle-eval'],
          onToggle: () => updateControls({ analysisShowEval: !settings.analysisShowEval }),
        })}
        {viewToggleRow({
          label: t('overlay.topMoves'),
          on: settings.analysisShowHints,
          shortcut: shortcutLabels['toggle-hints'],
          onToggle: () => updateControls({ analysisShowHints: !settings.analysisShowHints }),
          disabled: settings.analysisShowPolicy,
        })}
        {viewToggleRow({
          label: t('overlay.heatmap'),
          on: settings.analysisShowPolicy,
          shortcut: shortcutLabels['toggle-policy'],
          onToggle: () => updateControls({ analysisShowPolicy: !settings.analysisShowPolicy }),
        })}
        {viewToggleRow({
          label: t('overlay.territory'),
          on: settings.analysisShowOwnership,
          shortcut: shortcutLabels['toggle-territory'],
          onToggle: () => updateControls({ analysisShowOwnership: !settings.analysisShowOwnership }),
        })}
        {viewToggleRow({
          label: t('overlay.swing'),
          on: settings.analysisShowSwing,
          onToggle: () => updateControls({ analysisShowSwing: !settings.analysisShowSwing }),
        })}

        <div className="border-t border-[var(--ui-border)] w-full mt-auto" />
        <div className="px-3 py-2 text-xs font-semibold text-[var(--ui-text-muted)] uppercase tracking-wider bg-[var(--ui-surface-2)] w-full">{t('topBar.themes')}</div>
        <div className="flex flex-col p-3 gap-3">
          <div>
            <label htmlFor={VIEW_MENU_UI_THEME_ID} className="text-xs ui-text-faint mb-1 block">{t('topBar.uiTheme')}</label>
            <select
              id={VIEW_MENU_UI_THEME_ID}
              value={settings.uiTheme}
              onChange={(e) => { updateSettings({ uiTheme: e.target.value as GameSettings['uiTheme'] }); closeViewMenuIfMobile(); }}
              className="w-full ui-input border rounded px-2 py-1 text-xs text-[var(--ui-text)]"
            >
              {UI_THEME_OPTIONS.map((theme) => <option key={theme.value} value={theme.value}>{t(`theme.ui.${theme.value}`)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={VIEW_MENU_BOARD_THEME_ID} className="text-xs ui-text-faint mb-1 block">{t('topBar.boardTheme')}</label>
            <select
              id={VIEW_MENU_BOARD_THEME_ID}
              value={settings.boardTheme}
              onChange={(e) => { updateSettings({ boardTheme: e.target.value as GameSettings['boardTheme'] }); closeViewMenuIfMobile(); }}
              className="w-full ui-input border rounded px-2 py-1 text-xs text-[var(--ui-text)]"
            >
              {BOARD_THEME_OPTIONS.map((theme) => <option key={theme.value} value={theme.value}>{t(`theme.board.${theme.value}`)}</option>)}
            </select>
          </div>
        </div>
      </div>
    </div>
  );

  const mobileToolsGridBtn = "mobile-tools-action flex min-h-12 min-w-0 items-center gap-2 bg-[var(--ui-panel)] px-3 py-2 not-disabled:hover:bg-[var(--ui-surface-2)] text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40";
  const mobileToolsActionGrid = "grid grid-cols-2";
  const mobileToolsSectionLabel = "px-4 py-2 text-xs font-semibold text-[var(--ui-text-muted)] uppercase tracking-wider";
  const mobileToolsMenu = (
    <div className="flex flex-col">
      <div className="border-t border-[var(--ui-border)]">
        <div className={mobileToolsSectionLabel}>{t('tools.section.ai')}</div>
        <div className={mobileToolsActionGrid} data-mobile-tools-action-grid="true" data-mobile-tools-section="ai">
          <button type="button" className={mobileToolsGridBtn} onClick={() => { analyzeExtra('extra'); closeMobileToolsAfterAction(); }}>
            <FaSearchPlus size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.extraAnalysis')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['analysis-extra']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { analyzeExtra('equalize'); closeMobileToolsAfterAction(); }}>
            <FaBalanceScale size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.equalize')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['analysis-equalize']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { analyzeExtra('sweep'); closeMobileToolsAfterAction(); }}>
            <FaBroom size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.sweep')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['analysis-sweep']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { analyzeExtra('alternative'); closeMobileToolsAfterAction(); }}>
            <FaRandom size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.alternative')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['analysis-alternative']}</span>
          </button>
          {/* Once selecting starts there is no region yet, so the Clear entry
              below has not appeared — and cancelSelectRegionOfInterest was only
              reachable from Escape. On touch that made region select a mode you
              could enter and not leave. Let the same entry back out of it. */}
          <button
            type="button"
            className={mobileToolsGridBtn}
            aria-pressed={isSelectingRegionOfInterest}
            onClick={() => {
              if (isSelectingRegionOfInterest) cancelSelectRegionOfInterest();
              else startSelectRegionOfInterest();
              closeMobileToolsAfterAction();
            }}
          >
            <FaCrosshairs size={18} className={isSelectingRegionOfInterest ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-text-muted)]'} />
            <span className="text-sm font-medium">{isSelectingRegionOfInterest ? t('tools.cancelRegion') : t('tools.selectRegion')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['select-region']}</span>
          </button>
          {regionOfInterest && (
            <button type="button" className={`${mobileToolsGridBtn} text-[var(--ui-danger)]`} onClick={() => { setRegionOfInterest(null); closeMobileToolsAfterAction(); }}>
              <FaTimes size={18} />
              <span className="text-sm font-medium">{t('tools.clearRegion')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--ui-border)]">
        <div className={mobileToolsSectionLabel}>{t('tools.section.game')}</div>
        <div className={mobileToolsActionGrid} data-mobile-tools-action-grid="true" data-mobile-tools-section="game">
          <button type="button" className={mobileToolsGridBtn} onClick={() => { toggleContinuousAnalysis(); closeMobileToolsAfterAction(); }} aria-pressed={isAnalysisMode}>
            <FaChartLine size={18} className={isAnalysisMode ? "text-[var(--ui-accent)]" : "text-[var(--ui-text-muted)]"} />
            <span className="text-sm font-medium">{t('tools.continuousAnalysis')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['continuous-analysis']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { makeAiMove(); closeMobileToolsAfterAction(); }}>
            <FaPlay size={18} className="text-[var(--ui-success)]" />
            <span className="text-sm font-medium">{t('tools.aiMove')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['ai-move']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { toggleInsertMode(); closeMobileToolsAfterAction(); }} aria-pressed={isInsertMode}>
            <FaLayerGroup size={18} className={isInsertMode ? "text-[var(--ui-accent)]" : "text-[var(--ui-text-muted)]"} />
            <span className="text-sm font-medium">{t('tools.insertMode')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['toggle-insert']}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { selfplayToEnd(); closeMobileToolsAfterAction(); }}>
            <FaFastForward size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.selfplay')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels.selfplay}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { onOpenTsumegoFrame(); closeMobileToolsAfterAction(); }}>
            <FaBorderAll size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.tsumegoFrame')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['tsumego-frame-modal']}</span>
          </button>
          {/* Stop had no touch route at all: its only caller was the analysis
              menu below, which never renders, so "Selfplay to end" ran with no
              way to halt it short of the game ending. Escape covers this on a
              keyboard; the sheet is where a phone can reach it. */}
          <button
            type="button"
            className={mobileToolsGridBtn}
            disabled={!canStopAnalysis}
            title={canStopAnalysis ? t('tools.stopAnalysis.title') : t('tools.stopAnalysis.idle')}
            onClick={() => { analyzeExtra('stop'); closeMobileToolsAfterAction(); }}
          >
            <FaStop size={18} className="text-[var(--ui-danger)]" />
            <span className="text-sm font-medium">{t('tools.stopAnalysis')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels.escape}</span>
          </button>
          <button
            type="button"
            className={mobileToolsGridBtn}
            disabled={!canResetAnalysis}
            title={canResetAnalysis ? t('tools.resetAnalysis.title') : t('tools.resetAnalysis.none')}
            onClick={() => { resetCurrentAnalysis(); closeMobileToolsAfterAction(); }}
          >
            <FaRedoAlt size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.resetAnalysis')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['reset-analysis']}</span>
          </button>
          {/* Confirm-gated in Layout: it refuses while a game analysis is
              running, and skips the dialog outright when the cache is empty. */}
          <button
            type="button"
            className={mobileToolsGridBtn}
            disabled={!canClearAnalysisCache}
            title={canClearAnalysisCache ? t('tools.clearCache.title') : isGameAnalysisRunning ? t('tools.clearCache.running') : t('tools.clearCache.empty')}
            onClick={() => { clearAnalysisCache(); closeMobileToolsAfterAction(); }}
          >
            <FaTrash size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.clearCache')}</span>
          </button>
          <button type="button" className={mobileToolsGridBtn} onClick={() => { rotateBoard(); closeMobileToolsAfterAction(); }}>
            <FaSyncAlt size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('tools.rotateBoard')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['rotate-board']}</span>
          </button>
          {/* No Board from photo tile: the mobile sheet appends desktopViewMenu below,
              which already lists it beside Copy/Paste SGF where importing a game
              belongs — two tiles for one action in a single open menu. */}
          <button type="button" className={mobileToolsGridBtn} onClick={() => { toggleTeachMode(); closeMobileToolsAfterAction(); }} aria-pressed={isTeachMode}>
            <FaGraduationCap size={18} className={isTeachMode ? "text-[var(--ui-accent)]" : "text-[var(--ui-text-muted)]"} />
            <span className="text-sm font-medium">{t('tools.teachMode')}</span>
          </button>
        </div>
      </div>

      <div className="border-t border-[var(--ui-border)]">
        <div className={mobileToolsSectionLabel}>{t('tools.section.reports')}</div>
        <div className={mobileToolsActionGrid} data-mobile-tools-action-grid="true" data-mobile-tools-section="reports">
          {analysisShortcuts && (
            <>
              <button type="button" className={mobileToolsGridBtn} onClick={() => { if (isGameAnalysisRunning && gameAnalysisType === 'quick') stopGameAnalysis(); else startQuickGameAnalysis(); closeMobileToolsAfterAction(); }}>
                <FaChartLine size={18} className="text-[var(--ui-text-muted)]" />
                <span className="text-sm font-medium">{isGameAnalysisRunning && gameAnalysisType === 'quick' ? t('tools.stop') : t('tools.quickGraph')}</span>
              </button>
              <button type="button" className={mobileToolsGridBtn} onClick={() => { if (isGameAnalysisRunning && gameAnalysisType === 'fast') stopGameAnalysis(); else startFastGameAnalysis(); closeMobileToolsAfterAction(); }}>
                <FaFastForward size={18} className="text-[var(--ui-text-muted)]" />
                <span className="text-sm font-medium">{isGameAnalysisRunning && gameAnalysisType === 'fast' ? t('tools.stop') : t('tools.fastReview')}</span>
              </button>
              <button type="button" className={mobileToolsGridBtn} onClick={() => { setIsGameAnalysisOpen(true); closeViewMenu(); }}>
                <FaRedoAlt size={18} className="text-[var(--ui-text-muted)]" />
                <span className="text-sm font-medium">{t('tools.reanalyze')}</span>
                <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['game-analysis-modal']}</span>
              </button>
            </>
          )}
          <button type="button" className={mobileToolsGridBtn} onClick={() => { setIsGameReportOpen(true); closeViewMenu(); }}>
            <FaFileAlt size={18} className="text-[var(--ui-text-muted)]" />
            <span className="text-sm font-medium">{t('home.action.report')}</span>
            <span className="text-[0.6875rem] ui-text-faint">{shortcutLabels['game-report-modal']}</span>
          </button>
        </div>
      </div>

      <div className="border-t border-[var(--ui-border)]">
        <div className={mobileToolsSectionLabel}>{t('tools.section.view')}</div>
        <div className="mobile-tools-view-options flex flex-col">
          {desktopViewMenu}
        </div>
      </div>
    </div>
  );

  return (
    <div className="mobile-board-header ui-bar ui-bar-height ui-bar-pad border-b flex flex-nowrap items-center gap-1 sm:gap-2 select-none overflow-visible min-w-0 w-full max-w-full">
      {/* Mobile menu */}
      {/* This component only renders inside the mobile shell, which also runs
          on wide-but-short windows. Gating on Tailwind's width-only `lg:` hid
          the only menu trigger there, leaving the drawer unreachable. */}
      <div className="desktop-shell:hidden shrink-0">
        <IconButton
          title={t('topBar.menu')}
          onClick={(event) => {
            const inputMode = event.detail === 0 ? 'keyboard' : 'pointer';
            setMobileMenuInputMode(inputMode);
            onOpenMenu(inputMode);
          }}
          className={topIconClass}
          suppressFocusTooltip={mobileMenuInputMode === 'pointer'}
        >
          <FaBars />
        </IconButton>
      </div>

      {/* Playing happens on the board tab, and the mobile panel header the
          clock used to live in is closed there — so a timed game showed no
          clock at all until you navigated away from the board. The left of
          this bar is empty on a phone, and the chip removes itself when the
          game has no time control, so it costs nothing the rest of the time. */}
      {isMobile && (
        <div className="mobile-top-timer shrink-0" data-mobile-top-timer="true">
          <Timer variant="status" />
        </div>
      )}

      {isMobile && (
        <span className="mobile-wordmark" aria-hidden="true"><span>Web KaTrain</span></span>
      )}

      {/* Desktop file actions */}
      <div className="hidden desktop-shell:flex items-center gap-1 shrink-0">
        <IconButton title={quickNewGameTitle} onClick={onQuickNewGame} className={topIconClass}>
          <FaBolt />
        </IconButton>
        <IconButton title={withShortcut(t('home.action.newGame'), 'new-game')} onClick={onNewGame} className={topIconClass}>
          <FaPlus />
        </IconButton>
        <IconButton title={saveControlTitle} onClick={onSaveSgf} className={topIconClass}>
          <FaSave />
        </IconButton>
        <IconButton title={withShortcut(t('home.action.saveCopy'), 'save-library')} onClick={onSaveToLibrary} className={topIconClass}>
          <FaBook />
        </IconButton>
        <IconButton title={withShortcut(t('dashboard.openGame'), 'open-sgf')} onClick={onLoadSgf} className={topIconClass}>
          <FaFolderOpen />
        </IconButton>
        <IconButton title={withShortcut(t('home.action.pasteSgf'), 'paste-sgf')} onClick={onPasteSgf} className={topIconClass}>
          <FaPaste />
        </IconButton>
        <IconButton title={t('home.action.photoBoard')} onClick={onScanBoard} className={topIconClass}>
          <FaCamera />
        </IconButton>
      </div>

      {/* Divider */}
      <div className="hidden desktop-shell:block h-6 w-px bg-[var(--ui-border)] shrink-0" />

      <div className="hidden desktop-shell:block flex-1 min-w-2" />

      {/* Engine status. `xl:` is a width, and this bar's shell is chosen by
          width *and* height — so at 1280x460 it appeared beside the analysis
          command bar's own status, which docks in that layout's right margin:
          the same "Loading · WebGPU", twice, 980px apart. The command bar owns
          the reading whenever it is up; this badge covers the rest. */}
      {!analysisCommandBarVisible && (
        <EngineStatusBadge
          label={engineMeta}
          title={engineMetaTitle}
          dotClass={engineDot}
          tone={engineError ? 'error' : 'default'}
          variant="pill"
          showErrorTag={!!engineError}
          className="hidden xl:flex shrink min-w-0"
          maxWidthClassName="max-w-[180px]"
        />
      )}

      {/* Analysis badges */}
      <EvaluationBadges />

      {/* Mode badges */}
      <div className="hidden 2xl:flex items-center gap-1.5 shrink-0">
        {regionOfInterest && (
          <button
            type="button"
            className="px-2 py-0.5 rounded-md border ui-success-soft text-xs font-semibold hover:brightness-110 transition-colors"
            title={t('topBar.roiTitle')}
            onClick={() => setRegionOfInterest(null)}
          >
            {t('topBar.roi')}
          </button>
        )}
        {isInsertMode && (
          /* The count, and a warning tone on an odd one: the continuation can
             only follow an even number of inserted moves, and the store only
             said so once it was too late to add another. */
          <div
            className={[
              'px-2 py-0.5 rounded-md border text-xs font-semibold',
              insertProgress.warn
                ? 'border-[var(--ui-warning)] bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]'
                : 'ui-accent-soft',
            ].join(' ')}
            title={insertProgress.title}
            aria-label={insertProgress.title}
            data-insert-progress={insertProgress.warn ? 'odd' : 'even'}
          >
            {insertProgress.label}
          </div>
        )}
        {isEditMode && (
          <div className="px-2 py-0.5 rounded-md border border-[var(--ui-warning)] bg-[var(--ui-warning-soft)] text-[var(--ui-warning)] text-xs font-semibold">
            {t('topBar.edit')}
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5" style={{ marginLeft: "auto" }}>
        {isMobile && analysisShortcuts && (
          <button
            type="button"
            className={[
              'min-h-11 px-2 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors',
              isAnalysisMode
                ? 'border border-transparent text-[var(--ui-accent)] shadow-[inset_0_-2px_0_var(--ui-accent)]'
                : 'border border-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
            ].join(' ')}
            title={withShortcut(t('topBar.toggleAnalysis'), 'toggle-analysis')}
            /* The accent colour and underline say whether analysis is on; without
               aria-pressed this reads as a plain "Analyze" button either way, and
               it is the only analysis switch on a phone. The dot beside it is
               engine status, a different signal. */
            aria-pressed={isAnalysisMode}
            onClick={toggleAnalysisMode}
          >
            <span className={['inline-block h-2 w-2 rounded-full', engineDot].join(' ')} />
            {t('dashboard.analyze')}
          </button>
        )}
      </div>

      {/* Right controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isMobile && (
          <>
            <button
              type="button"
              className={mobileHeaderToggleClass}
              onClick={() => updateSettings({ soundEnabled: !settings.soundEnabled })}
              aria-label={t(settings.soundEnabled ? 'topBar.soundOnLabel' : 'topBar.soundOffLabel', { shortcut: shortcutLabels['toggle-sound'] })}
              aria-pressed={settings.soundEnabled}
              title={withShortcut(settings.soundEnabled ? t('topBar.soundOn') : t('topBar.soundOff'), 'toggle-sound')}
              data-mobile-sound-toggle="true"
            >
              {settings.soundEnabled ? <FaVolumeUp aria-hidden="true" /> : <FaVolumeMute aria-hidden="true" />}
            </button>
            {headerPowerTools && <button
              type="button"
              className={mobileHeaderToggleClass}
              onClick={cycleBoardTheme}
              aria-label={boardThemeCycleLabel}
              title={boardThemeCycleLabel}
              data-mobile-board-theme-cycle="true"
              data-current-board-theme={activeBoardThemeOption.value}
              data-next-board-theme={nextBoardThemeOption.value}
            >
              <FaPalette aria-hidden="true" />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1 right-0.5 h-3 w-4 overflow-hidden rounded-[2px] border shadow-sm"
                style={{
                  backgroundColor: activeBoardTheme.board.backgroundColor,
                  borderColor: activeBoardTheme.board.foregroundColor ?? 'var(--ui-border-strong)',
                }}
              >
                <span
                  className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 opacity-70"
                  style={{ backgroundColor: activeBoardTheme.board.foregroundColor ?? 'var(--ui-border-strong)' }}
                />
                <span
                  className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 opacity-70"
                  style={{ backgroundColor: activeBoardTheme.board.foregroundColor ?? 'var(--ui-border-strong)' }}
                />
              </span>
            </button>}
          </>
        )}
        <div className="hidden 2xl:flex items-center gap-1.5">
          <IconButton title={withShortcut(t('dashboard.commandPalette'), 'command-palette')} onClick={onCommandPalette} className={topIconClass}>
            <FaSearch />
          </IconButton>
          <IconButton title={withShortcut(t('home.action.settings'), 'settings-modal')} onClick={onSettings} className={topIconClass}>
            <FaCog />
          </IconButton>
          <IconButton title={withShortcut(t('dashboard.help.shortcuts'), 'keyboard-help')} onClick={onKeyboardHelp} className={topIconClass}>
            <FaKeyboard />
          </IconButton>
        </div>
        <div
          className="relative"
          data-menu-popover
          data-mobile-tools-focus-origin={isMobile ? mobileToolsInputMode : undefined}
        >
          {isMobile ? (
            <IconButton
              title={t('topBar.tools')}
              buttonRef={viewMenuButtonRef}
              onPointerDown={() => updateMobileToolsInputMode('pointer')}
              onClick={(event) => {
                updateMobileToolsInputMode(event.detail === 0 ? 'keyboard' : 'pointer');
                setViewMenuOpen(!viewMenuOpen);
              }}
              ariaControls={viewPopoverId}
              ariaExpanded={viewMenuOpen}
              ariaHasPopup="dialog"
              suppressFocusTooltip={mobileToolsInputMode === 'pointer'}
              className={[
                topIconClass,
                'rounded-md bg-transparent border border-transparent',
                mobileToolsInputMode === 'pointer' ? 'mobile-tools-pointer-focus' : '',
              ].join(' ')}
            >
              <FaTools size={16} aria-hidden="true" />
            </IconButton>
          ) : (
            <button
              ref={viewMenuButtonRef}
              type="button"
              className="px-2 py-1 rounded-lg sm:px-2.5 sm:py-1.5 bg-[var(--ui-surface)] border border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] flex items-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap"
              onClick={() => {
                setViewMenuOpen(!viewMenuOpen);
              }}
              title={t('dashboard.view.label')}
              aria-haspopup="dialog"
              aria-expanded={viewMenuOpen}
              aria-controls={viewPopoverId}
            >
              <FaSlidersH size={14} /> {t('dashboard.view')} <FaChevronDown size={10} className="opacity-80" />
            </button>
          )}
          {viewMenuOpen && (
            isMobile ? (
              <div
                id={viewPopoverId}
                className="fixed inset-0 z-50"
                role="dialog"
                aria-modal="true"
                aria-labelledby={mobileToolsTitleId}
                data-mobile-tools-dialog="true"
                data-mobile-tools-focus-origin={mobileToolsInputMode}
              >
                <div
                  className="absolute inset-0 bg-black/70"
                  onClick={() => closeViewMenuWithFocus(true, 'pointer')}
                  aria-hidden="true"
                  data-mobile-tools-backdrop="true"
                />
                <div
                  ref={mobileToolsPanelRef}
                  className="absolute inset-0 ui-panel overflow-y-auto overscroll-contain mobile-safe-inset mobile-safe-area-bottom"
                  data-mobile-tools-panel="true"
                >
                  <div
                    className="sticky top-0 z-10 ui-bar ui-bar-height ui-bar-pad border-b flex items-center justify-between bg-[var(--ui-bar)]/95 backdrop-blur-md"
                    data-mobile-tools-header="true"
                  >
                    <div id={mobileToolsTitleId} className="text-sm font-semibold">{t('topBar.tools')}</div>
                    <button
                      ref={mobileToolsCloseRef}
                      type="button"
                      className={[
                        'ui-control flex items-center justify-center rounded-lg hover:bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                        mobileToolsInputMode === 'pointer' ? 'mobile-tools-pointer-focus' : '',
                      ].join(' ')}
                      onClick={(event) => closeViewMenuWithFocus(
                        true,
                        event.detail === 0 ? 'keyboard' : 'pointer',
                      )}
                      aria-label={t('tools.close')}
                      title={t('tools.close')}
                    >
                      <FaTimes />
                    </button>
                  </div>
                  <div className="pb-6">
                    {mobileToolsMenu}
                  </div>
                </div>
              </div>
            ) : (
              <div
                id={viewPopoverId}
                className="absolute right-0 top-full mt-2 w-[512px] ui-panel border rounded-lg shadow-xl overflow-hidden z-50"
                role="dialog"
                aria-modal="false"
                aria-labelledby={viewPopoverTitleId}
                data-top-view-menu="true"
              >
                <div id={viewPopoverTitleId} className="sr-only">{t('dashboard.view.label')}</div>
                {desktopViewMenu}
              </div>
            )
          )}
        </div>

      </div>
    </div>
  );
};
