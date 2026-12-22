/**
 * Every command the command palette offers, built from what the layout has
 * at hand. A plain function of its context, so the list can be read (and
 * tested) apart from the 5,000-line layout that supplies it.
 */
import { openDialog } from '../../store/dialogStore';
import type { Dispatch, SetStateAction } from 'react';
import { useGameStore } from '../../store/gameStore';
import type { BoardSize, EditTool, GameNode, GameSettings, Player } from '../../types';
import { BOARD_SIZES } from '../../utils/boardSize';
import { BOARD_THEME_OPTIONS } from '../../utils/boardThemes';
import { isOnMainLine, type BranchInfo } from '../../utils/branchNavigation';
import { toggleAppFullscreen } from '../../utils/fullscreen';
import { isStandalonePwa, requestPwaInstall } from '../../utils/pwa';
import type { GuidedReviewSession } from '../../utils/guidedReview';
import type { DrillSide, MistakeDrillSession } from '../../utils/mistakeDrill';
import type { MoveTreeCommand } from '../../utils/moveTreeCommands';
import type { PinnedVariation } from '../../utils/pinnedVariations';
import type { ReadFirstState } from '../../utils/readFirst';
import { saveSettingsActiveTab } from '../../utils/settingsTabs';
import { EDIT_TOOL_SHORTCUT_DEFINITIONS } from '../../utils/shortcuts';
import { nextPolicyHeatmapMetric } from '../../utils/topMoveMetric';
import { ANALYSIS_VISIT_PRESETS, formatVisitCount, visitPresetDescription, visitPresetLabel } from '../../utils/visitPresets';
import type { CommandPaletteCommand } from '../CommandPaletteModal';
import { createTranslator, type PlainMessageKey, type Translator } from '../../i18n/translate';
import type { AnalysisControlsState, UiMode } from './types';

interface CommandPaletteContext {
  /** The reader's language; every command is also findable by its English name. */
  t: Translator;
  setViewMenuOpen: Dispatch<SetStateAction<boolean>>;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  setIsSettingsOpen: Dispatch<SetStateAction<boolean>>;
  isGameAnalysisRunning: boolean;
  toast: (message: string, type?: 'error' | 'info' | 'success', copyText?: string | undefined, operationId?: string | undefined) => void;
  updateSettings: (newSettings: Partial<GameSettings>) => void;
  isAnalysisMode: boolean;
  settings: GameSettings;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  isInsertMode: boolean;
  isEditMode: boolean;
  isSelectingRegionOfInterest: boolean;
  setScoringMode: Dispatch<SetStateAction<boolean>>;
  startQuickNewGame: () => Promise<void>;
  openNewGameWithGuard: (preset?: { boardSize: BoardSize; handicap: number; aiColor: Player; personaId: string; } | null) => Promise<void>;
  saveControlLabel: 'Save to Library' | 'Save SGF';
  handleSaveCurrentSgf: () => Promise<boolean>;
  handleOpenSaveToLibraryDialog: (returnFocus?: HTMLElement | null | undefined) => void;
  handleLoadClick: () => void | undefined;
  openPhotoBoard: (file?: File | null, returnFocus?: HTMLElement | null | undefined) => void;
  setIsKifuPrintOpen: Dispatch<SetStateAction<boolean>>;
  handlePasteSgfShortcut: () => Promise<void>;
  handleCopySgf: () => Promise<void>;
  handleExportBoardImage: () => Promise<void>;
  handleCopyBoardImage: () => Promise<void>;
  handleCopyBoardText: () => Promise<void>;
  handleCopyShareLink: () => Promise<void>;
  openGameNotesSearch: (returnFocus?: HTMLElement | null | undefined) => void;
  historyNavigation: { back: boolean; forward: boolean; };
  mode: UiMode;
  handleUndo: () => void;
  navigateBack: () => void;
  navigateForward: () => void;
  navigateStart: () => void;
  navigateEnd: () => void;
  branchInfo: BranchInfo;
  switchBranch: (direction: 1 | -1) => void;
  undoToBranchPoint: () => void;
  currentNode: GameNode;
  undoToMainBranch: () => void;
  makeCurrentNodeMainBranch: () => void;
  mistakeNavigation: { previous: boolean; next: boolean; };
  findMistake: (direction: 'undo' | 'redo') => void;
  guidedReview: GuidedReviewSession | null;
  openGuidedReview: () => void;
  readFirst: ReadFirstState | null;
  mistakeDrill: MistakeDrillSession | null;
  stopMistakeDrill: () => void;
  startMistakeDrill: (side?: DrillSide | undefined) => void;
  libraryOpen: boolean;
  handleToggleLibrary: () => void;
  showSidebar: boolean;
  handleToggleSidebar: () => void;
  runMoveTreeCommand: (command: MoveTreeCommand) => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  pinCurrentVariation: () => void;
  pinnedVariations: PinnedVariation[];
  recallVariation: (id: string) => void;
  unpinVariation: (id: string) => void;
  clearPinnedVariations: () => void;
  topBarOpen: boolean;
  handleToggleTopBar: () => void;
  bottomBarOpen: boolean;
  handleToggleBottomBar: () => void;
  toggleAnalysisMode: () => void;
  analyzeExtra: (mode: 'extra' | 'equalize' | 'sweep' | 'alternative' | 'without-top' | 'focus' | 'stop') => void;
  analyzeTenuki: () => void;
  isTeachMode: boolean;
  toggleTeachMode: () => void;
  shapeCoachEnabled: boolean;
  toggleShapeCoach: () => void;
  stopGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null | undefined; } | undefined) => void;
  setIsGameReportOpen: Dispatch<SetStateAction<boolean>>;
  setIsScoreQuizOpen: Dispatch<SetStateAction<boolean>>;
  setIsTournamentOpen: Dispatch<SetStateAction<boolean>>;
  setIsProGamesOpen: Dispatch<SetStateAction<boolean>>;
  setIsLessonsOpen: Dispatch<SetStateAction<boolean>>;
  setIsGuessMoveOpen: Dispatch<SetStateAction<boolean>>;
  practiceDue: { dueCount: number; cardCount: number; };
  setIsPracticeOpen: Dispatch<SetStateAction<boolean>>;
  setIsProblemOpen: Dispatch<SetStateAction<boolean>>;
  setIsGameAnalysisOpen: Dispatch<SetStateAction<boolean>>;
  setIsTsumegoFrameOpen: Dispatch<SetStateAction<boolean>>;
  passTurn: () => void;
  requestAiMove: () => void;
  isAiPlaying: boolean;
  aiColor: Player | null;
  handlePlayFromHere: () => void;
  rotateBoard: () => void;
  handleResign: () => void;
  scoringMode: boolean;
  toggleScoringMode: () => void;
  autoEstimateDeadStones: () => void;
  clearManualDeadStones: () => void;
  setManualScoreMode: Dispatch<SetStateAction<'manual' | 'estimate'>>;
  toggleEditMode: () => void;
  selectEditTool: (tool: EditTool) => void;
  openCurrentNoteEditor: () => void;
  setFirstRunChooser: Dispatch<SetStateAction<'first-run' | 'reopened' | null>>;
  setIsKeyboardHelpOpen: Dispatch<SetStateAction<boolean>>;
  openShortcutSettings: () => void;
  setIsAboutOpen: Dispatch<SetStateAction<boolean>>;
}

const EDIT_TOOL_LABEL_KEYS: Record<EditTool, PlainMessageKey> = {
  'setup-black': 'palette.editTool.setupBlack',
  'setup-white': 'palette.editTool.setupWhite',
  'setup-alternate': 'palette.editTool.setupAlternate',
  'setup-erase': 'palette.editTool.setupErase',
  'marker-triangle': 'palette.editTool.markerTriangle',
  'marker-square': 'palette.editTool.markerSquare',
  'marker-circle': 'palette.editTool.markerCircle',
  'marker-cross': 'palette.editTool.markerCross',
  'label-alpha': 'palette.editTool.labelAlpha',
  'label-number': 'palette.editTool.labelNumber',
  'marker-erase': 'palette.editTool.markerErase',
  'markup-arrow': 'palette.editTool.markupArrow',
  'markup-line': 'palette.editTool.markupLine',
  'draw-pen': 'palette.editTool.drawPen',
  'draw-highlight': 'palette.editTool.drawHighlight',
  'region-count': 'palette.editTool.regionCount',
  'region-score': 'palette.editTool.regionScore',
};

/**
 * The palette's commands in the reader's language. Outside English each one
 * also carries its English label and category as search keywords, so a
 * reader who knows a command by the name in the docs, or by the name it had
 * before they switched language, still finds it.
 */
export function buildCommandPaletteCommands(ctx: CommandPaletteContext): CommandPaletteCommand[] {
  const commands = buildCommands(ctx, ctx.t);
  if (ctx.t.locale === 'en') return commands;
  const english = new Map(buildCommands(ctx, createTranslator('en')).map((command) => [command.id, command]));
  return commands.map((command) => {
    const source = english.get(command.id);
    if (!source) return command;
    return { ...command, keywords: [...(command.keywords ?? []), source.label, source.category] };
  });
}

function buildCommands(ctx: CommandPaletteContext, t: Translator): CommandPaletteCommand[] {
  const {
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
  } = ctx;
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
      toast(t('palette.toast.depthLocked'), 'error');
      return;
    }
    updateSettings({ katagoVisits: visits });
    if (isAnalysisMode) {
      window.setTimeout(() => {
        void useGameStore.getState().runAnalysis({ force: true, visits });
      }, 0);
    }
    toast(
      t.plural('palette.toast.depth', visits, {
        count: formatVisitCount(visits),
        label: visitPresetLabel(visits, undefined, t.locale),
      }),
      'info'
    );
  };
  const toggleTopMoveHints = () => {
    if (settings.analysisShowPolicy) {
      toast(t('palette.toast.heatmapHidesHints'), 'info');
      return;
    }
    updateControls({ analysisShowHints: !settings.analysisShowHints });
  };
  const guardNavigation = (action: () => void) => {
    if (isInsertMode) {
      toast(t('toast.finishInserting'), 'error');
      return;
    }
    action();
  };
  const openScoring = () => {
    if (isEditMode || isInsertMode || isSelectingRegionOfInterest) {
      toast(t('toast.finishEditingBeforeScoring'), 'error');
      return false;
    }
    setScoringMode(true);
    return true;
  };

  return [
    {
      id: 'quick-new-game',
      label: t('palette.cmd.quickNewGame'),
      category: t('palette.category.game'),
      run: () => { void startQuickNewGame(); },
      keywords: ['restart', 'fresh board'],
    },
    {
      id: 'new-game',
      label: t('palette.cmd.newGame'),
      category: t('palette.category.game'),
      shortcutId: 'new-game',
      run: () => { void openNewGameWithGuard(); },
      keywords: ['board size', 'handicap', 'komi', 'rules', 'players', ...BOARD_SIZES.flatMap(size => [`${size}x${size}`, `${size}×${size}`])],
    },
    {
      id: 'save-sgf',
      label: saveControlLabel === 'Save to Library' ? t('palette.cmd.saveToLibrary') : t('palette.cmd.saveSgf'),
      category: t('palette.category.file'),
      shortcutId: 'save-sgf',
      run: () => { void handleSaveCurrentSgf(); },
      keywords: ['download', 'export'],
    },
    {
      id: 'save-library',
      label: t('palette.cmd.saveLibraryCopy'),
      category: t('palette.category.file'),
      shortcutId: 'save-library',
      run: handleOpenSaveToLibraryDialog,
      keywords: ['archive', 'collection'],
    },
    {
      id: 'load-sgf',
      label: t('palette.cmd.openGame'),
      category: t('palette.category.file'),
      shortcutId: 'open-sgf',
      run: handleLoadClick,
      keywords: ['open', 'load', 'import', 'sgf', 'gib', 'ngf', 'photo', 'model', 'weights'],
    },
    {
      id: 'photo-board',
      label: t('palette.cmd.photoBoard'),
      category: t('palette.category.file'),
      run: () => openPhotoBoard(),
      keywords: ['scan', 'camera', 'image', 'photo board'],
    },
    {
      id: 'print-kifu',
      label: t('palette.cmd.printKifu'),
      category: t('palette.category.file'),
      run: () => openSimpleModal(() => setIsKifuPrintOpen(true)),
      keywords: ['print', 'pdf', 'diagram', 'kifu', 'export', 'moves per diagram'],
    },
    {
      id: 'paste-sgf',
      label: t('palette.cmd.pasteSgf'),
      category: t('palette.category.file'),
      shortcutId: 'paste-sgf',
      run: () => { void handlePasteSgfShortcut(); },
      keywords: ['clipboard', 'load', 'read clipboard'],
    },
    {
      id: 'copy-sgf',
      label: t('palette.cmd.copySgf'),
      category: t('palette.category.file'),
      shortcutId: 'copy-sgf',
      run: () => { void handleCopySgf(); },
      keywords: ['clipboard'],
    },
    {
      id: 'export-board-image',
      label: t('palette.cmd.exportBoardImage'),
      category: t('palette.category.file'),
      run: () => { void handleExportBoardImage(); },
      keywords: ['png', 'screenshot', 'diagram', 'picture', 'save image', 'download image', 'share'],
    },
    {
      id: 'copy-board-image',
      label: t('palette.cmd.copyBoardImage'),
      category: t('palette.category.file'),
      run: () => { void handleCopyBoardImage(); },
      keywords: ['png', 'screenshot', 'diagram', 'clipboard', 'picture', 'share'],
    },
    {
      id: 'copy-board-text',
      label: t('palette.cmd.copyBoardText'),
      category: t('palette.category.file'),
      run: () => { void handleCopyBoardText(); },
      keywords: ['ascii', 'diagram', 'plain text', 'clipboard', 'forum', 'paste', 'share', 'chat'],
    },
    {
      id: 'copy-share-link',
      label: t('palette.cmd.copyShareLink'),
      category: t('palette.category.file'),
      run: () => { void handleCopyShareLink(); },
      keywords: ['url', 'link', 'share', 'sgf', 'send', 'position'],
    },
    {
      id: 'find-notes',
      label: t('palette.cmd.findNotes'),
      category: t('palette.category.navigation'),
      run: () => openSimpleModal(() => openGameNotesSearch()),
      keywords: ['search', 'comments', 'annotations', 'text', 'named positions', 'variations'],
    },
    {
      id: 'nav-back',
      label: t('palette.cmd.navBack'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-back',
      disabledReason: historyNavigation.back ? undefined : t('palette.reason.noPreviousMove'),
      run: () => { if (mode === 'play') handleUndo(); else navigateBack(); },
      keywords: ['back', 'undo move'],
    },
    {
      id: 'nav-forward',
      label: t('palette.cmd.navForward'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-forward',
      disabledReason: historyNavigation.forward ? undefined : t('palette.reason.noNextMove'),
      run: () => guardNavigation(navigateForward),
      keywords: ['forward', 'redo move'],
    },
    {
      id: 'nav-back-10',
      label: t('palette.cmd.navBack10'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-back-10',
      disabledReason: historyNavigation.back ? undefined : t('palette.reason.atFirstMove'),
      run: () => { for (let i = 0; i < 10; i++) navigateBack(); },
      keywords: ['rewind'],
    },
    {
      id: 'nav-forward-10',
      label: t('palette.cmd.navForward10'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-forward-10',
      disabledReason: historyNavigation.forward ? undefined : t('palette.reason.atLastMove'),
      run: () => guardNavigation(() => { for (let i = 0; i < 10; i++) navigateForward(); }),
      keywords: ['advance'],
    },
    {
      id: 'nav-start',
      label: t('palette.cmd.navStart'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-start',
      disabledReason: historyNavigation.back ? undefined : t('palette.reason.atFirstMove'),
      run: () => guardNavigation(navigateStart),
      keywords: ['root', 'beginning'],
    },
    {
      id: 'nav-end',
      label: t('palette.cmd.navEnd'),
      category: t('palette.category.navigation'),
      shortcutId: 'nav-end',
      disabledReason: historyNavigation.forward ? undefined : t('palette.reason.atLastMove'),
      run: () => guardNavigation(navigateEnd),
      keywords: ['last move'],
    },
    {
      id: 'branch-prev',
      label: t('palette.cmd.branchPrev'),
      category: t('palette.category.navigation'),
      shortcutId: 'branch-prev',
      disabledReason: branchInfo.hasBranches ? undefined : t('palette.reason.noBranch'),
      run: () => guardNavigation(() => switchBranch(-1)),
      keywords: ['variation'],
    },
    {
      id: 'branch-next',
      label: t('palette.cmd.branchNext'),
      category: t('palette.category.navigation'),
      shortcutId: 'branch-next',
      disabledReason: branchInfo.hasBranches ? undefined : t('palette.reason.noBranch'),
      run: () => guardNavigation(() => switchBranch(1)),
      keywords: ['variation'],
    },
    {
      id: 'undo-branch-point',
      label: t('palette.cmd.undoBranchPoint'),
      category: t('palette.category.navigation'),
      shortcutId: 'undo-branch-point',
      disabledReason: branchInfo.hasBranches ? undefined : t('palette.reason.notOnVariation'),
      run: () => guardNavigation(undoToBranchPoint),
      keywords: ['variation', 'fork'],
    },
    {
      id: 'undo-main-branch',
      label: t('palette.cmd.undoMainBranch'),
      category: t('palette.category.navigation'),
      shortcutId: 'undo-main-branch',
      disabledReason: isOnMainLine(currentNode) ? t('palette.reason.onMainBranch') : undefined,
      run: () => guardNavigation(undoToMainBranch),
      keywords: ['variation', 'main line'],
    },
    {
      id: 'make-main-branch',
      label: t('palette.cmd.makeMainBranch'),
      category: t('palette.category.navigation'),
      shortcutId: 'make-main-branch',
      disabledReason: isOnMainLine(currentNode) ? t('palette.reason.alreadyMain') : undefined,
      run: () => guardNavigation(makeCurrentNodeMainBranch),
      keywords: ['variation', 'main line'],
    },
    {
      id: 'prev-mistake',
      label: t('palette.cmd.prevMistake'),
      category: t('palette.category.navigation'),
      shortcutId: 'prev-mistake',
      disabledReason: mistakeNavigation.previous ? undefined : t('palette.reason.noEarlierMistake'),
      run: () => guardNavigation(() => findMistake('undo')),
      keywords: ['review', 'blunder'],
    },
    {
      id: 'next-mistake',
      label: t('palette.cmd.nextMistake'),
      category: t('palette.category.navigation'),
      shortcutId: 'next-mistake',
      disabledReason: mistakeNavigation.next ? undefined : t('palette.reason.noLaterMistake'),
      run: () => guardNavigation(() => findMistake('redo')),
      keywords: ['review', 'blunder'],
    },
    {
      id: 'review-game',
      label: guidedReview ? t('palette.cmd.continueReview') : t('palette.cmd.reviewGame'),
      category: t('palette.category.analysis'),
      run: openGuidedReview,
      keywords: ['guided review', 'key moments', 'learn', 'mistakes', 'accuracy', 'summary', 'what went wrong', 'beginner'],
    },
    ...(guidedReview
      ? [{
          id: 'end-review-game',
          label: t('palette.cmd.endReview'),
          category: t('palette.category.analysis'),
          run: () => useGameStore.getState().stopGuidedReview(),
          keywords: ['guided review', 'key moments', 'stop', 'close'],
        }]
      : []),
    {
      id: 'read-first',
      label: readFirst ? t('palette.cmd.readFirstOff') : t('palette.cmd.readFirstOn'),
      category: t('palette.category.analysis'),
      run: () => useGameStore.getState().setReadFirst(!readFirst),
      keywords: ['hide hints', 'no hints', 'spoilers', 'think first', 'guess', 'candidates', 'heatmap', 'ownership'],
    },
    {
      id: 'drill-mistakes',
      label: mistakeDrill ? t('palette.cmd.endDrill') : t('palette.cmd.drillMistakes'),
      category: t('palette.category.analysis'),
      run: () => (mistakeDrill ? stopMistakeDrill() : startMistakeDrill('both')),
      keywords: ['review', 'blunder', 'practice', 'quiz', 'learn from mistakes', 'retry'],
    },
    {
      id: 'drill-mistakes-black',
      label: t('palette.cmd.drillBlack'),
      category: t('palette.category.analysis'),
      run: () => startMistakeDrill('black'),
      keywords: ['review', 'blunder', 'practice', 'quiz'],
    },
    {
      id: 'drill-mistakes-white',
      label: t('palette.cmd.drillWhite'),
      category: t('palette.category.analysis'),
      run: () => startMistakeDrill('white'),
      keywords: ['review', 'blunder', 'practice', 'quiz'],
    },
    {
      id: 'remember-position',
      label: t('palette.cmd.rememberPosition'),
      category: t('palette.category.study'),
      disabledReason: currentNode.analysis?.moves?.length ? undefined : t('palette.cmd.rememberNeedsAnalysis'),
      run: () => useGameStore.getState().rememberPosition(),
      keywords: ['practice', 'card', 'spaced repetition', 'review later', 'bookmark', 'save position', 'flashcard'],
    },
    {
      id: 'toggle-library',
      label: libraryOpen ? t('palette.cmd.hideLibrary') : t('palette.cmd.showLibrary'),
      category: t('palette.category.view'),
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
      label: t('palette.cmd.toggleFullscreen'),
      category: t('palette.category.view'),
      shortcutId: 'fullscreen',
      run: () => { void toggleAppFullscreen().catch(() => {}); },
      keywords: ['full screen', 'maximise', 'maximize', 'presentation', 'zen'],
    },
    {
      id: 'toggle-sidebar',
      label: showSidebar ? t('palette.cmd.hideSidebar') : t('palette.cmd.showSidebar'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-sidebar',
      run: handleToggleSidebar,
      keywords: ['layout', 'panels'],
    },
    {
      id: 'center-move-tree',
      label: t('palette.cmd.centerMoveTree'),
      category: t('palette.category.view'),
      shortcutId: 'center-move-tree',
      run: () => runMoveTreeCommand('center-current'),
      keywords: ['game tree', 'locate', 'review'],
    },
    {
      id: 'toggle-move-tree-layout',
      label: t('palette.cmd.switchTreeLayout'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-move-tree-layout',
      run: () => runMoveTreeCommand('toggle-layout'),
      keywords: ['game tree', 'horizontal', 'vertical'],
    },
    {
      id: 'toggle-move-tree-map',
      label: t('palette.cmd.toggleTreeMap'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-move-tree-map',
      run: () => runMoveTreeCommand('toggle-minimap'),
      keywords: ['game tree', 'minimap', 'overview'],
    },
    {
      id: 'toggle-focus-mode',
      label: focusMode ? t('palette.cmd.exitFocus') : t('palette.cmd.enterFocus'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-focus-mode',
      run: () => {
        closeFloatingMenus();
        toggleFocusMode();
      },
      keywords: ['board only', 'distraction free', 'zen', 'hide panels'],
    },
    {
      id: 'pin-variation',
      label: t('palette.cmd.pinLine'),
      category: t('palette.category.navigation'),
      run: () => {
        closeFloatingMenus();
        pinCurrentVariation();
      },
      keywords: ['bookmark', 'save variation', 'recall', 'pinned'],
    },
    ...pinnedVariations.flatMap((pin) => [
      {
        id: `recall-variation-${pin.id}`,
        label: t('palette.cmd.recallPinned', { label: pin.label }),
        category: t('palette.category.navigation'),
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
        label: t('palette.cmd.unpin', { label: pin.label }),
        category: t('palette.category.navigation'),
        run: () => {
          closeFloatingMenus();
          unpinVariation(pin.id);
          toast(t('palette.toast.unpinned', { label: pin.label }), 'success');
        },
        keywords: ['pinned', 'variation', 'remove', 'forget', 'bookmark'],
      },
    ]),
    ...(pinnedVariations.length > 0
      ? [
          {
            id: 'clear-pinned-variations',
            label: t('palette.cmd.clearPinned'),
            category: t('palette.category.navigation'),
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
      label: topBarOpen ? t('palette.cmd.hideTopBar') : t('palette.cmd.showTopBar'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-top-bar',
      run: handleToggleTopBar,
      keywords: ['layout', 'header', 'chrome', 'focus'],
    },
    {
      id: 'toggle-bottom-bar',
      label: bottomBarOpen ? t('palette.cmd.hideBottomBar') : t('palette.cmd.showBottomBar'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-bottom-bar',
      run: handleToggleBottomBar,
      keywords: ['layout', 'navigation', 'chrome', 'focus'],
    },
    {
      id: 'toggle-sound',
      label: settings.soundEnabled ? t('palette.cmd.muteSound') : t('palette.cmd.enableSound'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-sound',
      run: () => updateSettings({ soundEnabled: !settings.soundEnabled }),
      keywords: ['audio', 'mute', 'volume'],
    },
    {
      id: 'toggle-coordinates',
      label: settings.showCoordinates ? t('palette.cmd.hideCoordinates') : t('palette.cmd.showCoordinates'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-coordinates',
      run: () => updateSettings({ showCoordinates: !settings.showCoordinates }),
      keywords: ['board labels', 'grid'],
    },
    {
      id: 'toggle-move-numbers',
      label: settings.showMoveNumbers ? t('palette.cmd.hideMoveNumbers') : t('palette.cmd.showMoveNumbers'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-move-numbers',
      run: () => updateSettings({ showMoveNumbers: !settings.showMoveNumbers }),
      keywords: ['stones', 'sequence'],
    },
    {
      id: 'toggle-next-move-preview',
      label: settings.showNextMovePreview ? t('palette.cmd.hideNextMovePreview') : t('palette.cmd.showNextMovePreview'),
      category: t('palette.category.view'),
      shortcutId: 'toggle-next-move-preview',
      run: () => updateSettings({ showNextMovePreview: !settings.showNextMovePreview }),
      keywords: ['ghost stone', 'preview'],
    },
    {
      id: 'toggle-analysis',
      label: isAnalysisMode ? t('palette.cmd.analysisOff') : t('palette.cmd.analysisOn'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-analysis',
      run: toggleAnalysisMode,
      keywords: ['engine', 'ai'],
    },
    {
      id: 'select-region',
      label: t('boardTool.regionTitle'),
      category: t('palette.category.analysis'),
      shortcutId: 'select-region',
      run: () => {
        closeFloatingMenus();
        useGameStore.getState().startSelectRegionOfInterest();
      },
      keywords: ['region', 'roi', 'area', 'local'],
    },
    ...(useGameStore.getState().regionOfInterest !== null
      ? [
          {
            id: 'clear-region',
            label: t('tools.clearRegion'),
            category: t('palette.category.analysis'),
            run: () => {
              closeFloatingMenus();
              useGameStore.getState().setRegionOfInterest(null);
            },
            keywords: ['region', 'roi', 'area', 'reset', 'remove'],
          },
        ]
      : []),
    {
      id: 'analysis-focus',
      label: t('palette.cmd.focusPlayed'),
      category: t('palette.category.analysis'),
      run: () => { closeFloatingMenus(); analyzeExtra('focus'); },
      keywords: ['focus', 'played', 'search'],
    },
    {
      id: 'analysis-without-top',
      label: t('palette.cmd.analyzeWithoutTop'),
      category: t('palette.category.analysis'),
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
      label: settings.analysisShowChildren ? t('palette.cmd.hideChildren') : t('palette.cmd.showChildren'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-children',
      run: () => updateControls({ analysisShowChildren: !settings.analysisShowChildren }),
      keywords: ['legal moves', 'variations'],
    },
    {
      id: 'toggle-eval',
      label: settings.analysisShowEval ? t('palette.cmd.hideEval') : t('palette.cmd.showEval'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-eval',
      run: () => updateControls({ analysisShowEval: !settings.analysisShowEval }),
      keywords: ['dots', 'mistakes'],
    },
    {
      id: 'toggle-hints',
      label: settings.analysisShowHints && !settings.analysisShowPolicy ? t('palette.cmd.hideHints') : t('palette.cmd.showHints'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-hints',
      run: toggleTopMoveHints,
      keywords: ['best moves', 'suggestions'],
    },
    {
      id: 'toggle-policy',
      label: settings.analysisShowPolicy ? t('palette.cmd.hidePolicy') : t('palette.cmd.showPolicy'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-policy',
      run: () => updateControls({ analysisShowPolicy: !settings.analysisShowPolicy }),
      keywords: ['heatmap', 'probability', 'network'],
    },
    {
      id: 'cycle-policy-metric',
      label: t('palette.cmd.cyclePolicyMetric'),
      category: t('palette.category.analysis'),
      shortcutId: 'cycle-policy-metric',
      run: () => {
        updateSettings({ analysisPolicyMetric: nextPolicyHeatmapMetric(settings.analysisPolicyMetric) });
        if (!settings.analysisShowPolicy) updateControls({ analysisShowPolicy: true });
      },
      keywords: ['probability label', 'score change', 'win-rate change', 'heatmap label'],
    },
    {
      id: 'analyze-tenuki',
      label: t('palette.cmd.analyzeTenuki'),
      category: t('palette.category.analysis'),
      run: () => analyzeTenuki(),
      disabledReason: currentNode.analysis
        ? undefined
        : t('palette.cmd.analyzeTenukiNeedsAnalysis'),
      keywords: ['tenuki', 'sente', 'gote', 'urgent', 'threat', 'how big', 'value of the point', 'pass'],
    },
    {
      id: 'toggle-territory',
      label: settings.analysisShowOwnership ? t('palette.cmd.hideTerritory') : t('palette.cmd.showTerritory'),
      category: t('palette.category.analysis'),
      shortcutId: 'toggle-territory',
      run: () => updateControls({ analysisShowOwnership: !settings.analysisShowOwnership }),
      keywords: ['ownership', 'area'],
    },
    {
      id: 'toggle-swing',
      label: settings.analysisShowSwing ? t('palette.cmd.hideSwing') : t('palette.cmd.showSwing'),
      category: t('palette.category.analysis'),
      run: () => updateControls({ analysisShowSwing: !settings.analysisShowSwing }),
      disabledReason:
        currentNode.analysis && currentNode.parent?.analysis
          ? undefined
          : t('palette.cmd.swingNeedsAnalysis'),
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
        ? t('palette.cmd.swingComparePrevious')
        : t('palette.cmd.swingCompareBest'),
      category: t('palette.category.analysis'),
      run: () => {
        const next = settings.analysisSwingCompare === 'best' ? 'previous' : 'best';
        updateSettings({ analysisSwingCompare: next });
        toast(
          next === 'best'
            ? t('palette.toast.swingBest')
            : t('palette.toast.swingPrevious'),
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
      label: isTeachMode ? t('palette.cmd.teachOff') : t('palette.cmd.teachOn'),
      category: t('palette.category.game'),
      run: () => {
        toggleTeachMode();
        toast(
          isTeachMode
            ? t('palette.toast.teachOff')
            : t('palette.toast.teachOn'),
          'info'
        );
      },
      keywords: ['teach', 'learn', 'beginner', 'undo prompt', 'coach', 'take back', 'katrain'],
    },
    {
      id: 'toggle-shape-coach',
      label: shapeCoachEnabled ? t('palette.cmd.hideShapeCoach') : t('palette.cmd.showShapeCoach'),
      category: t('palette.category.analysis'),
      run: () => {
        toggleShapeCoach();
        toast(shapeCoachEnabled ? t('palette.toast.shapeCoachHidden') : t('palette.toast.shapeCoachShown'), 'info');
      },
      keywords: ['pattern', 'move names', 'joseki', 'study', 'sensei', 'kaya'],
    },
    ...ANALYSIS_VISIT_PRESETS.map((visits) => {
      const label = visitPresetLabel(visits, undefined, t.locale);
      return {
        id: `set-live-mcts-depth-${visits}`,
        label: t('palette.cmd.setDepth', { label }),
        category: t('palette.category.analysis'),
        run: () => setLiveAnalysisDepth(visits),
        keywords: [
          'visits',
          'mcts',
          'depth',
          'live analysis',
          `${visits}`,
          formatVisitCount(visits),
          // Found by its English name as well as the one shown.
          visitPresetDescription(visits),
          visitPresetDescription(visits, t.locale),
        ],
      };
    }),
    {
      id: 'game-review',
      label: isGameAnalysisRunning ? t('palette.cmd.stopReview') : t('palette.cmd.fastReview'),
      category: t('palette.category.analysis'),
      run: isGameAnalysisRunning ? stopGameAnalysis : () => startFastGameAnalysis(),
      keywords: ['analyze all', 'report'],
    },
    {
      id: 'game-report',
      label: t('palette.cmd.openReport'),
      category: t('palette.category.analysis'),
      shortcutId: 'game-report-modal',
      run: () => openSimpleModal(() => setIsGameReportOpen(true)),
      keywords: ['review', 'mistakes'],
    },
    {
      id: 'score-quiz',
      label: t('palette.cmd.scoreQuiz'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsScoreQuizOpen(true)),
      keywords: ['estimate', 'quiz', 'count', 'territory', 'judgement', 'guess'],
    },
    {
      id: 'rank-ladder',
      label: t('palette.cmd.rankLadder'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsTournamentOpen(true)),
      keywords: ['tournament', 'ladder', 'climb', 'bot', 'rank', 'challenge'],
    },
    {
      id: 'pro-games',
      label: t('palette.cmd.proGames'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsProGamesOpen(true)),
      keywords: ['professional', 'database', 'famous', 'kifu', 'player', 'event', 'opening', 'joseki'],
    },
    {
      id: 'lessons',
      label: t('palette.cmd.lessons'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsLessonsOpen(true)),
      keywords: ['learn', 'tutorial', 'teach', 'beginner', 'fundamentals', 'capture', 'eyes'],
    },
    {
      id: 'guess-move',
      label: t('palette.cmd.guessMove'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsGuessMoveOpen(true)),
      keywords: ['predict', 'next move', 'quiz', 'pro', 'practice', 'replay'],
    },
    {
      id: 'practice-cards',
      label: practiceDue.dueCount > 0
        ? t.plural('palette.cmd.practiceDue', practiceDue.dueCount, { count: practiceDue.dueCount })
        : t('palette.cmd.practice'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsPracticeOpen(true)),
      keywords: ['practice', 'cards', 'spaced repetition', 'review', 'due', 'flashcards', 'daily', 'mistakes', 'srs'],
    },
    {
      id: 'problem-practice',
      label: t('palette.cmd.problems'),
      category: t('palette.category.study'),
      run: () => openSimpleModal(() => setIsProblemOpen(true)),
      keywords: ['tsumego', 'problem', 'life and death', 'puzzle', 'solve', 'tesuji'],
    },
    {
      id: 'game-analysis',
      label: t('palette.cmd.gameAnalysis'),
      category: t('palette.category.analysis'),
      shortcutId: 'game-analysis-modal',
      run: () => openSimpleModal(() => setIsGameAnalysisOpen(true)),
      keywords: ['depth', 'range'],
    },
    {
      id: 'tsumego-frame',
      label: t('palette.cmd.tsumegoFrame'),
      category: t('palette.category.analysis'),
      shortcutId: 'tsumego-frame-modal',
      run: () => openSimpleModal(() => setIsTsumegoFrameOpen(true)),
      keywords: ['tsumego', 'frame', 'wall', 'life and death', 'problem', 'fill'],
    },
    {
      id: 'pass',
      label: t('palette.cmd.pass'),
      category: t('palette.category.game'),
      shortcutId: 'pass',
      run: passTurn,
      keywords: ['skip', 'tenuki', 'no move'],
    },
    {
      id: 'ai-move',
      label: t('palette.cmd.aiMove'),
      category: t('palette.category.game'),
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
        ? (aiColor === 'black' ? t('palette.cmd.stopEngineBlack') : t('palette.cmd.stopEngineWhite'))
        : t('palette.cmd.playFromHere'),
      category: t('palette.category.game'),
      // Declared below the registry, so defer the reference to call time.
      run: () => handlePlayFromHere(),
      keywords: ['continue', 'play from here', 'vs computer', 'bot', 'try again', 'takeover', 'resume', 'sparring'],
    },
    {
      id: 'rotate-board',
      label: t('palette.cmd.rotateBoard'),
      category: t('palette.category.game'),
      shortcutId: 'rotate-board',
      run: rotateBoard,
      keywords: ['orientation', 'flip', 'turn'],
    },
    {
      id: 'resign',
      label: t('palette.cmd.resign'),
      category: t('palette.category.game'),
      // handleResign is declared below this registry, so defer the reference
      // to call time rather than reading it while the list is being built.
      run: () => handleResign(),
      keywords: ['give up', 'concede', 'forfeit', 'quit game'],
    },
    {
      id: 'toggle-scoring',
      label: scoringMode ? t('palette.cmd.exitScoring') : t('palette.cmd.scorePosition'),
      category: t('palette.category.game'),
      shortcutId: 'toggle-scoring',
      run: toggleScoringMode,
      keywords: ['count', 'territory', 'dead stones', 'manual score'],
    },
    {
      id: 'score-auto-estimate',
      label: t('palette.cmd.autoEstimateDead'),
      category: t('palette.category.game'),
      run: () => {
        if (!openScoring()) return;
        autoEstimateDeadStones();
      },
      keywords: ['score', 'territory', 'dead stones', 'ownership'],
    },
    {
      id: 'score-clear-dead-stones',
      label: t('palette.cmd.clearDead'),
      category: t('palette.category.game'),
      run: () => {
        if (!openScoring()) return;
        clearManualDeadStones();
      },
      keywords: ['score', 'territory', 'reset marks'],
    },
    {
      id: 'score-use-final',
      label: t('palette.cmd.useFinalScore'),
      category: t('palette.category.game'),
      run: () => {
        if (!openScoring()) return;
        setManualScoreMode('manual');
      },
      keywords: ['score', 'manual', 'final'],
    },
    {
      id: 'score-done',
      label: t('palette.cmd.finishScoring'),
      category: t('palette.category.game'),
      disabledReason: scoringMode ? undefined : t('palette.cmd.scoringNotActive'),
      run: () => setScoringMode(false),
      keywords: ['score', 'done', 'close'],
    },
    {
      id: 'toggle-edit-mode',
      label: isEditMode ? t('palette.cmd.closeEditTools') : t('palette.cmd.openEditTools'),
      category: t('palette.category.edit'),
      shortcutId: 'toggle-edit-mode',
      run: toggleEditMode,
      keywords: ['sgf', 'setup stones', 'markers', 'labels'],
    },
    ...EDIT_TOOL_SHORTCUT_DEFINITIONS.map((shortcut) => ({
      id: shortcut.id,
      label: t(EDIT_TOOL_LABEL_KEYS[shortcut.tool]),
      category: t('palette.category.edit'),
      shortcutId: shortcut.id,
      run: () => selectEditTool(shortcut.tool),
      keywords: ['tool', 'edit mode', shortcut.tool.replaceAll('-', ' ')],
    })),
    {
      id: 'edit-note',
      label: t('palette.cmd.editNote'),
      category: t('palette.category.edit'),
      shortcutId: 'edit-note',
      run: openCurrentNoteEditor,
      keywords: ['comment', 'annotation', 'sgf c'],
    },
    ...BOARD_THEME_OPTIONS.map((theme) => ({
      id: `set-board-theme-${theme.value}`,
      label: t('palette.cmd.setBoardTheme', { theme: theme.label }),
      category: t('palette.category.appearance'),
      run: () => {
        updateSettings({ boardTheme: theme.value });
        toast(t('palette.toast.boardTheme', { theme: theme.label }), 'info');
      },
      keywords: ['board', 'theme', 'appearance', 'kaya', theme.value],
    })),
    {
      id: 'settings',
      label: t('palette.cmd.openSettings'),
      category: t('palette.category.help'),
      shortcutId: 'settings-modal',
      run: () => openSimpleModal(() => setIsSettingsOpen(true)),
      keywords: ['preferences', 'configuration'],
    },
    {
      id: 'settings-general',
      label: t('palette.cmd.openGeneralSettings'),
      category: t('palette.category.help'),
      run: () => openSettingsTab('general'),
      keywords: ['preferences', 'configuration', 'board', 'theme', 'sound', 'gamepad'],
    },
    {
      id: 'settings-analysis',
      label: t('palette.cmd.openAnalysisSettings'),
      category: t('palette.category.help'),
      run: () => openSettingsTab('analysis'),
      keywords: ['preferences', 'configuration', 'overlays', 'review', 'visits'],
    },
    {
      id: 'settings-ai',
      label: t('palette.cmd.openAiSettings'),
      category: t('palette.category.help'),
      run: () => openSettingsTab('ai'),
      keywords: ['preferences', 'configuration', 'model', 'backend', 'webgpu', 'upload'],
    },
    {
      id: 'choose-level',
      label: t('palette.cmd.chooseLevel'),
      category: t('palette.category.help'),
      run: () => openSimpleModal(() => setFirstRunChooser('reopened')),
      keywords: ['welcome', 'beginner', 'first run', 'onboarding', 'student level', 'simple', 'pro', 'getting started'],
    },
    {
      id: 'toggle-layout-preset',
      label: settings.layoutPreset === 'simple' ? t('palette.cmd.switchToPro') : t('palette.cmd.switchToSimple'),
      category: t('palette.category.help'),
      run: () => {
        const layoutPreset = settings.layoutPreset === 'simple' ? 'pro' : 'simple';
        updateSettings({ layoutPreset });
        toast(layoutPreset === 'simple'
          ? t('palette.toast.simpleLayout')
          : t('palette.toast.proLayout'), 'info');
      },
      keywords: ['layout', 'simple', 'pro', 'beginner', 'expert', 'declutter', 'panels'],
    },
    {
      id: 'keyboard-help',
      label: t('palette.cmd.keyboardHelp'),
      category: t('palette.category.help'),
      shortcutId: 'keyboard-help',
      run: () => openSimpleModal(() => setIsKeyboardHelpOpen(true)),
      keywords: ['hotkeys', 'keys'],
    },
    {
      id: 'shortcut-settings',
      label: t('palette.cmd.customizeShortcuts'),
      category: t('palette.category.help'),
      run: openShortcutSettings,
      keywords: ['hotkeys', 'keys', 'bindings', 'rebind'],
    },
    {
      id: 'about',
      label: t('palette.cmd.about'),
      category: t('palette.category.help'),
      run: () => openSimpleModal(() => setIsAboutOpen(true)),
      keywords: ['version', 'build'],
    },
    {
      id: 'feedback',
      label: t('feedback.title'),
      category: t('palette.category.help'),
      run: () => openSimpleModal(() => openDialog('feedback')),
      keywords: ['suggest', 'problem', 'contact', 'bug'],
    },
    // The install card leaves on its own after a few seconds; this is where it
    // stays reachable. Not offered once the app is running installed.
    ...(isStandalonePwa() ? [] : [{
      id: 'install-app',
      label: t('palette.cmd.installApp'),
      category: t('palette.category.help'),
      run: () => requestPwaInstall(),
      keywords: ['pwa', 'offline', 'home screen', 'dock', 'add to home screen'],
    } satisfies CommandPaletteCommand]),
  ];
}
