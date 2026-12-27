import { buttonOwner } from '../utils/button';
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { setNotificationHeld, useGameStore } from '../store/gameStore';
import { requestGuidedReview } from '../store/reviewNetworkStore';
import { GoBoard } from './GoBoard';
import { LiveAnalysisCommandBar } from './AnalysisCommandBar';
import { CandidatePvTiles } from './CandidatePvTiles';
import { EditToolbar } from './EditToolbar';
import { ManualScorePanel } from './ManualScorePanel';
import type { GameInfoValues, AiConfigValues, TimerConfigValues } from './NewGameModal';
import { downloadSgfFromTree, formatSgfDate, generateSgfFromTree, getImportedSgfNameFromProperties, parseSgf, type KaTrainSgfExportOptions } from '../utils/sgf';
import { copyBoardImage, downloadBoardImage } from '../utils/boardImageExport';
import { buildShareUrl, decodeSgfFromFragment, hasSgfFragment, MAX_SHARE_FRAGMENT_LENGTH, MAX_SHARE_URL_LENGTH } from '../utils/shareLink';
import { readLibraryPosition, writeLibraryPosition } from '../utils/libraryPositions';
import { getPlayerUndoSteps } from '../utils/playerUndo';
import { getNodePath, resolveNodePath } from '../utils/pinnedVariations';
import { pickSharedImportText, readSharedFromQuery } from '../utils/pwaOpen';
import { AUTO_SAVE_MAX_LABEL, clearAutoSavedGame, findRecoverableAutoSave, readAutoSavedGame, writeAutoSavedGame } from '../utils/autoSave';
import type { AutoSaveStatus } from '../utils/saveStatusDisplay';
import {
  LIBRARY_CURRENT_FOLDER_STORAGE_KEY,
  createLibraryItem,
  getLibraryFolderOptions,
  getLibrarySaveTargetFolderId,
  getUniqueLibraryItemName,
  importSgfCollectionToLibrary,
  loadLibrary,
  updateStoredLibrary,
  nextLibraryGameSaveRequestId,
  suggestLibraryItemNameFromSgf,
  updateLibraryFileSgf,
  type LibraryFile,
  nextUntitledGameName,
  selectRecentLibraryFiles,
  subscribeToLibraryChanges,
  type RecentLibraryFiles,
} from '../utils/library';
import { noteBoardReplaced, pickRecentGameToRestore, recentGameFromLibraryFile, type RecentGame } from '../utils/recentGames';
import { useRecentGameRecorder, useRecentGames } from '../hooks/useRecentGames';
import { loadSgfOrOgs } from '../utils/ogs';
import type { BoardSize, CandidateMove, EditTool, Player } from '../types';
import { DEFAULT_BOARD_SIZE } from '../types';
import { parseGtpMove } from '../lib/gtp';
import { readRecordedResult } from '../utils/manualScore';
import { computeManualScoreEstimate, estimateDeadStonesByPlayout, estimateDeadStonesFromOwnership, NO_MANUAL_SCORE_ESTIMATE, toggleDeadStoneChain } from '../utils/scoring';
import { areEngineHintsHidden } from '../utils/readFirst';
import { currentGuidedReviewMoment, isGuidedReviewAnswered } from '../utils/guidedReview';
import { getKaTrainEvalColors } from '../utils/katrainTheme';
import { getEngineModelLabel } from '../utils/engineLabel';
import { getEngineActivityPresentation, getEngineStatusSummary } from '../utils/engineStatusSummary';
import { normalizeBoardSize, unsupportedSgfBoardSize } from '../utils/boardSize';
import {
  createIdleScheduler,
  shouldWarmChunks,
  warmChunksWhenIdle,
} from '../utils/idleChunkWarming';
import { WARMED_DIALOG_CHUNKS } from './layout/dialogChunks';
import { DialogHost, type DialogHostActions } from './layout/DialogHost';
import { closeDialog, dialogSetter, getDialogProps, openDialog, useAnyDialogOpen, useDialogOpen, useDialogStore } from '../store/dialogStore';
import {
  PHOTO_BOARD_IMAGE_ACCEPT,
  getPhotoBoardClipboardImageFile,
  isPhotoBoardImageFile,
  isUnsupportedPhotoBoardImageFile,
} from '../utils/photoBoard';
import { countRootHandicapStones } from '../utils/handicapAi';
import { shouldIgnoreGlobalPasteTarget, shouldIgnoreShortcutForKey } from '../utils/keyboardTarget';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { getMoveInsight } from '../utils/moveInsight';
import {
  createUploadedModelUrl,
  isModelImport,
  MODEL_UPLOAD_ACCEPT,
  restorePersistedUploadedModelUrl,
  savePersistedUploadedModel,
  validateModelUploadFile,
} from '../utils/modelUpload';
import { cancelAnimationFrameSafe, createFrameThrottle, getAnimationNow, requestAnimationFrameSafe, type AnimationFrameHandle } from '../utils/animationFrame';
import { getAppLocaleHtmlLang } from '../utils/locales';
import { currentTranslator, useT } from '../i18n/useT';
import { loadLocaleCatalog, type Translator } from '../i18n/translate';
import {
  FIRST_GAME_SETUP,
  describeFirstRunSettings,
  firstRunAnswerToRecord,
  getFirstRunOption,
  readFirstRunAnswer,
  readFirstRunDecision,
  writeFirstRunAnswer,
  type FirstRunChoice,
} from '../utils/firstRun';
import { defaultNewGameOpponent, defaultNewGameTimer } from '../utils/newGameDefaults';
import { markPwaInstallEngaged } from '../utils/pwa';
import { getLayoutSurfaces } from '../utils/layoutPreset';
import { BOT_PERSONAS, botPersonaAiPatch } from '../data/botPersonas';

// Layout components
import { MenuDrawer } from './layout/MenuDrawer';
import { TopControlBar } from './layout/TopControlBar';
import { BottomControlBar } from './layout/BottomControlBar';
import { RightPanel } from './layout/RightPanel';
import { MobileMatchStrip } from './layout/MobileMatchStrip';
import { MobileTabBar } from './layout/MobileTabBar';
import { MOBILE_TAB_PANEL_IDS, mobileTabId, type MobileTab } from './layout/mobileTabs';
import { NotificationToast } from './layout/NotificationToast';
import { MobileHome } from './MobileHome';
import { buildCommandPaletteCommands } from './layout/commandPaletteCommands';
import { getDirectGameImportText, type PasteSgfSubmitResult } from '../utils/pasteSgfInput';
import {
  type UiMode,
  type UiState,
  type AnalysisControlsState,
  GHOST_ALPHA,
  loadUiState,
  saveUiState,
} from './layout/types';
import { formatBoardAnnouncement, rgba } from './layout/ui-utils';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useStableCallback } from '../hooks/useStableCallback';
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { useGamepadNavigation } from '../hooks/useGamepadNavigation';
import { useTournamentWatcher } from '../hooks/useTournamentWatcher';
import { useTournamentStore } from '../store/tournamentStore';
import { type LadderState } from '../utils/tournament';
import { currentGauntletOpponentKyu, type GauntletState } from '../utils/gauntlet';
import type { UnsavedChangesChoice } from './UnsavedChangesModal';
import {
  selectCandidateMoves,
  selectEndResult,
  selectHasAnyAnalysis,
  selectHasEvaluation,
  selectHasMoveTimes,
  selectHasScoringOwnership,
  selectNoteCount,
  selectScoringOwnership,
  useBranchInfo,
  useLinePosition,
  useLiveEvaluation,
  useMistakeNavigation,
} from '../store/derivedSelectors';
import { getResignResult } from '../utils/resign';
import { DESKTOP_LAYOUT_MEDIA, isDesktopLayoutSize, isDesktopLayoutViewport, isMobileLayoutViewport, shouldCompactMobileAnalysis, shouldShowMobileMatchStrip } from '../utils/responsiveLayout';
import { readLocalStorage, writeLocalStorage } from '../utils/storage';
import { getMediaQueryList, subscribeMediaQueryList } from '../utils/mediaQuery';
import { PREFERS_DARK_MEDIA_QUERY, getResolvedUiTheme } from '../utils/uiThemes';
import { syncThemeColorMeta } from '../utils/themeColor';
import { buildDocumentTitle, gameSubject } from '../utils/documentTitle';
import { copyTextToClipboard, readClipboardText } from '../utils/clipboard';
import { formatBoardTextDiagram } from '../utils/boardTextDiagram';
import { FIRST_RUN_LIBRARY_MIN_WIDTH, getInitialLibraryOpen, LIBRARY_OPEN_STORAGE_KEY } from '../utils/layoutPreferences';
import { saveSettingsActiveTab } from '../utils/settingsTabs';
import { eventMatchesShortcut } from '../utils/shortcuts';
import { dispatchMoveTreeCommand, type MoveTreeCommand } from '../utils/moveTreeCommands';
import { getDroppedSgfOrOgsText, getFirstDraggedFile, hasDraggedFiles, hasPotentialGameImportDrag } from '../utils/dragImport';
import { withFailureReason } from '../utils/importSummary';
import { OPEN_GAME_NOTIFICATION } from '../utils/notificationQueue';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { countInsertedMoves, describeInsertProgress } from '../utils/insertMode';
import { resetSoundFailureReport, setSoundInitErrorHandler, warmAudioContext } from '../utils/sound';
import { MAX_SGF_IMPORT_LABEL, getSgfImportSizeError } from '../utils/sgfImportLimits';
import { GAME_RECORD_ACCEPT, GAME_RECORD_EXTENSION, isGameRecordFile, readGameRecordFile } from '../utils/gameRecordImport';
import { countSgfGames } from '../utils/sgfScan';
import { getPvAnimationProgress } from '../utils/pvAnimation';
import { resolveCandidatePreview } from '../utils/candidatePreview';
import { commitPendingGameDrafts, GAME_DRAFT_COMMITTED_EVENT } from '../utils/gameDrafts';
import { usePracticeDue } from '../hooks/usePracticeDue';
import { StudyDialogsHost } from './StudyDialogsHost';
import { useStudyDialogs } from '../store/studyDialogsStore';

// Setter-shaped handles on the dialog stack (store/dialogStore), for the props
// and hooks that take a `setOpen(boolean)`: the top bar, the keyboard
// shortcuts, the command list. Each is the same function on every call.
const setIsSettingsOpen = dialogSetter('settings');
const setIsGameAnalysisOpen = dialogSetter('gameAnalysis');
const setIsTsumegoFrameOpen = dialogSetter('tsumegoFrame');
const setIsGameReportOpen = dialogSetter('gameReport');
const setIsCommandPaletteOpen = dialogSetter('commandPalette');
const setIsKeyboardHelpOpen = dialogSetter('keyboardHelp');
const setIsScoreQuizOpen = dialogSetter('scoreQuiz');
const setIsTournamentOpen = dialogSetter('tournament');
const setIsProGamesOpen = dialogSetter('proGames');
const setIsLessonsOpen = dialogSetter('lessons');
const setIsGuessMoveOpen = dialogSetter('guessMove');
const setIsPracticeOpen = dialogSetter('practice');
const setIsProblemOpen = dialogSetter('problem');
const setIsKifuPrintOpen = dialogSetter('kifuPrint');
const setIsNewGameOpen = dialogSetter('newGame');
const setIsUnsavedChangesOpen = dialogSetter('unsavedChanges');
const setIsClearAnalysisCacheConfirmOpen = dialogSetter('clearAnalysisCache');
const setIsAboutOpen = dialogSetter('about');
/** The command list's handle on the level chooser: 'reopened' opens it, null closes it. */
const setFirstRunChooser: React.Dispatch<React.SetStateAction<'first-run' | 'reopened' | null>> = (value) => {
  const next = typeof value === 'function' ? value(getDialogProps('firstRun')?.reason ?? null) : value;
  if (next) openDialog('firstRun', { reason: next });
  else closeDialog('firstRun');
};

const LibraryPanel = lazy(() => import('./LibraryPanel').then((module) => ({ default: module.LibraryPanel })));
const DesktopDashboard = lazy(() => import('./dashboard/DesktopDashboard').then((module) => ({ default: module.DesktopDashboard })));

const LibraryPanelLoading: React.FC<{ isMobile?: boolean }> = ({ isMobile = false }) => {
  const t = useT();
  return (
    <div
      {...(isMobile
        ? { role: 'tabpanel', id: MOBILE_TAB_PANEL_IDS.library, 'aria-labelledby': mobileTabId('library') }
        : { 'aria-label': t('library.regionLabel') })}
      className={[
        'library-panel ui-panel border-r flex flex-col overflow-hidden relative',
        isMobile ? 'fixed inset-0 z-40 mobile-safe-bottom mobile-safe-inset' : 'h-full w-full',
      ].join(' ')}
    >
      <div className="ui-bar ui-bar-height ui-bar-pad border-b border-[var(--ui-border)] flex items-center">
        <div className="text-sm font-semibold text-[var(--ui-text)]">{t('library.title')}</div>
      </div>
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--ui-text-muted)]" role="status">
        {t('toast.loadingLibrary')}
      </div>
    </div>
  );
};

const MOBILE_HOME_DISMISSED_KEY = 'web-katrain:mobile_home_dismissed:v1';
const mainFileInputAccept = [GAME_RECORD_ACCEPT, PHOTO_BOARD_IMAGE_ACCEPT, MODEL_UPLOAD_ACCEPT].join(',');
const LAYOUT_SHORTCUT_IDS = [
  'toggle-library',
  'toggle-sidebar',
  'toggle-scoring',
  'toggle-edit-mode',
  'toggle-top-bar',
  'toggle-bottom-bar',
  'toggle-focus-mode',
] as const;
type LoadedExternalFile = { name: string; kind: 'file' | 'ogs' | 'pasted' };


/**
 * The screen-reader line for the position. It reads the evaluation, which live
 * analysis refines twice a second, so it subscribes on its own rather than
 * re-rendering the whole shell; the announcement is rounded coarser than the
 * display, so most refinements leave the text (and the live region) alone.
 */
const BoardAnnouncer = React.memo(function BoardAnnouncer({ boardSize }: { boardSize: number }) {
  const move = useGameStore((state) => state.currentNode.move);
  const { moveNumber, totalMoves } = useLinePosition();
  const { winRate, scoreLead } = useLiveEvaluation();
  const t = useT();
  const announcement = formatBoardAnnouncement({
    move,
    moveNumber,
    totalMoves,
    boardSize,
    winRate,
    scoreLead,
    locale: t.locale,
  });
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-board-announcer="true">
      {announcement}
    </div>
  );
});

/** How often, at most, a streaming tree change re-checks for unsaved changes. */
const DIRTY_CHECK_INTERVAL_MS = 1500;

/**
 * A collection -- several games in one file -- opens at its first game, and
 * nothing on screen reached the rest. They now go to the Library, in a folder
 * named after the file. Returns the sentence for the open's message, or ''
 * for a file holding one game.
 */
const importCollectionNotice = async (text: string, folderName: string, t: Translator): Promise<string> => {
  const games = countSgfGames(text);
  if (games < 2) return '';
  try {
    const added = await importSgfCollectionToLibrary(text, folderName);
    if (added) return t('toast.collection.inFolder', { count: games, folder: added.folderName });
  } catch {
    // Said below.
  }
  return t('toast.collection.notKept', { count: games });
};

/**
 * The warning `loadGame` left about the game just opened, taken so the open's
 * own message carries it. Left to the effect that says it alone, it could be
 * shown while the open awaited the Library and then replaced, unread, by the
 * open's message under the same operation.
 */
const takeSgfLoadWarning = (): string => {
  const { sgfLoadWarning } = useGameStore.getState();
  if (!sgfLoadWarning) return '';
  useGameStore.setState({ sgfLoadWarning: null });
  return sgfLoadWarning;
};

export const Layout: React.FC = () => {
  const {
    startNewGame,
    passTurn,
    resign,
    recordCountedResult,
    playMove,
    makeAiMove,
    isAiPlaying,
    aiColor,
    navigateBack,
    navigateForward,
    navigateToMove,
    pinnedVariations,
    pinCurrentVariation,
    recallVariation,
    unpinVariation,
    clearPinnedVariations,
    navigateStart,
    navigateEnd,
    switchBranch,
    switchToBranchIndex,
    undoToBranchPoint,
    undoToMainBranch,
    makeCurrentNodeMainBranch,
    findMistake,
    mistakeDrill,
    punishQuizArmedNodeId,
    readFirst,
    guidedReview,
    startMistakeDrill,
    stopMistakeDrill,
    loadGame,
    applySetupStones,
    analyzeExtra,
    analyzeTenuki,
    resetCurrentAnalysis,
    clearAnalysisCache,
    analysisCacheSize,
    toggleAnalysisMode,
    isAnalysisMode,
    isContinuousAnalysis,
    toggleContinuousAnalysis,
    toggleTeachMode,
    isTeachMode,
    regionOfInterest,
    isSelectingRegionOfInterest,
    startSelectRegionOfInterest,
    cancelSelectRegionOfInterest,
    setRegionOfInterest,
    isInsertMode,
    insertAnchorNodeId,
    isEditMode,
    toggleInsertMode,
    toggleEditMode,
    setEditTool,
    isSelfplayToEnd,
    selfplayToEnd,
    notification,
    clearNotification,
    board,
    currentNode,
    runAnalysis,
    settings,
    updateSettings,
    setRootProperty,
    rootNode,
    currentPlayer,
    capturedBlack,
    capturedWhite,
    komi,
    engineStatus,
    engineError,
    engineBackend,
    engineBackendNote,
    engineModelName,
    isAiThinking,
    isGameAnalysisRunning,
    gameAnalysisType,
    gameAnalysisDone,
    gameAnalysisTotal,
    startQuickGameAnalysis,
    generateSetupPosition,
    startFastGameAnalysis,
    stopGameAnalysis,
    rotateBoard,
  } = useGameStore(
    (state) => ({
      resetGame: state.resetGame,
      startNewGame: state.startNewGame,
      passTurn: state.passTurn,
      resign: state.resign,
      recordCountedResult: state.recordCountedResult,
      playMove: state.playMove,
      makeAiMove: state.makeAiMove,
      isAiPlaying: state.isAiPlaying,
      aiColor: state.aiColor,
      navigateBack: state.navigateBack,
      navigateForward: state.navigateForward,
      navigateToMove: state.navigateToMove,
      pinnedVariations: state.pinnedVariations,
      pinCurrentVariation: state.pinCurrentVariation,
      recallVariation: state.recallVariation,
      unpinVariation: state.unpinVariation,
      clearPinnedVariations: state.clearPinnedVariations,
      navigateStart: state.navigateStart,
      navigateEnd: state.navigateEnd,
      switchBranch: state.switchBranch,
      switchToBranchIndex: state.switchToBranchIndex,
      undoToBranchPoint: state.undoToBranchPoint,
      undoToMainBranch: state.undoToMainBranch,
      makeCurrentNodeMainBranch: state.makeCurrentNodeMainBranch,
      findMistake: state.findMistake,
      mistakeDrill: state.mistakeDrill,
      punishQuizArmedNodeId: state.punishQuizArmedNodeId,
      readFirst: state.readFirst,
      guidedReview: state.guidedReview,
      startMistakeDrill: state.startMistakeDrill,
      stopMistakeDrill: state.stopMistakeDrill,
      loadGame: state.loadGame,
      applySetupStones: state.applySetupStones,
      analyzeExtra: state.analyzeExtra,
      analyzeTenuki: state.analyzeTenuki,
      resetCurrentAnalysis: state.resetCurrentAnalysis,
      clearAnalysisCache: state.clearAnalysisCache,
      analysisCacheSize: state.analysisCacheSize,
      toggleAnalysisMode: state.toggleAnalysisMode,
      isAnalysisMode: state.isAnalysisMode,
      isContinuousAnalysis: state.isContinuousAnalysis,
      toggleContinuousAnalysis: state.toggleContinuousAnalysis,
      toggleTeachMode: state.toggleTeachMode,
      isTeachMode: state.isTeachMode,
      regionOfInterest: state.regionOfInterest,
      isSelectingRegionOfInterest: state.isSelectingRegionOfInterest,
      startSelectRegionOfInterest: state.startSelectRegionOfInterest,
      cancelSelectRegionOfInterest: state.cancelSelectRegionOfInterest,
      setRegionOfInterest: state.setRegionOfInterest,
      isInsertMode: state.isInsertMode,
      insertAnchorNodeId: state.insertAnchorNodeId,
      isEditMode: state.isEditMode,
      toggleInsertMode: state.toggleInsertMode,
      toggleEditMode: state.toggleEditMode,
      setEditTool: state.setEditTool,
      isSelfplayToEnd: state.isSelfplayToEnd,
      selfplayToEnd: state.selfplayToEnd,
      notification: state.notification,
      clearNotification: state.clearNotification,
      board: state.board,
      currentNode: state.currentNode,
      runAnalysis: state.runAnalysis,
      settings: state.settings,
      updateSettings: state.updateSettings,
      setRootProperty: state.setRootProperty,
      rootNode: state.rootNode,
      currentPlayer: state.currentPlayer,
      capturedBlack: state.capturedBlack,
      capturedWhite: state.capturedWhite,
      komi: state.komi,
      engineStatus: state.engineStatus,
      engineError: state.engineError,
      engineBackend: state.engineBackend,
      engineBackendNote: state.engineBackendNote,
      engineModelName: state.engineModelName,
      isAiThinking: state.isAiThinking,
      isGameAnalysisRunning: state.isGameAnalysisRunning,
      gameAnalysisType: state.gameAnalysisType,
      gameAnalysisDone: state.gameAnalysisDone,
      gameAnalysisTotal: state.gameAnalysisTotal,
      startQuickGameAnalysis: state.startQuickGameAnalysis,
      generateSetupPosition: state.generateSetupPosition,
      startFastGameAnalysis: state.startFastGameAnalysis,
      stopGameAnalysis: state.stopGameAnalysis,
      rotateBoard: state.rotateBoard,
    }),
    shallow
  );

  const boardSize = normalizeBoardSize(board.length, DEFAULT_BOARD_SIZE);
  // Surfaces that would name the engine's move have to withhold it while a
  // drill is asking about the position they are describing, or while
  // read-first is waiting for the student's own move.
  const drillHidesAnswer = areEngineHintsHidden({ mistakeDrill, punishQuizArmedNodeId, readFirst }, currentNode.id);
  // Shared with the handicap AI strategy, which reads the same number to decide
  // how much search advantage to hand Black. Two copies of this had already
  // drifted: this one consulted HA first, the engine's did not.
  // Root metadata can change without replacing the node. This reads only HA
  // and setup-array lengths, so caching it would risk a stale handicap count.
  const handicap = countRootHandicapStones(rootNode);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const boardShellRef = useRef<HTMLDivElement>(null);
  const analysisCommandBarRef = useRef<HTMLDivElement>(null);
  // Each visit is distinct: returning to a node must not revive an old hover.
  const [previewContext, setPreviewContext] = useState({ nodeId: currentNode.id });
  if (previewContext.nodeId !== currentNode.id) setPreviewContext({ nodeId: currentNode.id });
  const previewContextRef = useRef(previewContext);
  React.useLayoutEffect(() => { previewContextRef.current = previewContext; }, [previewContext]);
  const [hoveredSelection, setHoveredSelection] = useState<(Pick<CandidateMove, 'x' | 'y'> & { context: typeof previewContext }) | null>(null);
  const setHoveredMove = useCallback((move: CandidateMove | null) => {
    setHoveredSelection(previous => {
      if (!move) return previous?.context === previewContext ? null : previous;
      return previous?.context === previewContext && previous.x === move.x && previous.y === move.y ? previous : { context: previewContext, x: move.x, y: move.y };
    });
  }, [previewContext]);
  const [reportHoverSelection, setReportHoverSelection] = useState<{ context: typeof previewContext; move: CandidateMove } | null>(null);
  const reportHoverMove = reportHoverSelection?.context === previewContext ? reportHoverSelection.move : null;
  // Historical-report callbacks stay stable while its review queue navigates.
  const setReportHoverMove = useCallback((move: CandidateMove | null) => {
    setReportHoverSelection(move ? { context: previewContextRef.current, move } : null);
  }, []);
  // Candidate events belong to the position that rendered their control. An
  // event queued before navigation cannot revive a preview in the next one.
  const setCandidateHoverMove = useCallback((move: CandidateMove | null) => {
    setReportHoverSelection(previous => {
      if (!move) return previous?.context === previewContext ? null : previous;
      return previous?.context === previewContext && previous.move === move ? previous : { context: previewContext, move };
    });
  }, [previewContext]);
  const [pvAnim, setPvAnim] = useState<{ key: string; startMs: number; upToMove: number; manual?: boolean } | null>(null);
  // Loads the cards and keeps the "due" badges current.
  const practiceDue = usePracticeDue();
  // Batch review and Progress (store/studyDialogsStore, drawn by StudyDialogsHost).
  const isStudyDialogOpen = useStudyDialogs((state) => state.open !== null);
  const openBatchReview = useCallback(() => useStudyDialogs.getState().openDialog('batch-review'), []);
  const openProgress = useCallback(() => useStudyDialogs.getState().openDialog('progress'), []);
  const openPracticeFromStudy = useCallback(() => setIsPracticeOpen(true), []);
  const [noteFocusRequest, setNoteFocusRequest] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuFocusInputMode, setMenuFocusInputMode] = useState<'pointer' | 'keyboard'>('keyboard');
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const openKeyboardHelp = useCallback((returnFocus?: HTMLElement | null) => {
    openDialog('keyboardHelp', { returnFocus: returnFocus ?? null });
  }, []);
  const openAbout = useCallback((returnFocus?: HTMLElement | null) => {
    openDialog('about', { returnFocus: returnFocus ?? null });
  }, []);
  const [mobileTab, setMobileTab] = useState<MobileTab>('board');
  const [lastRightTab, setLastRightTab] = useState<MobileTab>('tree');
  const [uiState, setUiState] = useState<UiState>(() => loadUiState());
  const [libraryOpen, setLibraryOpen] = useState(getInitialLibraryOpen);
  const [showSidebar, setShowSidebar] = useState(() => {
    return readLocalStorage('web-katrain:sidebar_open:v1') !== 'false';
  });
  const [topBarOpen, setTopBarOpen] = useState(() => {
    return readLocalStorage('web-katrain:top_bar_open:v1') !== 'false';
  });
  const [bottomBarOpen, setBottomBarOpen] = useState(() => {
    return readLocalStorage('web-katrain:bottom_bar_open:v1') !== 'false';
  });
  const layoutShortcutLabels = useShortcutLabels(LAYOUT_SHORTCUT_IDS);
  const [mobileHomeOpen, setMobileHomeOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    // Embedded studies should open on the board, with the menu still available.
    if (window.self !== window.top) return false;
    return isMobileLayoutViewport() && readLocalStorage(MOBILE_HOME_DISMISSED_KEY) !== 'true';
  });
  // Decided once, on the first render, before anything has had a chance to
  // save settings: a first visit that has already changed one would otherwise
  // read as a returning player's.
  const [firstRunDecision] = useState(() => {
    if (typeof window === 'undefined') return 'deferred' as const;
    return readFirstRunDecision({
      openedWithContent: hasSgfFragment(window.location.hash) || readSharedFromQuery(window.location.search) !== null,
      embedded: window.self !== window.top,
    });
  });
  // The first visit asks; asking again from Settings or the palette opens the
  // same chooser with reason 'reopened'.
  useLayoutEffect(() => {
    if (firstRunDecision === 'show') openDialog('firstRun', { reason: 'first-run' });
  }, [firstRunDecision]);
  useEffect(() => {
    // Recorded for the next load: by then this one will have saved settings,
    // and without a note a newcomer who left unanswered would look like a
    // player from before the question existed.
    const record = firstRunAnswerToRecord(firstRunDecision, readFirstRunAnswer());
    if (record) writeFirstRunAnswer(record);
  }, [firstRunDecision]);
  // New Game normally opens on the board in front of the reader. The first-run
  // answer "I know the rules" opens it on a small board against a gentle bot
  // instead, and only that once.

  // Same idea for the audio device: building it cost 89ms inside the click
  // that placed the first stone. Only when sound is actually on.
  useEffect(() => {
    if (typeof window === 'undefined' || !settings.soundEnabled) return;
    return createIdleScheduler(window)(() => warmAudioContext());
  }, [settings.soundEnabled]);

  // Pull the dialogs listed above into memory while nothing else is going on,
  // so the first click on one is not the click that pays for the chunk.
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof window === 'undefined') return;
    let cancelWarming: (() => void) | undefined;
    const refreshWarming = () => {
      cancelWarming?.();
      cancelWarming = undefined;
      if (shouldWarmChunks(navigator as unknown as Parameters<typeof shouldWarmChunks>[0])) {
        cancelWarming = warmChunksWhenIdle(WARMED_DIALOG_CHUNKS, createIdleScheduler(window));
      }
    };
    refreshWarming();
    window.addEventListener('online', refreshWarming);
    window.addEventListener('offline', refreshWarming);
    return () => {
      cancelWarming?.();
      window.removeEventListener('online', refreshWarming);
      window.removeEventListener('offline', refreshWarming);
    };
  }, []);

  // The language actually on screen, not the stored choice: a stored locale
  // with no catalog (or one still downloading) renders English, and <html
  // lang> must say English then, or a screen reader reads the English UI with
  // another language's voice (WCAG 3.1.1).
  const t = useT();
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.locale = t.locale;
    document.documentElement.lang = getAppLocaleHtmlLang(t.locale);
  }, [t.locale]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.uiTheme = getResolvedUiTheme(settings.uiTheme);
    document.documentElement.dataset.uiDensity = settings.uiDensity;
    syncThemeColorMeta();
    if (settings.uiTheme !== 'system') return;
    const mediaQueryList = getMediaQueryList(PREFERS_DARK_MEDIA_QUERY);
    if (!mediaQueryList) return;
    return subscribeMediaQueryList(mediaQueryList, () => {
      document.documentElement.dataset.uiTheme = getResolvedUiTheme('system');
      syncThemeColorMeta();
    });
  }, [settings.uiDensity, settings.uiTheme]);
  const [isDesktop, setIsDesktop] = useState(() => {
    return isDesktopLayoutViewport();
  });
  const isMobile = !isDesktop;
  // What the shell needs to know about the dialog stack: whether anything is
  // open (the gamepad stands down), and the two dialogs it reacts to.
  const anyDialogOpen = useAnyDialogOpen();
  const isGameReportOpen = useDialogOpen('gameReport');
  const autoSaveRecoveryOpen = useDialogOpen('autoSaveRecovery');
  // The dialogs belong to this shell; they close with it.
  useEffect(() => () => useDialogStore.setState({ stack: [] }), []);
  const openGameNotesSearch = useCallback((returnFocus?: HTMLElement | null) => {
    openDialog('gameNotesSearch', {
      returnFocus: returnFocus ?? (isMobile
        ? document.getElementById(mobileTabId(mobileTab))
        : document.querySelector<HTMLElement>('[data-command-palette-trigger]')),
    });
  }, [isMobile, mobileTab]);
  const [leftPanelWidth, setLeftPanelWidth] = useState(() => {
    const raw = readLocalStorage('web-katrain:left_panel_width:v1');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) ? parsed : 300;
  });
  const [rightPanelWidth, setRightPanelWidth] = useState(() => {
    const raw = readLocalStorage('web-katrain:right_panel_width:v1');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) ? parsed : 360;
  });
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [recentLibraryItems, setRecentLibraryItems] = useState<RecentLibraryFiles>({ kind: 'recent', files: [] });
  const [loadedLibraryFileId, setLoadedLibraryFileId] = useState<string | null>(null);
  const [loadedLibraryFileName, setLoadedLibraryFileName] = useState<string | null>(null);
  const [loadedExternalFile, setLoadedExternalFile] = useState<LoadedExternalFile | null>(null);
  const [externalLibraryFileUpdate, setExternalLibraryFileUpdate] = useState<{
    requestId: number;
    id: string;
    sgf: string;
    updatedAt: number;
  } | null>(null);
  const [externalLibraryItemCreate, setExternalLibraryItemCreate] = useState<{
    item: LibraryFile;
    updatedAt: number;
  } | null>(null);
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [scoringMode, setScoringMode] = useState(false);
  const [manualDeadStones, setManualDeadStones] = useState<Set<string>>(() => new Set());
  const [manualScoreMode, setManualScoreMode] = useState<'manual' | 'estimate'>('manual');
  const fileDragCounter = useRef(0);
  const fileDragResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanGameSgfRef = useRef<string | null>(null);
  const unsavedChangesResolveRef = useRef<((choice: UnsavedChangesChoice) => void) | null>(null);
  const autoSaveRecoveryCheckedRef = useRef(false);
  const autoSaveTooLargeToastShownRef = useRef(false);
  /**
   * The recovery copy failing outright -- storage full, or blocked -- is
   * reported by the save-status badge, which only the mobile bottom dock
   * renders. On a desktop window nothing said anything at all, so the safety net
   * could be gone for a whole session without a word. Toast it the way the
   * too-large case already does, once per run of failures.
   */
  const autoSaveFailedToastShownRef = useRef(false);
  const uploadedModelRestorePromiseRef = useRef<ReturnType<typeof restorePersistedUploadedModelUrl> | null>(null);
  const uploadedModelRestoreHandledRef = useRef(false);
  const [autoSaveRecoveryChecked, setAutoSaveRecoveryChecked] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => {
    if (typeof window === 'undefined') return 1200;
    return window.innerWidth;
  });
  const [viewportHeight, setViewportHeight] = useState(() => {
    if (typeof window === 'undefined') return 900;
    return window.innerHeight;
  });

  const mode = uiState.mode;
  // The report can preview an earlier position. Board and candidate-panel
  // hovers instead select a coordinate in the current position's live search.
  // A guided review shows the engine's line for a moment the student has
  // answered through this same explicit preview, stepped by the review card
  // rather than by hover or the wheel.
  //
  // Each of these resolves a coordinate against the live candidates inside a
  // store selector, so Layout re-renders on an analysis update only while one
  // of them is actually showing a line -- not on every update, as it did when
  // it subscribed to the analysis itself.
  const guidedMoment = useMemo(() => {
    const moment = currentGuidedReviewMoment(guidedReview);
    if (!guidedReview || !moment || guidedReview.lineStep === null || moment.pv.length === 0) return null;
    if (moment.parentNodeId !== currentNode.id || !isGuidedReviewAnswered(guidedReview, moment)) return null;
    return moment;
  }, [currentNode.id, guidedReview]);
  const guidedCandidate = useGameStore((state) => (
    guidedMoment
      ? state.currentNode.analysis?.moves.find((move) => move.x === guidedMoment.best.x && move.y === guidedMoment.best.y) ?? null
      : null
  ));
  const guidedLine = useMemo(() => {
    if (!guidedMoment || !guidedCandidate || guidedReview?.lineStep == null) return null;
    return {
      move: { ...guidedCandidate, pv: [...guidedMoment.pv] },
      step: Math.min(guidedReview.lineStep, guidedMoment.pv.length - 1),
    };
  }, [guidedCandidate, guidedMoment, guidedReview?.lineStep]);
  const liveReportHoverMove = useGameStore((state) => (
    isGameReportOpen ? null : resolveCandidatePreview(reportHoverMove, selectCandidateMoves(state))
  ));
  const activeReportHoverMove = guidedLine?.move
    ?? (isGameReportOpen ? reportHoverMove : liveReportHoverMove);
  const boardUiMode = activeReportHoverMove ? 'analyze' : mode;
  const shapeCoachEnabled = uiState.shapeCoachEnabled;
  const modeControls = uiState.analysisControls[mode];
  const modePanels = uiState.panels[mode];
  const lastAppliedModeControlsRef = useRef<UiMode | null>(null);
  const lockAiDetails = mode === 'play' && settings.trainerLockAi;

  const sgfExportOptions = useMemo<KaTrainSgfExportOptions>(() => {
    const saveCommentsPlayer =
      settings.trainerEvalShowAi
        ? { black: true, white: true }
        : {
          black: !(isAiPlaying && aiColor === 'black'),
          white: !(isAiPlaying && aiColor === 'white'),
        };
    return {
      trainer: {
        evalThresholds: settings.trainerEvalThresholds,
        saveFeedback: settings.trainerSaveFeedback,
        saveCommentsPlayer,
        saveAnalysis: settings.trainerSaveAnalysis,
        saveMarks: settings.trainerSaveMarks,
      },
    };
  }, [
    aiColor,
    isAiPlaying,
    settings.trainerEvalShowAi,
    settings.trainerEvalThresholds,
    settings.trainerSaveAnalysis,
    settings.trainerSaveFeedback,
    settings.trainerSaveMarks,
  ]);

  // A string, so the analysis updates that refine a counted result re-render
  // Layout only when what the strip prints changes.
  const endResult = useGameStore(selectEndResult);

  useEffect(() => {
    // Keep the same empty set when there is nothing to clear: a new one on
    // every move re-rendered the whole app a second time per step (80
    // components and a second stone redraw).
    setManualDeadStones((prev) => (prev.size === 0 ? prev : new Set()));
    setManualScoreMode('manual');
  }, [boardSize, currentNode.id]);

  // Estimating the score floods every empty region of the board, and nothing
  // reads the result while scoring is off: the panel renders only its launcher
  // and the board ignores `scoreTerritory`. Computing it on every navigation
  // anyway was the second-largest cost of stepping through a game.
  const manualScoreEstimate = useMemo(
    () =>
      scoringMode
        ? computeManualScoreEstimate({
            board,
            komi,
            capturedBlack,
            capturedWhite,
            deadStones: manualDeadStones,
            rules: settings.gameRules,
            handicapStones: handicap,
            buttonOwner: buttonOwner(settings.gameRules, currentNode.gameState.moveHistory),
          })
        : NO_MANUAL_SCORE_ESTIMATE,
    [board, currentNode, capturedBlack, capturedWhite, handicap, komi, manualDeadStones, scoringMode, settings.gameRules]
  );
  // Whether the engine's ownership can mark dead stones, as a boolean: the map
  // itself changes with every analysis update, and is read when it is used.
  const hasScoringOwnership = useGameStore(selectHasScoringOwnership);
  const canEstimateFromBoardShape = useMemo(
    () => board.some((row) => row.some((stone) => stone !== null)),
    [board]
  );
  const scoreEstimateSource: 'ownership' | 'playout' | null = hasScoringOwnership
    ? 'ownership'
    : canEstimateFromBoardShape
      ? 'playout'
      : null;

  const rootProps = rootNode.properties ?? {};
  const getRootProp = (key: string) => rootProps[key]?.[0] ?? '';
  const defaultGameInfo: GameInfoValues = {
    blackName: getRootProp('PB'),
    whiteName: getRootProp('PW'),
    blackRank: getRootProp('BR'),
    whiteRank: getRootProp('WR'),
    event: getRootProp('EV'),
    date: formatSgfDate(),
    place: getRootProp('PC'),
    gameName: getRootProp('GN'),
  };

  const defaultAiConfig: AiConfigValues = {
    opponent: defaultNewGameOpponent({ isAiPlaying, aiColor }),
    aiStrategy: settings.aiStrategy,
    humanSlProfile: settings.humanSlProfile,
    aiRankKyu: settings.aiRankKyu,
    aiScoreLossStrength: settings.aiScoreLossStrength,
    aiPolicyOpeningMoves: settings.aiPolicyOpeningMoves,
    aiWeightedPickOverride: settings.aiWeightedPickOverride,
    aiWeightedWeakenFac: settings.aiWeightedWeakenFac,
    aiWeightedLowerBound: settings.aiWeightedLowerBound,
    aiPickPickOverride: settings.aiPickPickOverride,
    aiPickPickN: settings.aiPickPickN,
    aiPickPickFrac: settings.aiPickPickFrac,
    aiLocalPickOverride: settings.aiLocalPickOverride,
    aiLocalStddev: settings.aiLocalStddev,
    aiLocalPickN: settings.aiLocalPickN,
    aiLocalPickFrac: settings.aiLocalPickFrac,
    aiLocalEndgame: settings.aiLocalEndgame,
    aiTenukiPickOverride: settings.aiTenukiPickOverride,
    aiTenukiStddev: settings.aiTenukiStddev,
    aiTenukiPickN: settings.aiTenukiPickN,
    aiTenukiPickFrac: settings.aiTenukiPickFrac,
    aiTenukiEndgame: settings.aiTenukiEndgame,
    aiInfluencePickOverride: settings.aiInfluencePickOverride,
    aiInfluencePickN: settings.aiInfluencePickN,
    aiInfluencePickFrac: settings.aiInfluencePickFrac,
    aiInfluenceThreshold: settings.aiInfluenceThreshold,
    aiInfluenceLineWeight: settings.aiInfluenceLineWeight,
    aiInfluenceEndgame: settings.aiInfluenceEndgame,
    aiTerritoryPickOverride: settings.aiTerritoryPickOverride,
    aiTerritoryPickN: settings.aiTerritoryPickN,
    aiTerritoryPickFrac: settings.aiTerritoryPickFrac,
    aiTerritoryThreshold: settings.aiTerritoryThreshold,
    aiTerritoryLineWeight: settings.aiTerritoryLineWeight,
    aiTerritoryEndgame: settings.aiTerritoryEndgame,
    aiJigoTargetScore: settings.aiJigoTargetScore,
    aiOwnershipMaxPointsLost: settings.aiOwnershipMaxPointsLost,
    aiOwnershipSettledWeight: settings.aiOwnershipSettledWeight,
    aiOwnershipOpponentFac: settings.aiOwnershipOpponentFac,
    aiOwnershipMinVisits: settings.aiOwnershipMinVisits,
    aiOwnershipAttachPenalty: settings.aiOwnershipAttachPenalty,
    aiOwnershipTenukiPenalty: settings.aiOwnershipTenukiPenalty,
  };
  // The bot is the named persona's settings over the current ones, exactly as
  // picking it by hand in New Game would leave them.
  const firstGameAiConfig = (preset: typeof FIRST_GAME_SETUP): AiConfigValues => {
    const persona = BOT_PERSONAS.find((candidate) => candidate.id === preset.personaId);
    return {
      ...defaultAiConfig,
      ...(persona ? (botPersonaAiPatch(persona) as Partial<AiConfigValues>) : {}),
      opponent: preset.aiColor,
    };
  };
  const defaultTimerConfig: TimerConfigValues = defaultNewGameTimer(settings);

  // Toast helper. Dismissal is the store's job — it holds errors until they are
  // read and promotes anything queued behind them; the flat 2500ms timer that
  // used to live here cut errors short while their "Copy details" button was
  // still the reason they were shown.
  const toast = useCallback((message: string, type: 'info' | 'error' | 'success' = 'info', copyText?: string, operationId?: string) => {
    useGameStore.setState({ notification: { message, type, ...(copyText ? { copyText } : {}), ...(operationId ? { operationId } : {}) } });
  }, []);
  /** For what an attempt to open a game reports; see OPEN_GAME_NOTIFICATION. */
  const toastOpen = useCallback(
    (message: string, type: 'info' | 'error' | 'success') => toast(message, type, undefined, OPEN_GAME_NOTIFICATION),
    [toast]
  );

  // The dashboard's navigation buttons, refused while inserting as the
  // keyboard, side panel and palette already refuse them. Unguarded, To start
  // mid-insert moved to the root with insert still on, and finishing grafted
  // the rest of the game onto the new moves there.
  const insertGuarded = <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      if (isInsertMode) {
        toast(t('toast.finishInserting'), 'error');
        return;
      }
      action(...args);
    };

  // Board edits fire from a single click and are easy to make by accident, so
  // the toast reporting one offers to take it straight back. Undoing replaces
  // the toast with the store's own "Undid edit." confirmation, which is why
  // this does not also dismiss it.
  const undoEditFromToast = useCallback(() => {
    useGameStore.getState().undoEdit();
  }, []);

  /**
   * An SGF can hold a move this ruleset will not play, and the loader stops the
   * line there -- so a 250-move record can arrive as a seven-move game. Every
   * caller of `loadGame` toasts its own "Loaded..." success straight afterwards,
   * which is why the store records this separately instead of raising a
   * notification: this effect runs after that toast and replaces it, because a
   * load that dropped moves is not a success worth confirming.
   */
  const sgfLoadWarning = useGameStore((state) => state.sgfLoadWarning);
  useEffect(() => {
    if (!sgfLoadWarning) return;
    toastOpen(sgfLoadWarning, 'error');
    useGameStore.setState({ sgfLoadWarning: null });
  }, [sgfLoadWarning, toastOpen]);

  useEffect(() => {
    setSoundInitErrorHandler((error) => {
      updateSettings({ soundEnabled: false });
      const soundDetails = [
        `Sound error: ${error.message}`,
        `Backend: ${error.backend}`,
        `Platform: ${error.platform}`,
      ].join('\n');

      // The audio is warmed up at startup, often before the reader's catalog
      // has arrived: say it once that is in. The details stay English, for a
      // bug report.
      void loadLocaleCatalog(useGameStore.getState().settings.appLocale).then(() =>
        toast(currentTranslator()('toast.soundDisabled'), 'error', soundDetails)
      );
    });

    return () => setSoundInitErrorHandler(null);
  }, [toast, updateSettings]);

  useEffect(() => {
    if (settings.soundEnabled) resetSoundFailureReport();
  }, [settings.soundEnabled]);

  const toggleScoringMode = useCallback(() => {
    if (!scoringMode && (isEditMode || isInsertMode || isSelectingRegionOfInterest)) {
      toast(t('toast.finishEditingBeforeScoring'), 'error');
      return;
    }
    setScoringMode((prev) => !prev);
  }, [isEditMode, isInsertMode, isSelectingRegionOfInterest, scoringMode, t, toast]);

  useEffect(() => {
    const blockingEdit = isEditMode || isInsertMode || isSelectingRegionOfInterest;
    if (!blockingEdit && notification?.message === t('toast.finishEditingBeforeScoring')) {
      clearNotification();
    }
  }, [clearNotification, isEditMode, isInsertMode, isSelectingRegionOfInterest, notification?.message, rootNode.id, t]);

  // On-demand "AI move" button: play one engine move for the side to move, even
  // when not in a game vs AI or when it's the human's turn. It follows the
  // configured AI strategy, which is the point -- it is the bot moving.
  const requestAiMove = useCallback(() => makeAiMove({ force: true }), [makeAiMove]);

  /**
   * "Play best": the move the analysis ranked first, played as a variation.
   *
   * This used to call `requestAiMove`, so review mode carried two adjacent
   * buttons -- "AI move" and "Play best" -- that did exactly the same thing.
   * They are not the same thing. `makeAiMove` follows `settings.aiStrategy`, so
   * for anyone who had configured a weak bot to play against, a button labelled
   * "Play best" played that bot's deliberately weak move. Here it means the
   * engine's own pick, which is also what the swing map needs to compare
   * against.
   */
  const playBestAnalysisMove = useCallback(() => {
    const node = useGameStore.getState().currentNode;
    const best = node.analysis?.moves?.find((move) => move.order === 0);
    if (!best) {
      toast(t('toast.analyzeFirst'), 'info');
      return;
    }
    // The engine ranks passing like any other move, and it is the right move at
    // the end of a game; playing it as a stone at (-1,-1) would not be.
    if (best.x < 0 || best.y < 0) {
      passTurn();
      return;
    }
    playMove(best.x, best.y);
  }, [passTurn, playMove, t, toast]);

  /**
   * Closing the score panel on a finished game writes the result down.
   *
   * Resigning recorded `RE`; counting did not, so the ordinary way to finish a
   * Go game was the one whose result vanished -- the panel said W+7.0 and the
   * exported SGF carried nothing. Records the string the panel showed, not a
   * recomputation of it, so the file agrees with what was on screen.
   *
   * The store ignores this unless the position really is a two-pass end, so
   * closing a mid-game estimate stays a no-op.
   */
  const finishScoring = useCallback(() => {
    // Resigning announces its result; counting -- the ordinary way a game ends
    // -- said nothing at all, so the panel closed and the only sign the result
    // had been kept was a chip appearing in the game strip. Only when it really
    // was recorded: the same panel estimates mid-game, and an estimate is not a
    // result to announce.
    const recorded = recordCountedResult(manualScoreEstimate.result);
    if (recorded) {
      const ladder = useGameStore.getState().adaptHumanBotToResult(manualScoreEstimate.result, isAiPlaying ? aiColor : null);
      toast(
        ladder
          ? t('toast.resultWithNote', { result: manualScoreEstimate.result, note: ladder })
          : t('toast.result', { result: manualScoreEstimate.result }),
        'info'
      );
    }
    setScoringMode(false);
  }, [aiColor, isAiPlaying, manualScoreEstimate.result, recordCountedResult, t, toast]);

  const clearManualDeadStones = useCallback(() => {
    setManualDeadStones(new Set());
    setManualScoreMode('manual');
  }, []);

  const autoEstimateDeadStones = useCallback(() => {
    const manualScoreOwnership = selectScoringOwnership(useGameStore.getState());
    if (!manualScoreOwnership && !canEstimateFromBoardShape) {
      toast(t('toast.scoreFirst'), 'info');
      return;
    }

    const nextDeadStones = manualScoreOwnership
      ? estimateDeadStonesFromOwnership(board, manualScoreOwnership)
      : estimateDeadStonesByPlayout(board, { currentPlayer });
    setManualDeadStones(nextDeadStones);
    setManualScoreMode('estimate');
    const count = nextDeadStones.size;
    toast(
      manualScoreOwnership
        ? count > 0 ? t.plural('toast.deadStones.ownership', count, { count }) : t('toast.deadStones.noneOwnership')
        : count > 0 ? t.plural('toast.deadStones.playouts', count, { count }) : t('toast.deadStones.nonePlayouts'),
      'info'
    );
  }, [board, canEstimateFromBoardShape, currentPlayer, t, toast]);

  const toggleManualDeadStone = useCallback((x: number, y: number) => {
    setManualScoreMode('manual');
    setManualDeadStones((prev) => toggleDeadStoneChain(board, prev, x, y));
  }, [board]);

  useEffect(() => {
    if (!scoringMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingKeyEvent(event) || shouldIgnoreShortcutForKey(event.key, event.target, document.activeElement)) return;
      if (event.key === 'Escape') setScoringMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scoringMode]);

  const toggleFocusMode = useCallback(() => setFocusMode((prev) => !prev), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingKeyEvent(event) || shouldIgnoreShortcutForKey(event.key, event.target, document.activeElement)) return;
      if (eventMatchesShortcut(event, 'toggle-focus-mode')) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (focusMode && event.key === 'Escape') {
        event.preventDefault();
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode, toggleFocusMode]);

  useEffect(() => {
    if (scoringMode && (isEditMode || isInsertMode || isSelectingRegionOfInterest)) {
      setScoringMode(false);
    }
  }, [isEditMode, isInsertMode, isSelectingRegionOfInterest, scoringMode]);

  /**
   * Serializing the tree is not cheap: with analysis saved, a 231-move game is
   * a 700 KB SGF whose per-node ownership/policy blobs are gzipped on the way
   * out, which measured at 45 ms a call. `hasUnsavedChanges` calls this on
   * every Layout render and the auto-save effect calls it twice more per tree
   * change, so stepping through an analysed game spent most of the main thread
   * re-compressing analysis nobody had asked to save.
   *
   * `treeVersion` is the store's canonical "the tree changed" counter -- every
   * mutation path bumps it -- so it is the right cache key, and reading it from
   * the store rather than the closure keeps this callback's identity stable for
   * the effects that depend on it.
   */
  const sgfCacheRef = useRef<{ treeVersion: number; options: KaTrainSgfExportOptions; sgf: string } | null>(null);
  const generateCurrentSgf = useCallback(
    () => {
      const { rootNode: currentRoot, treeVersion: currentTreeVersion } = useGameStore.getState();
      const cached = sgfCacheRef.current;
      if (cached && cached.treeVersion === currentTreeVersion && cached.options === sgfExportOptions) {
        return cached.sgf;
      }
      const sgf = generateSgfFromTree(currentRoot, sgfExportOptions);
      sgfCacheRef.current = { treeVersion: currentTreeVersion, options: sgfExportOptions, sgf };
      return sgf;
    },
    [sgfExportOptions]
  );

  // What "unsaved" compares: the game without anything analysis contributes
  // (see `contentOnly`), so evaluations streaming in leave a game clean.
  const contentSgfCacheRef = useRef<{ treeVersion: number; sgf: string } | null>(null);
  const generateCurrentContentSgf = useCallback(() => {
    const { rootNode: currentRoot, treeVersion: currentTreeVersion } = useGameStore.getState();
    const cached = contentSgfCacheRef.current;
    if (cached && cached.treeVersion === currentTreeVersion) return cached.sgf;
    const sgf = generateSgfFromTree(currentRoot, { contentOnly: true });
    contentSgfCacheRef.current = { treeVersion: currentTreeVersion, sgf };
    return sgf;
  }, []);

  // Whether the game differs from its last saved form. Kept in state rather
  // than read during render: the read serializes the whole tree, and analysis
  // bumps treeVersion twice a second, so every progress update rebuilt the SGF
  // -- 3-4 ms and a 570 KB string of garbage per update on an analysed
  // 231-move game, several times that on a phone. Refreshed at once after an
  // idle spell (a move shows "Unsaved" immediately) and then at most every
  // DIRTY_CHECK_INTERVAL_MS while updates stream, with a trailing check.
  const [currentGameDirty, setCurrentGameDirty] = useState(false);
  const currentGameDirtyRef = useRef(currentGameDirty);
  currentGameDirtyRef.current = currentGameDirty;

  const markCurrentGameClean = useCallback(() => {
    cleanGameSgfRef.current = generateCurrentContentSgf();
    setCurrentGameDirty(false);
  }, [generateCurrentContentSgf]);

  const markCurrentGameCleanAndClearAutoSave = useCallback((sgf?: string) => {
    // Async saves can finish after another edit or game replacement. Only
    // the snapshot that still matches the current game may clear recovery
    // or replace its clean baseline.
    if (sgf !== undefined && sgf !== generateCurrentSgf()) return;
    markCurrentGameClean();
    clearAutoSavedGame();
    setAutoSaveStatus(null);
    // Loads and new games: the next game recorded in Recent is another one.
    if (sgf === undefined) noteBoardReplaced();
    // Only a save names the snapshot it wrote; loads and new games pass none.
    // A saved game is the plainest sign of someone who will be back, which is
    // when the install card is worth showing.
    if (sgf !== undefined) markPwaInstallEngaged();
  }, [generateCurrentSgf, markCurrentGameClean]);

  const setLoadedLibraryFile = useCallback((id: string | null, name?: string | null) => {
    setLoadedLibraryFileId(id);
    setLoadedLibraryFileName(id ? (name?.trim() || t('toast.name.libraryGame')) : null);
    setLoadedExternalFile(null);
  }, [t]);

  const handleLibraryLoadedFileChange = useCallback((id: string | null, name?: string | null) => {
    const wasLinked = loadedLibraryFileId !== null;
    setLoadedLibraryFile(id, name);
    if (id === null && wasLinked) {
      // Backing Library record was deleted or cleared while open: mark unlinked
      // work dirty so the gamestrip no longer reports a green "Saved" badge.
      cleanGameSgfRef.current = '';
      setCurrentGameDirty(true);
    }
  }, [loadedLibraryFileId, setLoadedLibraryFile]);

  const saveLoadedLibraryFile = useCallback(async (sgf: string): Promise<boolean> => {
    if (!loadedLibraryFileId) return false;
    const requestId = nextLibraryGameSaveRequestId();
    try {
      const saved = await updateStoredLibrary((items) => {
        const loadedItem = items.find((item) => item.id === loadedLibraryFileId);
        if (!loadedItem || loadedItem.type !== 'file') return { items, result: null };
        const updatedAt = Date.now();
        return {
          items: updateLibraryFileSgf(items, loadedLibraryFileId, sgf, updatedAt),
          result: { name: loadedItem.name, updatedAt },
        };
      });
      if (!saved) {
        setLoadedLibraryFile(null);
        toast(t('toast.libraryFileMissing'), 'info');
        return false;
      }
      setExternalLibraryFileUpdate({ id: loadedLibraryFileId, sgf, updatedAt: saved.updatedAt, requestId });
      setLibraryVersion((prev) => prev + 1);
      markCurrentGameCleanAndClearAutoSave(sgf);
      toast(t('library.toast.updated', { name: saved.name }), 'success');
      return true;
    } catch (error) {
      toast(withFailureReason(t('toast.libraryFileUpdateFailed'), error), 'error');
      return false;
    }
  }, [loadedLibraryFileId, markCurrentGameCleanAndClearAutoSave, setLoadedLibraryFile, t, toast]);


  useLayoutEffect(() => {
    if (cleanGameSgfRef.current === null) markCurrentGameClean();
  }, [markCurrentGameClean]);

  const hasUnsavedChanges = useCallback(() => {
    if (cleanGameSgfRef.current === null) return false;
    try {
      return generateCurrentContentSgf() !== cleanGameSgfRef.current;
    } catch {
      return false;
    }
  }, [generateCurrentContentSgf]);

  const lastDirtyCheckRef = useRef(0);
  // Driven by a store subscription rather than by rendering on `treeVersion`:
  // Layout no longer re-renders when the tree changes in place, so the tree
  // changing has to be listened for.
  useEffect(() => {
    let timer: number | null = null;
    const check = () => {
      timer = null;
      lastDirtyCheckRef.current = Date.now();
      setCurrentGameDirty(hasUnsavedChanges());
    };
    const schedule = () => {
      // A trailing check is already due; it will read the latest tree.
      if (timer !== null) return;
      // A clean game is checked every time: turning dirty is the change the
      // player waits to see. Only a game already dirty -- one whose analysis
      // is streaming in -- waits its turn.
      const wait = DIRTY_CHECK_INTERVAL_MS - (Date.now() - lastDirtyCheckRef.current);
      if (wait <= 0 || !currentGameDirtyRef.current) {
        check();
        return;
      }
      timer = window.setTimeout(check, wait);
    };
    schedule();
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.treeVersion !== previous.treeVersion) schedule();
    });
    return () => {
      unsubscribe();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  // Holds the latest text/file open handlers (defined later in the component) so
  // the early startup effect can route shared content without a TDZ on those
  // callbacks. Refreshed every render below.
  const pwaOpenHandlersRef = useRef<{
    openText: (text: string) => unknown;
    openFile: (file: File) => unknown;
  } | null>(null);

  const sharedLinkCheckedRef = useRef(false);
  useEffect(() => {
    if (sharedLinkCheckedRef.current) return;
    sharedLinkCheckedRef.current = true;
    if (typeof window === 'undefined') return;

    // This runs once, on the first render, before the reader's catalog has
    // usually arrived, so the `t` of that render is English. Say each message
    // once the catalog is in, in the language the reader chose.
    const whenTranslated = (say: (tr: Translator) => void) => {
      void loadLocaleCatalog(useGameStore.getState().settings.appLocale).then(() => say(currentTranslator()));
    };

    // The shared/opened content is the intended state, so skip the recovery
    // prompt (auto-save itself stays active for subsequent edits). Skipping the
    // question must not drop the answer, though: the snapshot is the only copy
    // of last session's unsaved game, and the load that follows overwrites or
    // clears it. Keep it in the Library first and say where it went.
    const suppressRecoveryPrompt = () => {
      if (autoSaveRecoveryCheckedRef.current) return;
      autoSaveRecoveryCheckedRef.current = true;
      setAutoSaveRecoveryChecked(true);
      const snapshot = readAutoSavedGame();
      if (!snapshot) return;
      void updateStoredLibrary((items) => {
        const name = getUniqueLibraryItemName(currentTranslator()('toast.name.recovered'), items, null);
        const item = createLibraryItem(name, snapshot.sgf, null);
        return { items: [item, ...items], result: item };
      }).then((item) => {
        setExternalLibraryItemCreate({ item, updatedAt: item.updatedAt });
        setLibraryVersion((prev) => prev + 1);
        whenTranslated((tr) => toast(tr('toast.recoveredInLibrary', { name: item.name }), 'info'));
      }).catch((error) => {
        whenTranslated((tr) => toast(withFailureReason(tr('toast.recoverFailed'), error), 'error'));
      });
    };

    // 1) Share link — full SGF compressed into the URL fragment (#sgf=...).
    const sharedSgf = decodeSgfFromFragment(window.location.hash);
    if (sharedSgf) {
      try {
        const parsed = parseSgf(sharedSgf);
        suppressRecoveryPrompt();
        loadGame(parsed);
        setLoadedLibraryFile(null);
        navigateEnd();
        // Opened, not edited: clean, as a shared text or launched file is.
        markCurrentGameCleanAndClearAutoSave();
        whenTranslated((tr) => toast(tr('toast.sharedLoaded'), 'success'));
      } catch (error) {
        whenTranslated((tr) => toast(withFailureReason(tr('toast.sharedFailed'), error), 'error'));
      } finally {
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
          // Ignore environments without the History API.
        }
      }
    } else {
      if (hasSgfFragment(window.location.hash)) {
        // A link that is cut short, damaged or too large used to do nothing
        // and leave itself in the address bar.
        whenTranslated((tr) => toast(tr('toast.shareLinkUnreadable'), 'error'));
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
          // Ignore environments without the History API.
        }
      }
      // 2) Web Share Target (GET) — shared text / URL appended as query params.
      const shared = readSharedFromQuery(window.location.search);
      const sharedText = shared ? pickSharedImportText(shared) : null;
      if (sharedText) {
        suppressRecoveryPrompt();
        void pwaOpenHandlersRef.current?.openText(sharedText);
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.hash);
        } catch {
          // Ignore environments without the History API.
        }
      }
    }

    // 3) File handler — files opened via the OS ("Open with Web KaTrain").
    const launchQueue = (window as Window & {
      launchQueue?: { setConsumer: (consumer: (params: { files?: Array<{ getFile: () => Promise<File> }> }) => void) => void };
    }).launchQueue;
    if (launchQueue && typeof launchQueue.setConsumer === 'function') {
      launchQueue.setConsumer((params) => {
        const handles = params?.files ?? [];
        if (handles.length === 0) return;
        suppressRecoveryPrompt();
        void (async () => {
          for (const handle of handles) {
            try {
              const file = await handle.getFile();
              await pwaOpenHandlersRef.current?.openFile(file);
            } catch (error) {
              whenTranslated((tr) => toastOpen(withFailureReason(tr('toast.openFileFailed'), error), 'error'));
            }
          }
        })();
      });
    }
  }, [loadGame, markCurrentGameCleanAndClearAutoSave, navigateEnd, setLoadedLibraryFile, toast, toastOpen]);

  useEffect(() => {
    if (autoSaveRecoveryCheckedRef.current) return;
    autoSaveRecoveryCheckedRef.current = true;
    // This tab's copy after a reload; in a new tab, one left by a tab that has
    // closed. Telling those apart asks the other tabs, so it is not instant.
    void findRecoverableAutoSave()
      .catch(() => null)
      .then((snapshot) => {
        if (snapshot && snapshot.sgf !== generateCurrentSgf()) {
          openDialog('autoSaveRecovery', { snapshot });
        }
        setAutoSaveRecoveryChecked(true);
      });
  }, [generateCurrentSgf]);

  // Whether there is anything to write is decided when the write is due, not
  // on every tree change: asking serializes the tree, and during analysis the
  // tree changes twice a second. Each change restarts a half-second debounce;
  // the changes are listened for on the store, since Layout does not re-render
  // for a tree edited in place.
  useEffect(() => {
    if (!autoSaveRecoveryChecked || autoSaveRecoveryOpen) return;
    let writtenTreeVersion: number | null = null;
    const writeNow = () => {
      // Page-exit capture listeners may commit a note after this version's
      // debounce already ran. Always consider the store's latest revision.
      const currentTreeVersion = useGameStore.getState().treeVersion;
      if (writtenTreeVersion === currentTreeVersion) return;
      writtenTreeVersion = currentTreeVersion;
      if (!hasUnsavedChanges()) {
        clearAutoSavedGame();
        setAutoSaveStatus(null);
        autoSaveTooLargeToastShownRef.current = false;
        autoSaveFailedToastShownRef.current = false;
        return;
      }
      const savedAt = Date.now();
      const result = writeAutoSavedGame(generateCurrentSgf(), undefined, savedAt);
      if (result === 'saved') {
        autoSaveTooLargeToastShownRef.current = false;
        autoSaveFailedToastShownRef.current = false;
        setAutoSaveStatus({ state: 'saved', savedAt });
      } else if (result === 'too-large') {
        setAutoSaveStatus({ state: 'too-large' });
        if (!autoSaveTooLargeToastShownRef.current) {
          autoSaveTooLargeToastShownRef.current = true;
          toast(t('toast.autoSaveTooLarge', { max: AUTO_SAVE_MAX_LABEL }), 'info');
        }
      } else {
        setAutoSaveStatus({ state: 'failed' });
        if (!autoSaveFailedToastShownRef.current) {
          autoSaveFailedToastShownRef.current = true;
          toast(t('toast.autoSaveFailed'), 'error');
        }
      }
    };
    let timeout = 0;
    const scheduleWrite = () => {
      if (currentGameDirtyRef.current) {
        setAutoSaveStatus((current) => (current?.state === 'pending' ? current : { state: 'pending' }));
      }
      window.clearTimeout(timeout);
      timeout = window.setTimeout(writeNow, 500);
    };
    scheduleWrite();
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.treeVersion !== previous.treeVersion) scheduleWrite();
    });
    // A phone or installed app can be put away, and then killed, inside that
    // half second; the edit made just before would never reach recovery.
    // Leaving the page writes it at once.
    const writeOnHide = () => {
      if (document.visibilityState === 'hidden') writeNow();
    };
    window.addEventListener('pagehide', writeNow);
    window.addEventListener(GAME_DRAFT_COMMITTED_EVENT, writeNow);
    document.addEventListener('visibilitychange', writeOnHide);
    return () => {
      unsubscribe();
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', writeNow);
      window.removeEventListener(GAME_DRAFT_COMMITTED_EVENT, writeNow);
      document.removeEventListener('visibilitychange', writeOnHide);
    };
  }, [autoSaveRecoveryChecked, autoSaveRecoveryOpen, generateCurrentSgf, hasUnsavedChanges, t, toast]);

  useRecentGameRecorder({
    enabled: autoSaveRecoveryChecked && !autoSaveRecoveryOpen,
    generateCurrentSgf,
    generateCurrentContentSgf,
    hasUnsavedChanges,
    loadedLibraryFileId,
    nameHint: loadedLibraryFileName ?? loadedExternalFile?.name ?? null,
  });

  // Nothing to recover, nothing opened: put back the game this tab last
  // showed (after a reload) or the newest one (in a new tab). An opened game
  // left unchanged used to come back as an empty board.
  const recentRestoreCheckedRef = useRef(false);
  useEffect(() => {
    if (!autoSaveRecoveryChecked || recentRestoreCheckedRef.current) return;
    recentRestoreCheckedRef.current = true;
    if (autoSaveRecoveryOpen) return;
    const startRoot = useGameStore.getState().rootNode;
    void pickRecentGameToRestore().then((game) => {
      // Something was opened or played meanwhile: that wins.
      const { rootNode: currentRoot } = useGameStore.getState();
      if (!game || currentRoot !== startRoot || currentRoot.children.length > 0) return;
      try {
        loadGame(parseSgf(game.sgf));
      } catch {
        return;
      }
      if (game.libraryFileId) {
        setLoadedLibraryFile(game.libraryFileId, game.name);
        const savedPath = readLibraryPosition(game.libraryFileId);
        const node = savedPath?.length ? resolveNodePath(useGameStore.getState().rootNode, savedPath) : null;
        if (node) useGameStore.getState().jumpToNode(node);
      } else {
        setLoadedLibraryFile(null);
        if (game.name) setLoadedExternalFile({ kind: 'file', name: game.name });
      }
      markCurrentGameCleanAndClearAutoSave();
    }).catch(() => undefined);
  }, [autoSaveRecoveryChecked, autoSaveRecoveryOpen, loadGame, markCurrentGameCleanAndClearAutoSave, setLoadedLibraryFile]);

  const discardAutoSaveRecovery = useCallback(() => {
    clearAutoSavedGame();
    closeDialog('autoSaveRecovery');
  }, []);

  const restoreAutoSavedGame = useCallback(() => {
    const snapshot = getDialogProps('autoSaveRecovery')?.snapshot;
    if (!snapshot) return;
    try {
      const parsed = parseSgf(snapshot.sgf);
      loadGame(parsed);
      setLoadedLibraryFile(null);
      navigateEnd();
      closeDialog('autoSaveRecovery');
      toast(t('toast.autoSaveRestored'), 'success');
    } catch {
      clearAutoSavedGame();
      closeDialog('autoSaveRecovery');
      toast(t('toast.autoSaveRestoreFailed'), 'error');
    }
  }, [loadGame, navigateEnd, setLoadedLibraryFile, t, toast]);

  const handleDownloadSgf = useCallback((): boolean => {
    commitPendingGameDrafts();
    try {
      const saved = downloadSgfFromTree(useGameStore.getState().rootNode, sgfExportOptions);
      markCurrentGameCleanAndClearAutoSave(saved);
      toast(t('toast.downloadedSgf'), 'success');
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : t('toast.downloadFailed'), 'error');
      return false;
    }
  }, [markCurrentGameCleanAndClearAutoSave, sgfExportOptions, t, toast]);

  /** Whether the game is now saved. `false` means the game is still only here. */
  const handleSaveCurrentSgf = useCallback(async (): Promise<boolean> => {
    commitPendingGameDrafts();
    const sgf = generateCurrentSgf();
    if (await saveLoadedLibraryFile(sgf)) return true;
    return handleDownloadSgf();
  }, [generateCurrentSgf, handleDownloadSgf, saveLoadedLibraryFile]);

  const openSaveToLibraryDialog = useCallback(async (returnFocus?: HTMLElement | null) => {
    commitPendingGameDrafts();
    const sgf = generateCurrentSgf();
    try {
      const items = await loadLibrary();
      const initialFolderId = getLibrarySaveTargetFolderId({
        items,
        loadedLibraryFileId,
        preferredFolderId: readLocalStorage(LIBRARY_CURRENT_FOLDER_STORAGE_KEY),
      });
      const fallbackName = loadedLibraryFileName ?? loadedExternalFile?.name ?? nextUntitledGameName(items);
      openDialog('saveToLibrary', {
        sgf,
        initialName: suggestLibraryItemNameFromSgf(sgf, fallbackName),
        initialFolderId,
        folderOptions: getLibraryFolderOptions(items),
        returnFocus: returnFocus ?? null,
      });
    } catch (error) {
      toast(withFailureReason(t('toast.saveDialogFailed'), error), 'error');
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    }
  }, [generateCurrentSgf, loadedExternalFile?.name, loadedLibraryFileId, loadedLibraryFileName, t, toast]);

  const handleOpenSaveToLibraryDialog = useCallback((returnFocus?: HTMLElement | null) => {
    void openSaveToLibraryDialog(returnFocus);
  }, [openSaveToLibraryDialog]);

  const handleSaveCopyToLibrary = useCallback(async (name: string, folderId: string | null): Promise<boolean> => {
    const sgf = getDialogProps('saveToLibrary')?.sgf ?? generateCurrentSgf();
    const itemName = name.trim().replace(GAME_RECORD_EXTENSION, '').trim() || t('toast.name.untitled');
    try {
      const newItem = await updateStoredLibrary((items) => {
        const targetFolderId =
          folderId && items.some((item) => item.type === 'folder' && item.id === folderId) ? folderId : null;
        const uniqueName = getUniqueLibraryItemName(itemName, items, targetFolderId);
        const item = createLibraryItem(uniqueName, sgf, targetFolderId);
        return { items: [item, ...items], result: item };
      });
      setLoadedLibraryFile(newItem.id, newItem.name);
      setExternalLibraryItemCreate({ item: newItem, updatedAt: newItem.updatedAt });
      setLibraryVersion((prev) => prev + 1);
      markCurrentGameCleanAndClearAutoSave(sgf);
      toast(t('library.toast.saved', { name: newItem.name }), 'success');
      closeDialog('saveToLibrary');
      return true;
    } catch (error) {
      toast(withFailureReason(t('toast.saveToLibraryFailed'), error), 'error');
      return false;
    }
  }, [generateCurrentSgf, markCurrentGameCleanAndClearAutoSave, setLoadedLibraryFile, t, toast]);

  const confirmReplaceCurrentGame = useCallback(async (): Promise<UnsavedChangesChoice> => {
    commitPendingGameDrafts();
    if (!hasUnsavedChanges()) return 'discard';
    setIsUnsavedChangesOpen(true);
    return new Promise((resolve) => {
      unsavedChangesResolveRef.current = resolve;
    });
  }, [hasUnsavedChanges]);

  const prepareForGameReplacement = useCallback(async () => {
    const choice = await confirmReplaceCurrentGame();
    if (choice === 'cancel') return false;
    // Choosing Save and having it fail is not consent to lose the game. The
    // save reported its failure in a toast and the replacement went ahead
    // regardless, so the one answer that means "keep this" destroyed it.
    // Stopping here leaves the board untouched and the reason on screen, with
    // Discard still there for anyone who meant it.
    if (choice === 'save' && !(await handleSaveCurrentSgf())) return false;
    return true;
  }, [confirmReplaceCurrentGame, handleSaveCurrentSgf]);

  const handleUnsavedChangesChoice = useCallback((choice: UnsavedChangesChoice) => {
    setIsUnsavedChangesOpen(false);
    unsavedChangesResolveRef.current?.(choice);
    unsavedChangesResolveRef.current = null;
  }, []);

  // Persist UI state
  useEffect(() => {
    saveUiState(uiState);
  }, [uiState]);

  useEffect(() => {
    if (!isDesktop || viewportWidth < FIRST_RUN_LIBRARY_MIN_WIDTH) return;
    writeLocalStorage(LIBRARY_OPEN_STORAGE_KEY, String(libraryOpen));
  }, [isDesktop, libraryOpen, viewportWidth]);

  useEffect(() => {
    writeLocalStorage('web-katrain:sidebar_open:v1', String(showSidebar));
  }, [showSidebar]);

  useEffect(() => {
    writeLocalStorage('web-katrain:top_bar_open:v1', String(topBarOpen));
  }, [topBarOpen]);

  useEffect(() => {
    writeLocalStorage('web-katrain:bottom_bar_open:v1', String(bottomBarOpen));
  }, [bottomBarOpen]);

  useEffect(() => {
    writeLocalStorage('web-katrain:left_panel_width:v1', String(leftPanelWidth));
  }, [leftPanelWidth]);

  useEffect(() => {
    writeLocalStorage('web-katrain:right_panel_width:v1', String(rightPanelWidth));
  }, [rightPanelWidth]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = getMediaQueryList(DESKTOP_LAYOUT_MEDIA);
    const update = () => setIsDesktop(
      mq?.matches ?? isDesktopLayoutSize(window.innerWidth, window.innerHeight)
    );
    update();
    if (mq) return subscribeMediaQueryList(mq, update);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };
    handleResize();
    // A window drag fires resize faster than frames are drawn, and each one
    // re-rendered the shell; once a frame is all the panels can show anyway.
    const throttle = createFrameThrottle(handleResize);
    window.addEventListener('resize', throttle.schedule);
    return () => {
      window.removeEventListener('resize', throttle.schedule);
      throttle.cancel();
    };
  }, []);

  const getPanelLimits = useCallback(() => {
    const minLeft = 220;
    const minRight = 280;
    const minMain = isDesktop ? Math.max(380, Math.min(560, Math.round(viewportWidth * 0.4))) : 0;
    const maxLeftLimit = Math.max(minLeft, Math.min(560, Math.floor(viewportWidth * 0.32)));
    const maxRightLimit = Math.max(minRight, Math.min(600, Math.floor(viewportWidth * 0.34)));
    const maxLeft = Math.max(
      minLeft,
      Math.min(maxLeftLimit, viewportWidth - minMain - (showSidebar ? rightPanelWidth : 0))
    );
    const maxRight = Math.max(
      minRight,
      Math.min(maxRightLimit, viewportWidth - minMain - (libraryOpen ? leftPanelWidth : 0))
    );
    return { minLeft, minRight, maxLeft, maxRight };
  }, [isDesktop, libraryOpen, leftPanelWidth, rightPanelWidth, showSidebar, viewportWidth]);

  useEffect(() => {
    if (!isDesktop) return;
    const { minLeft, minRight, maxLeft, maxRight } = getPanelLimits();

    if (libraryOpen) {
      const nextLeft = Math.min(maxLeft, Math.max(minLeft, leftPanelWidth));
      if (nextLeft !== leftPanelWidth) setLeftPanelWidth(nextLeft);
    }
    if (showSidebar) {
      const nextRight = Math.min(maxRight, Math.max(minRight, rightPanelWidth));
      if (nextRight !== rightPanelWidth) setRightPanelWidth(nextRight);
    }
  }, [getPanelLimits, isDesktop, libraryOpen, leftPanelWidth, rightPanelWidth, showSidebar]);

  // Apply per-mode analysis controls to settings on mode changes
  useEffect(() => {
    if (lastAppliedModeControlsRef.current === mode) return;
    lastAppliedModeControlsRef.current = mode;
    updateSettings(modeControls);
  }, [mode, modeControls, updateSettings]);

  // Keep mode controls in sync if settings are changed elsewhere
  useEffect(() => {
    setUiState((prev) => ({
      ...prev,
      analysisControls: {
        ...prev.analysisControls,
        [prev.mode]: {
          analysisShowChildren: settings.analysisShowChildren,
          analysisShowEval: settings.analysisShowEval,
          analysisShowHints: settings.analysisShowHints,
          analysisShowPolicy: settings.analysisShowPolicy,
          analysisShowOwnership: settings.analysisShowOwnership,
          analysisShowSwing: settings.analysisShowSwing,
        },
      },
    }));
  }, [
    settings.analysisShowChildren,
    settings.analysisShowEval,
    settings.analysisShowHints,
    settings.analysisShowPolicy,
    settings.analysisShowOwnership,
    settings.analysisShowSwing,
  ]);

  // Auto-run analysis when in analysis mode
  useEffect(() => {
    if (!isAnalysisMode) return;
    void runAnalysis({ ifIdle: true });
  }, [currentNode.id, isAnalysisMode, runAnalysis]);

  // PV animation
  const liveBoardHoverMove = useGameStore((state) => resolveCandidatePreview(
    hoveredSelection?.context === previewContext ? hoveredSelection : null,
    selectCandidateMoves(state),
  ));
  const activeHoverMove = activeReportHoverMove ?? liveBoardHoverMove;
  // Candidate tiles follow the same ownership rule as the board canvases: a
  // temporary board tool gets a quiet targeting surface without switching the
  // user's analysis preference off.
  const boardAnalysisOverlaysActive =
    isAnalysisMode && !isEditMode && !scoringMode && !isSelectingRegionOfInterest;
  const allowExplicitPvPreview = !isEditMode && !scoringMode && !isSelectingRegionOfInterest;
  const pvOverlayEnabled = boardAnalysisOverlaysActive || (!!activeReportHoverMove && allowExplicitPvPreview);
  const pvKey = useMemo(() => {
    const pv = activeHoverMove?.pv;
    if (!pvOverlayEnabled || !pv || pv.length === 0) return null;
    // Refining a line must not restart the reveal on every engine update.
    return `${currentNode.id}|${activeHoverMove.x},${activeHoverMove.y}`;
  }, [currentNode.id, activeHoverMove, pvOverlayEnabled]);

  const evalColors = useMemo(() => getKaTrainEvalColors(settings.trainerTheme), [settings.trainerTheme]);
  const pvAnimTimeS = useMemo(() => {
    if (activeReportHoverMove) return 0;
    const seconds = settings.animPvTimeSeconds;
    return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : 0.5;
  }, [activeReportHoverMove, settings.animPvTimeSeconds]);

  useEffect(() => {
    if (!pvKey || pvAnimTimeS <= 0) {
      setPvAnim(null);
      return;
    }
    const now = getAnimationNow();
    setPvAnim((prev) => (prev?.key === pvKey ? prev : { key: pvKey, startMs: now, upToMove: 0 }));
  }, [pvKey, pvAnimTimeS]);

  const pvLen = activeHoverMove?.pv?.length ?? 0;
  useEffect(() => {
    if (!pvAnim || pvAnim.manual) return;
    if (!pvKey || pvKey !== pvAnim.key) return;
    if (pvLen <= 0) return;

    const delayMs = Math.max(pvAnimTimeS, 0.1) * 1000;
    let timer: number | null = null;
    const tick = () => {
      const now = getAnimationNow();
      const progress = getPvAnimationProgress(now - pvAnim.startMs, delayMs, pvLen);
      setPvAnim((current) => {
        if (!current || current.manual || current.key !== pvAnim.key || current.upToMove === progress.upToMove) return current;
        return { ...current, upToMove: progress.upToMove };
      });
      if (progress.nextDelayMs !== null) timer = window.setTimeout(tick, progress.nextDelayMs);
    };
    tick();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pvAnim, pvAnimTimeS, pvKey, pvLen]);

  const previewPvUpToMove = useMemo(() => {
    const pv = activeHoverMove?.pv;
    if (!pvOverlayEnabled || !pv || pv.length === 0) return null;
    if (pvAnim?.key === pvKey && pvAnim.manual) return Math.min(pv.length - 1, pvAnim.upToMove);
    if (pvAnimTimeS <= 0) return pv.length;
    if (!pvAnim || pvAnim.key !== pvKey) return 0;
    return pvAnim.upToMove;
  }, [activeHoverMove, pvOverlayEnabled, pvAnim, pvAnimTimeS, pvKey]);
  const pvUpToMove = guidedLine ? guidedLine.step : previewPvUpToMove;

  const handlePvScroll = useCallback((direction: 1 | -1) => {
    if (!pvKey || pvLen === 0 || previewContextRef.current !== previewContext) return;
    setPvAnim(previous => {
      const lastIndex = pvLen - 1;
      const shownIndex = previous?.key === pvKey ? Math.min(lastIndex, previous.upToMove) : lastIndex;
      return { key: pvKey, startMs: getAnimationNow(), upToMove: Math.max(0, Math.min(lastIndex, shownIndex + direction)), manual: true };
    });
  }, [pvKey, pvLen, previewContext]);

  const handlePvCommit = useCallback(() => {
    const pv = activeHoverMove?.pv;
    if (!pvOverlayEnabled || !pv?.length || previewContextRef.current !== previewContext) return;
    // The board uses a zero-based last index; the tree action takes a count.
    useGameStore.getState().addPvVariation(pv, Math.min(pv.length, (pvUpToMove ?? pv.length - 1) + 1));
  }, [activeHoverMove, pvOverlayEnabled, pvUpToMove, previewContext]);

  const pvScrollHintShown = pvKey && pvAnim?.key === pvKey && pvAnim.manual && pvUpToMove !== null ? pvUpToMove + 1 : null;
  // Kept as one object between renders, so the memoized board sees no change.
  const pvScrollHint = useMemo(
    () => (pvScrollHintShown === null ? null : { shown: pvScrollHintShown, total: pvLen }),
    [pvLen, pvScrollHintShown]
  );

  const passPv = useMemo(() => {
    const pv = activeHoverMove?.pv;
    if (!pvOverlayEnabled || !pv || pv.length === 0) return null;
    const upToMove = typeof pvUpToMove === 'number' ? pvUpToMove : pv.length;
    const opp: Player = currentPlayer === 'black' ? 'white' : 'black';
    let last: { idx: number; player: Player } | null = null;
    for (let i = 0; i < pv.length; i++) {
      if (i > upToMove) break;
      const m = parseGtpMove(pv[i]!, boardSize);
      if (m?.kind === 'pass') last = { idx: i + 1, player: i % 2 === 0 ? currentPlayer : opp };
    }
    return last;
  }, [boardSize, currentPlayer, activeHoverMove, pvOverlayEnabled, pvUpToMove]);

  const noteCount = useGameStore(selectNoteCount);

  // Close popovers on outside clicks
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-menu-popover]')) return;
      setViewMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  // Computed values
  const engineModelLabel = useMemo(
    () => getEngineModelLabel(engineModelName, settings.katagoModelUrl),
    [engineModelName, settings.katagoModelUrl]
  );

  const engineSummary = useMemo(() => getEngineStatusSummary({
    status: engineStatus,
    error: engineError,
    requestedBackend: settings.katagoBackend,
    activeBackend: engineBackend,
    backendNote: engineBackendNote,
    modelLabel: engineModelLabel,
    modelUrl: settings.katagoModelUrl,
    locale: t.locale,
  }), [engineBackend, engineBackendNote, engineError, engineModelLabel, engineStatus, settings.katagoBackend, settings.katagoModelUrl, t.locale]);
  const engineDot = engineSummary.dotClass;
  const engineMeta = engineSummary.compactLabel;
  const engineMetaTitle = engineSummary.title;
  const engineActivity = getEngineActivityPresentation({
    status: engineStatus,
    error: engineError,
    isAiThinking,
    isGameAnalysisRunning,
    isContinuousAnalysis,
    isAnalysisMode,
    modelUrl: settings.katagoModelUrl,
    modelName: engineModelName,
    activeBackend: engineBackend,
    locale: t.locale,
  });

  const statusText = engineError
    ? t('status.engineError', { error: engineError })
    : isSelfplayToEnd
      ? t('status.selfplay')
      : isSelectingRegionOfInterest
        ? t('status.regionOfInterest')
        : scoringMode
          ? t('status.scoring')
        : notification?.message
          ? notification.message
          : isInsertMode
            ? t('status.insert')
            : isAiThinking
              ? t('engine.activity.aiThinking')
              : isGameAnalysisRunning
              ? t('status.analyzingGame', { kind: gameAnalysisType ? t(`report.kind.${gameAnalysisType}`) : '…', done: gameAnalysisDone, total: gameAnalysisTotal })
              : isContinuousAnalysis
                ? t('status.pondering')
                : isAnalysisMode
                  ? t('status.analysisMode')
                  // Nothing notable is happening: stay empty rather than echo the
                  // engine badge's own "Ready" next to it. Consumers skip the row
                  // when this is blank.
                  : '';

  // The figures themselves are read where they are shown (the command bars,
  // the panels): here only whether there are any, which changes far less often.
  const hasEvaluation = useGameStore(selectHasEvaluation);
  const canStopAnalysis =
    isAnalysisMode || isContinuousAnalysis || isSelfplayToEnd || isGameAnalysisRunning || isAiThinking;
  const canResetAnalysis = useGameStore(selectHasAnyAnalysis);
  const canClearAnalysisCache = analysisCacheSize > 0 && !isGameAnalysisRunning;
  const showAnalysisCommandBar =
    settings.showAnalysisBar &&
    (mode === 'analyze' ||
      isAnalysisMode ||
      isGameAnalysisRunning ||
      hasEvaluation);
  const mobileContextToolActive = isMobile && (isEditMode || scoringMode);
  // Phone portrait centres a width-limited board inside a much taller shell.
  // Fill the top of that spare band with the player facts the bottom bar has
  // to drop at phone widths; the gate keeps it off viewports where it would
  // shrink the board instead (tablet portrait, landscape).
  const showMobileMatchStrip =
    isMobile
    && !mobileContextToolActive
    && shouldShowMobileMatchStrip(viewportWidth, viewportHeight);
  // A guided review brings its own controls and has a position to show, so on
  // phones and tablets it takes the analysis row's place and the move bar's.
  const reviewSessionOpen = useGameStore((state) => state.guidedReview !== null && state.mistakeDrill === null);
  const reviewDocked = !isDesktop && reviewSessionOpen && !isEditMode && !scoringMode;
  const [reviewDock, setReviewDock] = useState<HTMLDivElement | null>(null);
  const showBoardAnalysisCommandBar = showAnalysisCommandBar && !mobileContextToolActive && !reviewDocked;
  // Phone portrait folds live analysis into one row when the screen has no
  // room for the full bar (iPhone 13: a 203px board became 364px). The choice
  // the person makes with the row's toggle is kept.
  const mobileAnalysisFoldable = isMobile && viewportHeight > viewportWidth;
  const mobileAnalysisCompact = mobileAnalysisFoldable
    && !(uiState.mobileAnalysisExpanded ?? !shouldCompactMobileAnalysis(viewportWidth, viewportHeight));
  const toggleMobileAnalysisCompact = useCallback(() => {
    setUiState((prev) => ({ ...prev, mobileAnalysisExpanded: mobileAnalysisCompact }));
  }, [mobileAnalysisCompact]);
  const [boardToolOffsetY, setBoardToolOffsetY] = useState(12);
  const analysisCommandBarSlotClass = reviewDocked
    ? 'hidden'
    : mobileContextToolActive
    ? 'analysis-command-bar-slot'
    : isGameAnalysisRunning
    ? undefined
    : [
        'analysis-command-bar-slot',
        settings.showAnalysisBar && (!isMobile || showAnalysisCommandBar)
          ? 'analysis-command-bar-slot--reserve'
          : '',
        mobileAnalysisCompact && showBoardAnalysisCommandBar ? 'analysis-command-bar-slot--compact' : '',
      ].filter(Boolean).join(' ');

  useLayoutEffect(() => {
    if (!showBoardAnalysisCommandBar) {
      setBoardToolOffsetY(12);
      return;
    }

    const shell = boardShellRef.current;
    const commandContainer = analysisCommandBarRef.current;
    if (!shell || !commandContainer) return;

    let frame: AnimationFrameHandle | null = null;
    const updateOffset = () => {
      cancelAnimationFrameSafe(frame);
      frame = requestAnimationFrameSafe(() => {
        frame = null;
        const commandBar = commandContainer.querySelector<HTMLElement>('[data-analysis-command-bar="true"]');
        if (!commandBar) {
          setBoardToolOffsetY(12);
          return;
        }
        const shellRect = shell.getBoundingClientRect();
        const commandRect = commandBar.getBoundingClientRect();
        const nextOffset = Math.max(12, Math.ceil(commandRect.bottom - shellRect.top + 8));
        setBoardToolOffsetY((current) => (current === nextOffset ? current : nextOffset));
      });
    };

    updateOffset();
    const ResizeObserverConstructor = getResizeObserverConstructor();
    const observer = ResizeObserverConstructor ? new ResizeObserverConstructor(updateOffset) : null;
    observer?.observe(shell);
    observer?.observe(commandContainer);
    window.addEventListener('resize', updateOffset);

    return () => {
      cancelAnimationFrameSafe(frame);
      observer?.disconnect();
      window.removeEventListener('resize', updateOffset);
    };
  }, [showBoardAnalysisCommandBar]);
  const linePosition = useLinePosition();
  const totalMovesInCurrentLine = linePosition.totalMoves;
  const currentMoveNumber = linePosition.moveNumber;
  const branchInfo = useBranchInfo();
  const historyNavigation = useMemo(
    () => ({ back: linePosition.canNavigateBack, forward: linePosition.canNavigateForward }),
    [linePosition.canNavigateBack, linePosition.canNavigateForward]
  );
  const mistakeNavigation = useMistakeNavigation();
  // Read through a selector that returns the colour, so the pass button follows
  // the policy without Layout re-rendering for every analysis update.
  const passPolicyColor = useGameStore(useCallback((state: ReturnType<typeof useGameStore.getState>) => {
    if (!boardAnalysisOverlaysActive) return null;
    if (!settings.analysisShowPolicy) return null;
    const policy = (state.analysisData ?? state.currentNode.analysis)?.policy;
    if (!policy) return null;
    const passPolicy = policy[boardSize * boardSize];
    if (!Number.isFinite(passPolicy)) return null;
    const polOrder = 5 - Math.trunc(-Math.log10(Math.max(1e-9, passPolicy - 1e-9)));
    if (polOrder < 0) return null;
    const col = evalColors[Math.min(evalColors.length - 1, Math.max(0, polOrder))]!;
    return rgba(col, GHOST_ALPHA);
  }, [boardAnalysisOverlaysActive, boardSize, evalColors, settings.analysisShowPolicy]));

  const setMode = useCallback((next: UiMode) => {
    setUiState((prev) => ({ ...prev, mode: next }));
  }, []);

  const updateControls = (partial: Partial<AnalysisControlsState>) => {
    updateSettings(partial);
    setUiState((prev) => ({
      ...prev,
      analysisControls: {
        ...prev.analysisControls,
        [prev.mode]: { ...prev.analysisControls[prev.mode], ...partial },
      },
    }));
  };

  const updatePanels = (
    partial:
      | Partial<UiState['panels'][UiMode]>
      | ((current: UiState['panels'][UiMode]) => Partial<UiState['panels'][UiMode]>)
  ) => {
    setUiState((prev) => {
      const current = prev.panels[prev.mode];
      const nextPartial = typeof partial === 'function' ? partial(current) : partial;
      return {
        ...prev,
        panels: { ...prev.panels, [prev.mode]: { ...current, ...nextPartial } },
      };
    });
  };

  const toggleShapeCoach = () => {
    setUiState((prev) => ({ ...prev, shapeCoachEnabled: !prev.shapeCoachEnabled }));
  };

  useEffect(() => {
    if (!isDesktop) return;
    setMobileHomeOpen(false);
  }, [isDesktop]);

  const closeMobileHome = () => {
    writeLocalStorage(MOBILE_HOME_DISMISSED_KEY, 'true');
    setMobileHomeOpen(false);
  };

  const openMobileHome = () => {
    setViewMenuOpen(false);
    setMobileHomeOpen(true);
  };

  const openRightPanelForTab = (tab: MobileTab) => {
    setRightPanelOpen(true);
    setLibraryOpen(false);
    setMobileTab(tab);
    if (tab === 'tree') updatePanels({ treeOpen: true });
    if (tab === 'info') updatePanels({ infoOpen: true, notesOpen: true, analysisOpen: true, graphOpen: true, statsOpen: true });
    if (tab === 'tree' || tab === 'info') {
      setLastRightTab(tab);
    }
  };

  const handleMobileTabChange = (tab: MobileTab) => {
    setViewMenuOpen(false);
    if (tab === 'board') {
      setMobileTab('board');
      setLibraryOpen(false);
      setRightPanelOpen(false);
      return;
    }
    if (tab === 'library') {
      setMobileTab('library');
      setLibraryOpen(true);
      setRightPanelOpen(false);
      return;
    }
    openRightPanelForTab(tab);
  };

  /**
   * "Review game", from any of its entry points. The review is asked and
   * answered on the board, so it switches to the review mode and, on a phone,
   * back to the board tab; a review already running is resumed rather than
   * restarted, so a stray second click does not throw the student's answers
   * away.
   */
  const openGuidedReview = () => {
    setMode('analyze');
    const store = useGameStore.getState();
    if (!store.guidedReview) void requestGuidedReview();
    else if (store.guidedReview.phase !== 'analyzing') store.resumeGuidedReview();
    if (isMobile) handleMobileTabChange('board');
  };

  const handleToggleLibrary = () => {
    if (isMobile) {
      handleMobileTabChange(libraryOpen ? 'board' : 'library');
      return;
    }
    setLibraryOpen((prev) => !prev);
  };

  const handleCloseLibrary = () => {
    setLibraryOpen(false);
    if (isMobile) setMobileTab('board');
  };

  const handleToggleSidebar = () => {
    if (isMobile) {
      handleMobileTabChange(rightPanelOpen ? 'board' : lastRightTab);
      return;
    }
    setShowSidebar((prev) => !prev);
  };

  const handleToggleTopBar = () => {
    setTopBarOpen((prev) => !prev);
  };

  const handleToggleBottomBar = () => {
    setBottomBarOpen((prev) => !prev);
  };

  const openCurrentNoteEditor = () => {
    setViewMenuOpen(false);
    setMenuOpen(false);
    if (isMobile) {
      openRightPanelForTab('info');
    } else {
      setShowSidebar(true);
      setRightPanelOpen(true);
    }
    updatePanels((current) => ({ notesOpen: true, notes: { ...current.notes, notes: true } }));
    setNoteFocusRequest((request) => request + 1);
  };

  const selectEditTool = (tool: EditTool) => {
    setViewMenuOpen(false);
    setMenuOpen(false);
    if (!isEditMode) toggleEditMode();
    setEditTool(tool);
  };

  const runMoveTreeCommand = (command: MoveTreeCommand) => {
    setViewMenuOpen(false);
    setMenuOpen(false);
    if (isMobile) {
      openRightPanelForTab('tree');
    } else {
      setShowSidebar(true);
      setRightPanelOpen(true);
      updatePanels({ treeOpen: true });
    }
    window.setTimeout(() => dispatchMoveTreeCommand(command), 0);
  };

  const handleCloseRightPanel = () => {
    if (isMobile) {
      setRightPanelOpen(false);
      setMobileTab('board');
    } else {
      setShowSidebar(false);
    }
  };

  const openShortcutSettings = useCallback(() => {
    setViewMenuOpen(false);
    setMenuOpen(false);
    setIsKeyboardHelpOpen(false);
    saveSettingsActiveTab('shortcuts');
    setIsSettingsOpen(true);
  }, []);

  const openModelSettings = useCallback(() => {
    openDialog('settings', { focusModel: true });
  }, []);

  const handleLoadClick = () => fileInputRef.current?.click();

  useEffect(() => {
    if (uploadedModelRestoreHandledRef.current) return;
    let cancelled = false;
    const restorePromise = uploadedModelRestorePromiseRef.current ?? restorePersistedUploadedModelUrl(settings.katagoModelUrl);
    uploadedModelRestorePromiseRef.current = restorePromise;

    void restorePromise.then((restored) => {
      if (cancelled || uploadedModelRestoreHandledRef.current) return;
      uploadedModelRestoreHandledRef.current = true;
      if (!restored) return;
      updateSettings({ katagoModelUrl: restored.url });
      toast(t('toast.modelRestored', { name: restored.name }), 'success');
    });

    return () => {
      cancelled = true;
    };
  }, [settings.katagoModelUrl, t, toast, updateSettings]);

  const handleModelWeightsFile = useCallback(async (file: File): Promise<boolean> => {
    const error = validateModelUploadFile(file);
    if (error) {
      toast(error, 'error');
      return false;
    }
    try {
      updateSettings({ katagoModelUrl: createUploadedModelUrl(file, settings.katagoModelUrl) });
    } catch (uploadError) {
      toast(uploadError instanceof Error ? uploadError.message : t('toast.modelLoadFailed'), 'error');
      return false;
    }
    const persisted = await savePersistedUploadedModel(file);
    toast(
      persisted
        ? t('toast.modelLoadedSaved', { name: file.name })
        : t('toast.modelLoadedSession', { name: file.name }),
      'success'
    );
    return true;
  }, [settings.katagoModelUrl, t, toast, updateSettings]);

  const openNewGameWithGuard = useCallback(async (preset: typeof FIRST_GAME_SETUP | null = null) => {
    setMenuOpen(false);
    if (!(await prepareForGameReplacement())) return;
    openDialog('newGame', { preset });
  }, [prepareForGameReplacement]);

  const startQuickNewGame = useCallback(async () => {
    setMenuOpen(false);
    setMobileHomeOpen(false);
    setIsNewGameOpen(false);
    if (!(await prepareForGameReplacement())) return;
    startNewGame({
      komi,
      rules: settings.gameRules,
      boardSize: settings.defaultBoardSize,
      handicap: settings.defaultHandicap,
    });
    setLoadedLibraryFile(null);
    setScoringMode(false);
    setManualDeadStones(new Set());
    markCurrentGameCleanAndClearAutoSave();
    toast(t('toast.newGame', { size: settings.defaultBoardSize }), 'success');
  }, [
    t,
    komi,
    markCurrentGameCleanAndClearAutoSave,
    prepareForGameReplacement,
    settings.defaultBoardSize,
    settings.defaultHandicap,
    settings.gameRules,
    startNewGame,
    setLoadedLibraryFile,
    toast,
  ]);

  const skipFirstRunChooser = () => {
    // Only the first visit records a skip; closing it when asked again from
    // Settings leaves the earlier answer as it was.
    if (getDialogProps('firstRun')?.reason === 'first-run') writeFirstRunAnswer('skipped');
    closeDialog('firstRun');
  };

  /**
   * Apply a first-run answer and take the player where it points. Each landing
   * is something the app already has: the lessons, New Game with a first game
   * set up, or simply staying put -- on a phone that is the home screen, which
   * is where a first visit already is.
   */
  const chooseFirstRunLevel = (choice: FirstRunChoice) => {
    const option = getFirstRunOption(choice);
    writeFirstRunAnswer(choice);
    closeDialog('firstRun');
    updateSettings(option.settings);
    toast(describeFirstRunSettings(option.settings, t.locale), 'success');
    if (option.landing === 'lessons') {
      // As the home screen's own Lessons action does: close it, and come back
      // to it when the lessons close.
      const returnHome = isMobile && mobileHomeOpen;
      if (returnHome) closeMobileHome();
      openDialog('lessons', { returnHome });
    } else if (option.landing === 'first-game') {
      if (isMobile && mobileHomeOpen) closeMobileHome();
      void openNewGameWithGuard(FIRST_GAME_SETUP);
    }
  };

  // Unsupported sizes fall back to 19x19 with the stones scattered across
  // it. Call after loadGame:
  // it reports what the file asked for and what it actually opened at.
  const boardSizeCoercionNotice = (sgfText: string, t: Translator): string => {
    const declared = unsupportedSgfBoardSize(sgfText);
    if (!declared) return '';
    const opened = normalizeBoardSize(
      useGameStore.getState().currentNode.gameState.board.length,
      DEFAULT_BOARD_SIZE
    );
    return t('toast.boardSizeCoerced', { declared, opened });
  };

  const loadLocalSgfText = async (text: string, sourceName: string): Promise<boolean> => {
    const parsed = parseSgf(text);
    if (!(await prepareForGameReplacement())) return false;
    loadGame(parsed);
    const loadWarning = takeSgfLoadWarning();
    const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
    setLoadedLibraryFile(null);
    setLoadedExternalFile({ kind: 'file', name: sourceName || getImportedSgfNameFromProperties(parsed.tree?.props, t('toast.name.loadedSgf')) });
    markCurrentGameCleanAndClearAutoSave();
    // Opening a game of their own is using the app; the install card may show.
    markPwaInstallEngaged();
    const sizeNotice = boardSizeCoercionNotice(text, t);
    const collectionNotice = await importCollectionNotice(
      text,
      sourceName.replace(GAME_RECORD_EXTENSION, '') || t('toast.collection.openedFolder'),
      t
    );
    const name = sourceName || 'SGF';
    const loaded = restoredAnalysisCount > 0
      ? t.plural('toast.loadedWithAnalyses', restoredAnalysisCount, { name, count: restoredAnalysisCount })
      : t('library.toast.loaded', { name });
    toastOpen(
      t.sentences(loaded, sizeNotice, collectionNotice, loadWarning),
      loadWarning ? 'error' : sizeNotice || collectionNotice ? 'info' : 'success'
    );
    return true;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (await isModelImport(file)) {
        await handleModelWeightsFile(file);
        return;
      }
      if (isPhotoBoardImageFile(file)) {
        openPhotoBoard(file);
        toastOpen(t('toast.photoOpened'), 'info');
        return;
      }
      if (isUnsupportedPhotoBoardImageFile(file)) {
        toastOpen(t('photo.unsupportedImage'), 'error');
        return;
      }
      if (!isGameRecordFile(file)) {
        toastOpen(t('toast.chooseFile'), 'error');
        return;
      }
      const sizeError = getSgfImportSizeError(file.size) && t('toast.gameFileTooLarge', { max: MAX_SGF_IMPORT_LABEL });
      if (sizeError) {
        toastOpen(sizeError, 'error');
        return;
      }
      const text = await readGameRecordFile(file, settings.legacyGameEncoding);
      await loadLocalSgfText(text, file.name);
    } catch (error) {
      toastOpen(withFailureReason(t('toast.openNamedFailed', { name: file.name }), error), 'error');
    } finally {
      e.target.value = '';
    }
  };

  // Remember where each Library game is left, a moment after it settles, so
  // reopening it comes back there (see libraryPositions).
  useEffect(() => {
    if (!loadedLibraryFileId) return;
    const id = loadedLibraryFileId;
    const path = getNodePath(currentNode);
    const timer = window.setTimeout(() => writeLibraryPosition(id, path), 400);
    return () => window.clearTimeout(timer);
  }, [currentNode, loadedLibraryFileId]);

  const handleLoadFromLibrary = async (sgfText: string, itemId?: string): Promise<boolean> => {
    try {
      const parsed = parseSgf(sgfText);
      if (!(await prepareForGameReplacement())) return false;
      loadGame(parsed);
      // Back to where this game was left, not move 0.
      const savedPath = itemId ? readLibraryPosition(itemId) : null;
      if (savedPath && savedPath.length > 0) {
        const store = useGameStore.getState();
        const node = resolveNodePath(store.rootNode, savedPath);
        if (node) store.jumpToNode(node);
      }
      markCurrentGameCleanAndClearAutoSave();
      markPwaInstallEngaged();
      const sizeNotice = boardSizeCoercionNotice(sgfText, t);
      // The Library and Recent then say `Loaded "name".`, and the newest toast
      // takes the slot: shown now, the notice was replaced before it was seen.
      // After their toast, it is the one left on screen.
      if (sizeNotice) window.setTimeout(() => toastOpen(sizeNotice, 'info'), 0);
      return true;
    } catch (error) {
      toastOpen(withFailureReason(t('toast.libraryGameLoadFailed'), error), 'error');
      return false;
    }
  };

  const handleCopySgf = async () => {
    commitPendingGameDrafts();
    const sgf = generateCurrentSgf();
    if (await copyTextToClipboard(sgf)) {
      toast(t('toast.copiedSgf'), 'success');
      return;
    }

    toast(t('toast.copyFailed'), 'error');
  };

  const handleCopyBoardText = async () => {
    const node = useGameStore.getState().currentNode;
    const text = formatBoardTextDiagram({
      board: node.gameState.board,
      lastMove: node.move,
      toPlay: currentPlayer,
      komi,
      captured: { black: capturedBlack, white: capturedWhite },
    });
    if (await copyTextToClipboard(text)) {
      toast(t('toast.copiedPositionText'), 'success');
      return;
    }
    toast(t('toast.copyFailed'), 'error');
  };

  const handleExportBoardImage = async () => {
    const moveNumber = useGameStore.getState().currentNode.gameState.moveHistory.length;
    if (await downloadBoardImage(rootNode, moveNumber)) {
      toast(t('toast.exportedImage'), 'success');
      return;
    }
    toast(t('toast.exportImageFailed'), 'error');
  };

  const handleCopyBoardImage = async () => {
    if (await copyBoardImage()) {
      toast(t('toast.copiedImage'), 'success');
      return;
    }
    toast(t('toast.copyImageFailed'), 'error');
  };

  const handleCopyShareLink = async () => {
    // The game, not its analysis: saved KT/KA blobs made a 200-move reviewed
    // game a 385,000-character link, past what an opening app will read.
    commitPendingGameDrafts();
    const sgf = generateSgfFromTree(useGameStore.getState().rootNode, {
      ...sgfExportOptions,
      trainer: { ...sgfExportOptions.trainer, saveAnalysis: false },
    });
    const url = buildShareUrl(sgf, window.location);
    if (url.length - url.indexOf('#sgf=') - '#sgf='.length > MAX_SHARE_FRAGMENT_LENGTH) {
      toast(t('toast.shareTooLarge'), 'error');
      return;
    }
    if (!(await copyTextToClipboard(url))) {
      toast(t('toast.copyFailed'), 'error');
      return;
    }
    if (url.length > MAX_SHARE_URL_LENGTH) {
      toast(t('toast.shareCopiedLong'), 'info');
    } else {
      toast(t('toast.shareCopied'), 'success');
    }
  };

  // A share link opened in a tab already on the app is a same-document
  // navigation: nothing remounts, so the startup read never saw it and the
  // link did nothing. Pasting one into this tab's address bar is the usual way.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = () => {
      const hash = window.location.hash;
      if (!hasSgfFragment(hash)) return;
      const sgf = decodeSgfFromFragment(hash);
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // Ignore environments without the History API.
      }
      if (!sgf) {
        toast(t('toast.shareLinkUnreadable'), 'error');
        return;
      }
      void (async () => {
        if (!(await prepareForGameReplacement())) return;
        loadGame(parseSgf(sgf));
        setLoadedLibraryFile(null);
        navigateEnd();
        markCurrentGameCleanAndClearAutoSave();
        toast(t('toast.sharedLoaded'), 'success');
      })();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [loadGame, markCurrentGameCleanAndClearAutoSave, navigateEnd, prepareForGameReplacement, setLoadedLibraryFile, t, toast]);

  const handlePasteSgf = (returnFocus?: HTMLElement | null) => {
    setViewMenuOpen(false);
    setMenuOpen(false);
    openDialog('pasteSgf', { returnFocus: returnFocus ?? null });
  };

  const openPhotoBoard = useCallback((file: File | null = null, returnFocus?: HTMLElement | null) => {
    openDialog('photoBoard', { file, returnFocus: returnFocus ?? null });
  }, []);

  const handleLoadProGame = useCallback(async (sgf: string, name: string) => {
    try {
      const parsed = parseSgf(sgf);
      if (!(await prepareForGameReplacement())) return;
      loadGame(parsed);
      const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
      setLoadedLibraryFile(null);
      setLoadedExternalFile({ kind: 'pasted', name: getImportedSgfNameFromProperties(parsed.tree?.props, name) });
      markCurrentGameCleanAndClearAutoSave();
      markPwaInstallEngaged();
      setIsProGamesOpen(false);
      navigateEnd();
      toast(
        restoredAnalysisCount > 0
          ? t.plural('toast.loadedProGameWithAnalyses', restoredAnalysisCount, { name, count: restoredAnalysisCount })
          : t('toast.loadedProGame', { name }),
        'success'
      );
    } catch (error) {
      toast(withFailureReason(t('toast.proGameFailed'), error), 'error');
    }
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, loadGame, setLoadedLibraryFile, navigateEnd, t, toast]);

  const handleOpenSgfFromText = useCallback(async (
    text: string,
    options: { notifyFailure?: boolean; signal?: AbortSignal } = {}
  ): Promise<PasteSgfSubmitResult> => {
    try {
      const result = await loadSgfOrOgs(text, { signal: options.signal });
      if (options.signal?.aborted) return 'cancelled';
      if (!result.sgf.trim()) return 'failed';
      const parsed = parseSgf(result.sgf);
      if (!(await prepareForGameReplacement()) || options.signal?.aborted) return 'cancelled';
      loadGame(parsed);
      const loadWarning = takeSgfLoadWarning();
      const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
      setLoadedLibraryFile(null);
      setLoadedExternalFile(
        result.source === 'ogs'
          ? { kind: 'ogs', name: `ogs-${result.gameId ?? 'game'}.sgf` }
          : {
              kind: 'pasted',
              name: getImportedSgfNameFromProperties(
                parsed.tree?.props,
                result.source === 'diagram' ? t('toast.name.pastedPosition') : t('toast.name.pastedSgf')
              ),
            }
      );
      markCurrentGameCleanAndClearAutoSave();
      markPwaInstallEngaged();
      const sizeNotice = boardSizeCoercionNotice(result.sgf, t);
      const count = restoredAnalysisCount;
      const loaded = result.source === 'ogs'
        ? count > 0
          ? t.plural('toast.downloadedOgsWithAnalyses', count, { id: result.gameId ?? '', count })
          : t('toast.downloadedOgs', { id: result.gameId ?? '' })
        : result.source === 'diagram'
          ? count > 0 ? t.plural('toast.loadedDiagramWithAnalyses', count, { count }) : t('toast.loadedDiagram')
          : count > 0 ? t.plural('toast.loadedSgfWithAnalyses', count, { count }) : t('toast.loadedSgf');
      const announce = (collectionNotice: string) => toastOpen(
        t.sentences(loaded, sizeNotice, collectionNotice, loadWarning),
        loadWarning ? 'error' : sizeNotice || collectionNotice ? 'info' : 'success'
      );
      // The board has changed. Dismiss Cancel now, even if the Library is
      // still writing the other games in a pasted collection.
      if (result.source === 'direct') {
        void importCollectionNotice(result.sgf, t('toast.collection.pastedFolder'), t).then(announce);
      } else {
        announce('');
      }
      return 'loaded';
    } catch (error) {
      if (options.signal?.aborted) return 'cancelled';
      if (options.notifyFailure !== false) {
        toastOpen(withFailureReason(t('toast.pasteFailed'), error), 'error');
      }
      return 'failed';
    }
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, loadGame, setLoadedLibraryFile, t, toastOpen]);

  // Plain function (not memoised): only consumed via the handler ref assigned
  // below during render, so it never feeds an effect/callback dependency list.
  const handleOpenLaunchFile = async (file: File) => {
    if (isPhotoBoardImageFile(file)) {
      openPhotoBoard(file);
      toastOpen(t('toast.photoOpenedShared'), 'info');
      return;
    }
    if (isGameRecordFile(file)) {
      try {
        const sizeError = getSgfImportSizeError(file.size) && t('toast.gameFileTooLarge', { max: MAX_SGF_IMPORT_LABEL });
        if (sizeError) {
          toastOpen(sizeError, 'error');
          return;
        }
        const text = await readGameRecordFile(file, settings.legacyGameEncoding);
        await loadLocalSgfText(text, file.name);
      } catch (error) {
        toastOpen(withFailureReason(t('toast.gameFileFailed'), error), 'error');
      }
      return;
    }
    toastOpen(t('toast.unsupportedLaunchFile'), 'error');
  };

  // Keep the startup-effect handler ref pointed at the current callbacks.
  pwaOpenHandlersRef.current = { openText: handleOpenSgfFromText, openFile: handleOpenLaunchFile };

  const handleOpenRecent = async (item: RecentGame) => {
    const loaded = await handleLoadFromLibrary(item.sgf, item.libraryFileId ?? undefined);
    if (!loaded) return;
    const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
    const name = item.name || t('library.untitledGame');
    if (item.libraryFileId) {
      setLoadedLibraryFile(item.libraryFileId, name);
    } else {
      setLoadedLibraryFile(null);
      setLoadedExternalFile({ kind: 'file', name });
    }
    toastOpen(
      restoredAnalysisCount > 0
        ? t.plural('toast.loadedWithAnalyses', restoredAnalysisCount, { name, count: restoredAnalysisCount })
        : t('library.toast.loaded', { name }),
      'success'
    );
  };

  useEffect(() => {
    const handlePasteEvent = (event: ClipboardEvent) => {
      if (shouldIgnoreGlobalPasteTarget(event.target)) return;

      const importText = getDirectGameImportText(event.clipboardData?.getData('text/plain'));
      if (importText) {
        event.preventDefault();
        void handleOpenSgfFromText(importText);
        return;
      }

      const imageFile = getPhotoBoardClipboardImageFile(event.clipboardData);
      if (!imageFile) return;
      event.preventDefault();
      openPhotoBoard(imageFile);
      toast(t('toast.photoOpenedPasted'), 'info');
    };

    document.addEventListener('paste', handlePasteEvent);
    return () => document.removeEventListener('paste', handlePasteEvent);
  }, [handleOpenSgfFromText, openPhotoBoard, t, toast]);

  const handlePasteSgfShortcut = useCallback(async () => {
    setViewMenuOpen(false);
    setMenuOpen(false);

    const clipboardText = await readClipboardText();
    const importText = getDirectGameImportText(clipboardText);
    if (importText) {
      await handleOpenSgfFromText(importText);
      return;
    }

    openDialog('pasteSgf');
  }, [handleOpenSgfFromText]);

  const handlePhotoBoardImport = async (sgfText: string) => {
    try {
      const parsed = parseSgf(sgfText);
      if (!(await prepareForGameReplacement())) return;
      loadGame(parsed);
      setLoadedLibraryFile(null);
      navigateStart();
      markCurrentGameCleanAndClearAutoSave();
      closeDialog('photoBoard');
      toast(t('toast.photoImported'), 'success');
    } catch (error) {
      toast(withFailureReason(t('toast.photoImportFailed'), error), 'error');
    }
  };

  const handlePhotoBoardAddSetup = async (
    stones: Array<{ x: number; y: number; player: Player }>,
    scannedBoardSize: number
  ) => {
    if (scannedBoardSize !== boardSize) {
      toast(t('toast.photoSizeMismatch', { scanned: scannedBoardSize, size: boardSize }), 'error');
      return;
    }
    const changed = applySetupStones(stones);
    if (changed === 0) {
      toast(t('toast.photoNoNewStones'), 'info');
      return;
    }
    closeDialog('photoBoard');
    toast(t.plural('toast.photoAddedStones', changed, { count: changed }), 'success');
  };

  const handlePhotoBoardPlayMove = async (x: number, y: number) => {
    const beforeNodeId = useGameStore.getState().currentNode.id;
    playMove(x, y);
    const after = useGameStore.getState();
    if (after.currentNode.id === beforeNodeId) {
      toast(t('toast.photoMoveFailed'), 'error');
      return;
    }
    closeDialog('photoBoard');
    toast(t('toast.photoMovePlayed'), 'success');
  };

  const handleLibraryUpdated = useCallback(() => {
    setLibraryVersion((prev) => prev + 1);
  }, []);

  const isGameImportDragEvent = (event: React.DragEvent) =>
    hasPotentialGameImportDrag(event.dataTransfer);

  const isDragOverLibrary = (target: EventTarget | null) => {
    if (!target || !(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('[data-dropzone="library"]'));
  };

  const resetFileDragState = useCallback(() => {
    fileDragCounter.current = 0;
    if (fileDragResetTimer.current) {
      clearTimeout(fileDragResetTimer.current);
      fileDragResetTimer.current = null;
    }
    setIsFileDragActive(false);
  }, []);

  const handleAppDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isGameImportDragEvent(event)) return;
    if (isDragOverLibrary(event.target)) {
      resetFileDragState();
      return;
    }
    event.preventDefault();
    if (fileDragResetTimer.current) {
      clearTimeout(fileDragResetTimer.current);
      fileDragResetTimer.current = null;
    }
    fileDragCounter.current += 1;
    setIsFileDragActive(true);
  };

  const handleAppDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (isDragOverLibrary(event.target)) {
      resetFileDragState();
      return;
    }
    fileDragCounter.current = Math.max(0, fileDragCounter.current - 1);
    if (fileDragCounter.current === 0) {
      resetFileDragState();
    }
  };

  const handleAppDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isGameImportDragEvent(event)) return;
    if (isDragOverLibrary(event.target)) {
      resetFileDragState();
      return;
    }
    event.preventDefault();
    if (fileDragResetTimer.current) {
      clearTimeout(fileDragResetTimer.current);
    }
    fileDragResetTimer.current = setTimeout(() => {
      resetFileDragState();
    }, 350);
  };

  const handleAppDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) {
      resetFileDragState();
      return;
    }
    if (!isGameImportDragEvent(event) || isDragOverLibrary(event.target)) {
      resetFileDragState();
      return;
    }
    event.preventDefault();
    resetFileDragState();
    const droppedText = getDroppedSgfOrOgsText(event.dataTransfer);
    if (!hasDraggedFiles(event.dataTransfer)) {
      if (droppedText) {
        await handleOpenSgfFromText(droppedText);
      } else {
        toastOpen(t('toast.dropText'), 'error');
      }
      return;
    }
    const file = getFirstDraggedFile<File>(event.dataTransfer);
    if (!file) {
      if (droppedText) {
        await handleOpenSgfFromText(droppedText);
      } else {
        toastOpen(t('toast.dropText'), 'error');
      }
      return;
    }
    if (await isModelImport(file)) {
      await handleModelWeightsFile(file);
      return;
    }
    if (isPhotoBoardImageFile(file)) {
      openPhotoBoard(file);
      toastOpen(t('toast.photoOpenedDropped'), 'info');
      return;
    }
    if (isUnsupportedPhotoBoardImageFile(file)) {
      toastOpen(t('photo.unsupportedImage'), 'error');
      return;
    }
    if (!isGameRecordFile(file)) {
      toastOpen(t('toast.dropUnsupported'), 'error');
      return;
    }
    try {
      const sizeError = getSgfImportSizeError(file.size) && t('toast.gameFileTooLarge', { max: MAX_SGF_IMPORT_LABEL });
      if (sizeError) {
        toastOpen(sizeError, 'error');
        return;
      }
      const text = await readGameRecordFile(file, settings.legacyGameEncoding);
      await loadLocalSgfText(text, file.name);
    } catch (error) {
      toastOpen(withFailureReason(t('toast.dropFailed'), error), 'error');
    }
  };

  useEffect(() => () => {
    if (fileDragResetTimer.current) {
      clearTimeout(fileDragResetTimer.current);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadLibrary()
      .then((libraryItems) => {
        if (cancelled) return;
        setRecentLibraryItems(
          selectRecentLibraryFiles(libraryItems, 6, (id) => readLibraryPosition(id) !== null)
        );
      })
      .catch(() => {
        if (!cancelled) setRecentLibraryItems({ kind: 'recent', files: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [libraryOpen, libraryVersion]);

  // Another tab saved to the library: the recent rows read it again.
  useEffect(() => subscribeToLibraryChanges(() => setLibraryVersion((prev) => prev + 1)), []);

  // Games opened or played here; until there are any, the Library's own
  // newest files, or the bundled games on a first visit.
  const recentGames = useRecentGames();
  const recentItems = useMemo<{ kind: 'recent' | 'featured'; games: RecentGame[] }>(
    () => recentGames.length > 0
      ? { kind: 'recent', games: recentGames }
      : { kind: recentLibraryItems.kind, games: recentLibraryItems.files.map(recentGameFromLibraryFile) },
    [recentGames, recentLibraryItems]
  );

  const saveControlLabel = loadedLibraryFileId ? 'Save to Library' : 'Save SGF';

  // Keyboard shortcuts
  useKeyboardShortcuts({
    mode,
    sgfExportOptions,
    saveSgf: handleSaveCurrentSgf,
    saveCopyToLibrary: handleOpenSaveToLibraryDialog,
    openSgf: handleLoadClick,
    setIsSettingsOpen,
    setIsGameAnalysisOpen,
    setIsTsumegoFrameOpen,
    setIsGameReportOpen,
    setViewMenuOpen,
    setMenuOpen,
    setIsCommandPaletteOpen,
    setIsKeyboardHelpOpen,
    openPasteSgf: handlePasteSgfShortcut,
    openNewGame: () => void openNewGameWithGuard(),
    toggleLibrary: handleToggleLibrary,
    closeLibrary: handleCloseLibrary,
    toggleSidebar: handleToggleSidebar,
    toggleScoringMode,
    editCurrentNote: openCurrentNoteEditor,
    runMoveTreeCommand,
    toggleTopBar: handleToggleTopBar,
    toggleBottomBar: handleToggleBottomBar,
    toast,
  });


  const jumpBack = (n: number) => {
    for (let i = 0; i < n; i++) navigateBack();
  };
  const jumpForward = (n: number) => {
    for (let i = 0; i < n; i++) navigateForward();
  };

  const blackName = getRootProp('PB') || t('common.black');
  const whiteName = getRootProp('PW') || t('common.white');
  const blackRank = getRootProp('BR');
  const whiteRank = getRootProp('WR');

  const parentBoard = currentNode.parent?.gameState.board ?? null;
  const currentMoveInsight = useMemo(
    () => getMoveInsight(currentNode.move, boardSize, parentBoard),
    [currentNode.move, boardSize, parentBoard]
  );

  const handleUndo = () => {
    const steps = getPlayerUndoSteps(useGameStore.getState());
    if (steps === 0) {
      if (useGameStore.getState().currentNode.parent) toast(t('toast.nothingToTakeBack'), 'info');
      return;
    }
    for (let i = 0; i < steps; i++) navigateBack();
  };

  const canResign = useCallback(() => {
    const st = useGameStore.getState();
    // A game that already has its result is over; offering to resign again
    // proposed the other side's resignation and overwrote the record.
    // The root's RE counts too: resigning a line of a loaded record, or a
    // step back after resigning, wrote B+R over the result the game had.
    const recorded = st.currentNode.endState || readRecordedResult(st.rootNode.properties?.RE?.[0]);
    if (!recorded) return true;
    toast(t('toast.alreadyOver', { result: recorded }), 'info');
    return false;
  }, [t, toast]);

  const handleResign = () => {
    if (!canResign()) return;
    const st = useGameStore.getState();
    // Against the engine it is the human who resigns, whoever is to move:
    // while the engine is thinking it is its own turn, and reading that turn
    // resigned on the engine's behalf and recorded a win for the player.
    const human = st.isAiPlaying && st.aiColor ? (st.aiColor === 'black' ? 'white' : 'black') : st.currentPlayer;
    openDialog('resign', { player: human });
  };

  /**
   * Hand the position on screen to the engine, or take it back.
   *
   * Shared by the palette entry and the board control bar's button so the two
   * cannot drift: they are the same action, and one of them saying "Play on"
   * while the other says "Stop" would be worse than having only one.
   */
  const handlePlayFromHere = useCallback(() => {
    // While the engine is thinking it *is* the side to move, so the side not to
    // move would be the human. Read the colour it already holds.
    const engineColor = isAiPlaying && aiColor
      ? aiColor
      : currentPlayer === 'black' ? 'white' : 'black';
    const turningOn = !(isAiPlaying && aiColor === engineColor);
    useGameStore.getState().toggleAi(engineColor);
    toast(
      turningOn
        ? t(engineColor === 'black' ? 'toast.enginePlaysBlack' : 'toast.enginePlaysWhite')
        : t('toast.engineStopped'),
      'success'
    );
  }, [aiColor, currentPlayer, isAiPlaying, t, toast]);

  const confirmResign = useCallback((resigningPlayer: Player) => {
    closeDialog('resign');
    // The engine may have resigned while its opponent was confirming.
    if (!canResign()) return;
    const result = getResignResult(resigningPlayer);
    // Resigning stops the bot, so read who it was playing first.
    const botColor = isAiPlaying ? aiColor : null;
    resign(resigningPlayer);
    const ladder = useGameStore.getState().adaptHumanBotToResult(result, botColor);
    toast(ladder ? t('toast.resultWithNote', { result, note: ladder }) : t('toast.result', { result }), 'info');
  }, [aiColor, canResign, isAiPlaying, resign, t, toast]);

  const requestClearAnalysisCache = useCallback(() => {
    if (isGameAnalysisRunning) return;
    if (analysisCacheSize <= 0) {
      clearAnalysisCache();
      return;
    }
    setIsClearAnalysisCacheConfirmOpen(true);
  }, [analysisCacheSize, clearAnalysisCache, isGameAnalysisRunning]);

  const confirmClearAnalysisCache = useCallback(() => {
    setIsClearAnalysisCacheConfirmOpen(false);
    clearAnalysisCache();
  }, [clearAnalysisCache]);

  useEffect(() => {
    if (analysisCacheSize <= 0 || isGameAnalysisRunning) {
      setIsClearAnalysisCacheConfirmOpen(false);
    }
  }, [analysisCacheSize, isGameAnalysisRunning]);

  const handleDisableGamepadNavigation = useCallback(() => {
    updateSettings({ gamepadNavigation: false });
    toast(t('toast.gamepadDisabled'), 'info');
  }, [t, toast, updateSettings]);

  useTournamentWatcher();

  /**
   * A ladder or gauntlet game replaces the one on the board like any new
   * game: ask first, and leave the new game unlinked from the library item
   * that was open. Skipping both replaced unsaved work without a word, and
   * the next Save then wrote the fresh 9x9 over the library game.
   */
  const replaceWithRankedGame = useCallback(async (options: {
    komi: number;
    boardSize: BoardSize;
    handicap: number;
    opponent?: Player;
    opponentRankKyu?: number;
  }): Promise<boolean> => {
    if (!(await prepareForGameReplacement())) return false;
    startNewGame({ komi: options.komi, rules: settings.gameRules, boardSize: options.boardSize, handicap: options.handicap });
    setMode('play');
    if (options.opponent && typeof options.opponentRankKyu === 'number') {
      const rounded = Math.round(options.opponentRankKyu);
      const rankTag = rounded >= 1 ? `${rounded}k` : `${1 - rounded}d`;
      setRootProperty(options.opponent === 'white' ? 'PW' : 'PB', 'KataGo');
      setRootProperty(options.opponent === 'white' ? 'WR' : 'BR', rankTag);
    }
    setLoadedLibraryFile(null);
    setScoringMode(false);
    setManualDeadStones(new Set());
    markCurrentGameCleanAndClearAutoSave();
    return true;
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, setLoadedLibraryFile, setMode, setRootProperty, settings.gameRules, startNewGame]);

  const handlePlayTournamentGame = useCallback(async (ladder: LadderState) => {
    setIsTournamentOpen(false);
    const opponent = ladder.userColor === 'black' ? 'white' : 'black';
    if (!(await replaceWithRankedGame({ ...ladder, opponent, opponentRankKyu: ladder.currentKyu }))) return;
    updateSettings({ aiStrategy: 'rank', aiRankKyu: ladder.currentKyu });
    // Start a fresh game first, then hand the opponent color to the rank bot.
    window.setTimeout(() => {
      useGameStore.getState().toggleAi(opponent);
      useTournamentStore.getState().beginGame();
    }, 0);
    toast(t(ladder.userColor === 'black' ? 'toast.ladderVsWhite' : 'toast.ladderVsBlack', { size: ladder.boardSize }), 'success');
  }, [replaceWithRankedGame, updateSettings, t, toast]);

  const handlePlayGauntletGame = useCallback(async (gauntlet: GauntletState) => {
    setIsTournamentOpen(false);
    const opponentKyu = currentGauntletOpponentKyu(gauntlet);
    const opponent = gauntlet.userColor === 'black' ? 'white' : 'black';
    if (!(await replaceWithRankedGame({ ...gauntlet, opponent, opponentRankKyu: opponentKyu }))) return;
    updateSettings({ aiStrategy: 'rank', aiRankKyu: opponentKyu });
    window.setTimeout(() => {
      useGameStore.getState().toggleAi(opponent);
      useTournamentStore.getState().beginGauntletGame();
    }, 0);
    const rank = Math.round(opponentKyu) >= 1
      ? t('level.kyu', { count: Math.round(opponentKyu) })
      : t('level.dan', { count: 1 - Math.round(opponentKyu) });
    toast(t('toast.gauntletStarted', { index: gauntlet.index + 1, rank }), 'success');
  }, [replaceWithRankedGame, updateSettings, t, toast]);

  // Insert mode's parity trap, offered while there is still something to do
  // about it: the continuation can only follow an even number of inserted
  // moves. The store says so on the way out; this says so on the way through.
  const insertProgress = useMemo(
    () => describeInsertProgress(countInsertedMoves(currentNode, insertAnchorNodeId), t.locale),
    [currentNode, insertAnchorNodeId, t.locale],
  );

  // One description of the board, and of the scoring strip under it, for both
  // shells. The desktop dashboard and the phone stage each spelled out the same
  // props, so every new one had to be added twice. Built once, they are also
  // the same objects between renders that change none of them, which lets the
  // memoized board and strip skip the shell's other re-renders.
  const openGameReportFromBoard = useStableCallback(() => setIsGameReportOpen(true));
  const reviewGameFromBoard = useStableCallback(openGuidedReview);
  const useManualScore = useCallback(() => setManualScoreMode('manual'), []);
  const boardProps = useMemo<React.ComponentProps<typeof GoBoard>>(() => ({
    hoveredMove: activeHoverMove,
    onHoverMove: setHoveredMove,
    pvUpToMove,
    onPvScroll: pvOverlayEnabled ? handlePvScroll : undefined,
    onPvCommit: pvOverlayEnabled ? handlePvCommit : undefined,
    pvScrollHint,
    uiMode: boardUiMode,
    forcePvOverlay: !!activeReportHoverMove && allowExplicitPvPreview,
    scoringMode,
    scoreTerritory: manualScoreEstimate.territory,
    deadStones: manualDeadStones,
    onToggleDeadStone: toggleManualDeadStone,
    onOpenGameReport: openGameReportFromBoard,
    onReviewGame: reviewGameFromBoard,
    // Focus mode is for the board alone, and on a phone every other tab lies
    // over the board, with the offer on top of both.
    hideReviewOffer: focusMode || (isMobile && mobileTab !== 'board'),
  }), [
    activeHoverMove,
    activeReportHoverMove,
    allowExplicitPvPreview,
    boardUiMode,
    focusMode,
    handlePvCommit,
    handlePvScroll,
    isMobile,
    manualDeadStones,
    manualScoreEstimate.territory,
    mobileTab,
    openGameReportFromBoard,
    pvOverlayEnabled,
    pvScrollHint,
    pvUpToMove,
    reviewGameFromBoard,
    scoringMode,
    setHoveredMove,
    toggleManualDeadStone,
  ]);
  const scoringToggleShortcut = layoutShortcutLabels['toggle-scoring'];
  const scorePanelProps = useMemo(() => ({
    active: scoringMode,
    disabled: isEditMode || isInsertMode || isSelectingRegionOfInterest,
    score: manualScoreEstimate,
    blackName,
    whiteName,
    deadStoneCount: manualDeadStones.size,
    shortcutLabel: scoringToggleShortcut,
    scoreMode: manualScoreMode,
    onToggle: toggleScoringMode,
    onAutoEstimate: autoEstimateDeadStones,
    onUseManualScore: useManualScore,
    canAutoEstimate: scoreEstimateSource !== null,
    estimateSource: scoreEstimateSource,
    onClear: clearManualDeadStones,
    onDone: finishScoring,
  }), [
    autoEstimateDeadStones,
    blackName,
    clearManualDeadStones,
    finishScoring,
    isEditMode,
    isInsertMode,
    isSelectingRegionOfInterest,
    manualDeadStones.size,
    manualScoreEstimate,
    manualScoreMode,
    scoreEstimateSource,
    scoringMode,
    scoringToggleShortcut,
    toggleScoringMode,
    useManualScore,
    whiteName,
  ]);

  const gamepadBlockedByOverlay = Boolean(
    // Every dialog, from the first-run chooser to a confirmation, is on the
    // dialog stack; a new one cannot be left out of this list. Batch review
    // and Progress keep their own store (store/studyDialogsStore).
    anyDialogOpen ||
    isStudyDialogOpen ||
    menuOpen ||
    viewMenuOpen ||
    (isMobile && libraryOpen)
  );
  const gamepadStatus = useGamepadNavigation({
    enabled:
      settings.gamepadNavigation &&
      !scoringMode &&
      !isSelectingRegionOfInterest &&
      !isInsertMode &&
      !isEditMode &&
      !gamepadBlockedByOverlay,
    handlers: {
      back: mode === 'play' ? handleUndo : navigateBack,
      forward: navigateForward,
      backFast: () => jumpBack(10),
      forwardFast: () => jumpForward(10),
      start: navigateStart,
      end: navigateEnd,
      branchPrev: () => switchBranch(-1),
      branchNext: () => switchBranch(1),
    },
  });

  /**
   * Name the tab after the game in it. Several of these are usually open at
   * once -- a review, a bot game, a drill -- and every one of them said just
   * "Web KaTrain". PB/PW are read raw rather than through the Black/White
   * fallbacks above, so an unnamed game falls back to the app name instead of
   * labelling every empty board "Black vs White".
   */
  const titleFileName = loadedLibraryFileName ?? loadedExternalFile?.name ?? null;
  const titleBlackName = getRootProp('PB');
  const titleWhiteName = getRootProp('PW');
  const titleGameName = getRootProp('GN');
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = buildDocumentTitle({
      fileName: titleFileName,
      blackName: titleBlackName,
      whiteName: titleWhiteName,
      gameName: titleGameName,
      dirty: currentGameDirty,
    });
    // Read off as strings rather than through getRootProp, which is rebuilt
    // every render and would re-run this on all of them.
  }, [currentGameDirty, titleBlackName, titleFileName, titleGameName, titleWhiteName]);
  const hasMoveTimes = useGameStore(selectHasMoveTimes);
  const desktopBottomControlsHeight =
    !isMobile && settings.showBoardControls && bottomBarOpen ? 'var(--ui-bar-height)' : '0px';
  const mobileControlBarShown = settings.showBoardControls && bottomBarOpen && mobileTab === 'board' && !reviewDocked;
  const mobileBottomControlsHeight =
    isMobile && mobileControlBarShown ? 'var(--ui-bar-height)' : '0px';

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--desktop-bottom-controls-height', desktopBottomControlsHeight);
    root.style.setProperty('--mobile-bottom-controls-height', mobileBottomControlsHeight);
    return () => {
      root.style.removeProperty('--desktop-bottom-controls-height');
      root.style.removeProperty('--mobile-bottom-controls-height');
    };
  }, [desktopBottomControlsHeight, mobileBottomControlsHeight]);

  // Built here, below every handler it hands on: they are read as values now.
  const commandPaletteArgs: Parameters<typeof buildCommandPaletteCommands>[0] = {
    t,
    setViewMenuOpen,
    setMenuOpen,
    setIsSettingsOpen,
    isGameAnalysisRunning,
    toast,
    updateSettings,
    isAnalysisMode,
    settings,
    updateControls,
    isInsertMode,
    isEditMode,
    isSelectingRegionOfInterest,
    setScoringMode,
    startQuickNewGame,
    openNewGameWithGuard,
    saveControlLabel,
    handleSaveCurrentSgf,
    handleOpenSaveToLibraryDialog,
    handleLoadClick,
    openPhotoBoard,
    setIsKifuPrintOpen,
    handlePasteSgfShortcut,
    handleCopySgf,
    handleExportBoardImage,
    handleCopyBoardImage,
    handleCopyBoardText,
    handleCopyShareLink,
    openGameNotesSearch,
    historyNavigation,
    mode,
    handleUndo,
    navigateBack,
    navigateForward,
    navigateStart,
    navigateEnd,
    branchInfo,
    switchBranch,
    undoToBranchPoint,
    currentNode,
    undoToMainBranch,
    makeCurrentNodeMainBranch,
    mistakeNavigation,
    findMistake,
    guidedReview,
    openGuidedReview,
    readFirst,
    mistakeDrill,
    stopMistakeDrill,
    startMistakeDrill,
    libraryOpen,
    handleToggleLibrary,
    showSidebar,
    handleToggleSidebar,
    runMoveTreeCommand,
    focusMode,
    toggleFocusMode,
    pinCurrentVariation,
    pinnedVariations,
    recallVariation,
    unpinVariation,
    clearPinnedVariations,
    topBarOpen,
    handleToggleTopBar,
    bottomBarOpen,
    handleToggleBottomBar,
    toggleAnalysisMode,
    analyzeExtra,
    analyzeTenuki,
    isTeachMode,
    toggleTeachMode,
    shapeCoachEnabled,
    toggleShapeCoach,
    stopGameAnalysis,
    startFastGameAnalysis,
    setIsGameReportOpen,
    setIsScoreQuizOpen,
    setIsTournamentOpen,
    setIsProGamesOpen,
    setIsLessonsOpen,
    setIsGuessMoveOpen,
    practiceDue,
    setIsPracticeOpen,
    setIsProblemOpen,
    setIsGameAnalysisOpen,
    setIsTsumegoFrameOpen,
    passTurn,
    requestAiMove,
    isAiPlaying,
    aiColor,
    handlePlayFromHere,
    rotateBoard,
    handleResign,
    scoringMode,
    toggleScoringMode,
    autoEstimateDeadStones,
    clearManualDeadStones,
    setManualScoreMode,
    toggleEditMode,
    selectEditTool,
    openCurrentNoteEditor,
    setFirstRunChooser,
    setIsKeyboardHelpOpen,
    openShortcutSettings,
    setIsAboutOpen,
  };

  /** Start the game New Game was filled in for. */
  const startNewGameFromDialog = (
    { komi: nextKomi, rules, info, aiConfig, timerConfig, boardSize: nextBoardSize, handicap: nextHandicap, setupPosition, teachMode }: Parameters<DialogHostActions['startNewGame']>[0]
  ) => {
    startNewGame({ komi: nextKomi, rules, boardSize: nextBoardSize, handicap: nextHandicap });
    if (setupPosition.enabled) {
      updateSettings({ setupPositionMove: setupPosition.untilMove, setupPositionAdvantage: setupPosition.targetAdvantage });
      generateSetupPosition({ untilMove: setupPosition.untilMove, targetAdvantage: setupPosition.targetAdvantage });
    }
    setLoadedLibraryFile(null);
    setRootProperty('PB', info.blackName);
    setRootProperty('PW', info.whiteName);
    setRootProperty('BR', info.blackRank);
    setRootProperty('WR', info.whiteRank);
    setRootProperty('EV', info.event);
    setRootProperty('DT', info.date);
    setRootProperty('PC', info.place);
    setRootProperty('GN', info.gameName);
    const timerEnabled = timerConfig.mode === 'byo-yomi';
    const safeMainTimeMinutes = Number.isFinite(timerConfig.mainTimeMinutes)
      ? Math.max(0, timerConfig.mainTimeMinutes)
      : 0;
    const safeByoLengthSeconds = Number.isFinite(timerConfig.byoLengthSeconds)
      ? Math.max(1, Math.floor(timerConfig.byoLengthSeconds))
      : 1;
    const safeByoPeriods = Number.isFinite(timerConfig.byoPeriods)
      ? Math.max(1, Math.floor(timerConfig.byoPeriods))
      : 1;
    const timerSettings = timerEnabled
      ? {
        timerMainTimeMinutes: safeMainTimeMinutes,
        timerByoLengthSeconds: safeByoLengthSeconds,
        timerByoPeriods: safeByoPeriods,
      }
      : {
        timerMainTimeMinutes: 0,
        timerByoLengthSeconds: 0,
        timerByoPeriods: 0,
        timerMinimalUseSeconds: 0,
      };
    updateSettings({
      aiStrategy: aiConfig.aiStrategy,
      aiRankKyu: aiConfig.aiRankKyu,
      aiScoreLossStrength: aiConfig.aiScoreLossStrength,
      aiPolicyOpeningMoves: aiConfig.aiPolicyOpeningMoves,
      aiWeightedPickOverride: aiConfig.aiWeightedPickOverride,
      aiWeightedWeakenFac: aiConfig.aiWeightedWeakenFac,
      aiWeightedLowerBound: aiConfig.aiWeightedLowerBound,
      aiPickPickOverride: aiConfig.aiPickPickOverride,
      aiPickPickN: aiConfig.aiPickPickN,
      aiPickPickFrac: aiConfig.aiPickPickFrac,
      aiLocalPickOverride: aiConfig.aiLocalPickOverride,
      aiLocalStddev: aiConfig.aiLocalStddev,
      aiLocalPickN: aiConfig.aiLocalPickN,
      aiLocalPickFrac: aiConfig.aiLocalPickFrac,
      aiLocalEndgame: aiConfig.aiLocalEndgame,
      aiTenukiPickOverride: aiConfig.aiTenukiPickOverride,
      aiTenukiStddev: aiConfig.aiTenukiStddev,
      aiTenukiPickN: aiConfig.aiTenukiPickN,
      aiTenukiPickFrac: aiConfig.aiTenukiPickFrac,
      aiTenukiEndgame: aiConfig.aiTenukiEndgame,
      aiInfluencePickOverride: aiConfig.aiInfluencePickOverride,
      aiInfluencePickN: aiConfig.aiInfluencePickN,
      aiInfluencePickFrac: aiConfig.aiInfluencePickFrac,
      aiInfluenceThreshold: aiConfig.aiInfluenceThreshold,
      aiInfluenceLineWeight: aiConfig.aiInfluenceLineWeight,
      aiInfluenceEndgame: aiConfig.aiInfluenceEndgame,
      aiTerritoryPickOverride: aiConfig.aiTerritoryPickOverride,
      aiTerritoryPickN: aiConfig.aiTerritoryPickN,
      aiTerritoryPickFrac: aiConfig.aiTerritoryPickFrac,
      aiTerritoryThreshold: aiConfig.aiTerritoryThreshold,
      aiTerritoryLineWeight: aiConfig.aiTerritoryLineWeight,
      aiTerritoryEndgame: aiConfig.aiTerritoryEndgame,
      aiJigoTargetScore: aiConfig.aiJigoTargetScore,
      aiOwnershipMaxPointsLost: aiConfig.aiOwnershipMaxPointsLost,
      aiOwnershipSettledWeight: aiConfig.aiOwnershipSettledWeight,
      aiOwnershipOpponentFac: aiConfig.aiOwnershipOpponentFac,
      aiOwnershipMinVisits: aiConfig.aiOwnershipMinVisits,
      aiOwnershipAttachPenalty: aiConfig.aiOwnershipAttachPenalty,
      aiOwnershipTenukiPenalty: aiConfig.aiOwnershipTenukiPenalty,
      ...timerSettings,
    });
    const opponent = aiConfig.opponent === 'none' ? null : aiConfig.opponent;
    // A clock chosen here is meant to run. Every game started paused,
    // and the only start control is a small ▶ that phones under 430px
    // do not show: a "5 × 30s" game never spent a second. A generated
    // opening still waits, so its engine moves are not charged.
    useGameStore.setState({
      isAiPlaying: !!opponent,
      aiColor: opponent,
      ...(timerEnabled && !setupPosition.enabled ? { timerPaused: false } : {}),
    });
    // Only when it changes: toggleTeachMode also switches analysis on,
    // and calling it for a box that was already ticked would turn the
    // mode straight back off.
    if (teachMode !== useGameStore.getState().isTeachMode) {
      useGameStore.getState().toggleTeachMode();
    }
    const after = useGameStore.getState();
    if (after.isAiPlaying && after.aiColor === after.currentPlayer) {
      after.scheduleAiMove();
    }
    markCurrentGameCleanAndClearAutoSave();
  };

  // What the dialogs need from the shell; see DialogHost. The command list is
  // built only while the palette is open, from the state at that moment.
  const dialogActions: DialogHostActions = {
    toast,
    returnHome: () => setMobileHomeOpen(true),
    openSgfFile: handleLoadClick,
    openShortcutSettings,
    setReportHoverMove,
    getCommandPaletteCommands: () => buildCommandPaletteCommands(commandPaletteArgs),
    restoreAutoSave: restoreAutoSavedGame,
    discardAutoSave: discardAutoSaveRecovery,
    unsavedSaveTarget: loadedLibraryFileId ? 'library' : 'download',
    chooseUnsavedChanges: handleUnsavedChangesChoice,
    playTournamentGame: handlePlayTournamentGame,
    playGauntletGame: handlePlayGauntletGame,
    loadProGame: handleLoadProGame,
    importPhotoSgf: handlePhotoBoardImport,
    addPhotoSetupStones: handlePhotoBoardAddSetup,
    playPhotoMove: handlePhotoBoardPlayMove,
    submitPastedSgf: (text, signal) => handleOpenSgfFromText(text, { notifyFailure: false, signal }),
    saveToLibrary: handleSaveCopyToLibrary,
    newGameDefaults: (preset) => ({
      info: defaultGameInfo,
      aiConfig: preset ? firstGameAiConfig(preset) : defaultAiConfig,
      timerConfig: preset ? defaultNewGameTimer(settings, { firstGame: true }) : defaultTimerConfig,
    }),
    startNewGame: startNewGameFromDialog,
    chooseFirstRunLevel,
    skipFirstRun: skipFirstRunChooser,
    confirmResign,
    confirmClearAnalysisCache,
  };

  return (
    <div
      className="relative flex flex-col h-screen h-[100dvh] overflow-hidden app-root ui-root font-sans mobile-safe-inset"
      onDragEnter={handleAppDragEnter}
      onDragLeave={handleAppDragLeave}
      onDragOver={handleAppDragOver}
      onDrop={handleAppDrop}
    >
      <BoardAnnouncer boardSize={boardSize} />

      <input type="file" ref={fileInputRef} onChange={handleFileChange} className="hidden" accept={mainFileInputAccept} />

      {isFileDragActive && (
        <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-none">
          <div className="rounded-xl border-2 border-dashed border-[var(--ui-accent)] px-6 py-4 text-center ui-panel">
            <div className="text-sm font-semibold text-[var(--ui-accent)]">{t('toast.dropOverlay.title')}</div>
            <div className="text-xs ui-text-faint">{t('toast.dropOverlay.detail')}</div>
          </div>
        </div>
      )}

      <MenuDrawer
        open={menuOpen && isMobile}
        onClose={() => setMenuOpen(false)}
        initialFocusInputMode={menuFocusInputMode}
        onHome={openMobileHome}
        onQuickNewGame={() => void startQuickNewGame()}
        onNewGame={() => void openNewGameWithGuard()}
        onSave={handleSaveCurrentSgf}
        saveLabel={saveControlLabel}
        onSaveToLibrary={handleOpenSaveToLibraryDialog}
        onLoad={handleLoadClick}
        onScanBoard={() => openPhotoBoard()}
        onScoreQuiz={() => setIsScoreQuizOpen(true)}
        onRankLadder={() => setIsTournamentOpen(true)}
        onProGames={() => setIsProGamesOpen(true)}
        onBatchReview={openBatchReview}
        onProgress={openProgress}
        onLessons={() => setIsLessonsOpen(true)}
        onGuessMove={() => setIsGuessMoveOpen(true)}
        onDrillMistakes={() => startMistakeDrill('both')}
        onPractice={() => setIsPracticeOpen(true)}
        practiceDueCount={practiceDue.dueCount}
        onProblem={() => setIsProblemOpen(true)}
        onCopy={handleCopySgf}
        onCopyText={() => { void handleCopyBoardText(); }}
        onCopyShareLink={() => { void handleCopyShareLink(); }}
        onCopyBoardImage={() => { void handleCopyBoardImage(); }}
        onPaste={handlePasteSgf}
        onSettings={() => setIsSettingsOpen(true)}
        onCommandPalette={() => setIsCommandPaletteOpen(true)}
        onKeyboardHelp={openKeyboardHelp}
        onAbout={openAbout}
        appLocale={settings.appLocale}
        onLocaleChange={(appLocale) => updateSettings({ appLocale })}
        quickNewGameBoardSize={settings.defaultBoardSize}
          quickNewGameHandicap={settings.defaultHandicap}
        recentItems={recentItems.games}
        recentKind={recentItems.kind}
        onOpenRecent={handleOpenRecent}
      />

      {isMobile && (
        <MobileHome
          open={mobileHomeOpen}
          // The home screen is translated; an unnamed side is named in its language.
          blackName={getRootProp('PB') || t('common.black')}
          whiteName={getRootProp('PW') || t('common.white')}
          boardSize={boardSize}
          moveCount={currentMoveNumber}
          totalMoveCount={totalMovesInCurrentLine}
          engineMeta={engineMeta}
          gamepadName={gamepadStatus.connected ? gamepadStatus.name : null}
          gamepadCount={gamepadStatus.count}
          recentItems={recentItems.games}
          recentKind={recentItems.kind}
          onClose={closeMobileHome}
          onGamepadNavigationDisable={handleDisableGamepadNavigation}
          quickNewGameBoardSize={settings.defaultBoardSize}
          quickNewGameHandicap={settings.defaultHandicap}
          onQuickNewGame={() => void startQuickNewGame()}
          onLessons={() => {
            closeMobileHome();
            openDialog('lessons', { returnHome: true });
          }}
          practiceDueCount={practiceDue.dueCount}
          practiceCardCount={practiceDue.cardCount}
          onPractice={() => {
            closeMobileHome();
            openDialog('practice', { returnHome: true });
          }}
          onNewGame={() => {
            closeMobileHome();
            void openNewGameWithGuard();
          }}
          onOpenSgf={() => {
            closeMobileHome();
            handleLoadClick();
          }}
          onScanBoard={() => {
            closeMobileHome();
            openPhotoBoard();
          }}
          onSaveToLibrary={() => {
            closeMobileHome();
            handleOpenSaveToLibraryDialog();
          }}
          onCopySgf={() => {
            closeMobileHome();
            void handleCopySgf();
          }}
          onPasteSgf={() => {
            closeMobileHome();
            void handlePasteSgf();
          }}
          onOpenLibrary={() => {
            closeMobileHome();
            handleMobileTabChange('library');
          }}
          onOpenReport={() => {
            closeMobileHome();
            setIsGameReportOpen(true);
          }}
          onOpenSettings={() => {
            closeMobileHome();
            setIsSettingsOpen(true);
          }}
          onOpenRecent={(item) => {
            closeMobileHome();
            void handleOpenRecent(item);
          }}
        />
      )}

      {isDesktop && (
        <Suspense fallback={<div className="flex h-dvh items-center justify-center ui-text-faint">{t('toast.loadingWorkspace')}</div>}>
          <DesktopDashboard
            board={
              <div className="relative flex h-full min-h-0 w-full min-w-0">
                <GoBoard {...boardProps} />
              </div>
            }
            boardControls={
              <>
                {/* Edit and scoring are mutually exclusive; hide the idle launcher for
                    whichever mode is inactive so the strip stays a single row. */}
                {!scoringMode && <EditToolbar isMobile={false} analysisCommandBarVisible={false} docked />}
                {!isEditMode && <ManualScorePanel
                  {...scorePanelProps}
                  isCompact={false}
                  commandBarOffset={false}
                  docked
                />}
              </>
            }
            blackName={blackName}
            whiteName={whiteName}
            blackRank={blackRank}
            whiteRank={whiteRank}
            capturedBlack={capturedBlack}
            capturedWhite={capturedWhite}
            komi={komi}
            boardSize={boardSize}
            handicap={handicap}
            rules={settings.gameRules}
            result={endResult}
            currentPlayer={currentPlayer}
            moveCount={currentMoveNumber}
            totalMoves={totalMovesInCurrentLine}
            loadedFileName={loadedLibraryFileName ?? loadedExternalFile?.name ?? null}
            gameTitle={gameSubject({ fileName: titleFileName, blackName: titleBlackName, whiteName: titleWhiteName, gameName: titleGameName })}
            dirty={currentGameDirty}
            drillHidesAnswer={drillHidesAnswer}
            hoveredCandidateKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
            onHoverCandidate={setCandidateHoverMove}
            branchInfo={branchInfo}
            showAnalysis={isAnalysisMode || mode === 'analyze'}
            engineState={engineActivity.state}
            enginePillLabel={engineActivity.label}
            engineMetaTitle={engineMetaTitle}
            engineBackend={engineBackend ?? ''}
            engineModelLabel={engineModelLabel ?? ''}
            analysisCacheSize={analysisCacheSize}
            mode={mode}
            setMode={setMode}
            isContinuousAnalysis={isContinuousAnalysis}
            toggleContinuousAnalysis={toggleContinuousAnalysis}
            settings={settings}
            updateControls={updateControls}
            updateSettings={updateSettings}
            isInsertMode={isInsertMode}
            insertProgress={insertProgress}
            toggleInsertMode={toggleInsertMode}
            isSelectingRegionOfInterest={isSelectingRegionOfInterest}
            startSelectRegionOfInterest={startSelectRegionOfInterest}
            focusMode={focusMode}
            libraryOpen={libraryOpen && !focusMode}
            setLibraryOpen={setLibraryOpen}
            libraryWidth={leftPanelWidth}
            hasMoveTimes={hasMoveTimes}
            libraryPanel={libraryOpen && !focusMode ? (
              <Suspense fallback={<LibraryPanelLoading />}>
                <LibraryPanel
                  open
                  onClose={handleCloseLibrary}
                  docked
                  getCurrentSgf={generateCurrentSgf}
                  legacyGameEncoding={settings.legacyGameEncoding}
                  onLoadSgf={handleLoadFromLibrary}
                  onToast={toast}
                  onOpenPhotoBoard={openPhotoBoard}
                  onLibraryUpdated={handleLibraryUpdated}
                  onCurrentSaved={markCurrentGameCleanAndClearAutoSave}
                  loadedFileId={loadedLibraryFileId}
                  loadedFileDirty={currentGameDirty}
                  onLoadedFileChange={handleLibraryLoadedFileChange}
                  externalFileUpdate={externalLibraryFileUpdate}
                  externalItemCreate={externalLibraryItemCreate}
                  showCloseButtonOnDesktop
                />
              </Suspense>
            ) : null}
            sidebarOpen={showSidebar && !focusMode}
            setSidebarOpen={setShowSidebar}
            isGameAnalysisRunning={isGameAnalysisRunning}
            gameAnalysisType={gameAnalysisType}
            gameAnalysisDone={gameAnalysisDone}
            gameAnalysisTotal={gameAnalysisTotal}
            startQuickGameAnalysis={startQuickGameAnalysis}
            startFastGameAnalysis={startFastGameAnalysis}
            stopGameAnalysis={stopGameAnalysis}
            onClearAnalysisCache={requestClearAnalysisCache}
            onOpenGameReport={() => setIsGameReportOpen(true)}
            onReviewGame={openGuidedReview}
            onChooseModel={openModelSettings}
            navigateBack={navigateBack}
            navigateForward={insertGuarded(navigateForward)}
            canNavigateBack={historyNavigation.back}
            canNavigateForward={historyNavigation.forward}
            navigateStart={insertGuarded(navigateStart)}
            navigateEnd={insertGuarded(navigateEnd)}
            navigateToMove={insertGuarded(navigateToMove)}
            jumpBack={() => jumpBack(10)}
            jumpForward={insertGuarded(() => jumpForward(10))}
            findMistake={insertGuarded((dir: number) => findMistake(dir > 0 ? 'redo' : 'undo'))}
            canFindPreviousMistake={mistakeNavigation.previous}
            canFindNextMistake={mistakeNavigation.next}
            rotateBoard={rotateBoard}
            switchBranch={insertGuarded(switchBranch)}
            undoToBranchPoint={insertGuarded(undoToBranchPoint)}
            makeCurrentNodeMainBranch={insertGuarded(makeCurrentNodeMainBranch)}
            passTurn={passTurn}
            onUndo={handleUndo}
            onAiMove={requestAiMove}
            onResign={handleResign}
            onPlayBest={playBestAnalysisMove}
            engineOpponent={isAiPlaying ? aiColor : null}
            onPlayFromHere={handlePlayFromHere}
            isTeachMode={isTeachMode}
            onToggleTeachMode={toggleTeachMode}
            onNewGame={() => void openNewGameWithGuard()}
            onLessons={() => setIsLessonsOpen(true)}
            onPractice={() => setIsPracticeOpen(true)}
            practiceDueCount={practiceDue.dueCount}
            practiceCardCount={practiceDue.cardCount}
            onDrillMistakes={() => startMistakeDrill('both')}
            onGuessMove={() => setIsGuessMoveOpen(true)}
            onProblem={() => setIsProblemOpen(true)}
            onScoreQuiz={() => setIsScoreQuizOpen(true)}
            onRankLadder={() => setIsTournamentOpen(true)}
            onProGames={() => setIsProGamesOpen(true)}
            onBatchReview={openBatchReview}
            onProgress={openProgress}
            onSaveSgf={handleSaveCurrentSgf}
            saveLabel={loadedLibraryFileId ? t('palette.cmd.saveToLibrary') : t('dashboard.saveSgf')}
            onDownloadSgf={handleDownloadSgf}
            onCopySgf={handleCopySgf}
            onCopyBoardText={() => { void handleCopyBoardText(); }}
            onCopyShareLink={() => { void handleCopyShareLink(); }}
            onCopyBoardImage={() => { void handleCopyBoardImage(); }}
            onExportBoardImage={() => { void handleExportBoardImage(); }}
            onPrintKifu={() => setIsKifuPrintOpen(true)}
            onSaveToLibrary={handleOpenSaveToLibraryDialog}
            onLoadSgf={handleLoadClick}
            onPasteSgf={handlePasteSgf}
            onScanBoard={(returnFocus) => openPhotoBoard(null, returnFocus)}
            onSettings={() => setIsSettingsOpen(true)}
            onCommandPalette={() => setIsCommandPaletteOpen(true)}
            onKeyboardHelp={openKeyboardHelp}
            onFindNotes={openGameNotesSearch}
            onAbout={openAbout}
            toast={toast}
            headerNotification={
              notification && notification.type !== 'error' ? (
                <NotificationToast
                  notification={notification}
                  onClose={clearNotification}
                  onHoldChange={setNotificationHeld}
                  onUndo={undoEditFromToast}
                  commandBarVisible={false}
                  placement="desktop-header"
                />
              ) : null
            }
          />
          {/* Errors stay an overlay below the header: they never auto-dismiss,
              carry a Copy action, and need more than one line. */}
          {notification && notification.type === 'error' && (
            <NotificationToast
              notification={notification}
              onClose={clearNotification}
              onHoldChange={setNotificationHeld}
              onUndo={undoEditFromToast}
              commandBarVisible={false}
              placement="desktop-dashboard"
            />
          )}
        </Suspense>
      )}

      {!isDesktop && (
      <div className="flex flex-1 min-h-0 min-w-0 w-full overflow-hidden">
        {libraryOpen && !focusMode ? (
          <Suspense fallback={<LibraryPanelLoading isMobile={isMobile} />}>
            <LibraryPanel
              open
              onClose={handleCloseLibrary}
              docked={isDesktop}
              width={leftPanelWidth}
              getCurrentSgf={generateCurrentSgf}
              legacyGameEncoding={settings.legacyGameEncoding}
              onLoadSgf={handleLoadFromLibrary}
              onToast={toast}
              onOpenPhotoBoard={openPhotoBoard}
              isMobile={isMobile}
              onLibraryUpdated={handleLibraryUpdated}
              onCurrentSaved={markCurrentGameCleanAndClearAutoSave}
              loadedFileId={loadedLibraryFileId}
              loadedFileDirty={currentGameDirty}
              onLoadedFileChange={handleLibraryLoadedFileChange}
              externalFileUpdate={externalLibraryFileUpdate}
              externalItemCreate={externalLibraryItemCreate}
            />
          </Suspense>
        ) : null}

        {/* Covered board content is inert and can be squeezed to zero width.
            Keep panel notifications outside it so they remain announced and usable. */}
        {notification && (rightPanelOpen || (libraryOpen && !focusMode)) && (
          <NotificationToast
            notification={notification}
            onClose={clearNotification}
            onHoldChange={setNotificationHeld}
            onUndo={undoEditFromToast}
            placement="mobile-panel"
          />
        )}

        {/* Main board column — a <main> landmark so assistive tech can skip
            straight here. This layout previously exposed no main/header at all,
            leaving the tab bar as its only landmark. */}
        <main
          className={['flex flex-col flex-1 min-w-0 min-h-0 w-full max-w-full relative', isMobile ? 'mobile-safe-bottom' : ''].join(' ')}
          /* Tree and Review cover this screen with a full-viewport panel, and
             Library covers it with its own drawer and scrim. Neither took it out
             of the tab order or the accessibility tree, so controls a user
             cannot see stayed reachable behind them. No isMobile guard here:
             <main> only renders in the mobile shell, and combining both flags is
             what made so much of this layout unreachable in the first place. */
          inert={rightPanelOpen || (libraryOpen && !focusMode)}
          style={isMobile ? { paddingBottom: 'calc(var(--mobile-tabbar-height) + var(--mobile-bottom-controls-height, 0px) + env(safe-area-inset-bottom))' } : undefined}
        >
          {/* The mobile shell has no visible app title to promote, so the page's
              top-level heading is screen-reader only. */}
          <h1 className="sr-only">Web KaTrain</h1>
          {topBarOpen && !focusMode && (
            <TopControlBar
              settings={settings}
              updateControls={updateControls}
              updateSettings={updateSettings}
              regionOfInterest={regionOfInterest}
              setRegionOfInterest={setRegionOfInterest}
              isInsertMode={isInsertMode}
            insertProgress={insertProgress}
              isEditMode={isEditMode}
              isAnalysisMode={isAnalysisMode}
              toggleAnalysisMode={toggleAnalysisMode}
              engineDot={engineDot}
              viewMenuOpen={viewMenuOpen}
              setViewMenuOpen={setViewMenuOpen}
              analyzeExtra={analyzeExtra}
              startSelectRegionOfInterest={startSelectRegionOfInterest}
              cancelSelectRegionOfInterest={cancelSelectRegionOfInterest}
              isSelectingRegionOfInterest={isSelectingRegionOfInterest}
              resetCurrentAnalysis={resetCurrentAnalysis}
              clearAnalysisCache={requestClearAnalysisCache}
              canStopAnalysis={canStopAnalysis}
              canResetAnalysis={canResetAnalysis}
              canClearAnalysisCache={canClearAnalysisCache}
              toggleInsertMode={toggleInsertMode}
              selfplayToEnd={selfplayToEnd}
              toggleContinuousAnalysis={toggleContinuousAnalysis}
              makeAiMove={requestAiMove}
              rotateBoard={rotateBoard}
              toggleTeachMode={toggleTeachMode}
              isTeachMode={isTeachMode}
              isGameAnalysisRunning={isGameAnalysisRunning}
              gameAnalysisType={gameAnalysisType}
              startQuickGameAnalysis={startQuickGameAnalysis}
              startFastGameAnalysis={startFastGameAnalysis}
              stopGameAnalysis={stopGameAnalysis}
              setIsGameAnalysisOpen={setIsGameAnalysisOpen}
              setIsGameReportOpen={setIsGameReportOpen}
              onOpenTsumegoFrame={() => setIsTsumegoFrameOpen(true)}
              onOpenMenu={(inputMode) => {
                setMenuFocusInputMode(inputMode);
                setMenuOpen(true);
              }}
              onQuickNewGame={() => void startQuickNewGame()}
              onNewGame={() => void openNewGameWithGuard()}
              onSaveSgf={handleSaveCurrentSgf}
              saveTitle={saveControlLabel}
              onSaveToLibrary={handleOpenSaveToLibraryDialog}
              onLoadSgf={handleLoadClick}
              onCopySgf={handleCopySgf}
              onPasteSgf={handlePasteSgf}
              onScanBoard={() => openPhotoBoard()}
              onSettings={() => setIsSettingsOpen(true)}
              onCommandPalette={() => setIsCommandPaletteOpen(true)}
              onKeyboardHelp={openKeyboardHelp}
              onAbout={openAbout}
              engineMeta={engineMeta}
              engineMetaTitle={engineMetaTitle}
              engineError={engineError}
              isMobile={isMobile}
              analysisCommandBarVisible={showBoardAnalysisCommandBar}
            />
          )}

          {/* Board */}
          <div
            ref={boardShellRef}
            className={[
              'flex-1 flex flex-col justify-center ui-bg overflow-hidden relative',
              isMobile ? 'mobile-board-shell p-2 sm:p-3 pb-0' : 'p-4 xl:p-6',
              isMobile && isEditMode ? 'mobile-board-shell--edit' : '',
              isMobile && scoringMode ? 'mobile-board-shell--scoring' : '',
            ].filter(Boolean).join(' ')}
            style={{ '--board-tool-offset-y': `${boardToolOffsetY}px` } as React.CSSProperties}
          >
            {notification && !rightPanelOpen && !(libraryOpen && !focusMode) && (
              <NotificationToast
                notification={notification}
                onClose={clearNotification}
                onHoldChange={setNotificationHeld}
                onUndo={undoEditFromToast}
                commandBarVisible={showBoardAnalysisCommandBar}
              />
            )}
            {/* Edit and scoring are mutually exclusive; on mobile the compact score bar
                docks at the bottom, so hide the bottom Edit launcher while scoring. */}
            {!(isMobile && scoringMode) && (
              <EditToolbar isMobile={isMobile} analysisCommandBarVisible={showBoardAnalysisCommandBar} hideIdleLauncher={isMobile} />
            )}
            <ManualScorePanel
              {...scorePanelProps}
              isCompact={isMobile}
              hideLauncher={isMobile}
              commandBarOffset={showBoardAnalysisCommandBar}
            />
            <div
              ref={analysisCommandBarRef}
              className={analysisCommandBarSlotClass}
            >
              {!mobileContextToolActive && !reviewDocked && <LiveAnalysisCommandBar
                mode={mode}
                isAnalysisMode={isAnalysisMode}
                showLiveToggle={!topBarOpen}
                statusText={statusText}
                engineDot={engineDot}
                engineStatus={engineStatus}
                engineError={engineError}
                engineBackend={engineBackend}
                engineModelLabel={engineModelLabel}
                requestedBackend={settings.katagoBackend}
                modelUrl={settings.katagoModelUrl}
                analysisControls={modeControls}
                updateControls={updateControls}
                toggleAnalysisMode={toggleAnalysisMode}
                isGameAnalysisRunning={isGameAnalysisRunning}
                gameAnalysisType={gameAnalysisType}
                gameAnalysisDone={gameAnalysisDone}
                gameAnalysisTotal={gameAnalysisTotal}
                startFastGameAnalysis={startFastGameAnalysis}
                stopGameAnalysis={stopGameAnalysis}
                onOpenGameReport={() => setIsGameReportOpen(true)}
                compact={mobileAnalysisCompact}
                onToggleCompact={mobileAnalysisFoldable ? toggleMobileAnalysisCompact : undefined}
                compactSlot={isAnalysisMode && !isEditMode && !scoringMode ? (
                  <CandidatePvTiles
                    pinnedKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
                    onPin={setCandidateHoverMove}
                  />
                ) : null}
              />}
            </div>
            {isMobile && !mobileAnalysisCompact && showBoardAnalysisCommandBar && isAnalysisMode && !isEditMode && !scoringMode && (
              <CandidatePvTiles
                pinnedKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
                onPin={setCandidateHoverMove}
              />
            )}
            {showMobileMatchStrip && !reviewDocked && (
              <MobileMatchStrip
                currentPlayer={currentPlayer}
                blackName={blackName}
                whiteName={whiteName}
                blackRank={blackRank}
                whiteRank={whiteRank}
                capturedBlack={capturedBlack}
                capturedWhite={capturedWhite}
                boardSize={boardSize}
                komi={komi}
                handicap={handicap}
              />
            )}
            <div
              // Only a tab panel on mobile: on desktop there is no tab bar, so the role
              // and the aria-labelledby would point at tabs that are not rendered.
              {...(isMobile ? { role: 'tabpanel', id: MOBILE_TAB_PANEL_IDS.board, 'aria-labelledby': mobileTabId('board') } : {})}
              data-board-tooltip-boundary="true"
              className={[
                'mobile-board-canvas flex-1 flex justify-center min-h-0 min-w-0 relative',
                // On mobile the Score (top-left) and Edit (bottom-left) launchers float
                // over the board shell. Reserve vertical clearance so the board never
                // grows under them and covers the corner coordinates / play area.
                // When the Edit toolbar is expanded it becomes a taller bottom strip, and
                // the active scoring bar docks at the bottom too — reserve extra bottom
                // space in both cases so the whole board stays visible above them.
                // Portrait only: in landscape the board is height-limited and centered with
                // the launchers in the side margins, so vertical padding there would just
                // squash/clip the board.
                // The padding is what places the board, not alignment: the board shell
                // takes the canvas's content box exactly, so align-items has no free
                // space to distribute and portrait:items-start moved nothing in any of
                // the three states. Shrinking the box with pb-44 / pb-52 is what lifts
                // the board clear of the edit and scoring strips.
                !isMobile
                  ? 'items-center'
                  : isEditMode
                    ? 'mobile-board-canvas--edit items-center portrait:pt-2 portrait:pb-44'
                    : scoringMode
                      ? 'mobile-board-canvas--scoring items-center portrait:pt-2 portrait:pb-52'
                      // The folded analysis row exists because this screen is
                      // short; the 24px bands are for launchers a phone no
                      // longer shows, so hand them to the board.
                      : reviewDocked || (mobileAnalysisCompact && showBoardAnalysisCommandBar)
                        ? 'items-center portrait:py-1'
                        : 'items-center portrait:py-6',
              ].join(' ')}
            >
              <GoBoard {...boardProps} reviewDock={reviewDock} />
            </div>
            {reviewDocked && <div ref={setReviewDock} className="review-dock" data-review-dock="true" />}
          </div>


        </main>

        <RightPanel
          hoveredCandidateKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
          onHoverCandidate={setCandidateHoverMove}
          open={rightPanelOpen}
          onClose={handleCloseRightPanel}
          width={isDesktop ? rightPanelWidth : undefined}
          showOnDesktop={showSidebar && !focusMode}
          mode={mode}
          setMode={setMode}
          modePanels={modePanels}
          analysisControls={modeControls}
          updatePanels={updatePanels}
          updateControls={updateControls}
          rootNode={rootNode}
          isGameAnalysisRunning={isGameAnalysisRunning}
          gameAnalysisType={gameAnalysisType}
          gameAnalysisDone={gameAnalysisDone}
          gameAnalysisTotal={gameAnalysisTotal}
          startQuickGameAnalysis={startQuickGameAnalysis}
          startFastGameAnalysis={startFastGameAnalysis}
          stopGameAnalysis={stopGameAnalysis}
          clearAnalysisCache={requestClearAnalysisCache}
          analysisCacheSize={analysisCacheSize}
          onOpenGameAnalysis={() => setIsGameAnalysisOpen(true)}
          onOpenGameReport={() => setIsGameReportOpen(true)}
          onReviewGame={openGuidedReview}
          onChooseModel={openModelSettings}
          currentPlayer={currentPlayer}
          navigateStart={navigateStart}
          navigateEnd={navigateEnd}
          switchBranch={switchBranch}
          switchToBranchIndex={switchToBranchIndex}
          undoToBranchPoint={undoToBranchPoint}
          undoToMainBranch={undoToMainBranch}
          makeCurrentNodeMainBranch={makeCurrentNodeMainBranch}
          isInsertMode={isInsertMode}
          toast={toast}
          engineDot={engineDot}
          engineMeta={engineMeta}
          engineMetaTitle={engineMetaTitle}
          engineStatus={engineStatus}
          engineError={engineError}
          engineBackend={engineBackend}
          engineModelLabel={engineModelLabel}
          requestedBackend={settings.katagoBackend}
          modelUrl={settings.katagoModelUrl}
          statusText={statusText}
          lockAiDetails={lockAiDetails}
          currentNode={currentNode}
          currentMoveInsight={currentMoveInsight}
          shapeCoachEnabled={shapeCoachEnabled}
          onToggleShapeCoach={toggleShapeCoach}
          noteFocusRequest={noteFocusRequest}
          onFindNotes={openGameNotesSearch}
          isMobile={isMobile}
          activeMobileTab={mobileTab}
          showAnalysisSection={!isDesktop}
        />


        {isMobile && !focusMode && (
          <div className="fixed bottom-0 left-0 right-0 z-[44] flex flex-col pointer-events-none">
            <div className="mobile-bottom-dock pointer-events-auto bg-[var(--ui-bar)] border-t border-[var(--ui-border)] divide-y divide-[var(--ui-border)]">
              {mobileControlBarShown && (
                <div className="[&>div]:border-t-0 [&>div]:bg-transparent">
                  <BottomControlBar
                    passTurn={passTurn}
                    navigateBack={navigateBack}
                    navigateForward={navigateForward}
                    canNavigateBack={historyNavigation.back}
                    canNavigateForward={historyNavigation.forward}
                    navigateToMove={navigateToMove}
                    navigateStart={navigateStart}
                    navigateEnd={navigateEnd}
                    branchInfo={branchInfo}
                    switchBranch={switchBranch}
                    switchToBranchIndex={switchToBranchIndex}
                    findMistake={findMistake}
                    canFindPreviousMistake={mistakeNavigation.previous}
                    canFindNextMistake={mistakeNavigation.next}
                    rotateBoard={rotateBoard}
                    currentPlayer={currentPlayer}
                    currentMoveNumber={currentMoveNumber}
                    totalMovesInCurrentLine={totalMovesInCurrentLine}
                    boardSize={boardSize}
                    handicap={handicap}
                    blackName={blackName}
                    whiteName={whiteName}
                    blackRank={blackRank}
                    whiteRank={whiteRank}
                    capturedBlack={capturedBlack}
                    capturedWhite={capturedWhite}
                    isInsertMode={isInsertMode}
                    passPolicyColor={passPolicyColor}
                    passPv={passPv}
                    jumpBack={jumpBack}
                    jumpForward={jumpForward}
                    isMobile={true}
                    onUndo={handleUndo}
                    onAiMove={requestAiMove}
                    engineOpponent={isAiPlaying ? aiColor : null}
                    onPlayFromHere={handlePlayFromHere}
                    onResign={handleResign}
                    unsavedChanges={currentGameDirty}
                    autoSaveStatus={autoSaveStatus}
                    isEditMode={isEditMode}
                    scoringMode={scoringMode}
                    onToggleEdit={toggleEditMode}
                    onToggleScore={toggleScoringMode}
                    editDisabled={scoringMode}
                    scoreDisabled={isEditMode || isInsertMode || isSelectingRegionOfInterest}
                    editShortcut={layoutShortcutLabels['toggle-edit-mode']}
                    scoreShortcut={layoutShortcutLabels['toggle-scoring']}
                    modeActionsInline={getLayoutSurfaces(settings.layoutPreset).inlineModeActions}
                  />
                </div>
              )}
              <MobileTabBar
                activeTab={mobileTab}
                onTabChange={handleMobileTabChange}
                commentBadge={noteCount}
                hasControlBarAbove={mobileControlBarShown}
              />
            </div>
          </div>
        )}
      </div>
      )}
      {focusMode && (
        <div
          className="fixed bottom-4 left-1/2 z-[60] flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bar)]/95 px-2 py-1 text-xs text-[var(--ui-text)] shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-md mobile-safe-area-bottom"
          role="toolbar"
          aria-label={t('focusBar.label')}
        >
          <button type="button" onClick={navigateStart} disabled={!historyNavigation.back} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title={t('focusBar.first')} aria-label={t('focusBar.first')}>⏮</button>
          <button type="button" onClick={navigateBack} disabled={!historyNavigation.back} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title={t('palette.cmd.navBack')} aria-label={t('palette.cmd.navBack')}>◀</button>
          <span className="min-w-12 px-1 text-center font-mono tabular-nums lg:min-w-[4.5rem]">
            {currentMoveNumber}/{totalMovesInCurrentLine}
          </span>
          <button type="button" onClick={navigateForward} disabled={!historyNavigation.forward} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title={t('palette.cmd.navForward')} aria-label={t('palette.cmd.navForward')}>▶</button>
          <button type="button" onClick={navigateEnd} disabled={!historyNavigation.forward} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title={t('focusBar.last')} aria-label={t('focusBar.last')}>⏭</button>
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            className="ml-1 min-h-11 min-w-11 shrink-0 rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1.5 text-[0.6875rem] font-semibold hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-0 desktop-shell:min-w-0 lg:px-3"
            title={t('shortcut.title', { label: t('palette.cmd.exitFocus'), shortcut: 'Esc' })}
            aria-label={t('palette.cmd.exitFocus')}
          >
            <span className="lg:hidden">{t('focusBar.exit')}</span>
            <span className="hidden lg:inline">{t('focusBar.exitFocus')}</span>
          </button>
        </div>
      )}
      <StudyDialogsHost
        onOpenPractice={openPracticeFromStudy}
        onOpenGame={(sgf) => {
          void handleLoadFromLibrary(sgf).then((loaded) => {
            // A queued copy, not the library item: saving must not overwrite the item.
            if (loaded) setLoadedLibraryFile(null);
          });
        }}
      />
      <DialogHost actions={dialogActions} />
    </div>
  );
};
