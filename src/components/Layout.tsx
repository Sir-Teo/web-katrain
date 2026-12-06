import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { setNotificationHeld, useGameStore } from '../store/gameStore';
import { GoBoard } from './GoBoard';
import { AnalysisCommandBar } from './AnalysisCommandBar';
import { CandidatePvTiles } from './CandidatePvTiles';
import { EditToolbar } from './EditToolbar';
import { ManualScorePanel } from './ManualScorePanel';
import type { GameInfoValues, AiConfigValues, TimerConfigValues } from './NewGameModal';
import { downloadSgfFromTree, formatSgfDate, generateSgfFromTree, getImportedSgfNameFromProperties, parseSgf, type KaTrainSgfExportOptions } from '../utils/sgf';
import { copyBoardImage, downloadBoardImage } from '../utils/boardImageExport';
import { buildShareUrl, decodeSgfFromFragment, hasSgfFragment, MAX_SHARE_FRAGMENT_LENGTH, MAX_SHARE_URL_LENGTH } from '../utils/shareLink';
import { readLibraryPosition, writeLibraryPosition } from '../utils/libraryPositions';
import { NOTHING_TO_TAKE_BACK_MESSAGE, getPlayerUndoSteps } from '../utils/playerUndo';
import { getNodePath, resolveNodePath } from '../utils/pinnedVariations';
import { pickSharedImportText, readSharedFromQuery } from '../utils/pwaOpen';
import { AUTO_SAVE_MAX_LABEL, clearAutoSavedGame, readAutoSavedGame, writeAutoSavedGame, type AutoSavedGame } from '../utils/autoSave';
import type { AutoSaveStatus } from '../utils/saveStatusDisplay';
import {
  LIBRARY_CURRENT_FOLDER_STORAGE_KEY,
  createLibraryItem,
  getLibraryFolderOptions,
  getLibrarySaveTargetFolderId,
  getUniqueLibraryItemName,
  loadLibrary,
  updateStoredLibrary,
  nextLibraryGameSaveRequestId,
  suggestLibraryItemNameFromSgf,
  updateLibraryFileSgf,
  type LibraryFile,
  type LibraryFolderOption,
  nextUntitledGameName,
  selectRecentLibraryFiles,
  type RecentLibraryFiles,
} from '../utils/library';
import { loadSgfOrOgs } from '../utils/ogs';
import type { BoardSize, CandidateMove, EditTool, GameNode, Player } from '../types';
import { DEFAULT_BOARD_SIZE } from '../types';
import { parseGtpMove } from '../lib/gtp';
import { computeJapaneseManualScoreFromOwnership, formatResultScoreLead, readRecordedResult, roundToHalf } from '../utils/manualScore';
import { computeManualScoreEstimate, estimateDeadStonesByPlayout, estimateDeadStonesFromOwnership, NO_MANUAL_SCORE_ESTIMATE, toggleDeadStoneChain } from '../utils/scoring';
import { areEngineHintsHidden } from '../utils/readFirst';
import { currentGuidedReviewMoment, isGuidedReviewAnswered } from '../utils/guidedReview';
import { getEffectiveMistakeThreshold } from '../utils/studentLevel';
import { summarizePointsLost } from '../utils/analysisSummary';
import { getKaTrainEvalColors } from '../utils/katrainTheme';
import { getEngineModelLabel } from '../utils/engineLabel';
import { getEngineActivityPresentation, getEngineStatusSummary } from '../utils/engineStatusSummary';
import { BOARD_SIZES, normalizeBoardSize, unsupportedSgfBoardSize } from '../utils/boardSize';
import { LazyModalBoundary, LazyModalFallback } from './LazyModalBoundary';
import {
  createIdleScheduler,
  shouldWarmChunks,
  warmChunksWhenIdle,
  type ChunkWarmer,
} from '../utils/idleChunkWarming';
import { createWarmableLazy } from '../utils/warmableLazy';
import { isStaleBuildError } from '../utils/errorReporting';
import {
  PHOTO_BOARD_IMAGE_ACCEPT,
  PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE,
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
  isKataGoModelWeightsFile,
  MODEL_UPLOAD_ACCEPT,
  restorePersistedUploadedModelUrl,
  savePersistedUploadedModel,
  validateModelUploadFile,
} from '../utils/modelUpload';
import { cancelAnimationFrameSafe, getAnimationNow, requestAnimationFrameSafe, type AnimationFrameHandle } from '../utils/animationFrame';
import { getAppLocaleHtmlLang } from '../utils/locales';
import { useT } from '../i18n/useT';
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
import { AutoSaveRecoveryModal } from './AutoSaveRecoveryModal';
import { AboutDialog } from './AboutDialog';
import { FirstRunChooser } from './FirstRunChooser';
import type { CommandPaletteCommand } from './CommandPaletteModal';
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
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { useGamepadNavigation } from '../hooks/useGamepadNavigation';
import { useTournamentWatcher } from '../hooks/useTournamentWatcher';
import { useTournamentStore } from '../store/tournamentStore';
import { formatKyuRank, type LadderState } from '../utils/tournament';
import { currentGauntletOpponentKyu, type GauntletState } from '../utils/gauntlet';
import { UnsavedChangesModal, type UnsavedChangesChoice } from './UnsavedChangesModal';
import { getActiveChild, getBranchInfo, getCurrentLineMoveCount, getCurrentLineMoveNumber, getCurrentLineNodes, isOnMainLine } from '../utils/branchNavigation';
import { computeMoveTimes, hasMoveTimeData } from '../utils/moveTimes';
import { getMistakeNavigationAvailability } from '../utils/mistakeNavigation';
import { ResignConfirmModal } from './ResignConfirmModal';
import { AnalysisCacheClearConfirmModal } from './AnalysisCacheClearConfirmModal';
import { getResignResult } from '../utils/resign';
import { DESKTOP_LAYOUT_MEDIA, isDesktopLayoutSize, isDesktopLayoutViewport, isMobileLayoutViewport, shouldShowMobileMatchStrip } from '../utils/responsiveLayout';
import { readLocalStorage, writeLocalStorage } from '../utils/storage';
import { getMediaQueryList, subscribeMediaQueryList } from '../utils/mediaQuery';
import { PREFERS_DARK_MEDIA_QUERY, getResolvedUiTheme } from '../utils/uiThemes';
import { syncThemeColorMeta } from '../utils/themeColor';
import { buildDocumentTitle } from '../utils/documentTitle';
import { copyTextToClipboard, readClipboardText } from '../utils/clipboard';
import { formatBoardTextDiagram } from '../utils/boardTextDiagram';
import { FIRST_RUN_LIBRARY_MIN_WIDTH, getInitialLibraryOpen, LIBRARY_OPEN_STORAGE_KEY } from '../utils/layoutPreferences';
import { saveSettingsActiveTab } from '../utils/settingsTabs';
import { nextPolicyHeatmapMetric } from '../utils/topMoveMetric';
import { EDIT_TOOL_SHORTCUT_DEFINITIONS, eventMatchesShortcut } from '../utils/shortcuts';
import { dispatchMoveTreeCommand, type MoveTreeCommand } from '../utils/moveTreeCommands';
import { ANALYSIS_VISIT_PRESETS, formatVisitCount, visitPresetDescription, visitPresetLabel } from '../utils/visitPresets';
import { getDroppedSgfOrOgsText, getFirstDraggedFile, hasDraggedFiles, hasPotentialGameImportDrag } from '../utils/dragImport';
import { BOARD_THEME_OPTIONS } from '../utils/boardThemes';
import { appendRestoredAnalysisSummary, withFailureReason } from '../utils/importSummary';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { toggleAppFullscreen } from '../utils/fullscreen';
import { countInsertedMoves, describeInsertProgress } from '../utils/insertMode';
import { resetSoundFailureReport, setSoundInitErrorHandler, warmAudioContext } from '../utils/sound';
import { getSgfImportSizeError } from '../utils/sgfImportLimits';
import { GAME_RECORD_ACCEPT, GAME_RECORD_EXTENSION, isGameRecordFile, readGameRecordFile } from '../utils/gameRecordImport';
import { getPvAnimationProgress } from '../utils/pvAnimation';
import { resolveCandidatePreview } from '../utils/candidatePreview';
import { commitPendingGameDrafts, GAME_DRAFT_COMMITTED_EVENT } from '../utils/gameDrafts';
import { REMEMBER_POSITION_LABEL, REMEMBER_POSITION_NEEDS_ANALYSIS } from './RememberPositionButton';
import { usePracticeDue } from '../hooks/usePracticeDue';

const settingsModalChunk = createWarmableLazy(() => import('./SettingsModal'), (module) => module.SettingsModal);
const SettingsModal = settingsModalChunk.Component;
const gameAnalysisModalChunk = createWarmableLazy(() => import('./GameAnalysisModal'), (module) => module.GameAnalysisModal);
const GameAnalysisModal = gameAnalysisModalChunk.Component;
const tsumegoFrameModalChunk = createWarmableLazy(() => import('./TsumegoFrameModal'), (module) => module.TsumegoFrameModal);
const TsumegoFrameModal = tsumegoFrameModalChunk.Component;
const gameReportModalChunk = createWarmableLazy(() => import('./GameReportModal'), (module) => module.GameReportModal);
const GameReportModal = gameReportModalChunk.Component;
const commandPaletteModalChunk = createWarmableLazy(() => import('./CommandPaletteModal'), (module) => module.CommandPaletteModal);
const CommandPaletteModal = commandPaletteModalChunk.Component;
const gameNotesSearchModalChunk = createWarmableLazy(() => import('./GameNotesSearchModal'), (module) => module.GameNotesSearchModal);
const GameNotesSearchModal = gameNotesSearchModalChunk.Component;
const keyboardHelpModalChunk = createWarmableLazy(() => import('./KeyboardHelpModal'), (module) => module.KeyboardHelpModal);
const KeyboardHelpModal = keyboardHelpModalChunk.Component;
const newGameModalChunk = createWarmableLazy(() => import('./NewGameModal'), (module) => module.NewGameModal);
const NewGameModal = newGameModalChunk.Component;
const photoBoardModalChunk = createWarmableLazy(() => import('./PhotoBoardModal'), (module) => module.PhotoBoardModal);
const PhotoBoardModal = photoBoardModalChunk.Component;
const pasteSgfModalChunk = createWarmableLazy(() => import('./PasteSgfModal'), (module) => module.PasteSgfModal);
const PasteSgfModal = pasteSgfModalChunk.Component;
const saveToLibraryDialogChunk = createWarmableLazy(() => import('./SaveToLibraryDialog'), (module) => module.SaveToLibraryDialog);
const SaveToLibraryDialog = saveToLibraryDialogChunk.Component;
const scoreQuizModalChunk = createWarmableLazy(() => import('./ScoreQuizModal'), (module) => module.ScoreQuizModal);
const ScoreQuizModal = scoreQuizModalChunk.Component;
const tournamentModalChunk = createWarmableLazy(() => import('./TournamentModal'), (module) => module.TournamentModal);
const TournamentModal = tournamentModalChunk.Component;
const proGamesModalChunk = createWarmableLazy(() => import('./ProGamesModal'), (module) => module.ProGamesModal);
const ProGamesModal = proGamesModalChunk.Component;
const lessonsModalChunk = createWarmableLazy(() => import('./LessonsModal'), (module) => module.LessonsModal);
const LessonsModal = lessonsModalChunk.Component;
const guessMoveModalChunk = createWarmableLazy(() => import('./GuessMoveModal'), (module) => module.GuessMoveModal);
const GuessMoveModal = guessMoveModalChunk.Component;
const practiceModalChunk = createWarmableLazy(() => import('./PracticeModal'), (module) => module.PracticeModal);
const PracticeModal = practiceModalChunk.Component;
const problemModalChunk = createWarmableLazy(() => import('./ProblemModal'), (module) => module.ProblemModal);
const ProblemModal = problemModalChunk.Component;
const kifuPrintModalChunk = createWarmableLazy(() => import('./KifuPrintModal'), (module) => module.KifuPrintModal);
const KifuPrintModal = kifuPrintModalChunk.Component;
const LibraryPanel = lazy(() => import('./LibraryPanel').then((module) => ({ default: module.LibraryPanel })));
const DesktopDashboard = lazy(() => import('./dashboard/DesktopDashboard').then((module) => ({ default: module.DesktopDashboard })));

/**
 * Every dialog, pulled in while nothing else is happening.
 *
 * A dialog that has to load when it is clicked does not cost what its size
 * suggests. Measured on the production preview, cold: Paste SGF is 4.8KB, its
 * chunk finished downloading 7ms after the click, no long task ran anywhere --
 * and the dialog appeared 319ms after the click. The main thread sat idle for
 * the other 312ms because React was holding a Suspense fallback. A dialog that
 * never suspends skips all of it: the four warmed before this list grew opened
 * in 14-23ms.
 *
 * So the size of a chunk is close to irrelevant to what it costs to open cold,
 * which is why this list is now all of them rather than a chosen few. The
 * whole set is about 106KB gzipped. The service worker already precaches 4.9MB
 * before anyone asks for anything -- the 3.7MB model and 1.1MB of WASM -- so
 * this is roughly 2% on top of what the app already commits to.
 *
 * Ordered cheapest first. Idle time is not guaranteed to last, and stopping
 * partway should leave the most dialogs ready, not the most bytes fetched. The
 * command palette leading is deliberate beyond that: it exists to be quicker
 * than hunting through menus, and a third of a second spent opening it is the
 * whole of what it was meant to save.
 *
 * Not here: LibraryPanel, which already opens in 14.6ms and carries its own
 * loading state, and DesktopDashboard, which the build preloads and which
 * mounts immediately on desktop anyway.
 */
const WARMED_DIALOG_CHUNKS: readonly ChunkWarmer[] = [
  { name: 'TsumegoFrameModal', load: tsumegoFrameModalChunk.warm },
  { name: 'PasteSgfModal', load: pasteSgfModalChunk.warm },
  { name: 'KeyboardHelpModal', load: keyboardHelpModalChunk.warm },
  { name: 'GameAnalysisModal', load: gameAnalysisModalChunk.warm },
  { name: 'GuessMoveModal', load: guessMoveModalChunk.warm },
  { name: 'PracticeModal', load: practiceModalChunk.warm },
  { name: 'ProblemModal', load: problemModalChunk.warm },
  { name: 'KifuPrintModal', load: kifuPrintModalChunk.warm },
  { name: 'CommandPaletteModal', load: commandPaletteModalChunk.warm },
  { name: 'GameNotesSearchModal', load: gameNotesSearchModalChunk.warm },
  { name: 'TournamentModal', load: tournamentModalChunk.warm },
  { name: 'ScoreQuizModal', load: scoreQuizModalChunk.warm },
  { name: 'LessonsModal', load: lessonsModalChunk.warm },
  { name: 'ProGamesModal', load: proGamesModalChunk.warm },
  { name: 'SaveToLibraryDialog', load: saveToLibraryDialogChunk.warm },
  { name: 'NewGameModal', load: newGameModalChunk.warm },
  { name: 'PhotoBoardModal', load: photoBoardModalChunk.warm },
  { name: 'GameReportModal', load: gameReportModalChunk.warm },
  { name: 'SettingsModal', load: settingsModalChunk.warm },
];

const LibraryPanelLoading: React.FC<{ isMobile?: boolean }> = ({ isMobile = false }) => (
  <div
    {...(isMobile
      ? { role: 'tabpanel', id: MOBILE_TAB_PANEL_IDS.library, 'aria-labelledby': mobileTabId('library') }
      : { 'aria-label': 'Game library' })}
    className={[
      'library-panel ui-panel border-r flex flex-col overflow-hidden relative',
      isMobile ? 'fixed inset-0 z-40 mobile-safe-bottom mobile-safe-inset' : 'h-full w-full',
    ].join(' ')}
  >
    <div className="ui-bar ui-bar-height ui-bar-pad border-b border-[var(--ui-border)] flex items-center">
      <div className="text-sm font-semibold text-[var(--ui-text)]">Library</div>
    </div>
    <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--ui-text-muted)]" role="status">
      Loading game library…
    </div>
  </div>
);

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
type SaveToLibraryDialogState = {
  sgf: string;
  initialName: string;
  initialFolderId: string | null;
  folderOptions: LibraryFolderOption[];
};


function computePointsLost(args: { currentNode: GameNode }): number | null {
  const node = args.currentNode;
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;

  const parentScore = parent.analysis?.rootScoreLead;
  const childScore = node.analysis?.rootScoreLead;
  if (typeof parentScore === 'number' && typeof childScore === 'number') {
    const sign = move.player === 'black' ? 1 : -1;
    return sign * (parentScore - childScore);
  }

  const candidate = parent.analysis?.moves.find((m) => m.x === move.x && m.y === move.y);
  return candidate?.pointsLost ?? null;
}

const UNREADABLE_SHARE_LINK_MESSAGE =
  'Could not open this share link: it is incomplete, damaged or too large. Ask for the SGF file instead.';

/** How often, at most, a streaming tree change re-checks for unsaved changes. */
const DIRTY_CHECK_INTERVAL_MS = 1500;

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
    analysisData,
    board,
    currentNode,
    activeBranchChildIds,
    treeVersion,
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
    frameAsTsumego,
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
      analysisData: state.analysisData,
      board: state.board,
      currentNode: state.currentNode,
      activeBranchChildIds: state.activeBranchChildIds,
      treeVersion: state.treeVersion,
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
      frameAsTsumego: state.frameAsTsumego,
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
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);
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
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsFocusModel, setSettingsFocusModel] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isGameAnalysisOpen, setIsGameAnalysisOpen] = useState(false);
  const [isTsumegoFrameOpen, setIsTsumegoFrameOpen] = useState(false);
  const [isGameReportOpen, setIsGameReportOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isGameNotesSearchOpen, setIsGameNotesSearchOpen] = useState(false);
  const [isKeyboardHelpOpen, setIsKeyboardHelpOpen] = useState(false);
  const [isScoreQuizOpen, setIsScoreQuizOpen] = useState(false);
  const [isTournamentOpen, setIsTournamentOpen] = useState(false);
  const [isProGamesOpen, setIsProGamesOpen] = useState(false);
  const [isLessonsOpen, setIsLessonsOpen] = useState(false);
  const [lessonsReturnHome, setLessonsReturnHome] = useState(false);
  const [isGuessMoveOpen, setIsGuessMoveOpen] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [practiceReturnHome, setPracticeReturnHome] = useState(false);
  // Loads the cards and keeps the "due" badges current.
  const practiceDue = usePracticeDue();
  const [isProblemOpen, setIsProblemOpen] = useState(false);
  const [isKifuPrintOpen, setIsKifuPrintOpen] = useState(false);
  const [noteFocusRequest, setNoteFocusRequest] = useState(0);
  const [isNewGameOpen, setIsNewGameOpen] = useState(false);
  const [isPhotoBoardOpen, setIsPhotoBoardOpen] = useState(false);
  const [photoBoardInitialFile, setPhotoBoardInitialFile] = useState<File | null>(null);
  const [isPasteSgfOpen, setIsPasteSgfOpen] = useState(false);
  const [saveToLibraryDialog, setSaveToLibraryDialog] = useState<SaveToLibraryDialogState | null>(null);
  const [isUnsavedChangesOpen, setIsUnsavedChangesOpen] = useState(false);
  const [pendingResignPlayer, setPendingResignPlayer] = useState<Player | null>(null);
  const [isClearAnalysisCacheConfirmOpen, setIsClearAnalysisCacheConfirmOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuFocusInputMode, setMenuFocusInputMode] = useState<'pointer' | 'keyboard'>('keyboard');
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const openKeyboardHelp = useCallback((returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? null;
    setIsKeyboardHelpOpen(true);
  }, []);
  const openAbout = useCallback((returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? null;
    setIsAboutOpen(true);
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
  // 'first-run' is the visit that asks; 'reopened' is someone asking again from
  // Settings or the palette, where leaving changes nothing.
  const [firstRunChooser, setFirstRunChooser] = useState<'first-run' | 'reopened' | null>(
    () => (firstRunDecision === 'show' ? 'first-run' : null)
  );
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
  const [newGamePreset, setNewGamePreset] = useState<typeof FIRST_GAME_SETUP | null>(null);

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
  const openGameNotesSearch = useCallback((returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? (isMobile
      ? document.getElementById(mobileTabId(mobileTab))
      : document.querySelector<HTMLElement>('[aria-label="Command palette"]'));
    setIsGameNotesSearchOpen(true);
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
  const [autoSaveRecovery, setAutoSaveRecovery] = useState<AutoSavedGame | null>(null);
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
  const candidates = analysisData?.moves ?? currentNode.analysis?.moves;
  // The report can preview an earlier position. Board and candidate-panel
  // hovers instead select a coordinate in the current position's live search.
  // A guided review shows the engine's line for a moment the student has
  // answered through this same explicit preview, stepped by the review card
  // rather than by hover or the wheel.
  const guidedLine = useMemo(() => {
    void treeVersion;
    const moment = currentGuidedReviewMoment(guidedReview);
    if (!guidedReview || !moment || guidedReview.lineStep === null || moment.pv.length === 0) return null;
    if (moment.parentNodeId !== currentNode.id || !isGuidedReviewAnswered(guidedReview, moment)) return null;
    const candidate = currentNode.analysis?.moves.find((move) => move.x === moment.best.x && move.y === moment.best.y);
    if (!candidate) return null;
    return { move: { ...candidate, pv: [...moment.pv] }, step: Math.min(guidedReview.lineStep, moment.pv.length - 1) };
  }, [currentNode, guidedReview, treeVersion]);
  const activeReportHoverMove = guidedLine?.move
    ?? (isGameReportOpen ? reportHoverMove : resolveCandidatePreview(reportHoverMove, candidates));
  const boardUiMode = activeReportHoverMove ? 'analyze' : mode;
  const shapeCoachEnabled = uiState.shapeCoachEnabled;
  const modeControls = uiState.analysisControls[mode];
  const modePanels = uiState.panels[mode];
  const lastAppliedModeControlsRef = useRef<UiMode | null>(null);
  const lockAiDetails = mode === 'play' && settings.trainerLockAi;
  void treeVersion;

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

  const endResult = (() => {
    const nodeEnd = readRecordedResult(currentNode.endState);
    if (nodeEnd) return nodeEnd;
    const rootEnd = readRecordedResult(rootNode.properties?.RE?.[0]);
    if (rootEnd) return rootEnd;
    const pass = (n: GameNode | null | undefined) => !!n?.move && (n.move.x < 0 || n.move.y < 0);
    if (pass(currentNode) && pass(currentNode.parent)) {
      if (settings.gameRules === 'japanese') {
        const currentOwnership =
          currentNode.analysis && (currentNode.analysis.ownershipMode ?? 'root') !== 'none'
            ? currentNode.analysis.territory
            : null;
        const previousOwnership =
          currentNode.parent?.analysis && (currentNode.parent.analysis.ownershipMode ?? 'root') !== 'none'
            ? currentNode.parent.analysis.territory
            : null;
        if (currentOwnership && previousOwnership) {
          const manual = computeJapaneseManualScoreFromOwnership({
            board,
            komi,
            capturedBlack,
            capturedWhite,
            currentOwnership,
            previousOwnership,
          });
          if (manual) return manual;
        }
      }

      const scoreLead = currentNode.analysis?.rootScoreLead;
      if (Number.isFinite(scoreLead)) {
        return `${formatResultScoreLead(roundToHalf(scoreLead as number))}?`;
      }
      return 'Game ended';
    }
    return null;
  })();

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
          })
        : NO_MANUAL_SCORE_ESTIMATE,
    [board, capturedBlack, capturedWhite, handicap, komi, manualDeadStones, scoringMode, settings.gameRules]
  );
  const manualScoreOwnership = useMemo(() => {
    if (!currentNode.analysis || (currentNode.analysis.ownershipMode ?? 'root') === 'none') return null;
    const ownership = currentNode.analysis.territory;
    if (ownership.length !== board.length) return null;
    const width = board[0]?.length ?? 0;
    if (!ownership.every((row) => row.length === width)) return null;
    return ownership;
  }, [board, currentNode.analysis]);
  const canEstimateFromBoardShape = useMemo(
    () => board.some((row) => row.some((stone) => stone !== null)),
    [board]
  );
  const scoreEstimateSource = manualScoreOwnership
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
    opponent: isAiPlaying && aiColor ? aiColor : 'none',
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
  const defaultTimerConfig: TimerConfigValues = {
    mode: settings.timerMainTimeMinutes > 0 || settings.timerByoPeriods > 0 ? 'byo-yomi' : 'none',
    mainTimeMinutes: settings.timerMainTimeMinutes,
    byoLengthSeconds: settings.timerByoLengthSeconds,
    byoPeriods: settings.timerByoPeriods,
  };

  // Toast helper. Dismissal is the store's job — it holds errors until they are
  // read and promotes anything queued behind them; the flat 2500ms timer that
  // used to live here cut errors short while their "Copy details" button was
  // still the reason they were shown.
  const toast = useCallback((message: string, type: 'info' | 'error' | 'success' = 'info', copyText?: string, operationId?: string) => {
    useGameStore.setState({ notification: { message, type, ...(copyText ? { copyText } : {}), ...(operationId ? { operationId } : {}) } });
  }, []);

  // The dashboard's navigation buttons, refused while inserting as the
  // keyboard, side panel and palette already refuse them. Unguarded, To start
  // mid-insert moved to the root with insert still on, and finishing grafted
  // the rest of the game onto the new moves there.
  const insertGuarded = <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      if (isInsertMode) {
        toast('Finish inserting before navigating.', 'error');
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
    toast(sgfLoadWarning, 'error');
    useGameStore.setState({ sgfLoadWarning: null });
  }, [sgfLoadWarning, toast]);

  useEffect(() => {
    setSoundInitErrorHandler((error) => {
      updateSettings({ soundEnabled: false });
      const soundDetails = [
        `Sound error: ${error.message}`,
        `Backend: ${error.backend}`,
        `Platform: ${error.platform}`,
      ].join('\n');

      toast('Sound disabled because browser audio is unavailable.', 'error', soundDetails);
    });

    return () => setSoundInitErrorHandler(null);
  }, [toast, updateSettings]);

  useEffect(() => {
    if (settings.soundEnabled) resetSoundFailureReport();
  }, [settings.soundEnabled]);

  const toggleScoringMode = useCallback(() => {
    if (!scoringMode && (isEditMode || isInsertMode || isSelectingRegionOfInterest)) {
      toast('Finish editing before scoring.', 'error');
      return;
    }
    setScoringMode((prev) => !prev);
  }, [isEditMode, isInsertMode, isSelectingRegionOfInterest, scoringMode, toast]);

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
      toast('Analyze this position first, so there is a best move to play.', 'info');
      return;
    }
    // The engine ranks passing like any other move, and it is the right move at
    // the end of a game; playing it as a stone at (-1,-1) would not be.
    if (best.x < 0 || best.y < 0) {
      passTurn();
      return;
    }
    playMove(best.x, best.y);
  }, [passTurn, playMove, toast]);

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
      toast(ladder ? `Result: ${manualScoreEstimate.result}. ${ladder}` : `Result: ${manualScoreEstimate.result}`, 'info');
    }
    setScoringMode(false);
  }, [aiColor, isAiPlaying, manualScoreEstimate.result, recordCountedResult, toast]);

  const clearManualDeadStones = useCallback(() => {
    setManualDeadStones(new Set());
    setManualScoreMode('manual');
  }, []);

  const autoEstimateDeadStones = useCallback(() => {
    if (!manualScoreOwnership && !canEstimateFromBoardShape) {
      toast('Score a position with stones before auto-estimating dead stones.', 'info');
      return;
    }

    const nextDeadStones = manualScoreOwnership
      ? estimateDeadStonesFromOwnership(board, manualScoreOwnership)
      : estimateDeadStonesByPlayout(board, { currentPlayer });
    setManualDeadStones(nextDeadStones);
    setManualScoreMode('estimate');
    const sourceLabel = manualScoreOwnership ? 'ownership' : 'local playouts';
    toast(
      nextDeadStones.size > 0
        ? `Auto-marked ${nextDeadStones.size} dead ${nextDeadStones.size === 1 ? 'stone' : 'stones'} from ${sourceLabel}.`
        : `No dead stones found from ${sourceLabel}.`,
      'info'
    );
  }, [board, canEstimateFromBoardShape, currentPlayer, manualScoreOwnership, toast]);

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

  const markCurrentGameClean = useCallback((sgf?: string) => {
    cleanGameSgfRef.current = sgf ?? generateCurrentSgf();
    setCurrentGameDirty(cleanGameSgfRef.current !== generateCurrentSgf());
  }, [generateCurrentSgf]);

  const markCurrentGameCleanAndClearAutoSave = useCallback((sgf?: string) => {
    // Async saves can finish after another edit or game replacement. Only
    // the snapshot that still matches the current game may clear recovery
    // or replace its clean baseline.
    if (sgf !== undefined && sgf !== generateCurrentSgf()) return;
    markCurrentGameClean(sgf);
    clearAutoSavedGame();
    setAutoSaveStatus(null);
    // Only a save names the snapshot it wrote; loads and new games pass none.
    // A saved game is the plainest sign of someone who will be back, which is
    // when the install card is worth showing.
    if (sgf !== undefined) markPwaInstallEngaged();
  }, [generateCurrentSgf, markCurrentGameClean]);

  const setLoadedLibraryFile = useCallback((id: string | null, name?: string | null) => {
    setLoadedLibraryFileId(id);
    setLoadedLibraryFileName(id ? (name?.trim() || 'Library game') : null);
    setLoadedExternalFile(null);
  }, []);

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
        toast('Loaded library file was not found. Downloading SGF instead.', 'info');
        return false;
      }
      setExternalLibraryFileUpdate({ id: loadedLibraryFileId, sgf, updatedAt: saved.updatedAt, requestId });
      setLibraryVersion((prev) => prev + 1);
      markCurrentGameCleanAndClearAutoSave(sgf);
      toast(`Updated "${saved.name}" in Library.`, 'success');
      return true;
    } catch (error) {
      toast(withFailureReason('Failed to update loaded library file. Downloading SGF instead.', error), 'error');
      return false;
    }
  }, [loadedLibraryFileId, markCurrentGameCleanAndClearAutoSave, setLoadedLibraryFile, toast]);


  useLayoutEffect(() => {
    if (cleanGameSgfRef.current === null) markCurrentGameClean();
  }, [markCurrentGameClean]);

  const hasUnsavedChanges = useCallback(() => {
    if (cleanGameSgfRef.current === null) return false;
    try {
      return generateCurrentSgf() !== cleanGameSgfRef.current;
    } catch {
      return false;
    }
  }, [generateCurrentSgf]);

  const lastDirtyCheckRef = useRef(0);
  useEffect(() => {
    const check = () => {
      lastDirtyCheckRef.current = Date.now();
      setCurrentGameDirty(hasUnsavedChanges());
    };
    // A clean game is checked every time: turning dirty is the change the
    // player waits to see. Only a game already dirty -- one whose analysis
    // is streaming in -- waits its turn.
    const wait = DIRTY_CHECK_INTERVAL_MS - (Date.now() - lastDirtyCheckRef.current);
    if (wait <= 0 || !currentGameDirtyRef.current) {
      check();
      return;
    }
    const timer = window.setTimeout(check, wait);
    return () => window.clearTimeout(timer);
  }, [hasUnsavedChanges, treeVersion]);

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
        const name = getUniqueLibraryItemName('Recovered unsaved game', items, null);
        const item = createLibraryItem(name, snapshot.sgf, null);
        return { items: [item, ...items], result: item };
      }).then((item) => {
        setExternalLibraryItemCreate({ item, updatedAt: item.updatedAt });
        setLibraryVersion((prev) => prev + 1);
        toast(`Your unsaved game from last time is in the Library as "${item.name}".`, 'info');
      }).catch((error) => {
        toast(withFailureReason('Could not keep your unsaved game from last time.', error), 'error');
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
        toast('Loaded shared game from link.', 'success');
      } catch (error) {
        toast(withFailureReason('Could not load the shared game from this link.', error), 'error');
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
        toast(UNREADABLE_SHARE_LINK_MESSAGE, 'error');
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
              toast(withFailureReason('Could not open the file.', error), 'error');
            }
          }
        })();
      });
    }
  }, [loadGame, markCurrentGameCleanAndClearAutoSave, navigateEnd, setLoadedLibraryFile, toast]);

  useEffect(() => {
    if (autoSaveRecoveryCheckedRef.current) return;
    autoSaveRecoveryCheckedRef.current = true;
    const snapshot = readAutoSavedGame();
    if (snapshot && snapshot.sgf !== generateCurrentSgf()) {
      setAutoSaveRecovery(snapshot);
    }
    setAutoSaveRecoveryChecked(true);
  }, [generateCurrentSgf]);

  // Whether there is anything to write is decided when the write is due, not
  // on every tree change: asking serializes the tree, and during analysis the
  // tree changes twice a second.
  useEffect(() => {
    if (!autoSaveRecoveryChecked || autoSaveRecovery) return;
    if (currentGameDirtyRef.current) {
      setAutoSaveStatus((current) => (current?.state === 'pending' ? current : { state: 'pending' }));
    }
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
          toast(`Game is too large for recovery auto-save (${AUTO_SAVE_MAX_LABEL}). Save to Library or download SGF to keep changes.`, 'info');
        }
      } else {
        setAutoSaveStatus({ state: 'failed' });
        if (!autoSaveFailedToastShownRef.current) {
          autoSaveFailedToastShownRef.current = true;
          toast('Recovery auto-save failed, so this game will not come back after a reload. Save to Library or download SGF to keep changes.', 'error');
        }
      }
    };
    const timeout = window.setTimeout(writeNow, 500);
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
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', writeNow);
      window.removeEventListener(GAME_DRAFT_COMMITTED_EVENT, writeNow);
      document.removeEventListener('visibilitychange', writeOnHide);
    };
  }, [autoSaveRecovery, autoSaveRecoveryChecked, generateCurrentSgf, hasUnsavedChanges, toast, treeVersion]);

  const discardAutoSaveRecovery = useCallback(() => {
    clearAutoSavedGame();
    setAutoSaveRecovery(null);
  }, []);

  const restoreAutoSavedGame = useCallback(() => {
    const snapshot = autoSaveRecovery;
    if (!snapshot) return;
    try {
      const parsed = parseSgf(snapshot.sgf);
      loadGame(parsed);
      setLoadedLibraryFile(null);
      navigateEnd();
      setAutoSaveRecovery(null);
      toast('Restored auto-saved game.', 'success');
    } catch {
      clearAutoSavedGame();
      setAutoSaveRecovery(null);
      toast('Failed to restore auto-saved game.', 'error');
    }
  }, [autoSaveRecovery, loadGame, navigateEnd, setLoadedLibraryFile, toast]);

  /** Whether the game is now saved. `false` means the game is still only here. */
  const handleSaveCurrentSgf = useCallback(async (): Promise<boolean> => {
    commitPendingGameDrafts();
    const sgf = generateCurrentSgf();
    if (await saveLoadedLibraryFile(sgf)) return true;
    try {
      const saved = downloadSgfFromTree(useGameStore.getState().rootNode, sgfExportOptions);
      markCurrentGameCleanAndClearAutoSave(saved);
      toast('Downloaded SGF.', 'success');
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Failed to download SGF.', 'error');
      return false;
    }
  }, [generateCurrentSgf, markCurrentGameCleanAndClearAutoSave, saveLoadedLibraryFile, sgfExportOptions, toast]);

  const openSaveToLibraryDialog = useCallback(async (returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? null;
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
      setSaveToLibraryDialog({
        sgf,
        initialName: suggestLibraryItemNameFromSgf(sgf, fallbackName),
        initialFolderId,
        folderOptions: getLibraryFolderOptions(items),
      });
    } catch (error) {
      toast(withFailureReason('Failed to open Library save dialog.', error), 'error');
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    }
  }, [generateCurrentSgf, loadedExternalFile?.name, loadedLibraryFileId, loadedLibraryFileName, toast]);

  const handleOpenSaveToLibraryDialog = useCallback((returnFocus?: HTMLElement | null) => {
    void openSaveToLibraryDialog(returnFocus);
  }, [openSaveToLibraryDialog]);

  const handleSaveCopyToLibrary = useCallback(async (name: string, folderId: string | null): Promise<boolean> => {
    const sgf = saveToLibraryDialog?.sgf ?? generateCurrentSgf();
    const itemName = name.trim().replace(GAME_RECORD_EXTENSION, '').trim() || 'Untitled';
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
      toast(`Saved "${newItem.name}" to Library.`, 'success');
      setSaveToLibraryDialog(null);
      return true;
    } catch (error) {
      toast(withFailureReason('Failed to save game to Library.', error), 'error');
      return false;
    }
  }, [generateCurrentSgf, markCurrentGameCleanAndClearAutoSave, saveToLibraryDialog?.sgf, setLoadedLibraryFile, toast]);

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
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // NOTE: desktop responsive panel behavior (library/sidebar open state per
  // viewport width) is now owned by DesktopDashboard. The legacy auto-collapse
  // effect was removed to avoid fighting that logic.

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
  const activeHoverMove = activeReportHoverMove ?? resolveCandidatePreview(hoveredSelection?.context === previewContext ? hoveredSelection : null, candidates);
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

  const pvScrollHint = pvKey && pvAnim?.key === pvKey && pvAnim.manual && pvUpToMove !== null
    ? { shown: pvUpToMove + 1, total: pvLen }
    : null;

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

  const noteCount = useMemo(() => {
    void treeVersion;
    let count = 0;
    const stack: GameNode[] = [rootNode];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.note && node.note.trim()) count += 1;
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
    return count;
  }, [rootNode, treeVersion]);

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
  }), [engineBackend, engineBackendNote, engineError, engineModelLabel, engineStatus, settings.katagoBackend, settings.katagoModelUrl]);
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
  });

  const statusText = engineError
    ? `Engine error: ${engineError}`
    : isSelfplayToEnd
      ? 'Selfplay to end… (Esc to stop)'
      : isSelectingRegionOfInterest
        ? 'Select region of interest (drag on board, Esc cancels)'
        : scoringMode
          ? 'Scoring mode'
        : notification?.message
          ? notification.message
          : isInsertMode
            ? 'Insert mode (I to finish)'
            : isAiThinking
              ? 'AI thinking…'
              : isGameAnalysisRunning
              ? `Analyzing game (${gameAnalysisType ?? '…'})… ${gameAnalysisDone}/${gameAnalysisTotal}`
              : isContinuousAnalysis
                ? 'Pondering… (Space)'
                : isAnalysisMode
                  ? 'Analysis mode on (Tab toggles)'
                  // Nothing notable is happening: stay empty rather than echo the
                  // engine badge's own "Ready" next to it. Consumers skip the row
                  // when this is blank.
                  : '';

  const pointsLost = computePointsLost({ currentNode });
  const winRate = analysisData?.rootWinRate ?? currentNode.analysis?.rootWinRate;
  const scoreLead = analysisData?.rootScoreLead ?? currentNode.analysis?.rootScoreLead;
  const canStopAnalysis =
    isAnalysisMode || isContinuousAnalysis || isSelfplayToEnd || isGameAnalysisRunning || isAiThinking;
  const canResetAnalysis = analysisData !== null || currentNode.analysis !== null;
  const canClearAnalysisCache = analysisCacheSize > 0 && !isGameAnalysisRunning;
  const showAnalysisCommandBar =
    settings.showAnalysisBar &&
    (mode === 'analyze' ||
      isAnalysisMode ||
      isGameAnalysisRunning ||
      typeof winRate === 'number' ||
      typeof scoreLead === 'number');
  const mobileContextToolActive = isMobile && (isEditMode || scoringMode);
  // Phone portrait centres a width-limited board inside a much taller shell.
  // Fill the top of that spare band with the player facts the bottom bar has
  // to drop at phone widths; the gate keeps it off viewports where it would
  // shrink the board instead (tablet portrait, landscape).
  const showMobileMatchStrip =
    isMobile
    && !mobileContextToolActive
    && shouldShowMobileMatchStrip(viewportWidth, viewportHeight);
  const showBoardAnalysisCommandBar = showAnalysisCommandBar && !mobileContextToolActive;
  const [boardToolOffsetY, setBoardToolOffsetY] = useState(12);
  const analysisCommandBarSlotClass = mobileContextToolActive
    ? 'analysis-command-bar-slot'
    : isGameAnalysisRunning
    ? undefined
    : [
        'analysis-command-bar-slot',
        settings.showAnalysisBar && (!isMobile || showAnalysisCommandBar)
          ? 'analysis-command-bar-slot--reserve'
          : '',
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
  const totalMovesInCurrentLine = useMemo(() => {
    void treeVersion;
    return getCurrentLineMoveCount(currentNode, activeBranchChildIds);
  }, [activeBranchChildIds, currentNode, treeVersion]);
  const currentMoveNumber = useMemo(() => {
    void treeVersion;
    return getCurrentLineMoveNumber(currentNode);
  }, [currentNode, treeVersion]);
  const boardAnnouncement = useMemo(() => {
    void treeVersion;
    return formatBoardAnnouncement({
      move: currentNode.move,
      moveNumber: currentMoveNumber,
      totalMoves: totalMovesInCurrentLine,
      boardSize,
      winRate,
      scoreLead,
    });
  }, [boardSize, currentMoveNumber, currentNode, scoreLead, totalMovesInCurrentLine, treeVersion, winRate]);

  const branchInfo = useMemo(() => {
    void treeVersion;
    return getBranchInfo(currentNode);
  }, [currentNode, treeVersion]);
  const historyNavigation = useMemo(() => {
    void treeVersion;
    return {
      back: currentNode.parent !== null,
      forward: getActiveChild(currentNode, activeBranchChildIds) !== null,
    };
  }, [activeBranchChildIds, currentNode, treeVersion]);
  const mistakeNavigation = useMemo(() => {
    void treeVersion;
    return getMistakeNavigationAvailability({
      currentNode,
      activeBranchChildIds,
      // The store's mistake search scales with the student's level; the
      // buttons that trigger it have to agree about whether there is one.
      threshold: getEffectiveMistakeThreshold(settings),
    });
  }, [activeBranchChildIds, currentNode, settings, treeVersion]);
  const passPolicyColor = useMemo(() => {
    if (!boardAnalysisOverlaysActive) return null;
    if (!settings.analysisShowPolicy) return null;
    const policy = (analysisData ?? currentNode.analysis)?.policy;
    if (!policy) return null;
    const passPolicy = policy[boardSize * boardSize];
    if (!Number.isFinite(passPolicy)) return null;
    const polOrder = 5 - Math.trunc(-Math.log10(Math.max(1e-9, passPolicy - 1e-9)));
    if (polOrder < 0) return null;
    const col = evalColors[Math.min(evalColors.length - 1, Math.max(0, polOrder))]!;
    return rgba(col, GHOST_ALPHA);
  }, [analysisData, boardAnalysisOverlaysActive, boardSize, currentNode.analysis, evalColors, settings.analysisShowPolicy]);

  const winRateLabel = typeof winRate === 'number' ? `${(winRate * 100).toFixed(1)}%` : null;
  const scoreLeadLabel = typeof scoreLead === 'number' ? formatResultScoreLead(scoreLead) : null;
  const pointsLostLabel = typeof pointsLost === 'number' ? summarizePointsLost(pointsLost).label : null;

  const setMode = (next: UiMode) => {
    setUiState((prev) => ({ ...prev, mode: next }));
  };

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
    if (!store.guidedReview) store.startGuidedReview();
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
    setSettingsFocusModel(true);
    setIsSettingsOpen(true);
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
      toast(`Restored uploaded KataGo model weights "${restored.name}".`, 'success');
    });

    return () => {
      cancelled = true;
    };
  }, [settings.katagoModelUrl, toast, updateSettings]);

  const handleModelWeightsFile = useCallback(async (file: File): Promise<boolean> => {
    const error = validateModelUploadFile(file);
    if (error) {
      toast(error, 'error');
      return false;
    }
    try {
      updateSettings({ katagoModelUrl: createUploadedModelUrl(file, settings.katagoModelUrl) });
    } catch (uploadError) {
      toast(uploadError instanceof Error ? uploadError.message : 'Could not load this model file.', 'error');
      return false;
    }
    const persisted = await savePersistedUploadedModel(file);
    toast(
      persisted
        ? `Loaded and saved KataGo model weights "${file.name}".`
        : `Loaded KataGo model weights "${file.name}" for this session.`,
      'success'
    );
    return true;
  }, [settings.katagoModelUrl, toast, updateSettings]);

  const openNewGameWithGuard = useCallback(async (preset: typeof FIRST_GAME_SETUP | null = null) => {
    setMenuOpen(false);
    if (!(await prepareForGameReplacement())) return;
    setNewGamePreset(preset);
    setIsNewGameOpen(true);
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
    toast(`Started ${settings.defaultBoardSize}×${settings.defaultBoardSize} game.`, 'success');
  }, [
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
    if (firstRunChooser === 'first-run') writeFirstRunAnswer('skipped');
    setFirstRunChooser(null);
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
    setFirstRunChooser(null);
    updateSettings(option.settings);
    toast(describeFirstRunSettings(option.settings, t.locale), 'success');
    if (option.landing === 'lessons') {
      // As the home screen's own Lessons action does: close it, and come back
      // to it when the lessons close.
      if (isMobile && mobileHomeOpen) {
        closeMobileHome();
        setLessonsReturnHome(true);
      }
      setIsLessonsOpen(true);
    } else if (option.landing === 'first-game') {
      if (isMobile && mobileHomeOpen) closeMobileHome();
      void openNewGameWithGuard(FIRST_GAME_SETUP);
    }
  };

  // Unsupported sizes fall back to 19x19 with the stones scattered across
  // it. Call after loadGame:
  // it reports what the file asked for and what it actually opened at.
  const boardSizeCoercionNotice = (sgfText: string): string => {
    const declared = unsupportedSgfBoardSize(sgfText);
    if (!declared) return '';
    const opened = normalizeBoardSize(
      useGameStore.getState().currentNode.gameState.board.length,
      DEFAULT_BOARD_SIZE
    );
    return `Board size ${declared} is not supported, so it opened as ${opened}×${opened}.`;
  };

  const loadLocalSgfText = async (text: string, sourceName: string): Promise<boolean> => {
    const parsed = parseSgf(text);
    if (!(await prepareForGameReplacement())) return false;
    loadGame(parsed);
    const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
    setLoadedLibraryFile(null);
    setLoadedExternalFile({ kind: 'file', name: sourceName || getImportedSgfNameFromProperties(parsed.tree?.props, 'Loaded SGF') });
    markCurrentGameCleanAndClearAutoSave();
    // Opening a game of their own is using the app; the install card may show.
    markPwaInstallEngaged();
    const sizeNotice = boardSizeCoercionNotice(text);
    toast(
      appendRestoredAnalysisSummary(`Loaded "${sourceName || 'SGF'}".`, restoredAnalysisCount)
        + (sizeNotice ? ` ${sizeNotice}` : ''),
      sizeNotice ? 'info' : 'success'
    );
    return true;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (isKataGoModelWeightsFile(file)) {
        await handleModelWeightsFile(file);
        return;
      }
      if (isPhotoBoardImageFile(file)) {
        openPhotoBoard(file);
        toast('Opened photo board from image.', 'info');
        return;
      }
      if (isUnsupportedPhotoBoardImageFile(file)) {
        toast(PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE, 'error');
        return;
      }
      if (!isGameRecordFile(file)) {
        toast('Choose an SGF, GIB, or NGF game, board photo, or KataGo model weights.', 'error');
        return;
      }
      const sizeError = getSgfImportSizeError(file.size);
      if (sizeError) {
        toast(sizeError, 'error');
        return;
      }
      const text = await readGameRecordFile(file, settings.legacyGameEncoding);
      await loadLocalSgfText(text, file.name);
    } catch (error) {
      toast(withFailureReason(`Could not open "${file.name}".`, error), 'error');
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
      const sizeNotice = boardSizeCoercionNotice(sgfText);
      if (sizeNotice) toast(sizeNotice, 'info');
      return true;
    } catch (error) {
      toast(withFailureReason('Could not load that game from the library.', error), 'error');
      return false;
    }
  };

  const handleCopySgf = async () => {
    commitPendingGameDrafts();
    const sgf = generateCurrentSgf();
    if (await copyTextToClipboard(sgf)) {
      toast('Copied SGF to clipboard.', 'success');
      return;
    }

    toast('Copy failed (clipboard unavailable).', 'error');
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
      toast('Copied the position as text.', 'success');
      return;
    }
    toast('Copy failed (clipboard unavailable).', 'error');
  };

  const handleExportBoardImage = async () => {
    const moveNumber = useGameStore.getState().currentNode.gameState.moveHistory.length;
    if (await downloadBoardImage(rootNode, moveNumber)) {
      toast('Exported board image (PNG).', 'success');
      return;
    }
    toast('Could not export the board image.', 'error');
  };

  const handleCopyBoardImage = async () => {
    if (await copyBoardImage()) {
      toast('Copied board image to clipboard.', 'success');
      return;
    }
    toast('Copy failed (image clipboard unavailable).', 'error');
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
      toast('This game is too large for a share link. Save it to the Library or download the SGF instead.', 'error');
      return;
    }
    if (!(await copyTextToClipboard(url))) {
      toast('Copy failed (clipboard unavailable).', 'error');
      return;
    }
    if (url.length > MAX_SHARE_URL_LENGTH) {
      toast('Copied share link. It is long and may not open in every browser.', 'info');
    } else {
      toast('Copied share link to clipboard.', 'success');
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
        toast(UNREADABLE_SHARE_LINK_MESSAGE, 'error');
        return;
      }
      void (async () => {
        if (!(await prepareForGameReplacement())) return;
        loadGame(parseSgf(sgf));
        setLoadedLibraryFile(null);
        navigateEnd();
        markCurrentGameCleanAndClearAutoSave();
        toast('Loaded shared game from link.', 'success');
      })();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [loadGame, markCurrentGameCleanAndClearAutoSave, navigateEnd, prepareForGameReplacement, setLoadedLibraryFile, toast]);

  const handlePasteSgf = (returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? null;
    setViewMenuOpen(false);
    setMenuOpen(false);
    setIsPasteSgfOpen(true);
  };

  const openPhotoBoard = useCallback((file: File | null = null, returnFocus?: HTMLElement | null) => {
    modalReturnFocusRef.current = returnFocus ?? null;
    setPhotoBoardInitialFile(file);
    setIsPhotoBoardOpen(true);
  }, []);

  const closePhotoBoard = useCallback(() => {
    setIsPhotoBoardOpen(false);
    setPhotoBoardInitialFile(null);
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
      toast(appendRestoredAnalysisSummary(`Loaded ${name}.`, restoredAnalysisCount), 'success');
    } catch (error) {
      toast(withFailureReason('Failed to load pro game.', error), 'error');
    }
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, loadGame, setLoadedLibraryFile, navigateEnd, toast]);

  const handleOpenSgfFromText = useCallback(async (
    text: string,
    options: { notifyFailure?: boolean } = {}
  ): Promise<PasteSgfSubmitResult> => {
    try {
      const result = await loadSgfOrOgs(text);
      if (!result.sgf.trim()) return 'failed';
      const parsed = parseSgf(result.sgf);
      if (!(await prepareForGameReplacement())) return 'cancelled';
      loadGame(parsed);
      const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
      setLoadedLibraryFile(null);
      setLoadedExternalFile(
        result.source === 'ogs'
          ? { kind: 'ogs', name: `ogs-${result.gameId ?? 'game'}.sgf` }
          : {
              kind: 'pasted',
              name: getImportedSgfNameFromProperties(
                parsed.tree?.props,
                result.source === 'diagram' ? 'Pasted position' : 'Pasted SGF'
              ),
            }
      );
      markCurrentGameCleanAndClearAutoSave();
      markPwaInstallEngaged();
      const sizeNotice = boardSizeCoercionNotice(result.sgf);
      toast(
        appendRestoredAnalysisSummary(
          result.source === 'ogs'
            ? `Downloaded OGS game ${result.gameId ?? ''}.`
            : result.source === 'diagram'
              ? 'Loaded the position from the pasted diagram.'
              : 'Loaded SGF.',
          restoredAnalysisCount
        ) + (sizeNotice ? ` ${sizeNotice}` : ''),
        sizeNotice ? 'info' : 'success'
      );
      return 'loaded';
    } catch (error) {
      if (options.notifyFailure !== false) {
        toast(withFailureReason('Could not load that SGF or OGS link.', error), 'error');
      }
      return 'failed';
    }
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, loadGame, setLoadedLibraryFile, toast]);

  // Plain function (not memoised): only consumed via the handler ref assigned
  // below during render, so it never feeds an effect/callback dependency list.
  const handleOpenLaunchFile = async (file: File) => {
    if (isPhotoBoardImageFile(file)) {
      openPhotoBoard(file);
      toast('Opened photo board from shared image.', 'info');
      return;
    }
    if (isGameRecordFile(file)) {
      try {
        const sizeError = getSgfImportSizeError(file.size);
        if (sizeError) {
          toast(sizeError, 'error');
          return;
        }
        const text = await readGameRecordFile(file, settings.legacyGameEncoding);
        await loadLocalSgfText(text, file.name);
      } catch (error) {
        toast(withFailureReason('Failed to open the game file.', error), 'error');
      }
      return;
    }
    toast('Unsupported file type. Open an SGF, GIB, or NGF game or board image.', 'error');
  };

  // Keep the startup-effect handler ref pointed at the current callbacks.
  pwaOpenHandlersRef.current = { openText: handleOpenSgfFromText, openFile: handleOpenLaunchFile };

  const handleOpenRecent = async (item: LibraryFile) => {
    const loaded = await handleLoadFromLibrary(item.sgf);
    if (!loaded) return;
    const restoredAnalysisCount = useGameStore.getState().analysisCacheSize;
    setLoadedLibraryFile(item.id, item.name);
    toast(appendRestoredAnalysisSummary(`Loaded "${item.name}".`, restoredAnalysisCount), 'success');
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
      toast('Opened photo board from pasted image.', 'info');
    };

    document.addEventListener('paste', handlePasteEvent);
    return () => document.removeEventListener('paste', handlePasteEvent);
  }, [handleOpenSgfFromText, openPhotoBoard, toast]);

  const handlePasteSgfShortcut = useCallback(async () => {
    setViewMenuOpen(false);
    setMenuOpen(false);

    const clipboardText = await readClipboardText();
    const importText = getDirectGameImportText(clipboardText);
    if (importText) {
      await handleOpenSgfFromText(importText);
      return;
    }

    setIsPasteSgfOpen(true);
  }, [handleOpenSgfFromText]);

  const handlePhotoBoardImport = async (sgfText: string) => {
    try {
      const parsed = parseSgf(sgfText);
      if (!(await prepareForGameReplacement())) return;
      loadGame(parsed);
      setLoadedLibraryFile(null);
      navigateStart();
      markCurrentGameCleanAndClearAutoSave();
      closePhotoBoard();
      toast('Imported board position.', 'success');
    } catch (error) {
      toast(withFailureReason('Failed to import board position.', error), 'error');
    }
  };

  const handlePhotoBoardAddSetup = async (
    stones: Array<{ x: number; y: number; player: Player }>,
    scannedBoardSize: number
  ) => {
    if (scannedBoardSize !== boardSize) {
      toast(`Photo board is ${scannedBoardSize}x${scannedBoardSize}; current board is ${boardSize}x${boardSize}.`, 'error');
      return;
    }
    const changed = applySetupStones(stones);
    if (changed === 0) {
      toast('No new photo board stones to add.', 'info');
      return;
    }
    closePhotoBoard();
    toast(`Added ${changed} setup stone${changed === 1 ? '' : 's'} from photo board.`, 'success');
  };

  const handlePhotoBoardPlayMove = async (x: number, y: number) => {
    const beforeNodeId = useGameStore.getState().currentNode.id;
    playMove(x, y);
    const after = useGameStore.getState();
    if (after.currentNode.id === beforeNodeId) {
      toast('Could not play photo board move.', 'error');
      return;
    }
    closePhotoBoard();
    toast('Played photo board move.', 'success');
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
        toast('Drop SGF text or an Online-Go game URL here.', 'error');
      }
      return;
    }
    const file = getFirstDraggedFile<File>(event.dataTransfer);
    if (!file) {
      if (droppedText) {
        await handleOpenSgfFromText(droppedText);
      } else {
        toast('Drop SGF text or an Online-Go game URL here.', 'error');
      }
      return;
    }
    if (isKataGoModelWeightsFile(file)) {
      await handleModelWeightsFile(file);
      return;
    }
    if (isPhotoBoardImageFile(file)) {
      openPhotoBoard(file);
      toast('Opened photo board from dropped image.', 'info');
      return;
    }
    if (isUnsupportedPhotoBoardImageFile(file)) {
      toast(PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE, 'error');
      return;
    }
    if (!isGameRecordFile(file)) {
      toast('Drop an SGF, GIB, or NGF game, OGS URL, board photo, or KataGo model weights here.', 'error');
      return;
    }
    try {
      const sizeError = getSgfImportSizeError(file.size);
      if (sizeError) {
        toast(sizeError, 'error');
        return;
      }
      const text = await readGameRecordFile(file, settings.legacyGameEncoding);
      await loadLocalSgfText(text, file.name);
    } catch (error) {
      toast(withFailureReason('Failed to load the dropped game file.', error), 'error');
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

  const commandPaletteCommands: CommandPaletteCommand[] = (() => {
    const closeFloatingMenus = () => {
      setViewMenuOpen(false);
      setMenuOpen(false);
    };
    const openSimpleModal = (open: () => void) => {
      closeFloatingMenus();
      open();
    };
    const openSettingsTab = (tab: 'general' | 'analysis' | 'ai' | 'shortcuts') => {
      saveSettingsActiveTab(tab);
      openSimpleModal(() => setIsSettingsOpen(true));
    };
    const setLiveAnalysisDepth = (visits: number) => {
      if (isGameAnalysisRunning) {
        toast('Stop game review before changing live analysis depth.', 'error');
        return;
      }
      updateSettings({ katagoVisits: visits });
      if (isAnalysisMode) {
        window.setTimeout(() => {
          void useGameStore.getState().runAnalysis({ force: true, visits });
        }, 0);
      }
      toast(`Live analysis depth: ${formatVisitCount(visits)} visits (${visitPresetLabel(visits)}).`, 'info');
    };
    const toggleTopMoveHints = () => {
      if (settings.analysisShowPolicy) {
        toast('Move heatmap is showing; top move hints are hidden.', 'info');
        return;
      }
      updateControls({ analysisShowHints: !settings.analysisShowHints });
    };
    const guardNavigation = (action: () => void) => {
      if (isInsertMode) {
        toast('Finish inserting before navigating.', 'error');
        return;
      }
      action();
    };
    const openScoring = () => {
      if (isEditMode || isInsertMode || isSelectingRegionOfInterest) {
        toast('Finish editing before scoring.', 'error');
        return false;
      }
      setScoringMode(true);
      return true;
    };

    return [
      {
        id: 'quick-new-game',
        label: 'Quick new game',
        category: 'Game',
        run: () => { void startQuickNewGame(); },
        keywords: ['restart', 'fresh board'],
      },
      {
        id: 'new-game',
        label: 'New game setup',
        category: 'Game',
        shortcutId: 'new-game',
        run: () => { void openNewGameWithGuard(); },
        keywords: ['board size', 'handicap', 'komi', 'rules', 'players', ...BOARD_SIZES.flatMap(size => [`${size}x${size}`, `${size}×${size}`])],
      },
      {
        id: 'save-sgf',
        label: saveControlLabel,
        category: 'File',
        shortcutId: 'save-sgf',
        run: () => { void handleSaveCurrentSgf(); },
        keywords: ['download', 'export'],
      },
      {
        id: 'save-library',
        label: 'Save copy to library',
        category: 'File',
        shortcutId: 'save-library',
        run: handleOpenSaveToLibraryDialog,
        keywords: ['archive', 'collection'],
      },
      {
        id: 'load-sgf',
        label: 'Load game / photo / model',
        category: 'File',
        shortcutId: 'open-sgf',
        run: handleLoadClick,
        keywords: ['open', 'import', 'sgf', 'gib', 'ngf', 'weights'],
      },
      {
        id: 'photo-board',
        label: 'Open photo board',
        category: 'File',
        run: () => openPhotoBoard(),
        keywords: ['scan', 'camera', 'image'],
      },
      {
        id: 'print-kifu',
        label: 'Print kifu (PDF)',
        category: 'File',
        run: () => openSimpleModal(() => setIsKifuPrintOpen(true)),
        keywords: ['print', 'pdf', 'diagram', 'kifu', 'export', 'moves per diagram'],
      },
      {
        id: 'paste-sgf',
        label: 'Paste SGF or OGS URL',
        category: 'File',
        shortcutId: 'paste-sgf',
        run: () => { void handlePasteSgfShortcut(); },
        keywords: ['clipboard', 'load', 'read clipboard'],
      },
      {
        id: 'copy-sgf',
        label: 'Copy SGF',
        category: 'File',
        shortcutId: 'copy-sgf',
        run: () => { void handleCopySgf(); },
        keywords: ['clipboard'],
      },
      {
        id: 'export-board-image',
        label: 'Export board image (PNG)',
        category: 'File',
        run: () => { void handleExportBoardImage(); },
        keywords: ['png', 'screenshot', 'diagram', 'picture', 'save image', 'download image', 'share'],
      },
      {
        id: 'copy-board-image',
        label: 'Copy board image',
        category: 'File',
        run: () => { void handleCopyBoardImage(); },
        keywords: ['png', 'screenshot', 'diagram', 'clipboard', 'picture', 'share'],
      },
      {
        id: 'copy-board-text',
        label: 'Copy position as text',
        category: 'File',
        run: () => { void handleCopyBoardText(); },
        keywords: ['ascii', 'diagram', 'plain text', 'clipboard', 'forum', 'paste', 'share', 'chat'],
      },
      {
        id: 'copy-share-link',
        label: 'Copy share link',
        category: 'File',
        run: () => { void handleCopyShareLink(); },
        keywords: ['url', 'link', 'share', 'sgf', 'send', 'position'],
      },
      {
        id: 'find-notes',
        label: 'Find notes in this game',
        category: 'Navigation',
        run: () => openSimpleModal(() => openGameNotesSearch()),
        keywords: ['search', 'comments', 'annotations', 'text', 'named positions', 'variations'],
      },
      {
        id: 'nav-back',
        label: 'Previous move',
        category: 'Navigation',
        shortcutId: 'nav-back',
        disabledReason: historyNavigation.back ? undefined : 'No previous move',
        run: () => { if (mode === 'play') handleUndo(); else navigateBack(); },
        keywords: ['back', 'undo move'],
      },
      {
        id: 'nav-forward',
        label: 'Next move',
        category: 'Navigation',
        shortcutId: 'nav-forward',
        disabledReason: historyNavigation.forward ? undefined : 'No next move',
        run: () => guardNavigation(navigateForward),
        keywords: ['forward', 'redo move'],
      },
      {
        id: 'nav-back-10',
        label: 'Back 10 moves',
        category: 'Navigation',
        shortcutId: 'nav-back-10',
        disabledReason: historyNavigation.back ? undefined : 'Already at the first move',
        run: () => { for (let i = 0; i < 10; i++) navigateBack(); },
        keywords: ['rewind'],
      },
      {
        id: 'nav-forward-10',
        label: 'Forward 10 moves',
        category: 'Navigation',
        shortcutId: 'nav-forward-10',
        disabledReason: historyNavigation.forward ? undefined : 'Already at the last move',
        run: () => guardNavigation(() => { for (let i = 0; i < 10; i++) navigateForward(); }),
        keywords: ['advance'],
      },
      {
        id: 'nav-start',
        label: 'Go to start',
        category: 'Navigation',
        shortcutId: 'nav-start',
        disabledReason: historyNavigation.back ? undefined : 'Already at the first move',
        run: () => guardNavigation(navigateStart),
        keywords: ['root', 'beginning'],
      },
      {
        id: 'nav-end',
        label: 'Go to end',
        category: 'Navigation',
        shortcutId: 'nav-end',
        disabledReason: historyNavigation.forward ? undefined : 'Already at the last move',
        run: () => guardNavigation(navigateEnd),
        keywords: ['last move'],
      },
      {
        id: 'branch-prev',
        label: 'Previous branch',
        category: 'Navigation',
        shortcutId: 'branch-prev',
        disabledReason: branchInfo.hasBranches ? undefined : 'No alternate branch',
        run: () => guardNavigation(() => switchBranch(-1)),
        keywords: ['variation'],
      },
      {
        id: 'branch-next',
        label: 'Next branch',
        category: 'Navigation',
        shortcutId: 'branch-next',
        disabledReason: branchInfo.hasBranches ? undefined : 'No alternate branch',
        run: () => guardNavigation(() => switchBranch(1)),
        keywords: ['variation'],
      },
      {
        id: 'undo-branch-point',
        label: 'Undo to branch point',
        category: 'Navigation',
        shortcutId: 'undo-branch-point',
        disabledReason: branchInfo.hasBranches ? undefined : 'Not on a variation',
        run: () => guardNavigation(undoToBranchPoint),
        keywords: ['variation', 'fork'],
      },
      {
        id: 'undo-main-branch',
        label: 'Undo to main branch',
        category: 'Navigation',
        shortcutId: 'undo-main-branch',
        disabledReason: isOnMainLine(currentNode) ? 'Already on the main branch' : undefined,
        run: () => guardNavigation(undoToMainBranch),
        keywords: ['variation', 'main line'],
      },
      {
        id: 'make-main-branch',
        label: 'Make current branch main',
        category: 'Navigation',
        shortcutId: 'make-main-branch',
        disabledReason: isOnMainLine(currentNode) ? 'Current line is already main' : undefined,
        run: () => guardNavigation(makeCurrentNodeMainBranch),
        keywords: ['variation', 'main line'],
      },
      {
        id: 'prev-mistake',
        label: 'Previous mistake',
        category: 'Navigation',
        shortcutId: 'prev-mistake',
        disabledReason: mistakeNavigation.previous ? undefined : 'No earlier analyzed mistake',
        run: () => guardNavigation(() => findMistake('undo')),
        keywords: ['review', 'blunder'],
      },
      {
        id: 'next-mistake',
        label: 'Next mistake',
        category: 'Navigation',
        shortcutId: 'next-mistake',
        disabledReason: mistakeNavigation.next ? undefined : 'No later analyzed mistake',
        run: () => guardNavigation(() => findMistake('redo')),
        keywords: ['review', 'blunder'],
      },
      {
        id: 'review-game',
        label: guidedReview ? 'Continue game review' : 'Review game',
        category: 'Analysis',
        run: openGuidedReview,
        keywords: ['guided review', 'key moments', 'learn', 'mistakes', 'accuracy', 'summary', 'what went wrong', 'beginner'],
      },
      ...(guidedReview
        ? [{
            id: 'end-review-game',
            label: 'End game review',
            category: 'Analysis',
            run: () => useGameStore.getState().stopGuidedReview(),
            keywords: ['guided review', 'key moments', 'stop', 'close'],
          }]
        : []),
      {
        id: 'read-first',
        label: readFirst ? 'Turn off read first' : 'Read first: hide engine hints until I move',
        category: 'Analysis',
        run: () => useGameStore.getState().setReadFirst(!readFirst),
        keywords: ['hide hints', 'no hints', 'spoilers', 'think first', 'guess', 'candidates', 'heatmap', 'ownership'],
      },
      {
        id: 'drill-mistakes',
        label: mistakeDrill ? 'End mistake drill' : 'Drill my mistakes',
        category: 'Analysis',
        run: () => (mistakeDrill ? stopMistakeDrill() : startMistakeDrill('both')),
        keywords: ['review', 'blunder', 'practice', 'quiz', 'learn from mistakes', 'retry'],
      },
      {
        id: 'drill-mistakes-black',
        label: 'Drill Black\u2019s mistakes',
        category: 'Analysis',
        run: () => startMistakeDrill('black'),
        keywords: ['review', 'blunder', 'practice', 'quiz'],
      },
      {
        id: 'drill-mistakes-white',
        label: 'Drill White\u2019s mistakes',
        category: 'Analysis',
        run: () => startMistakeDrill('white'),
        keywords: ['review', 'blunder', 'practice', 'quiz'],
      },
      {
        id: 'remember-position',
        label: REMEMBER_POSITION_LABEL,
        category: 'Study',
        disabledReason: currentNode.analysis?.moves?.length ? undefined : REMEMBER_POSITION_NEEDS_ANALYSIS,
        run: () => useGameStore.getState().rememberPosition(),
        keywords: ['practice', 'card', 'spaced repetition', 'review later', 'bookmark', 'save position', 'flashcard'],
      },
      {
        id: 'toggle-library',
        label: libraryOpen ? 'Hide library' : 'Show library',
        category: 'View',
        shortcutId: 'toggle-library',
        run: handleToggleLibrary,
        keywords: ['games', 'collection'],
      },
      {
        // Reachable by shortcut and by a button in the top bar, but searching
        // the palette for "fullscreen" found nothing at all. `run` is called
        // straight out of the click handler, so the user gesture the
        // Fullscreen API needs is still live here.
        id: 'toggle-fullscreen',
        label: 'Toggle fullscreen',
        category: 'View',
        shortcutId: 'fullscreen',
        run: () => { void toggleAppFullscreen().catch(() => {}); },
        keywords: ['full screen', 'maximise', 'maximize', 'presentation', 'zen'],
      },
      {
        id: 'toggle-sidebar',
        label: showSidebar ? 'Hide side panel' : 'Show side panel',
        category: 'View',
        shortcutId: 'toggle-sidebar',
        run: handleToggleSidebar,
        keywords: ['layout', 'panels'],
      },
      {
        id: 'center-move-tree',
        label: 'Center current move in tree',
        category: 'View',
        shortcutId: 'center-move-tree',
        run: () => runMoveTreeCommand('center-current'),
        keywords: ['game tree', 'locate', 'review'],
      },
      {
        id: 'toggle-move-tree-layout',
        label: 'Switch move tree layout',
        category: 'View',
        shortcutId: 'toggle-move-tree-layout',
        run: () => runMoveTreeCommand('toggle-layout'),
        keywords: ['game tree', 'horizontal', 'vertical'],
      },
      {
        id: 'toggle-move-tree-map',
        label: 'Toggle move tree map',
        category: 'View',
        shortcutId: 'toggle-move-tree-map',
        run: () => runMoveTreeCommand('toggle-minimap'),
        keywords: ['game tree', 'minimap', 'overview'],
      },
      {
        id: 'toggle-focus-mode',
        label: focusMode ? 'Exit focus mode' : 'Enter focus mode',
        category: 'View',
        shortcutId: 'toggle-focus-mode',
        run: () => {
          closeFloatingMenus();
          toggleFocusMode();
        },
        keywords: ['board only', 'distraction free', 'zen', 'hide panels'],
      },
      {
        id: 'pin-variation',
        label: 'Pin current line',
        category: 'Navigation',
        run: () => {
          closeFloatingMenus();
          pinCurrentVariation();
        },
        keywords: ['bookmark', 'save variation', 'recall', 'pinned'],
      },
      ...pinnedVariations.flatMap((pin) => [
        {
          id: `recall-variation-${pin.id}`,
          label: `Recall pinned: ${pin.label}`,
          category: 'Navigation',
          run: () => {
            closeFloatingMenus();
            recallVariation(pin.id);
          },
          keywords: ['pinned', 'variation', 'jump', 'bookmark'],
        },
        // Dropping one pin used to mean dropping all of them: the only removal
        // on offer was "Clear pinned lines", so a fifth pin you regretted cost
        // you the four you wanted. The store has had unpinVariation(id) and a
        // test for it the whole time; nothing called it.
        {
          id: `unpin-variation-${pin.id}`,
          label: `Unpin: ${pin.label}`,
          category: 'Navigation',
          run: () => {
            closeFloatingMenus();
            unpinVariation(pin.id);
            toast(`Unpinned "${pin.label}".`, 'success');
          },
          keywords: ['pinned', 'variation', 'remove', 'forget', 'bookmark'],
        },
      ]),
      ...(pinnedVariations.length > 0
        ? [
            {
              id: 'clear-pinned-variations',
              label: 'Clear pinned lines',
              category: 'Navigation',
              run: () => {
                closeFloatingMenus();
                clearPinnedVariations();
              },
              keywords: ['unpin', 'remove pinned'],
            },
          ]
        : []),
      {
        id: 'toggle-top-bar',
        label: topBarOpen ? 'Hide top bar' : 'Show top bar',
        category: 'View',
        shortcutId: 'toggle-top-bar',
        run: handleToggleTopBar,
        keywords: ['layout', 'header', 'chrome', 'focus'],
      },
      {
        id: 'toggle-bottom-bar',
        label: bottomBarOpen ? 'Hide bottom controls' : 'Show bottom controls',
        category: 'View',
        shortcutId: 'toggle-bottom-bar',
        run: handleToggleBottomBar,
        keywords: ['layout', 'navigation', 'chrome', 'focus'],
      },
      {
        id: 'toggle-sound',
        label: settings.soundEnabled ? 'Mute sound' : 'Enable sound',
        category: 'View',
        shortcutId: 'toggle-sound',
        run: () => updateSettings({ soundEnabled: !settings.soundEnabled }),
        keywords: ['audio', 'mute', 'volume'],
      },
      {
        id: 'toggle-coordinates',
        label: settings.showCoordinates ? 'Hide coordinates' : 'Show coordinates',
        category: 'View',
        shortcutId: 'toggle-coordinates',
        run: () => updateSettings({ showCoordinates: !settings.showCoordinates }),
        keywords: ['board labels', 'grid'],
      },
      {
        id: 'toggle-move-numbers',
        label: settings.showMoveNumbers ? 'Hide move numbers' : 'Show move numbers',
        category: 'View',
        shortcutId: 'toggle-move-numbers',
        run: () => updateSettings({ showMoveNumbers: !settings.showMoveNumbers }),
        keywords: ['stones', 'sequence'],
      },
      {
        id: 'toggle-next-move-preview',
        label: settings.showNextMovePreview ? 'Hide next move preview' : 'Show next move preview',
        category: 'View',
        shortcutId: 'toggle-next-move-preview',
        run: () => updateSettings({ showNextMovePreview: !settings.showNextMovePreview }),
        keywords: ['ghost stone', 'preview'],
      },
      {
        id: 'toggle-analysis',
        label: isAnalysisMode ? 'Turn analysis off' : 'Turn analysis on',
        category: 'Analysis',
        shortcutId: 'toggle-analysis',
        run: toggleAnalysisMode,
        keywords: ['engine', 'ai'],
      },
      {
        id: 'analysis-without-top',
        label: 'Analyze without the top move',
        category: 'Analysis',
        // KataGo's avoidMoves: the same search with the engine's own first choice
        // taken off the table, which is how you find out what the rest of the board
        // is worth when one move dominates the reading.
        run: () => {
          closeFloatingMenus();
          analyzeExtra('without-top');
        },
        keywords: ['avoid', 'exclude', 'second best', 'alternative plan'],
      },
      {
        id: 'toggle-children',
        label: settings.analysisShowChildren ? 'Hide children overlay' : 'Show children overlay',
        category: 'Analysis',
        shortcutId: 'toggle-children',
        run: () => updateControls({ analysisShowChildren: !settings.analysisShowChildren }),
        keywords: ['legal moves', 'variations'],
      },
      {
        id: 'toggle-eval',
        label: settings.analysisShowEval ? 'Hide evaluation dots' : 'Show evaluation dots',
        category: 'Analysis',
        shortcutId: 'toggle-eval',
        run: () => updateControls({ analysisShowEval: !settings.analysisShowEval }),
        keywords: ['dots', 'mistakes'],
      },
      {
        id: 'toggle-hints',
        label: settings.analysisShowHints && !settings.analysisShowPolicy ? 'Hide top move hints' : 'Show top move hints',
        category: 'Analysis',
        shortcutId: 'toggle-hints',
        run: toggleTopMoveHints,
        keywords: ['best moves', 'suggestions'],
      },
      {
        id: 'toggle-policy',
        label: settings.analysisShowPolicy ? 'Hide move heatmap' : 'Show move heatmap',
        category: 'Analysis',
        shortcutId: 'toggle-policy',
        run: () => updateControls({ analysisShowPolicy: !settings.analysisShowPolicy }),
        keywords: ['heatmap', 'probability', 'network'],
      },
      {
        id: 'cycle-policy-metric',
        label: 'Cycle move heatmap metric',
        category: 'Analysis',
        shortcutId: 'cycle-policy-metric',
        run: () => {
          updateSettings({ analysisPolicyMetric: nextPolicyHeatmapMetric(settings.analysisPolicyMetric) });
          if (!settings.analysisShowPolicy) updateControls({ analysisShowPolicy: true });
        },
        keywords: ['probability label', 'score change', 'win-rate change', 'heatmap label'],
      },
      {
        id: 'analyze-tenuki',
        label: 'What does playing elsewhere cost?',
        category: 'Analysis',
        run: () => analyzeTenuki(),
        disabledReason: currentNode.analysis
          ? undefined
          : 'Analyze the position first, so there is something to compare a pass against.',
        keywords: ['tenuki', 'sente', 'gote', 'urgent', 'threat', 'how big', 'value of the point', 'pass'],
      },
      {
        id: 'toggle-territory',
        label: settings.analysisShowOwnership ? 'Hide territory ownership' : 'Show territory ownership',
        category: 'Analysis',
        shortcutId: 'toggle-territory',
        run: () => updateControls({ analysisShowOwnership: !settings.analysisShowOwnership }),
        keywords: ['ownership', 'area'],
      },
      {
        id: 'toggle-swing',
        label: settings.analysisShowSwing ? 'Hide what this move changed' : 'Show what this move changed',
        category: 'Analysis',
        run: () => updateControls({ analysisShowSwing: !settings.analysisShowSwing }),
        disabledReason:
          currentNode.analysis && currentNode.parent?.analysis
            ? undefined
            : 'Analyze this move and the one before it, so there are two territory maps to compare.',
        keywords: ['swing', 'ownership', 'territory', 'difference', 'where', 'lost points', 'delta'],
      },
      {
        id: 'swing-compare',
        /**
         * The map is more useful held against the engine's move than against
         * the move before, but that needs the engine's move played out as a
         * variation: ownership for a position nobody evaluated does not exist.
         * "Play best" at the previous move is what creates it, and the chip
         * says so when it is missing.
         */
        label: settings.analysisSwingCompare === 'best'
          ? 'Swing map: compare with the move before'
          : "Swing map: compare with the engine's move",
        category: 'Analysis',
        run: () => {
          const next = settings.analysisSwingCompare === 'best' ? 'previous' : 'best';
          updateSettings({ analysisSwingCompare: next });
          toast(
            next === 'best'
              ? "The swing map now measures against the engine's move, once that move exists as a variation."
              : 'The swing map now measures against the move before this one.',
            'info'
          );
        },
        keywords: ['swing', 'compare', 'baseline', 'best move', 'alternative', 'what it cost'],
      },
      {
        id: 'toggle-teach-mode',
        /**
         * Until now this had one control in the whole app, in the mobile tools
         * sheet, so on the desktop shell teach mode could be configured in
         * Settings -- thresholds, undo prompts, dots, save-sgf -- and never
         * switched on.
         */
        label: isTeachMode ? 'Turn off teach mode' : 'Turn on teach mode',
        category: 'Game',
        run: () => {
          toggleTeachMode();
          toast(
            isTeachMode
              ? 'Teach mode off.'
              : 'Teach mode on: a move that costs too much will offer to be taken back.',
            'info'
          );
        },
        keywords: ['teach', 'learn', 'beginner', 'undo prompt', 'coach', 'take back', 'katrain'],
      },
      {
        id: 'toggle-shape-coach',
        label: shapeCoachEnabled ? 'Hide Shape Coach' : 'Show Shape Coach',
        category: 'Analysis',
        run: () => {
          toggleShapeCoach();
          toast(shapeCoachEnabled ? 'Shape Coach hidden.' : 'Shape Coach shown.', 'info');
        },
        keywords: ['pattern', 'move names', 'joseki', 'study', 'sensei', 'kaya'],
      },
      ...ANALYSIS_VISIT_PRESETS.map((visits) => {
        const label = visitPresetLabel(visits);
        return {
          id: `set-live-mcts-depth-${visits}`,
          label: `Set live analysis depth: ${label}`,
          category: 'Analysis',
          run: () => setLiveAnalysisDepth(visits),
          keywords: [
            'visits',
            'mcts',
            'depth',
            'live analysis',
            `${visits}`,
            formatVisitCount(visits),
            visitPresetDescription(visits),
          ],
        };
      }),
      {
        id: 'game-review',
        label: isGameAnalysisRunning ? 'Stop game review' : 'Fast game review',
        category: 'Analysis',
        run: isGameAnalysisRunning ? stopGameAnalysis : () => startFastGameAnalysis(),
        keywords: ['analyze all', 'report'],
      },
      {
        id: 'game-report',
        label: 'Open game report',
        category: 'Analysis',
        shortcutId: 'game-report-modal',
        run: () => openSimpleModal(() => setIsGameReportOpen(true)),
        keywords: ['review', 'mistakes'],
      },
      {
        id: 'score-quiz',
        label: 'Score estimation quiz',
        category: 'Study',
        run: () => openSimpleModal(() => setIsScoreQuizOpen(true)),
        keywords: ['estimate', 'quiz', 'count', 'territory', 'judgement', 'guess'],
      },
      {
        id: 'rank-ladder',
        label: 'Rank ladder (tournament)',
        category: 'Study',
        run: () => openSimpleModal(() => setIsTournamentOpen(true)),
        keywords: ['tournament', 'ladder', 'climb', 'bot', 'rank', 'challenge'],
      },
      {
        id: 'pro-games',
        label: 'Browse pro game database',
        category: 'Study',
        run: () => openSimpleModal(() => setIsProGamesOpen(true)),
        keywords: ['professional', 'database', 'famous', 'kifu', 'player', 'event', 'opening', 'joseki'],
      },
      {
        id: 'lessons',
        label: 'Interactive lessons',
        category: 'Study',
        run: () => openSimpleModal(() => setIsLessonsOpen(true)),
        keywords: ['learn', 'tutorial', 'teach', 'beginner', 'fundamentals', 'capture', 'eyes'],
      },
      {
        id: 'guess-move',
        label: 'Guess the move',
        category: 'Study',
        run: () => openSimpleModal(() => setIsGuessMoveOpen(true)),
        keywords: ['predict', 'next move', 'quiz', 'pro', 'practice', 'replay'],
      },
      {
        id: 'practice-cards',
        label: practiceDue.dueCount > 0 ? `Practice: Daily 5 (${practiceDue.dueCount} due)` : 'Practice: Daily 5',
        category: 'Study',
        run: () => openSimpleModal(() => setIsPracticeOpen(true)),
        keywords: ['practice', 'cards', 'spaced repetition', 'review', 'due', 'flashcards', 'daily', 'mistakes', 'srs'],
      },
      {
        id: 'problem-practice',
        label: 'Problem practice (tsumego)',
        category: 'Study',
        run: () => openSimpleModal(() => setIsProblemOpen(true)),
        keywords: ['tsumego', 'problem', 'life and death', 'puzzle', 'solve', 'tesuji'],
      },
      {
        id: 'game-analysis',
        label: 'Open game re-analysis',
        category: 'Analysis',
        shortcutId: 'game-analysis-modal',
        run: () => openSimpleModal(() => setIsGameAnalysisOpen(true)),
        keywords: ['depth', 'range'],
      },
      {
        id: 'tsumego-frame',
        label: 'Frame as tsumego',
        category: 'Analysis',
        shortcutId: 'tsumego-frame-modal',
        run: () => openSimpleModal(() => setIsTsumegoFrameOpen(true)),
        keywords: ['tsumego', 'frame', 'wall', 'life and death', 'problem', 'fill'],
      },
      {
        id: 'pass',
        label: 'Pass',
        category: 'Game',
        shortcutId: 'pass',
        run: passTurn,
        keywords: ['skip', 'tenuki', 'no move'],
      },
      {
        id: 'ai-move',
        label: 'AI move',
        category: 'Game',
        shortcutId: 'ai-move',
        run: requestAiMove,
        keywords: ['engine', 'play for me', 'computer'],
      },
      {
        id: 'play-from-here',
        /**
         * Continue the position in front of you against the engine.
         *
         * Every other path to a bot game runs `startNewGame` first, so the one
         * thing a reviewer actually wants -- "I lost it here, let me try the
         * other move against something that punishes" -- could not be done at
         * all. `toggleAi` has always worked from any node; nothing but a way to
         * ask for it was missing. The line branches at the current move, so the
         * game being reviewed is left intact.
         */
        label: isAiPlaying && aiColor
          ? `Stop the engine playing ${aiColor === 'black' ? 'Black' : 'White'}`
          : 'Play on from here against the engine',
        category: 'Game',
        // Declared below the registry, so defer the reference to call time.
        run: () => handlePlayFromHere(),
        keywords: ['continue', 'play from here', 'vs computer', 'bot', 'try again', 'takeover', 'resume', 'sparring'],
      },
      {
        id: 'rotate-board',
        label: 'Rotate board',
        category: 'Game',
        shortcutId: 'rotate-board',
        run: rotateBoard,
        keywords: ['orientation', 'flip', 'turn'],
      },
      {
        id: 'resign',
        label: 'Resign',
        category: 'Game',
        // handleResign is declared below this registry, so defer the reference
        // to call time rather than reading it while the list is being built.
        run: () => handleResign(),
        keywords: ['give up', 'concede', 'forfeit', 'quit game'],
      },
      {
        id: 'toggle-scoring',
        label: scoringMode ? 'Exit scoring mode' : 'Score position',
        category: 'Game',
        shortcutId: 'toggle-scoring',
        run: toggleScoringMode,
        keywords: ['count', 'territory', 'dead stones', 'manual score'],
      },
      {
        id: 'score-auto-estimate',
        label: 'Auto-estimate dead stones',
        category: 'Game',
        run: () => {
          if (!openScoring()) return;
          autoEstimateDeadStones();
        },
        keywords: ['score', 'territory', 'dead stones', 'ownership'],
      },
      {
        id: 'score-clear-dead-stones',
        label: 'Clear scoring dead stones',
        category: 'Game',
        run: () => {
          if (!openScoring()) return;
          clearManualDeadStones();
        },
        keywords: ['score', 'territory', 'reset marks'],
      },
      {
        id: 'score-use-final',
        label: 'Use final manual score',
        category: 'Game',
        run: () => {
          if (!openScoring()) return;
          setManualScoreMode('manual');
        },
        keywords: ['score', 'manual', 'final'],
      },
      {
        id: 'score-done',
        label: 'Finish scoring',
        category: 'Game',
        disabledReason: scoringMode ? undefined : 'Scoring mode is not active',
        run: () => setScoringMode(false),
        keywords: ['score', 'done', 'close'],
      },
      {
        id: 'toggle-edit-mode',
        label: isEditMode ? 'Close edit tools' : 'Open edit tools',
        category: 'Edit',
        shortcutId: 'toggle-edit-mode',
        run: toggleEditMode,
        keywords: ['sgf', 'setup stones', 'markers', 'labels'],
      },
      ...EDIT_TOOL_SHORTCUT_DEFINITIONS.map((shortcut) => ({
        id: shortcut.id,
        label: shortcut.label,
        category: 'Edit',
        shortcutId: shortcut.id,
        run: () => selectEditTool(shortcut.tool),
        keywords: ['tool', 'edit mode', shortcut.tool.replaceAll('-', ' ')],
      })),
      {
        id: 'edit-note',
        label: 'Edit current note',
        category: 'Edit',
        shortcutId: 'edit-note',
        run: openCurrentNoteEditor,
        keywords: ['comment', 'annotation', 'sgf c'],
      },
      ...BOARD_THEME_OPTIONS.map((theme) => ({
        id: `set-board-theme-${theme.value}`,
        label: `Set board theme: ${theme.label}`,
        category: 'Appearance',
        run: () => {
          updateSettings({ boardTheme: theme.value });
          toast(`Board theme: ${theme.label}.`, 'info');
        },
        keywords: ['board', 'theme', 'appearance', 'kaya', theme.value],
      })),
      {
        id: 'settings',
        label: 'Open settings',
        category: 'Help & Settings',
        shortcutId: 'settings-modal',
        run: () => openSimpleModal(() => setIsSettingsOpen(true)),
        keywords: ['preferences', 'configuration'],
      },
      {
        id: 'settings-general',
        label: 'Open general settings',
        category: 'Help & Settings',
        run: () => openSettingsTab('general'),
        keywords: ['preferences', 'configuration', 'board', 'theme', 'sound', 'gamepad'],
      },
      {
        id: 'settings-analysis',
        label: 'Open analysis settings',
        category: 'Help & Settings',
        run: () => openSettingsTab('analysis'),
        keywords: ['preferences', 'configuration', 'overlays', 'review', 'visits'],
      },
      {
        id: 'settings-ai',
        label: 'Open AI/Engine settings',
        category: 'Help & Settings',
        run: () => openSettingsTab('ai'),
        keywords: ['preferences', 'configuration', 'model', 'backend', 'webgpu', 'upload'],
      },
      {
        id: 'choose-level',
        label: 'Choose your level (new to Go, kyu, dan)',
        category: 'Help & Settings',
        run: () => openSimpleModal(() => setFirstRunChooser('reopened')),
        keywords: ['welcome', 'beginner', 'first run', 'onboarding', 'student level', 'simple', 'pro', 'getting started'],
      },
      {
        id: 'toggle-layout-preset',
        label: settings.layoutPreset === 'simple' ? 'Switch to the Pro layout' : 'Switch to the Simple layout',
        category: 'Help & Settings',
        run: () => {
          const layoutPreset = settings.layoutPreset === 'simple' ? 'pro' : 'simple';
          updateSettings({ layoutPreset });
          toast(layoutPreset === 'simple'
            ? 'Simple layout: the densest panels and buttons are tucked away.'
            : 'Pro layout: every panel and button is back.', 'info');
        },
        keywords: ['layout', 'simple', 'pro', 'beginner', 'expert', 'declutter', 'panels'],
      },
      {
        id: 'keyboard-help',
        label: 'Open keyboard shortcuts',
        category: 'Help & Settings',
        shortcutId: 'keyboard-help',
        run: () => openSimpleModal(() => setIsKeyboardHelpOpen(true)),
        keywords: ['hotkeys', 'keys'],
      },
      {
        id: 'shortcut-settings',
        label: 'Customize keyboard shortcuts',
        category: 'Help & Settings',
        run: openShortcutSettings,
        keywords: ['hotkeys', 'keys', 'bindings', 'rebind'],
      },
      {
        id: 'about',
        label: 'About Web KaTrain',
        category: 'Help & Settings',
        run: () => openSimpleModal(() => setIsAboutOpen(true)),
        keywords: ['version', 'build'],
      },
    ];
  })();

  const jumpBack = (n: number) => {
    for (let i = 0; i < n; i++) navigateBack();
  };
  const jumpForward = (n: number) => {
    for (let i = 0; i < n; i++) navigateForward();
  };

  const blackName = getRootProp('PB') || 'Black';
  const whiteName = getRootProp('PW') || 'White';
  const blackRank = getRootProp('BR');
  const whiteRank = getRootProp('WR');

  const currentMoveInsight = getMoveInsight(currentNode.move, boardSize, currentNode.parent?.gameState.board ?? null);

  const handleUndo = () => {
    const steps = getPlayerUndoSteps(useGameStore.getState());
    if (steps === 0) {
      if (useGameStore.getState().currentNode.parent) toast(NOTHING_TO_TAKE_BACK_MESSAGE, 'info');
      return;
    }
    for (let i = 0; i < steps; i++) navigateBack();
  };

  const handleResign = () => {
    const st = useGameStore.getState();
    // A game that already has its result is over; offering to resign again
    // proposed the other side's resignation and overwrote the record.
    // The root's RE counts too: resigning a line of a loaded record, or a
    // step back after resigning, wrote B+R over the result the game had.
    const recorded = st.currentNode.endState || readRecordedResult(st.rootNode.properties?.RE?.[0]);
    if (recorded) {
      toast(`This game is already over (${recorded}).`, 'info');
      return;
    }
    // Against the engine it is the human who resigns, whoever is to move:
    // while the engine is thinking it is its own turn, and reading that turn
    // resigned on the engine's behalf and recorded a win for the player.
    const human = st.isAiPlaying && st.aiColor ? (st.aiColor === 'black' ? 'white' : 'black') : currentPlayer;
    setPendingResignPlayer(human);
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
        ? `The engine plays ${engineColor === 'black' ? 'Black' : 'White'} from here. Your moves branch off the game.`
        : 'The engine has stopped playing.',
      'success'
    );
  }, [aiColor, currentPlayer, isAiPlaying, toast]);

  const confirmResign = useCallback(() => {
    const resigningPlayer = pendingResignPlayer ?? currentPlayer;
    const result = getResignResult(resigningPlayer);
    setPendingResignPlayer(null);
    // Resigning stops the bot, so read who it was playing first.
    const botColor = isAiPlaying ? aiColor : null;
    resign(resigningPlayer);
    const ladder = useGameStore.getState().adaptHumanBotToResult(result, botColor);
    toast(ladder ? `Result: ${result}. ${ladder}` : `Result: ${result}`, 'info');
  }, [aiColor, currentPlayer, isAiPlaying, pendingResignPlayer, resign, toast]);

  const cancelResign = useCallback(() => {
    setPendingResignPlayer(null);
  }, []);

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

  const cancelClearAnalysisCache = useCallback(() => {
    setIsClearAnalysisCacheConfirmOpen(false);
  }, []);

  useEffect(() => {
    if (analysisCacheSize <= 0 || isGameAnalysisRunning) {
      setIsClearAnalysisCacheConfirmOpen(false);
    }
  }, [analysisCacheSize, isGameAnalysisRunning]);

  const handleDisableGamepadNavigation = useCallback(() => {
    updateSettings({ gamepadNavigation: false });
    toast('Gamepad navigation disabled.', 'info');
  }, [toast, updateSettings]);

  useTournamentWatcher();

  /**
   * A ladder or gauntlet game replaces the one on the board like any new
   * game: ask first, and leave the new game unlinked from the library item
   * that was open. Skipping both replaced unsaved work without a word, and
   * the next Save then wrote the fresh 9x9 over the library game.
   */
  const replaceWithRankedGame = useCallback(async (options: { komi: number; boardSize: BoardSize; handicap: number }): Promise<boolean> => {
    if (!(await prepareForGameReplacement())) return false;
    startNewGame({ komi: options.komi, rules: settings.gameRules, boardSize: options.boardSize, handicap: options.handicap });
    setLoadedLibraryFile(null);
    setScoringMode(false);
    setManualDeadStones(new Set());
    markCurrentGameCleanAndClearAutoSave();
    return true;
  }, [markCurrentGameCleanAndClearAutoSave, prepareForGameReplacement, setLoadedLibraryFile, settings.gameRules, startNewGame]);

  const handlePlayTournamentGame = useCallback(async (ladder: LadderState) => {
    setIsTournamentOpen(false);
    if (!(await replaceWithRankedGame(ladder))) return;
    updateSettings({ aiStrategy: 'rank', aiRankKyu: ladder.currentKyu });
    const opponent = ladder.userColor === 'black' ? 'white' : 'black';
    // Start a fresh game first, then hand the opponent color to the rank bot.
    window.setTimeout(() => {
      useGameStore.getState().toggleAi(opponent);
      useTournamentStore.getState().beginGame();
    }, 0);
    toast(`Ladder game vs ${ladder.boardSize}×${ladder.boardSize} ${ladder.userColor === 'black' ? 'White' : 'Black'} bot started.`, 'success');
  }, [replaceWithRankedGame, updateSettings, toast]);

  const handlePlayGauntletGame = useCallback(async (gauntlet: GauntletState) => {
    setIsTournamentOpen(false);
    const opponentKyu = currentGauntletOpponentKyu(gauntlet);
    if (!(await replaceWithRankedGame(gauntlet))) return;
    updateSettings({ aiStrategy: 'rank', aiRankKyu: opponentKyu });
    const opponent = gauntlet.userColor === 'black' ? 'white' : 'black';
    window.setTimeout(() => {
      useGameStore.getState().toggleAi(opponent);
      useTournamentStore.getState().beginGauntletGame();
    }, 0);
    toast(`Gauntlet game ${gauntlet.index + 1}/4 vs ${formatKyuRank(opponentKyu)} started.`, 'success');
  }, [replaceWithRankedGame, updateSettings, toast]);

  // Insert mode's parity trap, offered while there is still something to do
  // about it: the continuation can only follow an even number of inserted
  // moves. The store says so on the way out; this says so on the way through.
  const insertProgress = useMemo(
    () => describeInsertProgress(countInsertedMoves(currentNode, insertAnchorNodeId)),
    [currentNode, insertAnchorNodeId],
  );

  const gamepadBlockedByOverlay = Boolean(
    firstRunChooser ||
    isSettingsOpen ||
    isAboutOpen ||
    autoSaveRecovery ||
    isUnsavedChangesOpen ||
    isGameAnalysisOpen ||
    isTsumegoFrameOpen ||
    isKifuPrintOpen ||
    isGameReportOpen ||
    isCommandPaletteOpen ||
    isGameNotesSearchOpen ||
    isKeyboardHelpOpen ||
    isNewGameOpen ||
    isScoreQuizOpen ||
    isTournamentOpen ||
    isProGamesOpen ||
    isLessonsOpen ||
    isGuessMoveOpen ||
    isPracticeOpen ||
    isProblemOpen ||
    isPhotoBoardOpen ||
    isPasteSgfOpen ||
    saveToLibraryDialog ||
    pendingResignPlayer ||
    isClearAnalysisCacheConfirmOpen ||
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
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = buildDocumentTitle({
      fileName: titleFileName,
      blackName: titleBlackName,
      whiteName: titleWhiteName,
      dirty: currentGameDirty,
    });
    // Read off as strings rather than through getRootProp, which is rebuilt
    // every render and would re-run this on all of them.
  }, [currentGameDirty, titleBlackName, titleFileName, titleWhiteName]);
  /**
   * Whether the loaded SGF carries a usable clock. Games played locally have
   * none, so the graph's Time toggle is only offered when it can actually draw
   * something.
   */
  const hasMoveTimes = useMemo(() => {
    void treeVersion;
    return hasMoveTimeData(
      computeMoveTimes(getCurrentLineNodes(currentNode, activeBranchChildIds), rootNode.properties)
    );
  }, [activeBranchChildIds, currentNode, rootNode.properties, treeVersion]);
  const desktopBottomControlsHeight =
    !isMobile && settings.showBoardControls && bottomBarOpen ? 'var(--ui-bar-height)' : '0px';
  const mobileBottomControlsHeight =
    isMobile && settings.showBoardControls && bottomBarOpen && mobileTab === 'board' ? 'var(--ui-bar-height)' : '0px';

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--desktop-bottom-controls-height', desktopBottomControlsHeight);
    root.style.setProperty('--mobile-bottom-controls-height', mobileBottomControlsHeight);
    return () => {
      root.style.removeProperty('--desktop-bottom-controls-height');
      root.style.removeProperty('--mobile-bottom-controls-height');
    };
  }, [desktopBottomControlsHeight, mobileBottomControlsHeight]);

  return (
    <div
      className="relative flex flex-col h-screen h-[100dvh] overflow-hidden app-root ui-root font-sans mobile-safe-inset"
      onDragEnter={handleAppDragEnter}
      onDragLeave={handleAppDragLeave}
      onDragOver={handleAppDragOver}
      onDrop={handleAppDrop}
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-board-announcer="true">
        {boardAnnouncement}
      </div>
      <LazyModalBoundary
        onError={(error) => {
          const message = error instanceof Error ? error.message : String(error);
          // A deploy is news, not a fault; only a genuine load failure is an error.
          const stale = isStaleBuildError(message);
          toast(
            stale
              ? 'Web KaTrain has been updated. Reload to open this.'
              : 'That panel could not be opened. Reload to try again.',
            stale ? 'info' : 'error'
          );
        }}
      >
      <Suspense fallback={<LazyModalFallback />}>
        {isSettingsOpen && <SettingsModal
          focusModel={settingsFocusModel}
          onClose={() => {
            setIsSettingsOpen(false);
            setSettingsFocusModel(false);
          }}
          onChooseLevel={() => {
            setIsSettingsOpen(false);
            setSettingsFocusModel(false);
            setFirstRunChooser('reopened');
          }}
        />}
        {isAboutOpen && (
          <AboutDialog
            onClose={() => setIsAboutOpen(false)}
            returnFocus={modalReturnFocusRef.current}
          />
        )}
        {autoSaveRecovery && (
          <AutoSaveRecoveryModal
            snapshot={autoSaveRecovery}
            onRestore={restoreAutoSavedGame}
            onDiscard={discardAutoSaveRecovery}
          />
        )}
        {isUnsavedChangesOpen && (
          <UnsavedChangesModal
            onChoice={handleUnsavedChangesChoice}
            saveTarget={loadedLibraryFileId ? 'library' : 'download'}
          />
        )}
        {isGameAnalysisOpen && <GameAnalysisModal onClose={() => setIsGameAnalysisOpen(false)} />}
        {isTsumegoFrameOpen && (
          <TsumegoFrameModal
            defaultMargin={settings.tsumegoFrameMargin}
            defaultKoAllowed={settings.tsumegoFrameKoAllowed}
            onClose={() => setIsTsumegoFrameOpen(false)}
            onApply={({ margin, koAllowed }) => {
              updateSettings({ tsumegoFrameMargin: margin, tsumegoFrameKoAllowed: koAllowed });
              frameAsTsumego({ margin, koAllowed });
              setIsTsumegoFrameOpen(false);
            }}
          />
        )}
        {isKifuPrintOpen && <KifuPrintModal onClose={() => setIsKifuPrintOpen(false)} />}
        {isGameReportOpen && (
          <GameReportModal
            onClose={() => {
              setIsGameReportOpen(false);
              setReportHoverMove(null);
            }}
            setReportHoverMove={setReportHoverMove}
          />
        )}
        {isCommandPaletteOpen && (
          <CommandPaletteModal
            commands={commandPaletteCommands}
            onClose={() => setIsCommandPaletteOpen(false)}
          />
        )}
        {isKeyboardHelpOpen && (
          <KeyboardHelpModal
            onClose={() => setIsKeyboardHelpOpen(false)}
            onOpenShortcutSettings={openShortcutSettings}
            returnFocus={modalReturnFocusRef.current}
          />
        )}
        {isGameNotesSearchOpen && (
          <GameNotesSearchModal
            onClose={() => setIsGameNotesSearchOpen(false)}
            returnFocus={modalReturnFocusRef.current}
            onSelectNode={(node) => {
              if (useGameStore.getState().isInsertMode) {
                toast('Finish inserting before navigating.', 'error');
                return;
              }
              useGameStore.getState().jumpToNode(node);
              setIsGameNotesSearchOpen(false);
            }}
          />
        )}
        {isScoreQuizOpen && (
          <ScoreQuizModal onClose={() => setIsScoreQuizOpen(false)} />
        )}
        {isTournamentOpen && (
          <TournamentModal
            onClose={() => setIsTournamentOpen(false)}
            onPlayGame={handlePlayTournamentGame}
            onPlayGauntletGame={handlePlayGauntletGame}
          />
        )}
        {isProGamesOpen && (
          <ProGamesModal
            onClose={() => setIsProGamesOpen(false)}
            onLoadGame={handleLoadProGame}
          />
        )}
        {isLessonsOpen && (
          <LessonsModal onClose={() => {
            setIsLessonsOpen(false);
            if (lessonsReturnHome) setMobileHomeOpen(true);
            setLessonsReturnHome(false);
          }} />
        )}
        {isGuessMoveOpen && (
          <GuessMoveModal
            onClose={() => setIsGuessMoveOpen(false)}
            onBrowseProGames={() => {
              setIsGuessMoveOpen(false);
              setIsProGamesOpen(true);
            }}
            onOpenSgf={() => {
              setIsGuessMoveOpen(false);
              handleLoadClick();
            }}
          />
        )}
        {isPracticeOpen && (
          <PracticeModal onClose={() => {
            setIsPracticeOpen(false);
            if (practiceReturnHome) setMobileHomeOpen(true);
            setPracticeReturnHome(false);
          }} />
        )}
        {isProblemOpen && (
          <ProblemModal
            onClose={() => setIsProblemOpen(false)}
            onOpenSgf={handleLoadClick}
          />
        )}
        {isPhotoBoardOpen && (
          <PhotoBoardModal
            onClose={closePhotoBoard}
            onImportSgf={handlePhotoBoardImport}
            onAddSetupStones={handlePhotoBoardAddSetup}
            onPlayMove={handlePhotoBoardPlayMove}
            defaultBoardSize={boardSize}
            defaultKomi={komi}
            currentBoard={board}
            currentPlayer={currentPlayer}
            initialPhotoFile={photoBoardInitialFile}
            returnFocus={modalReturnFocusRef.current}
          />
        )}
        {isPasteSgfOpen && (
          <PasteSgfModal
            onClose={() => setIsPasteSgfOpen(false)}
            onSubmit={(text) => handleOpenSgfFromText(text, { notifyFailure: false })}
            onOpenPhotoBoard={() => {
              const returnFocus = modalReturnFocusRef.current;
              setIsPasteSgfOpen(false);
              openPhotoBoard(null, returnFocus);
            }}
            returnFocus={modalReturnFocusRef.current}
          />
        )}
        {saveToLibraryDialog && (
          <SaveToLibraryDialog
            open
            initialName={saveToLibraryDialog.initialName}
            folderOptions={saveToLibraryDialog.folderOptions}
            initialFolderId={saveToLibraryDialog.initialFolderId}
            onClose={() => setSaveToLibraryDialog(null)}
            onSave={handleSaveCopyToLibrary}
            returnFocus={modalReturnFocusRef.current}
          />
        )}
        {isNewGameOpen && (
          <NewGameModal
            teachModeOn={isTeachMode}
            onClose={() => {
              setIsNewGameOpen(false);
              setNewGamePreset(null);
            }}
            defaultSetupPosition={{
              enabled: false,
              untilMove: settings.setupPositionMove,
              targetAdvantage: settings.setupPositionAdvantage,
            }}
            onStart={({ komi: nextKomi, rules, info, aiConfig, timerConfig, boardSize: nextBoardSize, handicap: nextHandicap, setupPosition, teachMode }) => {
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
            setIsNewGameOpen(false);
            setNewGamePreset(null);
          }}
            defaultKomi={komi}
            defaultRules={settings.gameRules}
            // The board in front of the reader, not the saved default: opening
            // a 13x13 and then New Game should still offer 13x13. That used to
            // work because `loadGame` wrote the file's size into the settings,
            // which dragged the file's *handicap* in with it. Reading the live
            // board keeps the convenience without touching the setting.
            defaultBoardSize={newGamePreset?.boardSize ?? boardSize}
            defaultHandicap={newGamePreset?.handicap ?? settings.defaultHandicap}
            defaultInfo={defaultGameInfo}
            defaultAiConfig={newGamePreset ? firstGameAiConfig(newGamePreset) : defaultAiConfig}
            defaultPersonaId={newGamePreset?.personaId ?? null}
            defaultTimerConfig={defaultTimerConfig}
          />
        )}
      </Suspense>
      </LazyModalBoundary>

      <input type="file" ref={fileInputRef} onChange={handleFileChange} className="hidden" accept={mainFileInputAccept} />

      {isFileDragActive && (
        <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-none">
          <div className="rounded-xl border-2 border-dashed border-[var(--ui-accent)] px-6 py-4 text-center ui-panel">
            <div className="text-sm font-semibold text-[var(--ui-accent)]">Drop SGF, GIB, NGF, OGS URL, board photo, or model weights</div>
            <div className="text-xs ui-text-faint">Release to load a game, fetch Online-Go, trace a photo, or switch browser KataGo weights.</div>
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
        recentItems={recentLibraryItems.files}
        recentKind={recentLibraryItems.kind}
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
          recentItems={recentLibraryItems.files}
        recentKind={recentLibraryItems.kind}
          onClose={closeMobileHome}
          onGamepadNavigationDisable={handleDisableGamepadNavigation}
          quickNewGameBoardSize={settings.defaultBoardSize}
          quickNewGameHandicap={settings.defaultHandicap}
          onQuickNewGame={() => void startQuickNewGame()}
          onLessons={() => {
            closeMobileHome();
            setLessonsReturnHome(true);
            setIsLessonsOpen(true);
          }}
          practiceDueCount={practiceDue.dueCount}
          practiceCardCount={practiceDue.cardCount}
          onPractice={() => {
            closeMobileHome();
            setPracticeReturnHome(true);
            setIsPracticeOpen(true);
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
        <Suspense fallback={<div className="flex h-dvh items-center justify-center ui-text-faint">Loading workspace…</div>}>
          <DesktopDashboard
            board={
              <div className="relative flex h-full min-h-0 w-full min-w-0">
                <GoBoard
                  hoveredMove={activeHoverMove}
                  onHoverMove={setHoveredMove}
                  pvUpToMove={pvUpToMove}
                  onPvScroll={pvOverlayEnabled ? handlePvScroll : undefined}
                  onPvCommit={pvOverlayEnabled ? handlePvCommit : undefined}
                  pvScrollHint={pvScrollHint}
                  uiMode={boardUiMode}
                  forcePvOverlay={!!activeReportHoverMove && allowExplicitPvPreview}
                  scoringMode={scoringMode}
                  scoreTerritory={manualScoreEstimate.territory}
                  deadStones={manualDeadStones}
                  onToggleDeadStone={toggleManualDeadStone}
                  onOpenGameReport={() => setIsGameReportOpen(true)}
                />
              </div>
            }
            boardControls={
              <>
                {/* Edit and scoring are mutually exclusive; hide the idle launcher for
                    whichever mode is inactive so the strip stays a single row. */}
                {!scoringMode && <EditToolbar isMobile={false} analysisCommandBarVisible={false} docked />}
                {!isEditMode && <ManualScorePanel
                  active={scoringMode}
                  disabled={isEditMode || isInsertMode || isSelectingRegionOfInterest}
                  isCompact={false}
                  commandBarOffset={false}
                  docked
                  score={manualScoreEstimate}
                  blackName={blackName}
                  whiteName={whiteName}
                  deadStoneCount={manualDeadStones.size}
                  shortcutLabel={layoutShortcutLabels['toggle-scoring']}
                  scoreMode={manualScoreMode}
                  onToggle={toggleScoringMode}
                  onAutoEstimate={autoEstimateDeadStones}
                  onUseManualScore={() => setManualScoreMode('manual')}
                  canAutoEstimate={scoreEstimateSource !== null}
                  estimateSource={scoreEstimateSource}
                  onClear={clearManualDeadStones}
                  onDone={finishScoring}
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
            dirty={currentGameDirty}
            currentNode={currentNode}
            treeVersion={treeVersion}
            drillHidesAnswer={drillHidesAnswer}
            hoveredCandidateKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
            onHoverCandidate={setCandidateHoverMove}
            branchInfo={branchInfo}
            showAnalysis={isAnalysisMode || mode === 'analyze'}
            winRate={winRate ?? null}
            scoreLead={scoreLead ?? null}
            pointsLost={pointsLost}
            pointsLostLabel={pointsLostLabel}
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
                  onLoadedFileChange={setLoadedLibraryFile}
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
            onSaveSgf={handleSaveCurrentSgf}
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
              onLoadedFileChange={setLoadedLibraryFile}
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
          style={isMobile ? { paddingBottom: 'calc(var(--mobile-tabbar-height) + var(--mobile-bottom-controls-height, 0px) + var(--pwa-banner-height, 0px) + env(safe-area-inset-bottom))' } : undefined}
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
              winRateLabel={winRateLabel}
              scoreLeadLabel={scoreLeadLabel}
              pointsLostLabel={pointsLostLabel}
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
              active={scoringMode}
              disabled={isEditMode || isInsertMode || isSelectingRegionOfInterest}
              isCompact={isMobile}
              hideLauncher={isMobile}
              commandBarOffset={showBoardAnalysisCommandBar}
              score={manualScoreEstimate}
              blackName={blackName}
              whiteName={whiteName}
              deadStoneCount={manualDeadStones.size}
              shortcutLabel={layoutShortcutLabels['toggle-scoring']}
              scoreMode={manualScoreMode}
              onToggle={toggleScoringMode}
              onAutoEstimate={autoEstimateDeadStones}
              onUseManualScore={() => setManualScoreMode('manual')}
              canAutoEstimate={scoreEstimateSource !== null}
              estimateSource={scoreEstimateSource}
              onClear={clearManualDeadStones}
              onDone={finishScoring}
            />
            <div
              ref={analysisCommandBarRef}
              className={analysisCommandBarSlotClass}
            >
              {!mobileContextToolActive && <AnalysisCommandBar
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
                winRate={winRate ?? null}
                scoreLead={scoreLead ?? null}
                pointsLost={pointsLost}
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
              />}
            </div>
            {isMobile && showBoardAnalysisCommandBar && isAnalysisMode && !isEditMode && !scoringMode && (
              <CandidatePvTiles
                pinnedKey={activeReportHoverMove ? `${activeReportHoverMove.x},${activeReportHoverMove.y}` : null}
                onPin={setCandidateHoverMove}
              />
            )}
            {showMobileMatchStrip && (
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
                      : 'items-center portrait:py-6',
              ].join(' ')}
            >
              <GoBoard
                hoveredMove={activeHoverMove}
                onHoverMove={setHoveredMove}
                pvUpToMove={pvUpToMove}
                onPvScroll={pvOverlayEnabled ? handlePvScroll : undefined}
                onPvCommit={pvOverlayEnabled ? handlePvCommit : undefined}
                pvScrollHint={pvScrollHint}
                uiMode={boardUiMode}
                forcePvOverlay={!!activeReportHoverMove && allowExplicitPvPreview}
                scoringMode={scoringMode}
                scoreTerritory={manualScoreEstimate.territory}
                deadStones={manualDeadStones}
                onToggleDeadStone={toggleManualDeadStone}
                onOpenGameReport={() => setIsGameReportOpen(true)}
              />
            </div>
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
          treeVersion={treeVersion}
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
          winRate={winRate ?? null}
          scoreLead={scoreLead ?? null}
          pointsLost={pointsLost}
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
              {settings.showBoardControls && bottomBarOpen && mobileTab === 'board' && (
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
                hasControlBarAbove={settings.showBoardControls && bottomBarOpen && mobileTab === 'board'}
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
          aria-label="Focus mode controls"
        >
          <button type="button" onClick={navigateStart} disabled={!historyNavigation.back} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title="First move" aria-label="First move">⏮</button>
          <button type="button" onClick={navigateBack} disabled={!historyNavigation.back} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title="Previous move" aria-label="Previous move">◀</button>
          <span className="min-w-12 px-1 text-center font-mono tabular-nums lg:min-w-[4.5rem]">
            {currentMoveNumber}/{totalMovesInCurrentLine}
          </span>
          <button type="button" onClick={navigateForward} disabled={!historyNavigation.forward} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title="Next move" aria-label="Next move">▶</button>
          <button type="button" onClick={navigateEnd} disabled={!historyNavigation.forward} className="grid h-11 w-11 shrink-0 place-items-center rounded-full not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40 desktop-shell:h-8 desktop-shell:w-8" title="Last move" aria-label="Last move">⏭</button>
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            className="ml-1 min-h-11 min-w-11 shrink-0 rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1.5 text-[0.6875rem] font-semibold hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-0 desktop-shell:min-w-0 lg:px-3"
            title="Exit focus mode (Esc)"
            aria-label="Exit focus mode"
          >
            <span className="lg:hidden">Exit</span>
            <span className="hidden lg:inline">Exit focus</span>
          </button>
        </div>
      )}
      {firstRunChooser && (
        <FirstRunChooser
          reopened={firstRunChooser === 'reopened'}
          onChoose={chooseFirstRunLevel}
          onSkip={skipFirstRunChooser}
        />
      )}
      {pendingResignPlayer && (
        <ResignConfirmModal
          player={pendingResignPlayer}
          onCancel={cancelResign}
          onConfirm={confirmResign}
        />
      )}
      {isClearAnalysisCacheConfirmOpen && (
        <AnalysisCacheClearConfirmModal
          count={analysisCacheSize}
          onCancel={cancelClearAnalysisCache}
          onConfirm={confirmClearAnalysisCache}
        />
      )}
    </div>
  );
};
