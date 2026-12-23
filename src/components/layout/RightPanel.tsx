import React from 'react';
import {
  FaFastBackward,
  FaFastForward,
  FaArrowUp,
  FaArrowDown,
  FaLevelUpAlt,
  FaSitemap,
  FaChartLine,
  FaListOl,
  FaCommentDots,
  FaStar,
  FaListUl,
  FaInfoCircle,
  FaAlignLeft,
  FaStickyNote,
  FaChevronLeft,
  FaSearch,
} from 'react-icons/fa';
import type { Player, GameNode, CandidateMove } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { currentTranslator, useT } from '../../i18n/useT';
import type { Translator } from '../../i18n/translate';
import { useLiveEvaluation } from '../../store/derivedSelectors';
import { AnalysisPanel, AnalysisStatsActions } from '../AnalysisPanel';
import { ReviewGameEntry } from '../ReviewGameEntry';
import { ReviewGraph } from './ReviewGraph';
import { isReportReadyAnalysis, summarizeAnalysisCoverage } from '../../utils/analysisCoverage';
import { getFastMctsPanelButtonState } from '../../utils/fastReviewButtonState';
import { CandidateMoveList } from '../CandidateMoveList';
import { AnalysisExperienceToggle } from '../AnalysisExperienceToggle';
import { GameInfoPanel } from '../GameInfoPanel';
import { MoveTree } from '../MoveTree';
import { NotesPanel } from '../NotesPanel';
import { MobilePanelRegion } from './MobilePanelRegion';
import { Timer } from '../Timer';
import type { AnalysisControlsState, UiMode, UiState } from './types';
import { MOBILE_TAB_PANEL_IDS, mobileTabId, type MobileTab } from './mobileTabs';
import type { MoveInsight } from '../../utils/moveInsight';
import {
  getPrimaryMoveQualityMarker,
  moveTreeNodeMarkerLabel,
  type MoveQualityMarker,
} from '../../utils/moveTreeNodeMarkers';
import { SectionHeader } from './ui';
import { formatMoveLabel, formatPositionSummary, panelCardBase, panelCardClosed, panelCardOpen } from './ui-utils';
import {
  getBranchInfo,
  getCurrentLineMoveNumber,
  getCurrentLineNodes,
  isGameNodeStep,
  isOnMainLine,
} from '../../utils/branchNavigation';
import { useShortcutLabels } from '../../hooks/useShortcutLabels';
import { parseIntegerDraft } from '../../utils/numberDraft';
import { readLocalStorage, writeLocalStorage } from '../../utils/storage';
import { restoreFocusIfUnclaimed } from '../../utils/focusRestore';
import { getEffectiveEvalThresholds, getEffectiveMistakeThreshold } from '../../utils/studentLevel';
import { getLayoutSurfaces } from '../../utils/layoutPreset';
import { classifyNodeMoveQuality } from '../../utils/moveQuality';
import { MoveQualityIcon } from '../MoveQualityIcon';

const RIGHT_PANEL_SHORTCUT_IDS = [
  'nav-back',
  'ai-move',
  'nav-start',
  'nav-end',
  'branch-prev',
  'branch-next',
  'undo-branch-point',
  'undo-main-branch',
  'make-main-branch',
] as const;

type RightPanelShortcutId = (typeof RIGHT_PANEL_SHORTCUT_IDS)[number];

function getNoMoveNodeLabel(node: GameNode, t: Translator): string {
  if (!node.parent) return t('moveTree.root');
  if (isGameNodeStep(node)) return t('moveTree.setup', { count: getCurrentLineMoveNumber(node) });
  return t('moveTree.node');
}

/** A node as the move and note lists write it: its point, a pass in the shown language, or what it holds. */
function getNodeLabel(node: GameNode, t: Translator): string {
  const move = node.move;
  if (!move) return getNoMoveNodeLabel(node, t);
  if (move.x < 0 || move.y < 0) return t('nav.pass');
  return formatMoveLabel(move.x, move.y, node.gameState.board.length);
}

function getNodeMoveNumberLabel(node: GameNode, t: Translator): string {
  if (!node.parent) return t('moveTree.root');
  if (isGameNodeStep(node)) return String(getCurrentLineMoveNumber(node));
  return '-';
}

/** The panel with its figures read from the store as analysis refines them. */
function LiveAnalysisPanel(props: Omit<React.ComponentProps<typeof AnalysisPanel>, 'winRate' | 'scoreLead' | 'pointsLost'>) {
  const evaluation = useLiveEvaluation();
  return <AnalysisPanel {...props} {...evaluation} />;
}

interface RightPanelProps {
  open: boolean;
  onClose: () => void;
  width?: number;
  showOnDesktop?: boolean;
  isMobile?: boolean;
  activeMobileTab?: MobileTab;
  showAnalysisSection?: boolean;
  mode: UiMode;
  setMode: (m: UiMode) => void;
  modePanels: UiState['panels'][UiMode];
  analysisControls: AnalysisControlsState;
  updatePanels: (
    partial: Partial<UiState['panels'][UiMode]> | ((current: UiState['panels'][UiMode]) => Partial<UiState['panels'][UiMode]>)
  ) => void;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  rootNode: GameNode;
  // Game analysis actions
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  stopGameAnalysis: () => void;
  clearAnalysisCache: () => void;
  analysisCacheSize: number;
  onOpenGameAnalysis: () => void;
  onOpenGameReport: () => void;
  /** Starts or resumes the guided review; on a phone it also returns to the board. */
  onReviewGame?: () => void;
  onChooseModel?: () => void;
  // Player info
  currentPlayer: Player;
  // Navigation
  navigateStart: () => void;
  navigateEnd: () => void;
  switchBranch: (direction: 1 | -1) => void;
  switchToBranchIndex: (index: number) => void;
  undoToBranchPoint: () => void;
  undoToMainBranch: () => void;
  makeCurrentNodeMainBranch: () => void;
  isInsertMode: boolean;
  toast: (msg: string, type: 'info' | 'error' | 'success') => void;
  // Analysis
  /** `${x},${y}` of the candidate whose variation is on the board, or null. */
  hoveredCandidateKey: string | null;
  onHoverCandidate: (move: CandidateMove | null) => void;
  // Engine status
  engineDot: string;
  engineMeta: string;
  engineMetaTitle: string | undefined;
  engineStatus: 'idle' | 'loading' | 'ready' | 'error';
  engineError: string | null;
  engineBackend: string | null;
  engineModelLabel: string | null;
  requestedBackend: string;
  modelUrl: string;
  statusText: string;
  lockAiDetails: boolean;
  // Notes
  currentNode: GameNode;
  currentMoveInsight?: MoveInsight | null;
  shapeCoachEnabled?: boolean;
  onToggleShapeCoach?: () => void;
  noteFocusRequest?: number;
  onFindNotes?: (returnFocus?: HTMLElement | null) => void;
}

export const RightPanel: React.FC<RightPanelProps> = ({
  open,
  onClose,
  width,
  showOnDesktop = true,
  isMobile = false,
  activeMobileTab,
  showAnalysisSection = true,
  mode,
  setMode,
  modePanels,
  analysisControls,
  updatePanels,
  updateControls,
  rootNode,
  isGameAnalysisRunning,
  gameAnalysisType,
  gameAnalysisDone,
  gameAnalysisTotal,
  startQuickGameAnalysis,
  startFastGameAnalysis,
  stopGameAnalysis,
  clearAnalysisCache,
  analysisCacheSize,
  onOpenGameAnalysis,
  onOpenGameReport,
  onReviewGame,
  onChooseModel,
  currentPlayer,
  navigateStart,
  navigateEnd,
  switchBranch,
  switchToBranchIndex,
  undoToBranchPoint,
  undoToMainBranch,
  makeCurrentNodeMainBranch,
  isInsertMode,
  toast,
  hoveredCandidateKey,
  onHoverCandidate,
  engineDot,
  engineMeta,
  engineMetaTitle,
  engineStatus,
  engineError,
  engineBackend,
  engineModelLabel,
  requestedBackend,
  modelUrl,
  statusText,
  lockAiDetails,
  currentNode,
  currentMoveInsight = null,
  shapeCoachEnabled = true,
  onToggleShapeCoach,
  noteFocusRequest = 0,
  onFindNotes,
}) => {
  const t = useT();
  const showTree = !isMobile || activeMobileTab === 'tree';
  const showAnalysis = !isMobile || activeMobileTab === 'info';
  const showNotes = !isMobile || activeMobileTab === 'info';
  const showGameInfo = !isMobile || activeMobileTab === 'info';

  const modeTabClass = (active: boolean) => ['panel-tab', active ? 'active' : ''].join(' ');
  const treeViewTabClass = (active: boolean) => ['panel-icon-button', active ? 'active' : ''].join(' ');
  const noteToggleClass = (active: boolean) => ['panel-icon-button', active ? 'active' : ''].join(' ');

  const guardInsertMode = (action: () => void) => {
    if (isInsertMode) {
      toast(currentTranslator()('toast.finishInserting'), 'error');
      return;
    }
    action();
  };

  const activeBranchChildIds = useGameStore((state) => state.activeBranchChildIds);
  // Analysis is written onto nodes in place, which the move list's markers read;
  // the version says when to look again.
  const treeVersion = useGameStore((state) => state.treeVersion);
  // The same threshold the graphical tree marks its nodes with, so the two
  // views never disagree about what counted as a mistake.
  const mistakeThreshold = useGameStore((state) => getEffectiveMistakeThreshold(state.settings));
  // And the ladder the board's dots use, for the band icon beside each move.
  const evalThresholds = useGameStore((state) => getEffectiveEvalThresholds(state.settings));
  // In the Simple layout the candidate table and the comment pane start
  // collapsed, and opening one lasts until the page is reloaded. The open state
  // that is remembered between visits is Pro's, and Simple leaves it alone, so
  // switching back to Pro finds the panels as they were left.
  const surfaces = useGameStore((state) => getLayoutSurfaces(state.settings.layoutPreset));
  const [simpleDetailOpen, setSimpleDetailOpen] = React.useState({ candidates: false, notes: false });
  const candidatesOpen = surfaces.reviewDetailSections ? modePanels.candidatesOpen : simpleDetailOpen.candidates;
  const notesOpen = surfaces.reviewDetailSections ? modePanels.notesOpen : simpleDetailOpen.notes;
  const toggleReviewDetail = (key: 'candidates' | 'notes') => {
    if (!surfaces.reviewDetailSections) {
      setSimpleDetailOpen((current) => ({ ...current, [key]: !current[key] }));
      return;
    }
    if (key === 'candidates') updatePanels((current) => ({ candidatesOpen: !current.candidatesOpen }));
    else updatePanels((current) => ({ notesOpen: !current.notesOpen }));
  };
  const treeListNodes = React.useMemo(() => {
    void treeVersion;
    return getCurrentLineNodes(currentNode, activeBranchChildIds);
  }, [activeBranchChildIds, currentNode, treeVersion]);
  const currentMoveNumber = React.useMemo(() => {
    void treeVersion;
    return getCurrentLineMoveNumber(currentNode);
  }, [currentNode, treeVersion]);

  const branchInfo = React.useMemo(() => {
    void treeVersion;
    return getBranchInfo(currentNode);
  }, [currentNode, treeVersion]);
  const branchToolbarActionClass = branchInfo.hasBranches ? 'panel-icon-button' : 'hidden';
  // The whole path decides, not the nearest fork: a line can be first there
  // and still have left the main line at an earlier one.
  const isMainLine = isOnMainLine(currentNode);
  const promoteBranchActionClass = isMainLine ? 'hidden' : 'panel-icon-button';
  const [isBranchIndexEditing, setIsBranchIndexEditing] = React.useState(false);
  const [branchIndexDraft, setBranchIndexDraft] = React.useState('');
  const skipBranchIndexBlurCommit = React.useRef(false);
  // Enter or Escape blurs the field, which then unmounts; without a hand-back
  // focus fell to <body>, as it did in the bottom bar before.
  const branchIndexChipRef = React.useRef<HTMLButtonElement>(null);
  const shortcutLabels = useShortcutLabels(RIGHT_PANEL_SHORTCUT_IDS);
  const withShortcut = (label: string, id: RightPanelShortcutId) =>
    t('shortcut.title', { label, shortcut: shortcutLabels[id] });

  React.useEffect(() => {
    if (!isBranchIndexEditing) {
      setBranchIndexDraft(branchInfo.currentIndex > 0 ? String(branchInfo.currentIndex) : '');
    }
  }, [branchInfo.currentIndex, isBranchIndexEditing]);

  React.useEffect(() => {
    if (!branchInfo.hasBranches && isBranchIndexEditing) setIsBranchIndexEditing(false);
  }, [branchInfo.hasBranches, isBranchIndexEditing]);

  const commitBranchIndexEdit = () => {
    const parsed = parseIntegerDraft(branchIndexDraft);
    if (parsed != null && parsed >= 1) {
      guardInsertMode(() => switchToBranchIndex(parsed));
    } else {
      setBranchIndexDraft(branchInfo.currentIndex > 0 ? String(branchInfo.currentIndex) : '');
    }
    setIsBranchIndexEditing(false);
  };

  const cancelBranchIndexEdit = () => {
    skipBranchIndexBlurCommit.current = true;
    setBranchIndexDraft(branchInfo.currentIndex > 0 ? String(branchInfo.currentIndex) : '');
    setIsBranchIndexEditing(false);
  };

  const handleBranchIndexKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === 'Escape') {
      if (event.key === 'Escape') cancelBranchIndexEdit();
      event.currentTarget.blur();
      window.setTimeout(() => restoreFocusIfUnclaimed(branchIndexChipRef.current), 0);
    }
  };

  const handleBranchIndexBlur = () => {
    if (skipBranchIndexBlurCommit.current) {
      skipBranchIndexBlurCommit.current = false;
      return;
    }
    commitBranchIndexEdit();
  };

  const notesNodes = React.useMemo(() => {
    void treeVersion;
    const out: Array<{ node: GameNode; label: string; snippet: string }> = [];
    const stack: GameNode[] = [rootNode];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.note && node.note.trim()) {
        const label = getNodeLabel(node, t);
        const snippet = node.note.trim().split('\n')[0]!.slice(0, 60);
        out.push({ node, label, snippet });
      }
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
    return out;
  }, [rootNode, t, treeVersion]);

  const currentPositionSummary = formatPositionSummary({
    move: currentNode.move,
    currentPlayer,
    moveNumber: currentMoveNumber,
    boardSize: currentNode.gameState.board.length,
    // The root is left to the summary's own word for it, which its title reads.
    positionLabel: currentNode.parent ? getNoMoveNodeLabel(currentNode, t) : undefined,
    locale: t.locale,
  });

  const renderSection = (args: {
    show: boolean;
    title: string;
    icon?: React.ReactNode;
    open: boolean;
    onToggle: () => void;
    actions?: React.ReactNode;
    hideHeader?: boolean;
    wrapperClassName?: string;
    contentClassName?: string;
    contentStyle?: React.CSSProperties;
    children: React.ReactNode;
  }) => {
    if (!args.show) return null;
    const wrapperTone = args.open ? panelCardOpen : panelCardClosed;
    return (
      <div
        className={[
          panelCardBase,
          wrapperTone,
          args.wrapperClassName ?? '',
        ].join(' ')}
      >
        {!args.hideHeader && (
          <SectionHeader
            title={args.title}
            icon={args.icon}
            open={args.open}
            onToggle={args.onToggle}
            actions={args.actions}
          />
        )}
        {args.open ? (
          <div className={args.contentClassName ?? 'panel-section-content'} style={args.contentStyle}>
            {args.children}
          </div>
        ) : null}
      </div>
    );
  };

  const storedTreeView = readLocalStorage('web-katrain:tree_view:v1');
  const [treeView, setTreeView] = React.useState<'tree' | 'list'>(() => {
    if (storedTreeView === 'list' || storedTreeView === 'tree') return storedTreeView;
    return isMobile ? 'list' : 'tree';
  });
  const [notesListOpen, setNotesListOpen] = React.useState(() => {
    return readLocalStorage('web-katrain:notes_list_open:v1') === 'true';
  });
  const currentTreeListItemRef = React.useRef<HTMLButtonElement>(null);

  // Keyed on the line's length, not treeVersion: analysis bumps that twice a
  // second, so the list re-centred on the current move while the player was
  // scrolling it, and forced a layout each time.
  const treeListLength = treeListNodes.length;
  React.useEffect(() => {
    if (!isMobile || activeMobileTab !== 'tree' || treeView !== 'list') return;
    const frame = window.requestAnimationFrame(() => {
      currentTreeListItemRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeMobileTab, currentNode.id, isMobile, treeListLength, treeView]);

  React.useEffect(() => {
    writeLocalStorage('web-katrain:tree_view:v1', treeView);
  }, [treeView]);

  React.useEffect(() => {
    writeLocalStorage('web-katrain:notes_list_open:v1', String(notesListOpen));
  }, [notesListOpen]);

  const treeViewControls = (
    <div className="mobile-tree-view-controls flex items-center gap-2" role="group" aria-label={t('phonePanel.treeViewGroup')}>
      <button
        type="button"
        className={treeViewTabClass(treeView === 'tree')}
        onClick={() => setTreeView('tree')}
        title={t('phonePanel.treeView.tree')}
        aria-label={t('phonePanel.treeView.tree')}
        aria-pressed={treeView === 'tree'}
      >
        <FaSitemap size={12} />
      </button>
      <button
        type="button"
        className={treeViewTabClass(treeView === 'list')}
        onClick={() => setTreeView('list')}
        title={t('phonePanel.treeView.list')}
        aria-label={t('phonePanel.treeView.list')}
        aria-pressed={treeView === 'list'}
      >
        <FaListUl size={12} />
      </button>
    </div>
  );
  const gameInfoSection = renderSection({
    show: showGameInfo,
    title: t('phonePanel.gameInfo'),
    icon: <FaInfoCircle size={12} />,
    open: modePanels.infoOpen,
    onToggle: () => updatePanels((current) => ({ infoOpen: !current.infoOpen })),
    children: <GameInfoPanel />,
  });
  /* Two 44px buttons had a 57px band of their own under a header that runs out
     of content at phone width (the title is hidden below 381px). They ride in
     that empty header space instead, and the band only appears when branch
     controls — which have no other home — are actually there. */
  const treeNavButtons = (
    <>
      <button
        type="button"
        className="panel-icon-button"
        title={withShortcut(t('nav.toStart'), 'nav-start')}
        aria-label={withShortcut(t('nav.toStart'), 'nav-start')}
        onClick={() => guardInsertMode(navigateStart)}
        disabled={isInsertMode || !currentNode.parent}
      >
        <FaFastBackward size={12} />
      </button>
      <button
        type="button"
        className="panel-icon-button"
        title={withShortcut(t('nav.toEnd'), 'nav-end')}
        aria-label={withShortcut(t('nav.toEnd'), 'nav-end')}
        onClick={() => guardInsertMode(navigateEnd)}
        disabled={isInsertMode || currentNode.children.length === 0}
      >
        <FaFastForward size={12} />
      </button>
    </>
  );
  /**
   * The list is the default view on a phone, and it used to say nothing about
   * how a move played -- finding your blunders meant scrubbing the graph or
   * opening the report. One dot, coloured exactly as the tree marks the same
   * node, and named for assistive tech since colour is the only other signal.
   */
  const renderQualityDot = (marker: MoveQualityMarker | null) =>
    marker ? (
      <span
        className={['move-list-quality-dot', marker].join(' ')}
        title={moveTreeNodeMarkerLabel(marker, t.locale)}
      >
        <span className="sr-only">{moveTreeNodeMarkerLabel(marker, t.locale)}</span>
      </span>
    ) : null;

  /**
   * The move's band as an icon, beside the dot rather than instead of it: the
   * dot marks only what the tree marks, the icon grades every analysed move,
   * and its shape reads where the dot's colour alone does not. Named for
   * assistive tech unless the dot beside it already says the same word.
   */
  const renderQualityIcon = (node: GameNode, marker: MoveQualityMarker | null) => {
    const band = classifyNodeMoveQuality(node, evalThresholds);
    if (!band) return null;
    const label = t(`moveQuality.label.${band}`);
    return (
      <MoveQualityIcon
        band={band}
        size={12}
        className="move-list-quality-icon"
        label={marker && moveTreeNodeMarkerLabel(marker, t.locale) === label ? undefined : label}
      />
    );
  };

  // The review tools under Review game's More. Fast review's state comes from
  // the same rules the dashboard and the command bar use.
  const fastReviewButton = getFastMctsPanelButtonState({
    isGameAnalysisRunning,
    gameAnalysisType,
    gameAnalysisDone,
    gameAnalysisTotal,
    analysisCoverage: summarizeAnalysisCoverage(treeListNodes, { isAnalyzed: (node) => isReportReadyAnalysis(node.analysis) }),
    locale: t.locale,
  });
  const quickGraphRunning = isGameAnalysisRunning && gameAnalysisType === 'quick';
  // Simple keeps the drill and leaves Review game the one way into analysis.
  const reviewMoreActions = (
    <div className="flex flex-col gap-1.5" data-review-more-actions="true">
      <div className="flex flex-wrap items-center gap-1.5">
        {surfaces.analysisShortcuts && (
          <>
            <button
              type="button"
              className={['panel-action-button', fastReviewButton.state === 'running' ? 'danger active' : ''].join(' ')}
              onClick={() => (fastReviewButton.state === 'running' ? stopGameAnalysis() : startFastGameAnalysis())}
              disabled={fastReviewButton.disabled}
              title={fastReviewButton.title}
              aria-label={fastReviewButton.ariaLabel}
            >
              {fastReviewButton.label}
            </button>
            <button
              type="button"
              className={['panel-action-button', quickGraphRunning ? 'danger active' : ''].join(' ')}
              onClick={() => (quickGraphRunning ? stopGameAnalysis() : startQuickGameAnalysis())}
              title={quickGraphRunning ? t('phonePanel.quickGraph.stop') : t('phonePanel.quickGraph.title')}
              aria-label={quickGraphRunning ? t('phonePanel.quickGraph.stop') : t('dashboard.quickGraphLabel')}
            >
              {quickGraphRunning
                ? t('phonePanel.quickGraph.stopProgress', { done: gameAnalysisDone, total: gameAnalysisTotal })
                : t('tools.quickGraph')}
            </button>
          </>
        )}
        <button
          type="button"
          className="panel-action-button"
          onClick={() => {
            useGameStore.getState().startMistakeDrill('both');
            // The drill asks on the board.
            if (isMobile && useGameStore.getState().mistakeDrill) onClose();
          }}
          title={t('phonePanel.drillTitle')}
        >
          {t('palette.cmd.drillMistakes')}
        </button>
      </div>
      {surfaces.analysisShortcuts && (
        <AnalysisStatsActions onOpenGameAnalysis={onOpenGameAnalysis} onOpenGameReport={onOpenGameReport} />
      )}
    </div>
  );

  const treeToolbarSeparatorClass = [
    'h-5 w-px bg-[var(--ui-border)] mx-1',
    isMobile ? 'hidden' : '',
  ].join(' ');

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 bg-black/60 z-30 desktop-shell:hidden"
          onClick={onClose}
        />
      )}
      <MobilePanelRegion isMobile={isMobile} visible={open} label={activeMobileTab === 'tree' ? t('sidebar.tree') : t('phonePanel.region.review')}>
      <div
        data-layout-panel="side"
        // Tree and Review are two tabs over one container, so the panel names
        // whichever of them is active rather than claiming a fixed owner.
        {...(isMobile
          ? {
            role: 'tabpanel',
            id: MOBILE_TAB_PANEL_IDS.tree,
            'aria-labelledby': mobileTabId(activeMobileTab === 'info' ? 'info' : 'tree'),
          }
          : {})}
        className={[
          'ui-panel border-l flex flex-col overflow-hidden relative',
          'fixed inset-y-0 right-0 z-40 w-full max-w-none sm:max-w-md',
          open ? 'flex' : 'hidden',
          'desktop-shell:static desktop-shell:max-w-none desktop-shell:z-auto',
          showOnDesktop ? 'desktop-shell:flex' : 'desktop-shell:hidden',
          isMobile ? 'flex-1 min-h-0 mobile-safe-bottom mobile-safe-inset' : '',
        ].join(' ')}
        style={width ? { width } : undefined}
      >
        {/* Play / Analyze tabs */}
        <div
          className="mobile-panel-header ui-bar ui-bar-height ui-bar-pad border-b border-[var(--ui-border)] flex items-center gap-2"
          data-mobile-panel-tab={isMobile ? activeMobileTab : undefined}
        >
          {isMobile && (
            <button
              type="button"
              className="mobile-panel-back desktop-shell:hidden h-11 min-h-11 min-w-11 px-3 flex items-center gap-2 rounded-md hover:bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition-colors"
              onClick={onClose}
              title={t('library.backToBoard')}
            >
              <FaChevronLeft size={12} />
              <span className="mobile-panel-back-label text-sm font-medium">{t('mobileTab.board')}</span>
            </button>
          )}
          {isMobile ? (
            <div className="mobile-panel-title flex-1 text-sm font-semibold text-[var(--ui-text)]">
              {activeMobileTab === 'tree' ? t('phonePanel.gameTree') : t('mobileTab.info')}
            </div>
          ) : (
            <div className="panel-tab-strip flex-1">
              <button type="button"
                className={modeTabClass(mode === 'play')}
                onClick={() => setMode('play')}
              >
                {t('sidebar.play')}
              </button>
              <button type="button"
                className={modeTabClass(mode === 'analyze')}
                onClick={() => setMode('analyze')}
              >
                {t('sidebar.review')}
              </button>
            </div>
          )}
          {isMobile && activeMobileTab === 'tree' ? (
            <div className="mobile-tree-header-controls flex items-center gap-3">
              {treeListNodes.length > 1 ? (
                <div className="flex items-center gap-1">{treeNavButtons}</div>
              ) : null}
              {treeViewControls}
            </div>
          ) : null}
          {/* Undo / Resign / AI move live in the board control bar on this
              layout; the clock has no other home, so it rides in the header. */}
          {mode === 'play' && (
            <div className="mobile-panel-timer ml-auto shrink-0">
              <Timer variant="status" />
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-3">
          <div className={['flex flex-col min-h-0', isMobile && activeMobileTab === 'tree' ? 'h-full' : ''].join(' ')}>
            {/* Desktop keeps the familiar document order. Mobile Review is an
                action workspace, so its lower-frequency metadata follows the
                analysis and notes in both visual and accessibility order. */}
            {!isMobile ? gameInfoSection : null}

            {/* Game Tree */}
            {renderSection({
              show: showTree,
              title: t('phonePanel.gameTree'),
              icon: <FaSitemap size={12} />,
              open: isMobile || modePanels.treeOpen,
              onToggle: () => updatePanels((current) => ({ treeOpen: !current.treeOpen })),
              hideHeader: isMobile,
              wrapperClassName: ['flex flex-col min-h-0', isMobile ? 'flex-1' : ''].join(' '),
              actions: isMobile ? undefined : treeViewControls,
              contentClassName: ['panel-section-content flex flex-col min-h-0 p-0', isMobile ? 'flex-1' : ''].join(' '),
              children: (
                <>
                  {(isMobile ? branchInfo.hasBranches : treeListNodes.length > 1) && (
                  <div className="panel-toolbar">
                    {!isMobile && treeNavButtons}
                    <div className={branchInfo.hasBranches ? treeToolbarSeparatorClass : 'hidden'} />
                    <button
                      type="button"
                      className={branchToolbarActionClass}
                      title={withShortcut(t('tree.previousBranch'), 'branch-prev')}
                      onClick={() => guardInsertMode(() => switchBranch(-1))}
                      disabled={isInsertMode || !branchInfo.hasBranches}
                    >
                      <FaArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className={branchToolbarActionClass}
                      title={withShortcut(t('tree.nextBranch'), 'branch-next')}
                      onClick={() => guardInsertMode(() => switchBranch(1))}
                      disabled={isInsertMode || !branchInfo.hasBranches}
                    >
                      <FaArrowDown size={12} />
                    </button>
                    {branchInfo.hasBranches && (
                      isBranchIndexEditing ? (
                        <div
                          className="flex min-w-[4.75rem] items-center rounded border border-[var(--ui-accent)] bg-[var(--ui-surface)] px-2 py-1 text-[0.625rem] leading-none text-[var(--ui-text-muted)]"
                        >
                          <input
                            type="number"
                            value={branchIndexDraft}
                            onChange={(event) => setBranchIndexDraft(event.target.value)}
                            onKeyDown={handleBranchIndexKeyDown}
                            onBlur={handleBranchIndexBlur}
                            onFocus={(event) => event.currentTarget.select()}
                            aria-label={t('bottomBar.branchNumber')}
                            inputMode="numeric"
                            min={1}
                            max={branchInfo.totalBranches}
                            className="w-5 bg-transparent p-0 text-right font-mono text-[var(--ui-text)] outline-none"
                            autoFocus
                          />
                          <span className="font-mono">/{branchInfo.totalBranches}</span>
                          {!branchInfo.isAtFork && (
                            <>
                              {' '}
                              <span className="font-mono text-[var(--ui-accent)]">+{branchInfo.depthFromBranchRoot}</span>
                            </>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          ref={branchIndexChipRef}
                          className="min-w-[4.75rem] rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1 text-left text-[0.625rem] leading-none text-[var(--ui-text-muted)] not-disabled:hover:border-[var(--ui-border-strong)] not-disabled:hover:text-[var(--ui-text)] disabled:cursor-not-allowed disabled:opacity-50"
                          title={
                            branchInfo.isAtFork
                              ? t('phonePanel.branch.set')
                              : t.plural('phonePanel.branch.setDepth', branchInfo.depthFromBranchRoot, {
                                count: branchInfo.depthFromBranchRoot,
                              })
                          }
                          onClick={() => {
                            if (isInsertMode) {
                              toast(currentTranslator()('toast.finishInserting'), 'error');
                              return;
                            }
                            setBranchIndexDraft(String(branchInfo.currentIndex));
                            setIsBranchIndexEditing(true);
                          }}
                          disabled={isInsertMode}
                        >
                          <span className="uppercase tracking-wide">{t('tree.branch')}</span>{' '}
                          <span className="font-mono text-[var(--ui-text)]">
                            {branchInfo.currentIndex}/{branchInfo.totalBranches}
                          </span>
                          {!branchInfo.isAtFork && (
                            <>
                              {' '}
                              <span className="font-mono text-[var(--ui-accent)]">+{branchInfo.depthFromBranchRoot}</span>
                            </>
                          )}
                        </button>
                      )
                    )}
                    <div className={branchInfo.hasBranches ? treeToolbarSeparatorClass : 'hidden'} />
                    <button
                      type="button"
                      className={branchToolbarActionClass}
                      title={withShortcut(t('tree.backToBranchPoint'), 'undo-branch-point')}
                      onClick={() => guardInsertMode(undoToBranchPoint)}
                      disabled={isInsertMode || !branchInfo.hasBranches}
                    >
                      <FaLevelUpAlt size={12} />
                    </button>
                    <button
                      type="button"
                      className={branchToolbarActionClass}
                      title={withShortcut(t('phonePanel.backToMainBranch'), 'undo-main-branch')}
                      onClick={() => guardInsertMode(undoToMainBranch)}
                      disabled={isInsertMode || !branchInfo.hasBranches}
                    >
                      <FaSitemap size={12} />
                    </button>
                    <div className={isMobile ? 'hidden' : 'flex-1'} />
                    <button
                      type="button"
                      className={promoteBranchActionClass}
                      title={withShortcut(t('tree.makeMain'), 'make-main-branch')}
                      onClick={() => guardInsertMode(makeCurrentNodeMainBranch)}
                      disabled={isInsertMode || isMainLine}
                    >
                      <FaStar size={12} />
                    </button>
                  </div>
                  )}
                  <div
                    className={[
                      'panel-scroll-region',
                      isMobile ? 'flex-1 max-h-[calc(100dvh-180px)]' : 'panel-compact-tree',
                    ].join(' ')}
                  >
                    {treeView === 'tree' ? (
                      <MoveTree onSelectNode={() => {
                        if (isMobile) onClose();
                      }} />
                    ) : (
                      <div
                        className={[
                          'relative min-h-full',
                          isMobile ? 'move-tree-list-split' : 'divide-y divide-[var(--ui-border)]',
                        ].join(' ')}
                      >
                        {treeListNodes.map((node) => {
                          const move = node.move;
                          const isCurrent = node.id === currentNode.id;
                          const label = getNodeLabel(node, t);
                          const player = move ? t(move.player === 'black' ? 'bottomBar.b' : 'bottomBar.w') : '—';
                          const moveNumberLabel = getNodeMoveNumberLabel(node, t);
                          const hasNote = !!node.note?.trim();
                          const qualityMarker = getPrimaryMoveQualityMarker(node, mistakeThreshold);
                          const playerChipClass = !move
                            ? 'border border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)]'
                            : move.player === 'black'
                              ? 'border border-[var(--ui-text)] bg-[var(--ui-text)] text-[var(--ui-panel)]'
                              : 'border border-[var(--ui-border-strong)] bg-[var(--ui-panel)] text-[var(--ui-text)]';
                          return (
                            <button
                              key={node.id}
                              ref={isCurrent ? currentTreeListItemRef : undefined}
                              type="button"
                              // The highlight is colour only, so without this the
                              // current move is invisible to assistive tech in a list
                              // of identical-sounding buttons. MoveTree marks its own
                              // current node the same way.
                              aria-current={isCurrent ? 'true' : undefined}
                              className={[
                                'w-full flex items-center gap-2 text-left text-xs',
                                isMobile ? 'min-h-11 px-3 py-2' : 'px-2 py-1',
                                // Nodes that carry no move (the root, setup-only nodes) break the
                                // black-left/white-right rhythm of the split list, so let them span it.
                                isMobile && !move ? 'move-tree-list-split-full' : '',
                                isMobile && move ? `move-tree-list-split-${move.player}` : '',
                                isCurrent ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]' : 'hover:bg-[var(--ui-surface-2)] text-[var(--ui-text)]',
                              ].join(' ')}
                              onClick={() =>
                                guardInsertMode(() => {
                                  useGameStore.getState().jumpToNode(node);
                                  if (isMobile) onClose();
                                })
                              }
                              disabled={isInsertMode}
                              title={isInsertMode ? t('toast.finishInserting') : t('phonePanel.jumpToMove')}
                            >
                              {move ? (
                                <>
                                  <span className="w-10 text-[0.625rem] font-mono text-[var(--ui-text-faint)]">
                                    {moveNumberLabel}
                                  </span>
                                  <span
                                    className={[
                                      'text-[0.625rem] font-mono px-1.5 py-0.5 rounded',
                                      playerChipClass,
                                    ].join(' ')}
                                  >
                                    {player}
                                  </span>
                                  <span className="text-xs font-medium">{label}</span>
                                  {renderQualityIcon(node, qualityMarker)}
                                  {renderQualityDot(qualityMarker)}
                                </>
                              ) : (
                                <span className="text-xs font-medium">
                                  {!node.parent ? t('phonePanel.initialPosition') : label}
                                </span>
                              )}
                              {hasNote && (
                                <span className="ml-auto shrink-0 whitespace-nowrap text-[0.5625rem] uppercase tracking-wide text-[var(--ui-warning)]">{t('phonePanel.noteChip')}</span>
                              )}
                            </button>
                          );
                        })}
                        {treeListNodes.length === 1 && (
                          <div className="move-tree-empty-state move-tree-list-split-full" data-move-tree-empty-state="true">
                            <div className="move-tree-empty-state-content">
                              <FaSitemap size={22} aria-hidden="true" />
                              <div className="move-tree-empty-state-title">{t('moveTree.emptyTitle')}</div>
                              <p>{t('moveTree.emptyBody')}</p>
                              {isMobile && (
                                <button
                                  type="button"
                                  className="move-tree-empty-state-action"
                                  onClick={onClose}
                                >
                                  {t('moveTree.playFirst')}
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              ),
            })}

            {/* Review game: the one prominent action here (and the first thing on
                the phone's Review tab), outside the collapsible Analysis section
                so collapsing that never hides it. The passes and the report it
                stands in front of are under its More. */}
            {showAnalysis && showAnalysisSection && onReviewGame && (
              <ReviewGameEntry variant="panel" onReview={onReviewGame} more={reviewMoreActions} />
            )}
            {showAnalysis && showAnalysisSection && <ReviewGraph />}

            {/* Analysis */}
            {renderSection({
              show: showAnalysis && showAnalysisSection,
              title: t('sidebar.analysis'),
              icon: <FaChartLine size={12} />,
              open: modePanels.analysisOpen,
              onToggle: () => updatePanels((current) => ({ analysisOpen: !current.analysisOpen })),
              actions: <AnalysisExperienceToggle />,
              wrapperClassName: 'flex flex-col min-h-0',
              contentClassName: 'panel-section-content p-0',
              children: (
                <LiveAnalysisPanel
                  analysisControls={analysisControls}
                  updateControls={updateControls}
                  statusText={statusText}
                  engineDot={engineDot}
                  engineMeta={engineMeta}
                  engineMetaTitle={engineMetaTitle}
                  engineStatus={engineStatus}
                  engineError={engineError}
                  engineBackend={engineBackend}
                  engineModelLabel={engineModelLabel}
                  requestedBackend={requestedBackend}
                  modelUrl={modelUrl}
                  isGameAnalysisRunning={isGameAnalysisRunning}
                  gameAnalysisType={gameAnalysisType}
                  gameAnalysisDone={gameAnalysisDone}
                  gameAnalysisTotal={gameAnalysisTotal}
                  startQuickGameAnalysis={startQuickGameAnalysis}
                  startFastGameAnalysis={startFastGameAnalysis}
                  stopGameAnalysis={stopGameAnalysis}
                  clearAnalysisCache={clearAnalysisCache}
                  analysisCacheSize={analysisCacheSize}
                  onOpenGameAnalysis={onOpenGameAnalysis}
                  onOpenGameReport={onOpenGameReport}
                  onChooseModel={onChooseModel}
                  currentMoveNumber={currentMoveNumber}
                  compact={isMobile}
                />
              ),
            })}

            {/* Candidates */}
            {renderSection({
              show: showAnalysis && showAnalysisSection,
              title: t('sidebar.candidates'),
              icon: <FaListOl size={12} />,
              open: candidatesOpen,
              onToggle: () => toggleReviewDetail('candidates'),
              wrapperClassName: 'flex flex-col min-h-0',
              contentClassName: 'panel-section-content p-0',
              children: <CandidateMoveList hoveredKey={hoveredCandidateKey} onHover={onHoverCandidate} />,
            })}

            {/* Comment / Notes */}
            {renderSection({
              show: showNotes,
              title: t('sidebar.comment'),
              actions: onFindNotes && (
                <button type="button" className="panel-icon-button" aria-label={t('notes.findTitle')} title={t('notes.findTitle')} onClick={(event) => onFindNotes(event.currentTarget)}>
                  <FaSearch size={12} aria-hidden="true" />
                </button>
              ),
              icon: <FaCommentDots size={12} />,
              open: notesOpen,
              onToggle: () => toggleReviewDetail('notes'),
              wrapperClassName: 'flex flex-col min-h-0',
              contentClassName: 'panel-section-content p-0',
              children: (
                <div className="flex flex-col min-h-0">
                  <div className="panel-toolbar text-[0.6875rem] ui-text-faint">
                    <div className="truncate text-xs text-[var(--ui-text)]" title={currentPositionSummary.title} data-panel-position-summary="true">
                      <span className="font-mono">{currentPositionSummary.playerLabel}</span> ·{' '}
                      <span className="font-mono">{currentPositionSummary.moveNumberLabel}</span> ·{' '}
                      <span className="font-mono">{currentPositionSummary.pointLabel}</span>
                    </div>
                    {shapeCoachEnabled && currentMoveInsight && (
                      <div
                        className="hidden sm:flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2 py-1 text-[0.625rem] text-[var(--ui-accent)]"
                        data-panel-move-insight={currentMoveInsight.tone}
                      >
                        <span className="text-[var(--ui-text-faint)]">{t('phonePanel.shape')}</span>
                        {/* The shape coach's own words are English in every locale. */}
                        <span className="truncate font-semibold" lang="en" title={currentMoveInsight.detail}>
                          {currentMoveInsight.label}
                        </span>
                      </div>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      {onToggleShapeCoach && (
                        <button
                          type="button"
                          className={noteToggleClass(shapeCoachEnabled)}
                          onClick={onToggleShapeCoach}
                          title={shapeCoachEnabled ? t('phonePanel.shapeCoach.hide') : t('phonePanel.shapeCoach.show')}
                          aria-pressed={shapeCoachEnabled}
                          aria-label={shapeCoachEnabled ? t('phonePanel.shapeCoach.hide') : t('phonePanel.shapeCoach.show')}
                          data-panel-shape-coach-toggle="true"
                        >
                          <FaStar size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={noteToggleClass(notesListOpen)}
                        onClick={() => setNotesListOpen((prev) => !prev)}
                        title={t('phonePanel.notesList')}
                        aria-pressed={notesListOpen}
                      >
                        <FaListUl size={12} />
                      </button>
                      <button
                        type="button"
                        className={noteToggleClass(modePanels.notes.info)}
                        onClick={() => updatePanels((current) => ({ notes: { ...current.notes, info: !current.notes.info } }))}
                        title={t('phonePanel.info')}
                        aria-pressed={modePanels.notes.info}
                      >
                        <FaInfoCircle size={12} />
                      </button>
                      <button
                        type="button"
                        className={noteToggleClass(modePanels.notes.infoDetails)}
                        onClick={() =>
                          updatePanels((current) => ({ notes: { ...current.notes, infoDetails: !current.notes.infoDetails } }))
                        }
                        title={t('phonePanel.details')}
                        aria-pressed={modePanels.notes.infoDetails}
                      >
                        <FaAlignLeft size={12} />
                      </button>
                      <button
                        type="button"
                        className={noteToggleClass(modePanels.notes.notes)}
                        onClick={() => updatePanels((current) => ({ notes: { ...current.notes, notes: !current.notes.notes } }))}
                        title={t('phonePanel.notes')}
                        aria-pressed={modePanels.notes.notes}
                      >
                        <FaStickyNote size={12} />
                      </button>
                    </div>
                  </div>
                  {(statusText || engineError) && (
                    <div className="px-3 py-2 border-b border-[var(--ui-border)] text-[0.6875rem] ui-text-faint">
                      {engineError ? <span className="text-[var(--ui-danger)]">{statusText}</span> : statusText}
                    </div>
                  )}
                  {notesListOpen && (
                    <div className="border-b border-[var(--ui-border)] max-h-40 overflow-y-auto">
                      {notesNodes.length === 0 ? (
                        <div className="px-3 py-2 text-xs ui-text-faint">{t('phonePanel.noNotes')}</div>
                      ) : (
                        notesNodes.map(({ node, label, snippet }) => {
                          const isCurrent = node.id === currentNode.id;
                          return (
                            <button
                              key={node.id}
                              type="button"
                              aria-current={isCurrent ? 'true' : undefined}
                              className={[
                                'w-full px-2 py-1 text-left text-xs',
                                isCurrent ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]' : 'hover:bg-[var(--ui-surface-2)] text-[var(--ui-text)]',
                              ].join(' ')}
                              onClick={() =>
                                guardInsertMode(() => {
                                  useGameStore.getState().jumpToNode(node);
                                  if (isMobile) onClose();
                                })
                              }
                              disabled={isInsertMode}
                              title={isInsertMode ? t('toast.finishInserting') : t('phonePanel.jumpToNote')}
                            >
                              <div className="flex items-center gap-2">
                                <span className="font-mono ui-text-faint">{label}</span>
                                <span className="truncate">{snippet}</span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                  <div className="min-h-0">
                    <NotesPanel
                      showInfo={modePanels.notes.info || modePanels.notes.infoDetails}
                      detailed={modePanels.notes.infoDetails && !lockAiDetails}
                      showNotes={modePanels.notes.notes}
                      showShapeCoach={shapeCoachEnabled}
                      focusRequest={noteFocusRequest}
                    />
                  </div>
                </div>
              ),
            })}

            {isMobile ? gameInfoSection : null}
          </div>
        </div>
      </div>
      </MobilePanelRegion>
    </>
  );
};
