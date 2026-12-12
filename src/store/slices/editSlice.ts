/**
 * Editing the record: edit and insert modes, setup stones, markup, drawings
 * and notes, framing a problem, deleting and pruning branches, copy and
 * paste, and undo and redo of all of it (shared/editHistory).
 */
import type { StateCreator } from 'zustand';
import type { Player, BoardDrawing, GameNode, EditTool } from '../../types';
import { coordinateToSgf } from '../../utils/sgf';
import { createEmptyBoard, getMaxHandicap } from '../../utils/boardSize';
import { analysisQueue } from '../../utils/analysisQueue';
import { getActiveChild, rememberActiveBranchPath } from '../../utils/branchNavigation';
import { isNodeDescendantOf } from '../../utils/moveTreeCollapse';
import { buildTsumegoFrame, canFrameAsTsumego } from '../../utils/tsumegoFrame';
import { clampTsumegoFrameMargin } from '../../utils/tsumegoFrameOptions';
import { isSuicideLegal, rulesOf } from '../../utils/goRules';
import {
  findNodeById,
  type BranchClipboardNode,
  type SegmentProperty,
  moveKey,
  createChildForMove,
  cloneNodeProperties,
  cloneDrawings,
  applySetupPropsToNode,
  ensureNodeProperties,
  MARKER_PROPERTIES,
  SEGMENT_PROPERTIES,
  addUniqueValue,
  editToolToMarkerProperty,
  removeValue,
  removeMarkupCoord,
  nextAlphaLabel,
  nextNumberLabel,
  hasMarkupCoord,
  cloneBoard,
  nextAlternateSetupStone,
  removeSetupCoord,
  clearAnalysisInSubtree,
  rebuildDescendants,
  hasSetupCoord,
  SETUP_PROPERTIES,
  removeSetupProperties,
  replayChildMove,
  getBoardSizeFromBoard,
  applyHandicapStones,
  createNode,
  cloneGameState,
  normalizeRegionOfInterest,
  countNodes,
  copyBranchSnapshot,
  countClipboardNodes,
  pasteBranchSnapshot,
} from '../gameTree';
import {
  clearEditHistory,
  pushEditHistory,
  repathPins,
  editUndoStack,
  captureEditHistory,
  editHistoryCounts,
  editRedoStack,
  EDIT_HISTORY_LIMIT,
  restoreEditHistory,
} from './shared/editHistory';
import { runTokens, scheduleAnalysis } from './shared/runState';
import { currentTranslator } from '../../i18n/useT';
import type { Translator } from '../../i18n/translate';
import type { GameStoreGet, GameStoreSet, GameStore } from './types';

/** A setup edit's message, then how many later nodes it pruned, if any. */
const withPrunedNote = (t: Translator, message: string, pruned: number): string =>
  t.sentences(message, pruned > 0 && t.plural('store.edit.pruned', pruned, { count: pruned }));

/**
 * After a setup edit changed the stones on the board: the analysis in flight
 * was for the old position and would land on the new one by node id, and
 * nothing asked for a fresh read (Layout's effect keys on the node id, which
 * did not change). Cancel the old, request the new.
 */
const afterBoardEdit = (get: GameStoreGet, set: GameStoreSet): void => {
  analysisQueue.cancelGroup('interactive');
  analysisQueue.cancelGroup('tenuki');
  runTokens.tenuki++;
  const state = get();
  // The token bump stops a pending answer from landing, but the pending
  // marker itself stayed -- "Checking..." for good -- and a finished price
  // stayed drawn over stones the edit had changed. Drop it for the edited
  // position and everything below it.
  const tenuki = state.tenukiAnalysis;
  if (tenuki) {
    const tenukiNode = findNodeById(state.rootNode, tenuki.nodeId);
    if (!tenukiNode || tenukiNode === state.currentNode || isNodeDescendantOf(tenukiNode, state.currentNode)) {
      set({ tenukiAnalysis: null });
    }
  }
  if (state.isAnalysisMode && !state.isSelfplayToEnd) {
    scheduleAnalysis(() => void get().runAnalysis({ force: true }), 0);
  }
};

export type ApplyEditToolOptions = {
  paintOnly?: boolean;
};

export interface EditSlice {
  isInsertMode: boolean;
  insertAfterNodeId: string | null; // Main-branch continuation to copy after insert.
  insertAnchorNodeId: string | null; // Where insert mode started.
  isEditMode: boolean;
  editTool: EditTool;
  copiedBranch: BranchClipboardNode | null;
  editUndoCount: number;
  editRedoCount: number;
  deleteCurrentNode: () => void;
  pruneCurrentBranch: () => void;
  undoEdit: () => void;
  redoEdit: () => void;
  copyCurrentBranch: () => void;
  pasteCopiedBranch: () => void;
  toggleInsertMode: () => void;
  toggleEditMode: () => void;
  setEditTool: (tool: EditTool) => void;
  applyEditTool: (x: number, y: number, options?: ApplyEditToolOptions) => void;
  toggleBoardPointMarkup: (x: number, y: number) => void;
  clearCurrentNodeSetupStones: () => void;
  applySetupStones: (stones: Array<{ x: number; y: number; player: Player | null }>) => number;
  frameAsTsumego: (opts: { margin: number; koAllowed: boolean }) => void;
  clearCurrentNodeAnnotations: () => void;
  addSegmentMarkup: (prop: SegmentProperty, sx: number, sy: number, ex: number, ey: number) => void;
  addNodeDrawing: (drawing: BoardDrawing) => void;
  clearNodeDrawings: () => void;
  setCurrentNodeNote: (note: string) => void;
  /** Write a note onto a node that is no longer the current one; see `getNoteDraftRescue`. */
  setNodeNote: (nodeId: string, note: string) => void;
}

export const createEditSlice: StateCreator<GameStore, [], [], EditSlice> = (set, get) => ({
  isInsertMode: false,
  insertAfterNodeId: null,
  insertAnchorNodeId: null,
  isEditMode: false,
  editTool: 'setup-black',
  copiedBranch: null,
  editUndoCount: 0,
  editRedoCount: 0,

  toggleInsertMode: () => {
    const s = get();
    if (!s.isInsertMode) {
      if (s.currentNode.children.length === 0) {
        const notification = { message: currentTranslator()('store.insert.noContinuation'), type: 'error' as const };
        set({ notification });
        return;
      }
      const insertAfter = getActiveChild(s.currentNode, s.activeBranchChildIds);
      if (!insertAfter) {
        const notification = { message: currentTranslator()('store.insert.noContinuation'), type: 'error' as const };
        set({ notification });
        return;
      }
      set((state) => ({
        isInsertMode: true,
        insertAfterNodeId: insertAfter.id,
        insertAnchorNodeId: state.currentNode.id,
        treeVersion: state.treeVersion + 1,
      }));
      return;
    }

    const insertAfterId = s.insertAfterNodeId;
    const anchorId = s.insertAnchorNodeId;
    if (!insertAfterId || !anchorId) {
      set({ isInsertMode: false, insertAfterNodeId: null, insertAnchorNodeId: null });
      return;
    }

    const insertAfter = findNodeById(s.rootNode, insertAfterId);
    const anchor = findNodeById(s.rootNode, anchorId);
    if (!insertAfter || !anchor || insertAfter.parent?.id !== anchor.id) {
      set({ isInsertMode: false, insertAfterNodeId: null, insertAnchorNodeId: null, treeVersion: s.treeVersion + 1 });
      return;
    }

    if (s.currentNode.id === anchor.id) {
      set((state) => ({
        isInsertMode: false,
        insertAfterNodeId: null,
        insertAnchorNodeId: null,
        treeVersion: state.treeVersion + 1,
      }));
      return;
    }

    // Copy continuation from insertAfter down its mainline onto the inserted branch.
    const insertedMoves = new Set<string>();
    let numInserted = 0;
    {
      const above = new Set<string>();
      let n: GameNode | null = insertAfter;
      while (n) {
        above.add(n.id);
        n = n.parent;
      }
      let cur: GameNode | null = s.currentNode;
      while (cur && !above.has(cur.id)) {
        if (cur.move) {
          insertedMoves.add(moveKey(cur.move));
          numInserted += 1;
        }
        cur = cur.parent;
      }
    }

    // How much continuation there is to carry over, so a copy that stops short
    // can be reported rather than left as a branch that simply ends.
    let numToCopy = 0;
    {
      let from: GameNode | null = insertAfter;
      while (from?.move) {
        if (!insertedMoves.has(moveKey(from.move))) numToCopy += 1;
        from = getActiveChild(from, s.activeBranchChildIds);
      }
    }

    let numCopied = 0;
    let from: GameNode | null = insertAfter;
    let to: GameNode = s.currentNode;

    while (from) {
      const move = from.move;
      if (!move) break;
      if (!insertedMoves.has(moveKey(move))) {
        const child = createChildForMove(to, move, isSuicideLegal(s.settings.gameRules), rulesOf(s.settings.gameRules).ko, s.settings.gameRules);
        if (!child) break;
        // The copy carries the move's comment, markup and drawings, as
        // KaTrain's insert mode copies each node's properties; bare copies
        // lost them, for good once the original line was deleted. Analysis
        // stays behind: the inserted moves changed the position it was for.
        child.properties = cloneNodeProperties(from.properties);
        delete child.properties.KT;
        delete child.properties.KA;
        if (from.note) child.note = from.note;
        const drawings = cloneDrawings(from.drawings);
        if (drawings) child.drawings = drawings;
        applySetupPropsToNode(child, child.properties);
        to = child;
        numCopied++;
      }
      from = getActiveChild(from, s.activeBranchChildIds);
    }

    /**
     * Say so when the continuation did not come with it.
     *
     * Each copied move keeps its own colour, so an *odd* number of inserted
     * moves puts the whole rest of the game on the wrong side: the first copy
     * is refused, the loop breaks, and the inserted branch stops dead at the
     * move just played. Measured before this: inserting one move copied 0 of 5
     * continuation moves -- and reported nothing at all, because the message
     * was written only for the success case, so the previous toast was left
     * standing and the operation looked like it had worked. The moves are all
     * still on the original branch, so nothing is lost; what was missing was
     * any way to find out it had not worked.
     */
    const numMissing = numToCopy - numCopied;
    const t = currentTranslator();
    const notification = numMissing > 0
      ? {
        message: numInserted % 2 === 1
          ? t.plural(numToCopy === 1 ? 'store.insert.endedParitySingle' : 'store.insert.endedParity', numInserted, {
            count: numInserted,
            missing: numMissing,
            total: numToCopy,
          })
          : t.plural('store.insert.endedMissing', numToCopy, { count: numToCopy, missing: numMissing }),
        type: 'error' as const,
      }
      : numCopied > 0 ? { message: t.plural('store.insert.endedCopied', numCopied, { count: numCopied }), type: 'info' as const } : null;
    set((state) => ({
      ...clearEditHistory(),
      isInsertMode: false,
      insertAfterNodeId: null,
      insertAnchorNodeId: null,
      treeVersion: state.treeVersion + 1,
      notification: notification ?? state.notification,
    }));
  },

  toggleEditMode: () =>
    set((state) => ({
      isEditMode: !state.isEditMode,
      isSelectingRegionOfInterest: false,
      notification: !state.isEditMode
        ? { message: currentTranslator()('store.edit.on'), type: 'info' }
        : null,
    })),

  setEditTool: (tool) =>
    set(() => ({
      editTool: tool,
      isEditMode: true,
      isSelectingRegionOfInterest: false,
    })),

  clearCurrentNodeAnnotations: () =>
    set((state) => {
      const props = ensureNodeProperties(state.currentNode);
      const clearKeys = [...MARKER_PROPERTIES, ...SEGMENT_PROPERTIES, 'LB'];
      const changed = clearKeys.some((key) => !!props[key]?.length);
      if (!changed) return {};
      const history = pushEditHistory(state);
      for (const key of clearKeys) delete props[key];
      return {
        ...history,
        treeVersion: state.treeVersion + 1,
        notification: { message: currentTranslator()('store.edit.clearedMarkup'), type: 'info', undoable: true },
      };
    }),

  addSegmentMarkup: (prop, sx, sy, ex, ey) =>
    set((state) => {
      const boardSize = state.board.length;
      const inRange = (x: number, y: number) => x >= 0 && y >= 0 && x < boardSize && y < boardSize;
      if (!inRange(sx, sy) || !inRange(ex, ey) || (sx === ex && sy === ey)) return {};
      const props = ensureNodeProperties(state.currentNode);
      const value = `${coordinateToSgf(sx, sy)}:${coordinateToSgf(ex, ey)}`;
      if (props[prop]?.includes(value)) return {};
      const history = pushEditHistory(state);
      addUniqueValue(props, prop, value);
      return {
        ...history,
        treeVersion: state.treeVersion + 1,
      };
    }),

  addNodeDrawing: (drawing) =>
    set((state) => {
      if (drawing.points.length < 2) return {};
      const node = state.currentNode;
      const history = pushEditHistory(state);
      node.drawings = [...(node.drawings ?? []), ...cloneDrawings([drawing])!];
      return { ...history, treeVersion: state.treeVersion + 1 };
    }),

  clearNodeDrawings: () =>
    set((state) => {
      const node = state.currentNode;
      if (!node.drawings?.length) return {};
      const history = pushEditHistory(state);
      node.drawings = [];
      return {
        ...history,
        treeVersion: state.treeVersion + 1,
        notification: { message: currentTranslator()('store.edit.clearedDrawings'), type: 'info', undoable: true },
      };
    }),

  applyEditTool: (x, y, options = {}) => {
    const boardBefore = get().board;
    set((state) => {
      const boardSize = state.board.length;
      if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return {};

      const node = state.currentNode;
      const props = ensureNodeProperties(node);
      const coord = coordinateToSgf(x, y);
      const tool = state.editTool;
      const markerProp = editToolToMarkerProperty(tool);

      if (markerProp) {
        const hasSameMarker = props[markerProp]?.includes(coord) ?? false;
        if (hasSameMarker) {
          if (options.paintOnly) return {};
          const history = pushEditHistory(state);
          removeValue(props, markerProp, (value) => value === coord);
          return {
            ...history,
            treeVersion: state.treeVersion + 1,
            notification: { message: currentTranslator()('store.edit.markerRemoved', { marker: markerProp }), type: 'info', undoable: true },
          };
        }

        const history = pushEditHistory(state);
        removeMarkupCoord(props, coord);
        addUniqueValue(props, markerProp, coord);
        return {
          ...history,
          treeVersion: state.treeVersion + 1,
          notification: { message: currentTranslator()('store.edit.markerAdded', { marker: markerProp }), type: 'info', undoable: true },
        };
      }

      if (tool === 'label-alpha' || tool === 'label-number') {
        // A drag that sweeps back over a label keeps it, as it keeps markers;
        // relabelling renamed A and B to E and D on the way past.
        if (options.paintOnly && (props.LB ?? []).some((value) => value.split(':', 1)[0] === coord)) return {};
        const history = pushEditHistory(state);
        removeMarkupCoord(props, coord);
        const label = tool === 'label-alpha' ? nextAlphaLabel(props) : nextNumberLabel(props);
        addUniqueValue(props, 'LB', `${coord}:${label}`);
        return {
          ...history,
          treeVersion: state.treeVersion + 1,
          notification: { message: currentTranslator()('store.edit.labelAdded', { label }), type: 'info', undoable: true },
        };
      }

      if (tool === 'marker-erase') {
        if (!hasMarkupCoord(props, coord)) return {};
        const history = pushEditHistory(state);
        removeMarkupCoord(props, coord);
        return {
          ...history,
          treeVersion: state.treeVersion + 1,
          notification: { message: currentTranslator()('store.edit.markupRemoved'), type: 'info', undoable: true },
        };
      }

      if (tool !== 'setup-black' && tool !== 'setup-white' && tool !== 'setup-alternate' && tool !== 'setup-erase') return {};

      const nextBoard = cloneBoard(node.gameState.board);
      const currentStone = nextBoard[y]?.[x] ?? null;
      const nextStone: Player | null =
        tool === 'setup-black'
          ? 'black'
          : tool === 'setup-white'
            ? 'white'
            : tool === 'setup-alternate'
              ? nextAlternateSetupStone(props, currentStone)
              : null;
      if (currentStone === nextStone) return {};
      const history = pushEditHistory(state);
      nextBoard[y]![x] = nextStone;

      removeSetupCoord(props, coord);
      if (nextStone === 'black') addUniqueValue(props, 'AB', coord);
      else if (nextStone === 'white') addUniqueValue(props, 'AW', coord);
      else addUniqueValue(props, 'AE', coord);

      node.gameState = { ...node.gameState, board: nextBoard };
      node.analysis = null;
      node.analysisVisitsRequested = 0;
      clearAnalysisInSubtree(node);
      const pruned = rebuildDescendants(node, isSuicideLegal(get().settings.gameRules));

      const t = currentTranslator();
      const edited = t(
        nextStone === 'black' ? 'store.edit.setupBlack' : nextStone === 'white' ? 'store.edit.setupWhite' : 'store.edit.setupEmpty'
      );
      return {
        ...history,
        currentNode: node,
        board: node.gameState.board,
        currentPlayer: node.gameState.currentPlayer,
        moveHistory: node.gameState.moveHistory,
        capturedBlack: node.gameState.capturedBlack,
        capturedWhite: node.gameState.capturedWhite,
        analysisData: null,
        treeVersion: state.treeVersion + 1,
        notification: { message: withPrunedNote(t, edited, pruned), type: pruned > 0 ? 'success' : 'info', undoable: true },
      };
    });
    if (get().board !== boardBefore) afterBoardEdit(get, set);
  },

  toggleBoardPointMarkup: (x, y) =>
    set((state) => {
      const boardSize = state.board.length;
      if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return {};

      const node = state.currentNode;
      const props = ensureNodeProperties(node);
      const coord = coordinateToSgf(x, y);

      if (state.isEditMode) {
        if (hasMarkupCoord(props, coord)) {
          const history = pushEditHistory(state);
          removeMarkupCoord(props, coord);
          return {
            ...history,
            treeVersion: state.treeVersion + 1,
            notification: { message: currentTranslator()('store.edit.markupRemoved'), type: 'info', undoable: true },
          };
        }

        const nextBoard = cloneBoard(node.gameState.board);
        const currentStone = nextBoard[y]?.[x] ?? null;
        if (!currentStone && !hasSetupCoord(props, coord)) return {};
        const history = pushEditHistory(state);
        nextBoard[y]![x] = null;
        removeSetupCoord(props, coord);
        addUniqueValue(props, 'AE', coord);

        node.gameState = { ...node.gameState, board: nextBoard };
        node.analysis = null;
        node.analysisVisitsRequested = 0;
        clearAnalysisInSubtree(node);
        const pruned = rebuildDescendants(node, isSuicideLegal(get().settings.gameRules));
        const t = currentTranslator();
        return {
          ...history,
          currentNode: node,
          board: node.gameState.board,
          currentPlayer: node.gameState.currentPlayer,
          moveHistory: node.gameState.moveHistory,
          capturedBlack: node.gameState.capturedBlack,
          capturedWhite: node.gameState.capturedWhite,
          analysisData: null,
          treeVersion: state.treeVersion + 1,
          notification: {
            message: withPrunedNote(t, t('store.edit.setupRemoved'), pruned),
            type: pruned > 0 ? 'success' : 'info',
            undoable: true,
          },
        };
      }

      const hasCross = props.MA?.includes(coord) ?? false;
      if (hasCross) {
        const history = pushEditHistory(state);
        removeValue(props, 'MA', (value) => value === coord);
        return {
          ...history,
          treeVersion: state.treeVersion + 1,
          notification: { message: currentTranslator()('store.edit.crossRemoved'), type: 'info', undoable: true },
        };
      }

      const history = pushEditHistory(state);
      removeMarkupCoord(props, coord);
      addUniqueValue(props, 'MA', coord);
      return {
        ...history,
        treeVersion: state.treeVersion + 1,
        notification: { message: currentTranslator()('store.edit.crossAdded'), type: 'info', undoable: true },
      };
    }),

  clearCurrentNodeSetupStones: () => {
    const boardBefore = get().board;
    set((state) => {
      const node = state.currentNode;
      const props = ensureNodeProperties(node);
      const setupCount = SETUP_PROPERTIES.reduce((total, key) => total + (props[key]?.length ?? 0), 0);
      if (setupCount === 0) return {};
      const history = pushEditHistory(state);
      const removed = removeSetupProperties(props);

      if (node.parent) {
        const rebuilt = replayChildMove(node.parent, node, isSuicideLegal(get().settings.gameRules));
        if (rebuilt) node.gameState = rebuilt;
      } else {
        const boardSize = getBoardSizeFromBoard(node.gameState.board);
        const board = createEmptyBoard(boardSize);
        const handicap = Number.parseInt(props.HA?.[0] ?? '0', 10);
        const safeHandicap = Number.isFinite(handicap) ? Math.max(0, Math.min(handicap, getMaxHandicap(boardSize))) : 0;
        if (safeHandicap > 0) applyHandicapStones(board, boardSize, safeHandicap);
        node.gameState = {
          ...node.gameState,
          board,
        };
      }

      node.analysis = null;
      node.analysisVisitsRequested = 0;
      clearAnalysisInSubtree(node);
      const pruned = rebuildDescendants(node, isSuicideLegal(get().settings.gameRules));
      const t = currentTranslator();
      return {
        ...history,
        currentNode: node,
        board: node.gameState.board,
        currentPlayer: node.gameState.currentPlayer,
        moveHistory: node.gameState.moveHistory,
        capturedBlack: node.gameState.capturedBlack,
        capturedWhite: node.gameState.capturedWhite,
        analysisData: null,
        treeVersion: state.treeVersion + 1,
        notification: {
          message: withPrunedNote(t, t.plural('store.edit.setupCleared', removed, { count: removed }), pruned),
          type: pruned > 0 ? 'success' : 'info',
          undoable: true,
        },
      };
    });
    if (get().board !== boardBefore) afterBoardEdit(get, set);
  },

  applySetupStones: (stones) => {
    let changed = 0;
    set((state) => {
      const boardSize = state.board.length;
      const node = state.currentNode;
      const props = ensureNodeProperties(node);
      const nextBoard = cloneBoard(node.gameState.board);
      const hasChange = stones.some(
        (stone) =>
          stone.x >= 0 &&
          stone.y >= 0 &&
          stone.x < boardSize &&
          stone.y < boardSize &&
          (nextBoard[stone.y]?.[stone.x] ?? null) !== stone.player
      );
      if (!hasChange) return {};
      const history = pushEditHistory(state);

      for (const stone of stones) {
        if (stone.x < 0 || stone.y < 0 || stone.x >= boardSize || stone.y >= boardSize) continue;
        if ((nextBoard[stone.y]?.[stone.x] ?? null) === stone.player) continue;
        const coord = coordinateToSgf(stone.x, stone.y);
        nextBoard[stone.y]![stone.x] = stone.player;
        removeSetupCoord(props, coord);
        if (stone.player === 'black') addUniqueValue(props, 'AB', coord);
        else if (stone.player === 'white') addUniqueValue(props, 'AW', coord);
        else addUniqueValue(props, 'AE', coord);
        changed++;
      }

      if (changed === 0) return {};

      node.gameState = { ...node.gameState, board: nextBoard };
      node.analysis = null;
      node.analysisVisitsRequested = 0;
      clearAnalysisInSubtree(node);
      rebuildDescendants(node, isSuicideLegal(get().settings.gameRules));

      return {
        ...history,
        currentNode: node,
        board: node.gameState.board,
        currentPlayer: node.gameState.currentPlayer,
        moveHistory: node.gameState.moveHistory,
        capturedBlack: node.gameState.capturedBlack,
        capturedWhite: node.gameState.capturedWhite,
        analysisData: null,
        treeVersion: state.treeVersion + 1,
      };
    });
    if (changed > 0) afterBoardEdit(get, set);
    return changed;
  },

  /**
   * KaTrain's F10: wall the current problem off and fill the rest of the board,
   * so the engine reads the life and death instead of shrugging at a nearly
   * empty board. Added as a child node, leaving the bare problem in the tree.
   */
  frameAsTsumego: ({ margin, koAllowed }) => {
    const state = get();
    const board = state.board;
    if (!canFrameAsTsumego(board)) {
      set({ notification: { message: currentTranslator()('store.tsumego.noProblem'), type: 'info' } });
      return;
    }

    const frame = buildTsumegoFrame(board, {
      komi: state.komi,
      blackToPlay: state.currentPlayer === 'black',
      koAllowed,
      // Clamped here as well as in the dialog. The bounds module says it is
      // shared by the UI and the store and it was not: the dialog was the only
      // caller and the only place that held to them, so a margin arriving any
      // other way went straight into `iMin - margin` arithmetic that has no
      // range of its own.
      margin: clampTsumegoFrameMargin(margin),
    });
    if (frame.black.length === 0 && frame.white.length === 0) {
      set({ notification: { message: currentTranslator()('store.tsumego.noRoom'), type: 'info' } });
      return;
    }

    const boardSize = getBoardSizeFromBoard(board);
    set((current) => {
      const parent = current.currentNode;
      const history = pushEditHistory(current);
      const node = createNode(parent, null, cloneGameState(parent.gameState));
      const props: Record<string, string[]> = {};
      if (frame.black.length > 0) props.AB = frame.black.map((p) => coordinateToSgf(p.x, p.y));
      if (frame.white.length > 0) props.AW = frame.white.map((p) => coordinateToSgf(p.x, p.y));
      node.properties = props;
      applySetupPropsToNode(node, props, boardSize);
      parent.children.push(node);

      const total = frame.black.length + frame.white.length;
      return {
        ...history,
        currentNode: node,
        board: node.gameState.board,
        currentPlayer: node.gameState.currentPlayer,
        moveHistory: node.gameState.moveHistory,
        capturedBlack: node.gameState.capturedBlack,
        capturedWhite: node.gameState.capturedWhite,
        analysisData: null,
        activeBranchChildIds: rememberActiveBranchPath(current.activeBranchChildIds, node),
        regionOfInterest: normalizeRegionOfInterest(frame.region, boardSize),
        isAnalysisMode: true,
        treeVersion: current.treeVersion + 1,
        notification: {
          message: currentTranslator().plural('store.tsumego.framed', total, { count: total }),
          type: 'info' as const,
        },
      };
    });
  },

  // Note edits are undoable edits. Unrecorded, "Undo edit" restored a tree
  // snapshot from before them and took the note with it.
  setCurrentNodeNote: (note) =>
    set((state) => {
      if ((state.currentNode.note ?? '') === note) return {};
      const history = pushEditHistory(state);
      state.currentNode.note = note;
      return { ...history, treeVersion: state.treeVersion + 1 };
    }),

  setNodeNote: (nodeId, note) =>
    set((state) => {
      const node = findNodeById(state.rootNode, nodeId);
      // The node can be gone -- a branch deleted while its note was open.
      if (!node || (node.note ?? '') === note) return {};
      const history = pushEditHistory(state);
      node.note = note;
      return { ...history, treeVersion: state.treeVersion + 1 };
    }),

  deleteCurrentNode: () => set((state) => {
      const node = state.currentNode;
      if (!node.parent) return {};

      const history = pushEditHistory(state);
      const parent = node.parent;
      const idx = parent.children.findIndex((c) => c.id === node.id);
      if (idx >= 0) parent.children.splice(idx, 1);

      return {
          ...history,
          ...repathPins(state.rootNode, state.pinnedVariations),
          currentNode: parent,
          board: parent.gameState.board,
          currentPlayer: parent.gameState.currentPlayer,
          moveHistory: parent.gameState.moveHistory,
          capturedBlack: parent.gameState.capturedBlack,
          capturedWhite: parent.gameState.capturedWhite,
          analysisData: parent.analysis || null,
          treeVersion: state.treeVersion + 1,
      };
  }),

  pruneCurrentBranch: () => set((state) => {
      let removedNodes = 0;
      let node: GameNode | null = state.currentNode;
      while (node && node.parent) {
          const parent: GameNode = node.parent;
          const keptNode = node;
          const siblings = parent.children.filter((child) => child.id !== keptNode.id);
          removedNodes += siblings.reduce((total, child) => total + countNodes(child), 0);
          node = parent;
      }

      if (removedNodes === 0) {
          return { notification: { message: currentTranslator()('store.branch.noOthers'), type: 'info' } };
      }

      const history = pushEditHistory(state);
      node = state.currentNode;
      while (node && node.parent) {
          const parent: GameNode = node.parent;
          const keptNode = node;
          if (parent.children.length > 1) parent.children = [keptNode];
          node = parent;
      }

      return {
          ...history,
          ...repathPins(state.rootNode, state.pinnedVariations),
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, state.currentNode),
          notification: {
              message: currentTranslator().plural('store.branch.pruned', removedNodes, { count: removedNodes }),
              type: 'success',
          },
          treeVersion: state.treeVersion + 1,
      };
  }),

  undoEdit: () => {
      if (editUndoStack.length === 0) {
          set({ notification: { message: currentTranslator()('toast.noUndo'), type: 'info' } });
          return;
      }
      // The tree about to be restored is a clone with the same node ids, so
      // a running review would keep writing into the discarded one; stop it.
      runTokens.continuous++;
      runTokens.selfplay++;
      runTokens.gameAnalysis++;
      analysisQueue.cancelWhere(() => true, 'Undo edit');
      set((state) => {
          const current = captureEditHistory(state);
          const previous = editUndoStack.pop();
          if (!previous) return editHistoryCounts();
          editRedoStack.push(current);
          if (editRedoStack.length > EDIT_HISTORY_LIMIT) editRedoStack.shift();
          const restored = restoreEditHistory(previous, state);
          return {
              ...restored,
              ...repathPins(restored.rootNode, state.pinnedVariations),
              ...editHistoryCounts(),
              notification: { message: currentTranslator()('store.edit.undid'), type: 'success' },
          };
      });
  },

  redoEdit: () => {
      if (editRedoStack.length === 0) {
          set({ notification: { message: currentTranslator()('toast.noRedo'), type: 'info' } });
          return;
      }
      // The tree about to be restored is a clone with the same node ids, so
      // a running review would keep writing into the discarded one; stop it.
      runTokens.continuous++;
      runTokens.selfplay++;
      runTokens.gameAnalysis++;
      analysisQueue.cancelWhere(() => true, 'Redo edit');
      set((state) => {
          const current = captureEditHistory(state);
          const next = editRedoStack.pop();
          if (!next) return editHistoryCounts();
          editUndoStack.push(current);
          if (editUndoStack.length > EDIT_HISTORY_LIMIT) editUndoStack.shift();
          const restored = restoreEditHistory(next, state);
          return {
              ...restored,
              ...repathPins(restored.rootNode, state.pinnedVariations),
              ...editHistoryCounts(),
              notification: { message: currentTranslator()('store.edit.redid'), type: 'success' },
          };
      });
  },

  copyCurrentBranch: () => set((state) => {
      if (!state.currentNode.parent || !state.currentNode.move) {
          return { notification: { message: currentTranslator()('store.branch.selectToCopy'), type: 'info' } };
      }
      const copiedBranch = copyBranchSnapshot(state.currentNode);
      const nodes = countClipboardNodes(copiedBranch);
      return {
          copiedBranch,
          notification: {
              message: currentTranslator().plural('store.branch.copied', nodes, { count: nodes }),
              type: 'success',
          },
      };
  }),

  pasteCopiedBranch: () => set((state) => {
      const source = state.copiedBranch;
      if (!source) {
          return { notification: { message: currentTranslator()('store.branch.nothingToPaste'), type: 'info' } };
      }
      const pasted = pasteBranchSnapshot(state.currentNode, source, isSuicideLegal(state.settings.gameRules));
      if (!pasted) {
          return { notification: { message: currentTranslator()('store.branch.cannotPaste'), type: 'error' } };
      }
      const history = pushEditHistory(state);
      state.currentNode.children.push(pasted);
      // A branch replayed somewhere else can run into stones that were not
      // there when it was copied, and pasteBranchSnapshot drops those moves
      // along with everything under them. Count what actually landed, and say
      // so when part of the branch did not survive the move.
      const nodes = countNodes(pasted);
      const copied = countClipboardNodes(source);
      const dropped = copied - nodes;
      const t = currentTranslator();
      return {
          ...history,
          currentNode: pasted,
          board: pasted.gameState.board,
          currentPlayer: pasted.gameState.currentPlayer,
          moveHistory: pasted.gameState.moveHistory,
          capturedBlack: pasted.gameState.capturedBlack,
          capturedWhite: pasted.gameState.capturedWhite,
          analysisData: pasted.analysis || null,
          activeBranchChildIds: rememberActiveBranchPath(state.activeBranchChildIds, pasted),
          treeVersion: state.treeVersion + 1,
          notification: dropped > 0
              ? {
                  message: t.plural('store.branch.pastedPart', dropped, { count: dropped, nodes, copied }),
                  type: 'info' as const,
              }
              : {
                  message: t.plural('store.branch.pasted', nodes, { count: nodes }),
                  type: 'success' as const,
              },
      };
  }),
});
