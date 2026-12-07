/**
 * Every command the command palette offers, built from what the layout has
 * at hand. A plain function of its context, so the list can be read (and
 * tested) apart from the 5,000-line layout that supplies it.
 */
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
import { REMEMBER_POSITION_LABEL, REMEMBER_POSITION_NEEDS_ANALYSIS } from '../RememberPositionButton';
import type { AnalysisControlsState, UiMode } from './types';

interface CommandPaletteContext {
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
  analyzeExtra: (mode: 'extra' | 'equalize' | 'sweep' | 'alternative' | 'without-top' | 'stop') => void;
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

export function buildCommandPaletteCommands(ctx: CommandPaletteContext): CommandPaletteCommand[] {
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
      label: 'Open game',
      category: 'File',
      shortcutId: 'open-sgf',
      run: handleLoadClick,
      keywords: ['open', 'load', 'import', 'sgf', 'gib', 'ngf', 'photo', 'model', 'weights'],
    },
    {
      id: 'photo-board',
      label: 'Board from photo',
      category: 'File',
      run: () => openPhotoBoard(),
      keywords: ['scan', 'camera', 'image', 'photo board'],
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
    // The install card leaves on its own after a few seconds; this is where it
    // stays reachable. Not offered once the app is running installed.
    ...(isStandalonePwa() ? [] : [{
      id: 'install-app',
      label: 'Install app',
      category: 'Help & Settings',
      run: () => requestPwaInstall(),
      keywords: ['pwa', 'offline', 'home screen', 'dock', 'add to home screen'],
    } satisfies CommandPaletteCommand]),
  ];
}
