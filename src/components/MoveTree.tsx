import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { FaArrowsAltH, FaArrowsAltV, FaCompressArrowsAlt, FaCrosshairs, FaExpandArrowsAlt, FaMapMarkedAlt, FaProjectDiagram } from 'react-icons/fa';
import { useGameStore } from '../store/gameStore';
import type { GameNode } from '../types';
import {
  MOVE_TREE_LAYOUT_WORKER_THRESHOLD,
  computeMoveTreeLayout,
  moveTreeSetupStoneCount,
  moveTreeStructureKey,
  flattenMoveTree,
  getMoveTreeMinimapViewportRect,
  getMoveTreeMinimapTransform,
  getMoveTreeMinimapKeyboardScroll,
  getVisibleMoveTreeItems,
  shouldShowMoveTreeMinimap,
  type MoveTreeLayout,
  type MoveTreeLayoutDirection,
  type MoveTreeViewport,
} from '../utils/moveTreeLayout';
import { readLocalStorage, writeLocalStorage } from '../utils/storage';
import { getWorkerConstructor } from '../utils/browserWorker';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { preferredScrollBehavior } from '../utils/mediaQuery';
import { cancelAnimationFrameSafe, requestAnimationFrameSafe, type AnimationFrameHandle } from '../utils/animationFrame';
import { getMoveTreeNodeMarkers, moveTreeNodeMarkerLabel } from '../utils/moveTreeNodeMarkers';
import {
  getMoveTreeKeyboardTarget,
  isMoveTreeKeyboardNavigationKey,
} from '../utils/moveTreeKeyboard';
import {
  getWheelNavigationAction,
  shouldIgnoreWheelNavigationTarget,
  WHEEL_NAVIGATION_THROTTLE_MS,
} from '../utils/wheelNavigation';
import { getMoveTreeCommandFromEvent, MOVE_TREE_COMMAND_EVENT } from '../utils/moveTreeCommands';
import { getEffectiveMistakeThreshold } from '../utils/studentLevel';
import { hasCollapsedMoveTreeBranches } from '../utils/moveTreeCollapse';
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { useT } from '../i18n/useT';

type LayoutWorkerResponse =
  | { requestId: number; ok: true; layout: MoveTreeLayout }
  | { requestId: number; ok: false; error: string };

const EMPTY_VIEWPORT: MoveTreeViewport = { left: 0, top: 0, width: 640, height: 220 };
const MINIMAP_SIZE = { width: 156, height: 88 };
const MINIMAP_STORAGE_KEY = 'web-katrain:move_tree_minimap:v1';
const LAYOUT_DIRECTION_STORAGE_KEY = 'web-katrain:move_tree_layout_direction:v1';
const MOVE_TREE_SHORTCUT_IDS = ['center-move-tree', 'toggle-move-tree-layout', 'toggle-move-tree-map'] as const;
type MoveTreeShortcutId = (typeof MOVE_TREE_SHORTCUT_IDS)[number];

function indexNodes(root: GameNode): Map<string, GameNode> {
  const map = new Map<string, GameNode>();
  const stack: GameNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    map.set(node.id, node);
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push(node.children[i]!);
    }
  }
  return map;
}

/**
 * Below this gap between moves, centring the tree jumps instead of gliding: a
 * smooth scroll in Chrome runs for roughly 300ms, so anything faster only
 * queues animations that interrupt each other.
 */
const RAPID_NAVIGATION_MS = 250;

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

const MoveTreeView: React.FC<{ onSelectNode?: (node: GameNode) => void }> = ({ onSelectNode }) => {
  const {
    rootNode,
    currentNode,
    jumpToNode,
    treeVersion,
    isInsertMode,
    mistakeThreshold,
    navigateBack,
    navigateForward,
    navigateNextMistake,
    navigatePrevMistake,
    toggleBranchCollapse,
    expandAllBranches,
  } = useGameStore(
    (state) => ({
      rootNode: state.rootNode,
      currentNode: state.currentNode,
      jumpToNode: state.jumpToNode,
      treeVersion: state.treeVersion,
      isInsertMode: state.isInsertMode,
      mistakeThreshold: getEffectiveMistakeThreshold(state.settings),
      navigateBack: state.navigateBack,
      navigateForward: state.navigateForward,
      navigateNextMistake: state.navigateNextMistake,
      navigatePrevMistake: state.navigatePrevMistake,
      toggleBranchCollapse: state.toggleBranchCollapse,
      expandAllBranches: state.expandAllBranches,
    }),
    shallow
  );
  const containerRef = useRef<HTMLDivElement>(null);
  // The scroller is a different element before and after the layout arrives
  // (the placeholder's shell, then a child of the real shell), so listeners
  // keyed on the element itself follow it; a mount-only effect would stay on
  // the placeholder and never see a scroll.
  const [containerElement, setContainerElement] = useState<HTMLDivElement | null>(null);
  const setContainerRef = useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    setContainerElement(element);
  }, []);
  const nodeElementRefs = useRef(new Map<string, SVGGElement>());
  const workerRef = useRef<Worker | null>(null);
  const wheelDeltaRef = useRef(0);
  const wheelThrottleRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  const [workerResult, setWorkerResult] = useState<{
    key: string;
    layout: MoveTreeLayout;
    status: 'worker' | 'fallback';
  } | null>(null);
  const [viewport, setViewport] = useState<MoveTreeViewport>(EMPTY_VIEWPORT);
  const [showMinimap, setShowMinimap] = useState(() => {
    return readLocalStorage(MINIMAP_STORAGE_KEY) !== 'false';
  });
  const [layoutDirection, setLayoutDirection] = useState<MoveTreeLayoutDirection>(() => {
    return readLocalStorage(LAYOUT_DIRECTION_STORAGE_KEY) === 'vertical' ? 'vertical' : 'horizontal';
  });
  const [keyboardFocusedNodeId, setKeyboardFocusedNodeId] = useState<string | null>(null);
  const t = useT();
  const shortcutLabels = useShortcutLabels(MOVE_TREE_SHORTCUT_IDS);
  const withShortcut = (label: string, id: MoveTreeShortcutId) =>
    t('shortcut.title', { label, shortcut: shortcutLabels[id] });
  /** Parts of a node's name joined the way the reader's language lists them. */
  const joinParts = (parts: string[]): string =>
    parts.length === 0 ? '' : parts.reduce((first, next) => t('moveTree.join', { first, next }));

  const hasCollapsedBranches = useMemo(() => {
    void treeVersion;
    return hasCollapsedMoveTreeBranches(rootNode);
  }, [rootNode, treeVersion]);

  /**
   * Which collapsed branches the current move is standing inside, as a string.
   *
   * A collapsed branch opens while the player is inside it and folds shut again
   * when they leave, so this genuinely changes the flattened tree -- but only
   * ever for collapsed nodes, which is all `flattenMoveTree` consults the set
   * for. Empty whenever nothing is collapsed, which is the ordinary case.
   *
   * It is a string so the value is stable: the set it replaces was rebuilt on
   * every navigation, which made `flatTree` a new array every step and put the
   * whole layout on the critical path of walking a game.
   */
  const revealKey = useMemo(() => {
    void treeVersion;
    if (!hasCollapsedBranches) return '';
    const revealed: string[] = [];
    let node: GameNode | null = currentNode.parent ?? null;
    while (node) {
      if (node.collapsed === true) revealed.push(node.id);
      node = node.parent ?? null;
    }
    return revealed.join(',');
  }, [currentNode, hasCollapsedBranches, treeVersion]);

  const revealAncestorIds = useMemo(
    () => new Set(revealKey === '' ? [] : revealKey.split(',')),
    [revealKey]
  );

  // treeVersion moves on every analysis result -- up to four times a second on
  // the current node while the engine runs -- and none of those change where a
  // node sits. The flat tree, and so the layout, the worker round trip and the
  // full re-render they cause, is keyed on the tree's structure instead and
  // only recomputes when a node is added, removed, reordered, collapsed or
  // marked.
  const structureKey = useMemo(() => {
    void treeVersion;
    return moveTreeStructureKey(rootNode);
  }, [rootNode, treeVersion]);

  const flatTree = useMemo(() => {
    void structureKey;
    return flattenMoveTree(rootNode, revealAncestorIds);
  }, [rootNode, structureKey, revealAncestorIds]);

  const nodeById = useMemo(() => {
    void treeVersion;
    return indexNodes(rootNode);
  }, [rootNode, treeVersion]);

  const workerAvailable = getWorkerConstructor() !== null;
  const shouldUseWorker = workerAvailable && flatTree.length >= MOVE_TREE_LAYOUT_WORKER_THRESHOLD;
  const layoutKey = `${rootNode.id}:${structureKey}:${revealKey}:${layoutDirection}`;
  const syncLayout = useMemo(
    () => (shouldUseWorker ? null : computeMoveTreeLayout(flatTree, layoutDirection)),
    [flatTree, layoutDirection, shouldUseWorker]
  );
  // While the worker lays out a new version, keep drawing the previous one:
  // dropping to the placeholder unmounts the scroller, which resets its scroll
  // and loses keyboard focus on every analysis tick of a long game.
  const reusableWorkerLayout =
    workerResult && workerResult.key.startsWith(`${rootNode.id}:`) && workerResult.key.endsWith(`:${layoutDirection}`)
      ? workerResult.layout
      : null;
  const workerLayout = shouldUseWorker ? reusableWorkerLayout : null;
  const layout = syncLayout ?? workerLayout;
  const layoutStatus = shouldUseWorker
    ? workerResult?.key === layoutKey
      ? workerResult.status
      : 'working'
    : 'sync';

  /** Scrolls the current move into the middle; false when it is not laid out yet. */
  const centerCurrentNode = useCallback((behavior: ScrollBehavior = preferredScrollBehavior()): boolean => {
    const container = containerRef.current;
    const activeLayout = syncLayout ?? (shouldUseWorker ? reusableWorkerLayout : null);
    if (!container || !activeLayout) return false;
    const pos = activeLayout.nodes.find((node) => node.id === currentNode.id);
    if (!pos) return false;
    const targetLeft = Math.max(0, pos.x - container.clientWidth * 0.5);
    const targetTop = Math.max(0, pos.y - container.clientHeight * 0.5);
    container.scrollTo({ left: targetLeft, top: targetTop, behavior });
    return true;
  }, [currentNode.id, reusableWorkerLayout, shouldUseWorker, syncLayout]);

  useEffect(() => {
    const handleMoveTreeCommand = (event: Event) => {
      const command = getMoveTreeCommandFromEvent(event);
      if (!command) return;
      if (command === 'center-current') {
        centerCurrentNode();
      } else if (command === 'toggle-layout') {
        setLayoutDirection((current) => (current === 'horizontal' ? 'vertical' : 'horizontal'));
      } else if (command === 'toggle-minimap') {
        setShowMinimap((current) => !current);
      }
    };
    window.addEventListener(MOVE_TREE_COMMAND_EVENT, handleMoveTreeCommand);
    return () => window.removeEventListener(MOVE_TREE_COMMAND_EVENT, handleMoveTreeCommand);
  }, [centerCurrentNode]);

  const setNodeElementRef = useCallback((id: string, element: SVGGElement | null) => {
    if (element) nodeElementRefs.current.set(id, element);
    else nodeElementRefs.current.delete(id);
  }, []);

  const focusTreeNode = useCallback((id: string) => {
    const tryFocus = (attempt = 0) => {
      requestAnimationFrameSafe(() => {
        const element = nodeElementRefs.current.get(id);
        if (element) {
          element.focus({ preventScroll: true });
        } else if (attempt < 4) {
          tryFocus(attempt + 1);
        }
      });
    };
    tryFocus();
  }, []);

  const selectTreeNode = useCallback(
    (node: GameNode, focusAfterSelect = false) => {
      if (isInsertMode) return;
      jumpToNode(node);
      onSelectNode?.(node);
      if (focusAfterSelect) {
        setKeyboardFocusedNodeId(node.id);
        focusTreeNode(node.id);
      }
    },
    [focusTreeNode, isInsertMode, jumpToNode, onSelectNode]
  );

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.ctrlKey || event.metaKey) return;
      if (isInsertMode) return;
      if (wheelThrottleRef.current !== null) return;
      if (shouldIgnoreWheelNavigationTarget(event.target)) return;

      const { deltaX, deltaY } = event;
      if (deltaX === 0 && deltaY === 0) return;

      const dominantDelta = Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX;
      wheelDeltaRef.current += dominantDelta;
      const action = getWheelNavigationAction({
        deltaX: 0,
        deltaY: wheelDeltaRef.current,
        shiftKey: event.shiftKey,
      });
      if (!action) return;

      wheelDeltaRef.current = 0;
      wheelThrottleRef.current = window.setTimeout(() => {
        wheelThrottleRef.current = null;
      }, WHEEL_NAVIGATION_THROTTLE_MS);

      switch (action) {
        case 'prevMistake':
          navigatePrevMistake();
          break;
        case 'nextMistake':
          navigateNextMistake();
          break;
        case 'back':
          navigateBack();
          break;
        case 'forward':
          navigateForward();
          break;
      }
    },
    [isInsertMode, navigateBack, navigateForward, navigateNextMistake, navigatePrevMistake]
  );

  useEffect(() => {
    writeLocalStorage(MINIMAP_STORAGE_KEY, String(showMinimap));
  }, [showMinimap]);

  useEffect(() => {
    writeLocalStorage(LAYOUT_DIRECTION_STORAGE_KEY, layoutDirection);
  }, [layoutDirection]);

  useEffect(() => {
    if (!shouldUseWorker || !workerAvailable) return;

    const requestId = ++requestIdRef.current;
    const key = layoutKey;
    const applyFallback = () => {
      if (requestId !== requestIdRef.current) return;
      setWorkerResult({
        key,
        layout: computeMoveTreeLayout(flatTree, layoutDirection),
        status: 'fallback',
      });
    };
    try {
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('../workers/moveTreeLayoutWorker.ts', import.meta.url), {
          type: 'module',
        });
      }
      const worker = workerRef.current;
      worker.onmessage = (event: MessageEvent<LayoutWorkerResponse>) => {
        const msg = event.data;
        if (msg.requestId !== requestIdRef.current) return;
        if (msg.ok) {
          setWorkerResult({ key, layout: msg.layout, status: 'worker' });
          return;
        }
        applyFallback();
      };
      worker.onerror = () => {
        applyFallback();
      };
      worker.postMessage({ requestId, items: flatTree, direction: layoutDirection });
    } catch {
      queueMicrotask(applyFallback);
    }
    // Keyed on `layoutKey`, not on `flatTree`. The flat tree is rebuilt on every
    // navigation -- `revealAncestorIds` is a new Set each time -- so listing it
    // here sent a worker round trip per step instead of per change of shape,
    // and 30 quick steps through a game were enough for React to report
    // "Maximum update depth exceeded" from the setState below. `layoutKey`
    // already carries everything the layout depends on: the tree's structure,
    // which collapsed branches are revealed, and the direction.
  }, [flatTree, layoutDirection, layoutKey, shouldUseWorker, workerAvailable]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      if (wheelThrottleRef.current !== null) window.clearTimeout(wheelThrottleRef.current);
    };
  }, []);

  useEffect(() => {
    const container = containerElement;
    if (!container) return;
    let frame: AnimationFrameHandle | null = null;
    const update = () => {
      cancelAnimationFrameSafe(frame);
      frame = requestAnimationFrameSafe(() => {
        frame = null;
        const next = {
          left: container.scrollLeft,
          top: container.scrollTop,
          width: container.clientWidth || EMPTY_VIEWPORT.width,
          height: container.clientHeight || EMPTY_VIEWPORT.height,
        };
        setViewport((prev) =>
          prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height
            ? prev
            : next
        );
      });
    };

    update();
    container.addEventListener('scroll', update, { passive: true });
    const ResizeObserverConstructor = getResizeObserverConstructor();
    const resizeObserver = ResizeObserverConstructor ? new ResizeObserverConstructor(update) : null;
    resizeObserver?.observe(container);
    return () => {
      cancelAnimationFrameSafe(frame);
      container.removeEventListener('scroll', update);
      resizeObserver?.disconnect();
    };
  }, [containerElement]);

  // Centre when the current move changes or when the tree first has a layout
  // to centre in -- not on every layout recompute, which during analysis
  // happens up to four times a second and used to drag the tree back from
  // wherever the user had scrolled it.
  const hasLayout = layout !== null;
  const centeredRef = useRef<{ nodeId: string; container: HTMLDivElement | null } | null>(null);
  const centeredAtRef = useRef(0);
  useEffect(() => {
    if (!hasLayout) return;
    const last = centeredRef.current;
    if (last && last.nodeId === currentNode.id && last.container === containerElement) return;
    /**
     * A smooth scroll is worth it for a deliberate step and costs nothing.
     * Held down, it is a different thing: each step starts an animation the
     * next one interrupts, and every frame of every one of them fires a scroll
     * event that schedules a viewport update and re-renders the tree. In a
     * profile of 60 steps those two -- the scroll and the update it drives --
     * were the top two entries in app code.
     *
     * So: smooth when the last centre has had time to finish, instant when the
     * moves are arriving faster than the animation can play.
     */
    const now = nowMs();
    const rapid = now - centeredAtRef.current < RAPID_NAVIGATION_MS;
    // Marked done only once it has happened. A large tree keeps its previous
    // layout on screen while the worker computes the next, and a move that
    // layout does not hold -- one just revealed from a folded branch -- could
    // not be centred yet; marking it anyway meant the new layout never was.
    if (!centerCurrentNode(last && !rapid ? preferredScrollBehavior() : 'auto')) return;
    centeredRef.current = { nodeId: currentNode.id, container: containerElement };
    centeredAtRef.current = now;
  }, [centerCurrentNode, containerElement, currentNode.id, hasLayout]);

  const visible = useMemo(() => (layout ? getVisibleMoveTreeItems(layout, viewport) : null), [layout, viewport]);
  const minimapViewport = useMemo(
    () => (layout ? getMoveTreeMinimapViewportRect(layout, viewport, MINIMAP_SIZE) : null),
    [layout, viewport]
  );
  const minimapTransform = useMemo(() => (layout ? getMoveTreeMinimapTransform(layout, MINIMAP_SIZE) : null), [layout]);
  const shouldRenderMinimap = useMemo(
    () => (layout ? shouldShowMoveTreeMinimap(layout, viewport, MINIMAP_SIZE) : false),
    [layout, viewport]
  );

  // The minimap draws every node and edge. It used to be rebuilt on each
  // scroll frame, because the viewport rectangle over it changes then; the
  // picture underneath only changes with the layout or the current move.
  const minimapPicture = useMemo(() => {
    if (!layout) return null;
    return (
      <>
        {layout.edges.map((edge) => (
          <polyline key={edge.id} points={edge.points} className="move-tree-minimap-edge" />
        ))}
        {layout.nodes.map((node) => (
          <circle
            key={node.id}
            cx={node.x}
            cy={node.y}
            r={node.id === currentNode.id ? layout.radius + 2 : layout.radius}
            className={[
              'move-tree-minimap-node',
              node.player === 'white' ? 'white' : node.player === 'black' ? 'black' : 'root',
              node.id === currentNode.id ? 'current' : '',
            ].join(' ')}
          />
        ))}
      </>
    );
  }, [currentNode.id, layout]);

  const handleMinimapClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const container = containerRef.current;
    if (!container || !layout || !minimapTransform) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const { scale, offsetX, offsetY } = minimapTransform;
    const x = Math.max(0, Math.min(layout.width, (event.clientX - rect.left - offsetX) / scale));
    const y = Math.max(0, Math.min(layout.height, (event.clientY - rect.top - offsetY) / scale));
    container.scrollTo({
      left: Math.max(0, x - container.clientWidth / 2),
      top: Math.max(0, y - container.clientHeight / 2),
      behavior: preferredScrollBehavior(),
    });
  };
  const handleMinimapKeyDown = (event: React.KeyboardEvent<SVGSVGElement>) => {
    const container = containerRef.current;
    if (!container || !layout) return;

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      centerCurrentNode();
      return;
    }

    const nextScroll = getMoveTreeMinimapKeyboardScroll(layout, viewport, event.key);
    if (!nextScroll) return;
    event.preventDefault();
    event.stopPropagation();
    container.scrollTo({ ...nextScroll, behavior: preferredScrollBehavior() });
  };
  const nextLayoutDirection = layoutDirection === 'horizontal' ? 'vertical' : 'horizontal';
  const layoutDirectionLabel =
    layoutDirection === 'horizontal' ? t('moveTree.layoutVertical') : t('moveTree.layoutHorizontal');
  const centerCurrentLabel = withShortcut(t('moveTree.center'), 'center-move-tree');
  const layoutShortcutLabel = withShortcut(layoutDirectionLabel, 'toggle-move-tree-layout');
  const minimapLabel = withShortcut(showMinimap ? t('moveTree.hideMap') : t('moveTree.showMap'), 'toggle-move-tree-map');

  if (!layout || !visible) {
    return (
      <div ref={setContainerRef} className="relative w-full h-full min-h-28 overflow-auto ui-surface">
        <div className="absolute inset-0 grid place-items-center text-[0.6875rem] uppercase tracking-wide ui-text-muted">
          {t('moveTree.layingOut')}
        </div>
      </div>
    );
  }

  return (
    /* The controls, the map and the layout notice all used to live inside the
       scroller, sticky to its edges. Sticky cannot hold them there: their
       containing block is exactly as wide as the scrollport, so there is no
       room to offset, and a horizontal scroll carried them away with the tree.
       At move 231 of a 231-move game — the view the panel opens on — all three
       sat ~3,700px off-screen. They hang off a shell that does not scroll. */
    <div
      className="move-tree-shell relative flex h-full w-full flex-col ui-surface"
      data-tree-layout={layoutStatus}
    >
      <div className="move-tree-floating-controls">
        <button
          type="button"
          className="move-tree-control-button"
          onClick={() => centerCurrentNode()}
          title={centerCurrentLabel}
          aria-label={centerCurrentLabel}
        >
          <FaCrosshairs size={11} />
        </button>
        <button
          type="button"
          className={['move-tree-control-button', layoutDirection === 'vertical' ? 'active' : ''].join(' ')}
          onClick={() => setLayoutDirection(nextLayoutDirection)}
          title={layoutShortcutLabel}
          aria-label={layoutShortcutLabel}
          aria-pressed={layoutDirection === 'vertical'}
        >
          {layoutDirection === 'horizontal' ? <FaArrowsAltV size={11} /> : <FaArrowsAltH size={11} />}
        </button>
        {hasCollapsedBranches && (
          <button
            type="button"
            className="move-tree-control-button"
            onClick={() => expandAllBranches()}
            title={t('moveTree.expandAll')}
            aria-label={t('moveTree.expandAll')}
          >
            <FaExpandArrowsAlt size={11} />
          </button>
        )}
        {shouldRenderMinimap && (
          <button
            type="button"
            className={['move-tree-control-button', showMinimap ? 'active' : ''].join(' ')}
            onClick={() => setShowMinimap((prev) => !prev)}
            title={minimapLabel}
            aria-label={minimapLabel}
            aria-pressed={showMinimap}
          >
            {showMinimap ? <FaCompressArrowsAlt size={11} /> : <FaMapMarkedAlt size={11} />}
          </button>
        )}
      </div>
      <div
        ref={setContainerRef}
        className="relative min-h-0 w-full flex-1 overflow-auto"
        onWheel={handleWheel}
      >
      <svg
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="tree"
        aria-label={t('sidebar.tree')}
        data-move-tree="true"
      >
        {visible.edges.map((l) => (
          <polyline
            key={l.id}
            className="move-tree-edge"
            points={l.points}
            fill="none"
            strokeWidth="1"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {visible.nodes.map((layoutNode) => {
          const node = nodeById.get(layoutNode.id);
          const isCurrent = layoutNode.id === currentNode.id;
          const isKeyboardFocused = keyboardFocusedNodeId === layoutNode.id;
          const isAutoUndone = layoutNode.autoUndo === true;
          const isRoot = layoutNode.isRoot;
          const isSetupNode = !isRoot && !layoutNode.player;
          const isBlack = layoutNode.player === 'black';
          // 'transparent' rather than 'none': both paint nothing, but a shape
          // filled 'none' does not hit-test its interior, which left the root's
          // whole disc dead and only its 1px ring able to jump back to move 0.
          const fill = isRoot ? 'transparent' : isSetupNode ? '#64748B' : isBlack ? '#0B0B0B' : '#F9FAFB';
          // The two stone colours are stone colours: a black stone is black on
          // every theme, and its outline is the white one. The root is not a
          // stone -- it is a ring marking the start of the game, and drawn in
          // the same grey as the connectors it sits on, so it follows them.
          const stroke = isRoot ? 'var(--tree-edge)' : isSetupNode ? '#F9FAFB' : isBlack ? '#F9FAFB' : '#0B0B0B';
          const markers = getMoveTreeNodeMarkers(node, mistakeThreshold);
          const markerRadius = Math.max(2, Math.min(3.25, layout.radius * 0.22));
          const markerGap = markerRadius * 2.35;
          const markerY = layoutNode.y + layout.radius * 0.62;
          const markerStartX = layoutNode.x - ((markers.length - 1) * markerGap) / 2;
          const markerLabels = markers.map((marker) => moveTreeNodeMarkerLabel(marker, t.locale));
          const markerTitle = joinParts(markerLabels);
          // What the node is called on screen; `layoutNode.label` is the
          // layout's own English name, kept as the test hook below.
          const setupStones = node ? moveTreeSetupStoneCount(node) : 0;
          const nodeLabel = isRoot
            ? t('moveTree.root')
            : isSetupNode
              ? setupStones > 0 ? t('moveTree.setup', { count: setupStones }) : t('moveTree.node')
              : layoutNode.label;

          const selectableNode = !isInsertMode && node ? node : null;
          const collapsedCount = layoutNode.collapsedCount;
          const isCollapsed = collapsedCount > 0;
          const collapsedLabel = isCollapsed
            ? t.plural('moveTree.expandHidden', collapsedCount, { count: collapsedCount })
            : '';
          const stubLength = Math.max(10, layout.xStep * 0.62);
          const stubX = layoutDirection === 'horizontal' ? layoutNode.x + stubLength : layoutNode.x;
          const stubY = layoutDirection === 'horizontal' ? layoutNode.y : layoutNode.y + stubLength;
          const keyboardLabel = joinParts([
            isRoot || isSetupNode ? nodeLabel : t('moveTree.move', { label: layoutNode.label }),
            markerTitle,
            isCurrent ? t('moveTree.currentMove') : '',
            isCollapsed ? t.plural('moveTree.hiddenMoves', collapsedCount, { count: collapsedCount }) : '',
          ].filter(Boolean));

          const handleKeyDown = (event: React.KeyboardEvent<SVGGElement>) => {
            if (!selectableNode) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              selectTreeNode(selectableNode, true);
              return;
            }
            if (!isMoveTreeKeyboardNavigationKey(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const target = getMoveTreeKeyboardTarget({
              node: selectableNode,
              root: rootNode,
              direction: layoutDirection,
              key: event.key,
            });
            if (target) selectTreeNode(target, true);
          };

          return (
            <g
              key={layoutNode.id}
              ref={(element) => setNodeElementRef(layoutNode.id, element)}
              role="treeitem"
              aria-label={keyboardLabel}
              aria-current={isCurrent ? 'true' : undefined}
              aria-expanded={isCollapsed ? false : undefined}
              aria-level={layoutNode.gridX + 1}
              tabIndex={selectableNode && isCurrent ? 0 : -1}
              data-move-tree-node="true"
              data-move-tree-node-current={isCurrent ? 'true' : undefined}
              data-move-tree-node-label={layoutNode.label}
              style={{ cursor: selectableNode ? 'pointer' : 'default', outline: 'none' }}
              onClick={() => {
                if (selectableNode) selectTreeNode(selectableNode);
              }}
              onFocus={() => setKeyboardFocusedNodeId(layoutNode.id)}
              onBlur={() => setKeyboardFocusedNodeId((id) => (id === layoutNode.id ? null : id))}
              onKeyDown={handleKeyDown}
            >
              {isAutoUndone && (
                <circle cx={layoutNode.x} cy={layoutNode.y} r={layout.radius + 4} fill="none" stroke="#EF4444" strokeWidth="2" />
              )}
              {markers.includes('best') && !isCurrent && (
                <circle cx={layoutNode.x} cy={layoutNode.y} r={layout.radius + 3} className="move-tree-node-halo-best" />
              )}
              {isKeyboardFocused && (
                <circle
                  cx={layoutNode.x}
                  cy={layoutNode.y}
                  r={layout.radius + 10}
                  className="move-tree-keyboard-focus"
                />
              )}
              {isCurrent && (
                <circle className="move-tree-node-ring-current" cx={layoutNode.x} cy={layoutNode.y} r={layout.radius + 7} />
              )}
              <circle
                cx={layoutNode.x}
                cy={layoutNode.y}
                r={layout.radius}
                fill={fill}
                // Through style, not the attribute: a presentation attribute
                // takes a colour, not a var(). Nothing styles this circle from
                // CSS, so the precedence is the same either way.
                style={{ stroke }}
                strokeWidth="1"
              >
                <title>{markerTitle ? t('moveTree.nodeTitle', { label: nodeLabel, marks: markerTitle }) : nodeLabel}</title>
              </circle>
              {markers.map((marker, index) => (
                <circle
                  key={marker}
                  cx={markerStartX + index * markerGap}
                  cy={markerY}
                  r={markerRadius}
                  className={['move-tree-node-marker', marker].join(' ')}
                >
                  <title>{markerLabels[index]}</title>
                </circle>
              ))}
              {isCollapsed && (
                <g
                  className="move-tree-collapsed-stub"
                  data-move-tree-collapsed="true"
                  data-move-tree-collapsed-count={collapsedCount}
                  role="button"
                  tabIndex={-1}
                  aria-label={collapsedLabel}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleBranchCollapse(layoutNode.id);
                  }}
                >
                  <line
                    x1={layoutNode.x}
                    y1={layoutNode.y}
                    x2={stubX}
                    y2={stubY}
                    className="move-tree-collapsed-stub-line"
                  />
                  <circle
                    cx={stubX}
                    cy={stubY}
                    r={Math.max(11, layout.radius * 2.1)}
                    className="move-tree-collapsed-stub-hit"
                  />
                  <circle cx={stubX} cy={stubY} r={layout.radius * 0.9} className="move-tree-collapsed-stub-dot" />
                  <text
                    x={stubX}
                    y={stubY}
                    className="move-tree-collapsed-stub-count"
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {collapsedCount > 99 ? '99+' : collapsedCount}
                  </text>
                  <title>{collapsedLabel}</title>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {flatTree.length === 1 && (
        <div className="move-tree-empty-state" data-move-tree-empty-state="true">
          <div className="move-tree-empty-state-content">
            <FaProjectDiagram size={22} aria-hidden="true" />
            <div className="move-tree-empty-state-title">{t('moveTree.emptyTitle')}</div>
            <p>{t('moveTree.emptyBody')}</p>
            {onSelectNode && (
              <button
                type="button"
                className="move-tree-empty-state-action"
                onClick={() => onSelectNode(rootNode)}
              >
                {t('moveTree.playFirst')}
              </button>
            )}
          </div>
        </div>
      )}
      </div>
      {/* Both float over the tree from a zero-height strip, so they take no row
          of it and cannot be carried off by its sideways scroll. Sticky so they
          stay put when the pane itself scrolls, which it does in the vertical
          tree layout. */}
      <div className="move-tree-overlay-strip">
      {layoutStatus === 'working' && (
        <div className="move-tree-layout-notice">
          {t('moveTree.layingOutNodes', { count: flatTree.length })}
        </div>
      )}
      {showMinimap && shouldRenderMinimap && minimapViewport && minimapTransform && (
        <div
          className="move-tree-minimap"
          data-move-tree-minimap="true"
          data-wheel-navigation-ignore="true"
        >
          <svg
            width={MINIMAP_SIZE.width}
            height={MINIMAP_SIZE.height}
            viewBox={`0 0 ${MINIMAP_SIZE.width} ${MINIMAP_SIZE.height}`}
            onClick={handleMinimapClick}
            onKeyDown={handleMinimapKeyDown}
            tabIndex={0}
            role="group"
            aria-roledescription={t('moveTree.minimapRole')}
            aria-label={t('moveTree.minimapLabel')}
          >
            <rect x="0" y="0" width={MINIMAP_SIZE.width} height={MINIMAP_SIZE.height} rx="6" className="move-tree-minimap-bg" />
            <g transform={`translate(${minimapTransform.offsetX} ${minimapTransform.offsetY}) scale(${minimapTransform.scale})`}>
              {minimapPicture}
            </g>
            <rect
              x={minimapViewport.x}
              y={minimapViewport.y}
              width={minimapViewport.width}
              height={minimapViewport.height}
              rx="3"
              className="move-tree-minimap-viewport"
            />
          </svg>
        </div>
      )}
      </div>
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const MoveTree = React.memo(MoveTreeView);
