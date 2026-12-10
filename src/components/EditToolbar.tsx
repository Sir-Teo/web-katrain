import React from 'react';
import {
  FaArrowLeft,
  FaArrowRight,
  FaCaretUp,
  FaCopy,
  FaCut,
  FaEdit,
  FaEraser,
  FaExchangeAlt,
  FaFont,
  FaHashtag,
  FaRegHandPaper,
  FaPaste,
  FaRegCircle,
  FaRegSquare,
  FaRedo,
  FaStar,
  FaTimes,
  FaTrash,
  FaUndo,
  FaLongArrowAltRight,
  FaSlash,
  FaPen,
  FaHighlighter,
  FaCalculator,
  FaBrain,
} from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { EDIT_TOOL_SHORTCUT_ID_BY_TOOL, EDIT_TOOL_SHORTCUT_IDS, shortcutDisplay } from '../utils/shortcuts';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { useT } from '../i18n/useT';
import type { PlainMessageKey } from '../i18n/translate';
import type { EditTool } from '../types';

/**
 * `label` and `title` are message keys, except the marker labels, which are
 * the SGF names of the markers (TR, SQ, CR, MA) and the label ranges, written
 * the same in every language.
 */
type EditToolItem = {
  tool: EditTool;
  label: PlainMessageKey | { literal: string };
  title: PlainMessageKey;
  icon: React.ReactNode;
};

type EditToolGroupId = 'setup' | 'marks' | 'labels' | 'draw' | 'inspect';

const TOOL_GROUPS: Array<{ id: EditToolGroupId; title: PlainMessageKey; items: EditToolItem[] }> = [
  {
    id: 'setup',
    title: 'editBar.group.setup',
    items: [
      // Drawn as stones rather than tinted glyphs. Painting the icon `text-white`
      // put a white ring on a #f8fafc button — 1.05:1, which reads as a disabled
      // control, and it shared FaRegCircle with the circle marker further down
      // the strip. `text-black` had the mirror problem on the dark themes. A
      // rimmed disc is legible on either, and says stone rather than circle.
      {
        tool: 'setup-black',
        label: 'common.black',
        title: 'editBar.tool.setupBlack',
        icon: <span className="edit-tool-stone black" aria-hidden="true" />,
      },
      {
        tool: 'setup-white',
        label: 'common.white',
        title: 'editBar.tool.setupWhite',
        icon: <span className="edit-tool-stone white" aria-hidden="true" />,
      },
      { tool: 'setup-alternate', label: 'editBar.tool.alternate', title: 'editBar.tool.alternateTitle', icon: <FaExchangeAlt /> },
      { tool: 'setup-erase', label: 'editBar.tool.erase', title: 'editBar.tool.eraseTitle', icon: <FaEraser /> },
    ],
  },
  {
    id: 'marks',
    title: 'editBar.group.marks',
    items: [
      { tool: 'marker-triangle', label: { literal: 'TR' }, title: 'editBar.tool.triangle', icon: <FaCaretUp /> },
      { tool: 'marker-square', label: { literal: 'SQ' }, title: 'editBar.tool.square', icon: <FaRegSquare /> },
      { tool: 'marker-circle', label: { literal: 'CR' }, title: 'editBar.tool.circle', icon: <FaRegCircle /> },
      { tool: 'marker-cross', label: { literal: 'MA' }, title: 'editBar.tool.cross', icon: <FaTimes /> },
    ],
  },
  {
    id: 'labels',
    title: 'editBar.group.labels',
    items: [
      { tool: 'label-alpha', label: { literal: 'A-Z' }, title: 'editBar.tool.letters', icon: <FaFont /> },
      { tool: 'label-number', label: { literal: '1-9' }, title: 'editBar.tool.numbers', icon: <FaHashtag /> },
      { tool: 'marker-erase', label: 'editBar.tool.clearMark', title: 'editBar.tool.clearMarkTitle', icon: <FaEraser /> },
    ],
  },
  {
    id: 'draw',
    title: 'editBar.group.draw',
    items: [
      { tool: 'markup-arrow', label: 'editBar.tool.arrow', title: 'editBar.tool.arrowTitle', icon: <FaLongArrowAltRight /> },
      { tool: 'markup-line', label: 'editBar.tool.line', title: 'editBar.tool.lineTitle', icon: <FaSlash /> },
      { tool: 'draw-pen', label: 'editBar.tool.pen', title: 'editBar.tool.penTitle', icon: <FaPen /> },
      { tool: 'draw-highlight', label: 'editBar.tool.highlight', title: 'editBar.tool.highlightTitle', icon: <FaHighlighter /> },
    ],
  },
  {
    id: 'inspect',
    title: 'editBar.group.inspect',
    items: [
      { tool: 'region-count', label: 'editBar.tool.count', title: 'editBar.tool.countTitle', icon: <FaCalculator /> },
      { tool: 'region-score', label: 'editBar.tool.aiScore', title: 'editBar.tool.aiScoreTitle', icon: <FaBrain /> },
    ],
  },
];

const TOOL_LABELS: Record<EditTool, EditToolItem['label']> = Object.fromEntries(
  TOOL_GROUPS.flatMap((group) => group.items.map((item) => [item.tool, item.label]))
) as Record<EditTool, EditToolItem['label']>;

const EDIT_TOOLBAR_SHORTCUT_IDS = ['toggle-edit-mode', ...EDIT_TOOL_SHORTCUT_IDS] as const;
type EditToolbarShortcutId = (typeof EDIT_TOOLBAR_SHORTCUT_IDS)[number];

type CountableBranchNode = { children: CountableBranchNode[] };

const countBranchNodes = (node: CountableBranchNode | null): number => {
  if (!node) return 0;
  let count = 0;
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    count += 1;
    stack.push(...current.children);
  }
  return count;
};

const toolButtonClass = (active: boolean) =>
  [
    'min-h-11 min-w-11 px-2 rounded-md border inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors touch-manipulation',
    active
      ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent)] text-[var(--ui-accent)] shadow-sm shadow-black/20'
      : 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
  ].join(' ');

const EditToolbarView: React.FC<{ isMobile?: boolean; analysisCommandBarVisible?: boolean; docked?: boolean; hideIdleLauncher?: boolean }> = ({
  isMobile = false,
  analysisCommandBarVisible = false,
  docked = false,
  hideIdleLauncher = false,
}) => {
  const {
    isEditMode,
    editTool,
    currentNode,
    copiedBranch,
    editUndoCount,
    editRedoCount,
    treeVersion,
    toggleEditMode,
    setEditTool,
    clearCurrentNodeAnnotations,
    clearCurrentNodeSetupStones,
    clearNodeDrawings,
    passTurn,
    makeCurrentNodeMainBranch,
    shiftCurrentVariation,
    deleteCurrentNode,
    pruneCurrentBranch,
    undoEdit,
    redoEdit,
    copyCurrentBranch,
    pasteCopiedBranch,
  } = useGameStore(
    (state) => ({
      isEditMode: state.isEditMode,
      editTool: state.editTool,
      currentNode: state.currentNode,
      copiedBranch: state.copiedBranch,
      editUndoCount: state.editUndoCount,
      editRedoCount: state.editRedoCount,
      treeVersion: state.treeVersion,
      toggleEditMode: state.toggleEditMode,
      setEditTool: state.setEditTool,
      clearCurrentNodeAnnotations: state.clearCurrentNodeAnnotations,
      clearCurrentNodeSetupStones: state.clearCurrentNodeSetupStones,
      clearNodeDrawings: state.clearNodeDrawings,
      passTurn: state.passTurn,
      makeCurrentNodeMainBranch: state.makeCurrentNodeMainBranch,
      shiftCurrentVariation: state.shiftCurrentVariation,
      deleteCurrentNode: state.deleteCurrentNode,
      pruneCurrentBranch: state.pruneCurrentBranch,
      undoEdit: state.undoEdit,
      redoEdit: state.redoEdit,
      copyCurrentBranch: state.copyCurrentBranch,
      pasteCopiedBranch: state.pasteCopiedBranch,
    }),
    shallow
  );

  const t = useT();
  const nodeProps = currentNode.properties ?? {};
  const rawShortcutLabels = useShortcutLabels(EDIT_TOOLBAR_SHORTCUT_IDS);
  /** Null for a command with no key bound, which useShortcutLabels spells "Disabled". */
  const boundShortcut = (id: EditToolbarShortcutId): string | null =>
    rawShortcutLabels[id] === shortcutDisplay(null) ? null : rawShortcutLabels[id];
  const shortcutText = (id: EditToolbarShortcutId) => boundShortcut(id) ?? t('shortcuts.unbound');
  const withShortcut = (label: string, id: EditToolbarShortcutId) => t('shortcut.title', { label, shortcut: shortcutText(id) });
  const toolLabel = (label: EditToolItem['label']) => (typeof label === 'string' ? t(label) : label.literal);
  const setupCount = (nodeProps.AB?.length ?? 0) + (nodeProps.AW?.length ?? 0) + (nodeProps.AE?.length ?? 0);
  const markerCount =
    (nodeProps.TR?.length ?? 0) + (nodeProps.SQ?.length ?? 0) + (nodeProps.CR?.length ?? 0) + (nodeProps.MA?.length ?? 0);
  const labelCount = nodeProps.LB?.length ?? 0;
  const canEditBranch = Boolean(currentNode.parent);
  const siblingIndex = currentNode.parent?.children.findIndex((child) => child.id === currentNode.id) ?? -1;
  const siblingCount = currentNode.parent?.children.length ?? 0;
  const canShiftEarlier = siblingIndex > 0;
  const canShiftLater = siblingIndex >= 0 && siblingIndex < siblingCount - 1;
  // Copying needs a move to anchor the branch (the store refuses otherwise),
  // so a setup node -- the one Frame as tsumego adds -- offered Copy only to
  // answer "Select a move branch to copy."
  const canCopyBranch = canEditBranch && Boolean(currentNode.move);
  // Edits change the tree in place (Add PV hangs three nodes under this one),
  // so the count follows the tree's version, not just the node's identity.
  const currentBranchNodeCount = React.useMemo(
    () => {
      void treeVersion;
      return canEditBranch ? countBranchNodes(currentNode) : 0;
    },
    [canEditBranch, currentNode, treeVersion]
  );
  const copiedBranchNodeCount = React.useMemo(() => countBranchNodes(copiedBranch), [copiedBranch]);
  const currentBranchNodeLabel = t.plural('editBar.nodes', currentBranchNodeCount, { count: currentBranchNodeCount });
  const copiedBranchNodeLabel = t.plural('editBar.nodes', copiedBranchNodeCount, { count: copiedBranchNodeCount });
  let branchSiblingCount = 0;
  let branchCursor = currentNode;
  while (branchCursor.parent) {
    branchSiblingCount += Math.max(0, branchCursor.parent.children.length - 1);
    branchCursor = branchCursor.parent;
  }
  const canPruneOtherBranches = branchSiblingCount > 0;
  const openEditToolsLabel = withShortcut(t('editBar.openTools'), 'toggle-edit-mode');
  const closeEditToolsLabel = withShortcut(t('editBar.close'), 'toggle-edit-mode');
  const clearSetupStonesLabel = t('editBar.clearSetup');
  const passEditModeLabel = t('editBar.pass');
  const moveVariationEarlierLabel = t('editBar.earlierTitle');
  const moveVariationLaterLabel = t('editBar.laterTitle');
  const makeMainBranchLabel = t('editBar.mainTitle');
  const copyBranchLabel = canCopyBranch
    ? t('editBar.copyTitle', { nodes: currentBranchNodeLabel })
    : t('editBar.copyNone');
  const pasteBranchLabel = copiedBranch
    ? t('editBar.pasteTitle', { nodes: copiedBranchNodeLabel })
    : t('editBar.pasteNone');
  const deleteCurrentNodeLabel = canEditBranch
    ? t('editBar.deleteTitle', { nodes: currentBranchNodeLabel })
    : t('editBar.deleteNone');
  const pruneOtherBranchesLabel = canPruneOtherBranches
    ? t.plural('editBar.othersTitle', branchSiblingCount, { count: branchSiblingCount })
    : t('editBar.othersNone');
  const undoEditLabel = editUndoCount > 0 ? t('editBar.undoTitle', { count: editUndoCount }) : t('editBar.undoNone');
  const redoEditLabel = editRedoCount > 0 ? t('editBar.redoTitle', { count: editRedoCount }) : t('editBar.redoNone');
  const clearNodeAnnotationsLabel = t('editBar.clearNodeTitle');
  const drawingCount = currentNode.drawings?.length ?? 0;
  const clearDrawingsLabel =
    drawingCount > 0
      ? t.plural('editBar.clearDrawingsTitle', drawingCount, { count: drawingCount })
      : t('editBar.clearDrawingsNone');
  void treeVersion;

  // On mobile the panel floats over the board, so a tall stacked layout would hide
  // most of the board. Use a short horizontal-scrolling strip instead; desktop keeps
  // the wrapping multi-row layout.
  const toolAreaClass = isMobile
    // py/pl only: scroll-strip-x owns padding-right to clear its trailing fade.
    ? 'flex items-stretch gap-2 py-2 pl-2 scroll-strip-x'
    : 'flex flex-wrap items-stretch gap-2 p-2 max-h-[40dvh] overflow-y-auto';
  const groupClass = isMobile
    ? 'flex items-center gap-1.5 pr-2 border-r border-[var(--ui-border)] shrink-0'
    : 'flex items-center gap-1.5 pr-2 border-r border-[var(--ui-border)] max-sm:w-full max-sm:border-r-0 max-sm:border-b max-sm:pb-2 max-sm:last:border-b-0 max-sm:last:pb-0';

  // When the launcher lives elsewhere (e.g. the mobile bottom bar), render
  // nothing while idle so the board area stays clear; the active editing strip
  // still appears once edit mode is on.
  /**
   * How much of the board shell's bottom edge this toolbar occupies, so the
   * notification toast can sit above it.
   *
   * The two are absolutely positioned siblings in the same parent at the same
   * `z-index: 40`, both anchored to its bottom -- so DOM order decided, and the
   * toolbar won. Measured on a 390x844 phone: the toast region sat at 530-581
   * and the toolbar at 454-577, which put every edit-mode confirmation --
   * "Added label B", "Undid edit", the ones this mode produces most -- entirely
   * behind the panel. Publishing the extent rather than a height keeps the two
   * apart whatever the panel grows to.
   */
  const [mobilePanelEl, setMobilePanelEl] = React.useState<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const root = document.documentElement;
    const clear = () => root.style.removeProperty('--mobile-edit-toolbar-inset');
    if (!mobilePanelEl || !isMobile || docked || !isEditMode) {
      clear();
      return;
    }
    const update = () => {
      const parent = mobilePanelEl.offsetParent?.getBoundingClientRect();
      const rect = mobilePanelEl.getBoundingClientRect();
      if (!parent) return;
      root.style.setProperty('--mobile-edit-toolbar-inset', `${Math.max(0, Math.ceil(parent.bottom - rect.top))}px`);
    };
    update();
    const ResizeObserverConstructor = getResizeObserverConstructor();
    const observer = ResizeObserverConstructor ? new ResizeObserverConstructor(update) : null;
    observer?.observe(mobilePanelEl);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      clear();
    };
  }, [docked, isEditMode, isMobile, mobilePanelEl]);

  React.useLayoutEffect(() => {
    if (!mobilePanelEl || !docked || isMobile || !isEditMode) return;
    const dashboard = mobilePanelEl.closest('.wk-dashboard');
    const stage = dashboard?.querySelector('.board-stage');
    const panel = mobilePanelEl.querySelector<HTMLElement>('.edit-toolbar-panel--docked');
    if (!stage || !panel) return;
    const update = () => {
      // Font metrics, density and wrapping can change the game strip's height.
      // Follow the board stage, accounting for any fixed-position containing
      // block, instead of assuming a 43px strip beneath a 50px header.
      const cssTop = Number.parseFloat(getComputedStyle(panel).top) || 0;
      const origin = panel.getBoundingClientRect().top - cssTop;
      const top = Math.ceil(stage.getBoundingClientRect().top + 10 - origin);
      mobilePanelEl.style.setProperty('--desktop-edit-toolbar-top', `${top}px`);
    };
    update();
    const Observer = getResizeObserverConstructor();
    const observer = Observer ? new Observer(update) : null;
    for (const element of [stage, dashboard?.querySelector('.header'), dashboard?.querySelector('.gamestrip')]) {
      if (element) observer?.observe(element);
    }
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      mobilePanelEl.style.removeProperty('--desktop-edit-toolbar-top');
    };
  }, [docked, isEditMode, isMobile, mobilePanelEl]);

  if (!isEditMode && hideIdleLauncher) return null;

  return (
    <div
      ref={setMobilePanelEl}
      data-edit-toolbar
      className={
        docked
          ? [
              'edit-toolbar-docked relative z-40 max-w-full',
              isEditMode ? 'edit-toolbar-docked--active h-7 w-0' : '',
            ].filter(Boolean).join(' ')
          : [
            'absolute z-40 pointer-events-none max-w-[calc(100%-1rem)]',
            isMobile ? 'edit-toolbar-mobile' : '',
            isMobile
              // Idle launcher sits bottom-right so it shares the bottom edge
              // with the Score launcher (bottom-left) instead of floating in
              // a corner on its own; the expanded strip keeps full width.
              ? `left-2 right-2 bottom-3${isEditMode ? '' : ' flex justify-end'}`
              : analysisCommandBarVisible
                ? 'left-3 edit-toolbar--analysis-offset'
                : 'left-1/2 top-3 -translate-x-1/2',
          ].join(' ')
      }
    >
      {!isEditMode ? (
        docked ? (
          // Match the Region/Insert board chips so the action strip reads as one
          // row of equal-weight mode toggles.
          <button
            type="button"
            onClick={toggleEditMode}
            className="board-chip"
            title={openEditToolsLabel}
            aria-label={openEditToolsLabel}
          >
            <FaEdit />
            <span className="bc-label">{t('topBar.edit')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleEditMode}
            className="pointer-events-auto min-h-11 px-3 rounded-lg ui-panel border shadow-lg text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] flex items-center gap-2"
            title={openEditToolsLabel}
            aria-label={openEditToolsLabel}
          >
            <FaEdit className="text-[var(--ui-accent)]" />
            {t('topBar.edit')}
            {!isMobile && (
              <span className="ml-1 rounded border border-[var(--ui-border)] bg-[var(--ui-surface-2)] px-1.5 py-0.5 text-[0.625rem] font-mono text-[var(--ui-text-muted)]">
                {shortcutText('toggle-edit-mode')}
              </span>
            )}
          </button>
        )
      ) : (
        <div className={[
          'edit-toolbar-panel pointer-events-auto ui-panel border rounded-lg shadow-xl overflow-hidden max-w-full',
          docked ? 'edit-toolbar-panel--docked' : '',
        ].filter(Boolean).join(' ')}>
          <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-[var(--ui-border)] bg-[var(--ui-surface-2)]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[var(--ui-accent)] shadow-sm shadow-black/30" />
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--ui-text-muted)] whitespace-nowrap">
                {t('editBar.mode')}
              </div>
              <div className="hidden sm:block text-xs ui-text-faint truncate">
                {t('editBar.active', { tool: toolLabel(TOOL_LABELS[editTool]), shortcut: shortcutText('toggle-edit-mode') })}
              </div>
            </div>
            <div className="hidden md:flex items-center gap-1 text-[0.625rem] font-semibold uppercase tracking-wider">
              <span className="px-1.5 py-0.5 rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)]">
                {t('editBar.setupCount', { count: setupCount })}
              </span>
              <span className="px-1.5 py-0.5 rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)]">
                {t('editBar.marksCount', { count: markerCount })}
              </span>
              <span className="px-1.5 py-0.5 rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)]">
                {t('editBar.labelsCount', { count: labelCount })}
              </span>
            </div>
            <button
              type="button"
              onClick={toggleEditMode}
              className="h-11 w-11 rounded-md inline-flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface)]"
              title={closeEditToolsLabel}
              aria-label={closeEditToolsLabel}
            >
              <FaTimes size={12} />
            </button>
          </div>

          <div className={toolAreaClass}>
            {TOOL_GROUPS.map((group) => (
              <div
                key={group.id}
                className={groupClass}
              >
                <div className="w-12 shrink-0 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--ui-text-faint)] px-1">
                  {t(group.title)}
                </div>
                {group.items.map((item) => {
                  const shortcutId = EDIT_TOOL_SHORTCUT_ID_BY_TOOL[item.tool] as EditToolbarShortcutId;
                  const shortcutLabel = boundShortcut(shortcutId);
                  const title = shortcutLabel === null ? t(item.title) : t('shortcut.title', { label: t(item.title), shortcut: shortcutLabel });
                  return (
                    <button
                      key={item.tool}
                      type="button"
                      className={toolButtonClass(editTool === item.tool)}
                      onClick={() => setEditTool(item.tool)}
                      title={title}
                      aria-label={title}
                      aria-pressed={editTool === item.tool}
                    >
                      <span>{item.icon}</span>
                      <span className="hidden sm:inline">{toolLabel(item.label)}</span>
                      {shortcutLabel !== null && (
                        <kbd className="hidden md:inline font-mono text-[0.625rem] ui-text-faint">{shortcutLabel}</kbd>
                      )}
                    </button>
                  );
                })}
                {group.id === 'draw' && (
                  <button
                    type="button"
                    className={[toolButtonClass(false), drawingCount === 0 ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                    onClick={clearNodeDrawings}
                    disabled={drawingCount === 0}
                    title={clearDrawingsLabel}
                    aria-label={clearDrawingsLabel}
                  >
                    <FaEraser />
                    <span className="hidden sm:inline">{t('editBar.clearDrawings')}</span>
                  </button>
                )}
                {group.id === 'setup' && (
                  <button
                    type="button"
                    className={[toolButtonClass(false), setupCount === 0 ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                    onClick={clearCurrentNodeSetupStones}
                    disabled={setupCount === 0}
                    title={clearSetupStonesLabel}
                    aria-label={clearSetupStonesLabel}
                  >
                    <FaTrash />
                    <span className="hidden sm:inline">{t('editBar.clearSetupShort')}</span>
                  </button>
                )}
                {group.id === 'setup' && (
                  <button
                    type="button"
                    className={toolButtonClass(false)}
                    onClick={passTurn}
                    title={passEditModeLabel}
                    aria-label={passEditModeLabel}
                  >
                    <FaRegHandPaper />
                    <span className="hidden sm:inline">{t('nav.pass')}</span>
                  </button>
                )}
              </div>
            ))}
            <div className={groupClass}>
              <div className="w-12 shrink-0 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--ui-text-faint)] px-1">
                {t('editBar.group.branch')}
              </div>
              <button
                type="button"
                onClick={() => shiftCurrentVariation('left')}
                disabled={!canShiftEarlier}
                className={[toolButtonClass(false), !canShiftEarlier ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={moveVariationEarlierLabel}
                aria-label={moveVariationEarlierLabel}
              >
                <FaArrowLeft />
                <span className="hidden sm:inline">{t('editBar.earlier')}</span>
              </button>
              <button
                type="button"
                onClick={() => shiftCurrentVariation('right')}
                disabled={!canShiftLater}
                className={[toolButtonClass(false), !canShiftLater ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={moveVariationLaterLabel}
                aria-label={moveVariationLaterLabel}
              >
                <FaArrowRight />
                <span className="hidden sm:inline">{t('editBar.later')}</span>
              </button>
              <button
                type="button"
                onClick={makeCurrentNodeMainBranch}
                disabled={!canEditBranch}
                className={[toolButtonClass(false), !canEditBranch ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={makeMainBranchLabel}
                aria-label={makeMainBranchLabel}
              >
                <FaStar />
                <span className="hidden sm:inline">{t('editBar.main')}</span>
              </button>
              <button
                type="button"
                onClick={copyCurrentBranch}
                disabled={!canCopyBranch}
                className={[toolButtonClass(false), !canCopyBranch ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={copyBranchLabel}
                aria-label={copyBranchLabel}
              >
                <FaCopy />
                <span className="hidden sm:inline">{t('editBar.copy')}</span>
              </button>
              <button
                type="button"
                onClick={pasteCopiedBranch}
                disabled={!copiedBranch}
                className={[toolButtonClass(false), !copiedBranch ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={pasteBranchLabel}
                aria-label={pasteBranchLabel}
              >
                <FaPaste />
                <span className="hidden sm:inline">{t('editBar.paste')}</span>
              </button>
              <button
                type="button"
                onClick={deleteCurrentNode}
                disabled={!canEditBranch}
                className={[toolButtonClass(false), !canEditBranch ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={deleteCurrentNodeLabel}
                aria-label={deleteCurrentNodeLabel}
              >
                <FaTrash />
                <span className="hidden sm:inline">{t('editBar.delete')}</span>
              </button>
              <button
                type="button"
                onClick={pruneCurrentBranch}
                disabled={!canPruneOtherBranches}
                className={[toolButtonClass(false), !canPruneOtherBranches ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={pruneOtherBranchesLabel}
                aria-label={pruneOtherBranchesLabel}
              >
                <FaCut />
                <span className="hidden sm:inline">{t('editBar.others')}</span>
              </button>
            </div>
            <div className={groupClass}>
              <div className="w-12 shrink-0 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--ui-text-faint)] px-1">
                {t('editBar.group.history')}
              </div>
              <button
                type="button"
                onClick={undoEdit}
                disabled={editUndoCount === 0}
                className={[toolButtonClass(false), editUndoCount === 0 ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={undoEditLabel}
                aria-label={undoEditLabel}
              >
                <FaUndo />
                <span className="hidden sm:inline">{t('editBar.undo')}</span>
              </button>
              <button
                type="button"
                onClick={redoEdit}
                disabled={editRedoCount === 0}
                className={[toolButtonClass(false), editRedoCount === 0 ? 'opacity-40 cursor-not-allowed' : ''].join(' ')}
                title={redoEditLabel}
                aria-label={redoEditLabel}
              >
                <FaRedo />
                <span className="hidden sm:inline">{t('editBar.redo')}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={clearCurrentNodeAnnotations}
              className="shrink-0 min-h-11 px-2.5 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] inline-flex items-center gap-1.5 text-xs font-semibold"
              title={clearNodeAnnotationsLabel}
              aria-label={clearNodeAnnotationsLabel}
            >
              <FaEraser />
              <span>{t('editBar.clearNode')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const EditToolbar = React.memo(EditToolbarView);
