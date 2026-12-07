/**
 * Game-tree helpers the store uses: building, cloning and replaying nodes,
 * SGF setup and markup properties, komi and handicap on the root, and
 * branch copy and paste. All pure functions of the nodes they are given; the
 * store keeps every piece of mutable state.
 */
import {
  DEFAULT_BOARD_SIZE,
  type GameRules,
  type GameState,
  type BoardState,
  type Player,
  type BoardDrawing,
  type GameNode,
  type Move,
  type CandidateMove,
  type RegionOfInterest,
  type BoardSize,
  type EditTool,
} from '../types';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties } from '../utils/gameLogic';
import { coordinateToSgf, expandSgfPointList } from '../utils/sgf';
import { getHandicapPoints, getMaxHandicap, normalizeBoardSize } from '../utils/boardSize';
import { makeGameStateAnalysisPositionKey } from '../utils/analysisPositionKey';
import { analysisQueue } from '../utils/analysisQueue';
import { rulesFromSgf, rulesToSgf, type KoRule } from '../utils/goRules';
import { koReferenceBoard } from '../utils/positionHistory';
import { lineViolatesSuperko, repetitionHistoryForNode } from '../utils/treeSuperko';
import { appendMove } from '../utils/moveHistory';

export type BranchClipboardNode = {
  move: Move | null;
  properties: Record<string, string[]>;
  endState: string | null;
  timeUsedSeconds: number;
  note: string;
  aiThoughts: string;
  drawings?: BoardDrawing[];
  children: BranchClipboardNode[];
};


export const createEmptyTerritory = (boardSize: number): number[][] =>
  Array.from({ length: boardSize }, () => Array.from({ length: boardSize }, () => 0));

export const getBoardSizeFromBoard = (board: BoardState): BoardSize =>
  normalizeBoardSize(board.length, DEFAULT_BOARD_SIZE);

export const applyHandicapStones = (board: BoardState, boardSize: BoardSize, handicap: number): void => {
  const points = getHandicapPoints(boardSize, handicap);
  for (const [x, y] of points) {
    if (x >= 0 && x < boardSize && y >= 0 && y < boardSize) {
      board[y]![x] = 'black';
    }
  }
};


export const rulesToSgfRu = (rules: GameRules): string => rulesToSgf(rules);

export const parseSgfRu = (ru: string | undefined): GameRules | null => rulesFromSgf(ru);

export const ownershipToTerritoryGrid = (ownership: ArrayLike<number>, boardSize: number): number[][] => {
  const territory: number[][] = Array(boardSize)
    .fill(0)
    .map(() => Array(boardSize).fill(0));
  for (let y = 0; y < boardSize; y++) {
    for (let x = 0; x < boardSize; x++) {
      const v = ownership[y * boardSize + x];
      territory[y][x] = typeof v === 'number' ? v : 0;
    }
  }
  return territory;
};

export const isPassMove = (m: Move | null | undefined): boolean => !!m && (m.x < 0 || m.y < 0);

export const moveKey = (m: Move): string => `${m.player}:${m.x},${m.y}`;

const collectNodesInTree = (root: GameNode): GameNode[] => {
  const out: GameNode[] = [];
  const stack: GameNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop()!;
    out.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return out;
};

const nodeMoveIndex = (node: GameNode): number => node.gameState.moveHistory.length - 1;

export const nodeIsInMoveRange = (node: GameNode, moveRange: [number, number] | null): boolean => {
  if (!moveRange) return true;
  const moveIndex = nodeMoveIndex(node);
  return moveIndex >= moveRange[0] && moveIndex <= moveRange[1];
};

export const nodeIsParentOfMoveInRange = (node: GameNode, moveRange: [number, number] | null): boolean => {
  if (!moveRange) return false;
  return node.children.some((child) => nodeIsInMoveRange(child, moveRange));
};

const computePointsLostForNode = (node: GameNode): number | null => {
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;

  const parentScore = parent.analysis?.rootScoreLead;
  const childScore = node.analysis?.rootScoreLead;
  if (typeof parentScore === 'number' && typeof childScore === 'number') {
    const sign = move.player === 'black' ? 1 : -1;
    return sign * (parentScore - childScore);
  }
  return null;
};

const nodeHasMistakeContext = (node: GameNode, mistakesThreshold: number): boolean => {
  let maxLoss = Math.max(0, computePointsLostForNode(node) ?? 0);
  for (const child of node.children) {
    maxLoss = Math.max(maxLoss, Math.max(0, computePointsLostForNode(child) ?? 0));
  }
  return maxLoss > mistakesThreshold;
};

export const selectFullGameAnalysisNodes = (args: {
  rootNode: GameNode;
  moveRange: [number, number] | null;
  mistakesOnly: boolean;
  mistakesThreshold: number;
}): GameNode[] => {
  return collectNodesInTree(args.rootNode).filter((node) => {
    if (args.moveRange && !nodeIsInMoveRange(node, args.moveRange) && !nodeIsParentOfMoveInRange(node, args.moveRange)) {
      return false;
    }
    if (args.mistakesOnly && !nodeHasMistakeContext(node, args.mistakesThreshold)) return false;
    return true;
  });
};

export const normalizeRegionOfInterest = (roi: RegionOfInterest | null, boardSize: number): RegionOfInterest | null => {
  if (!roi) return null;
  const xMin = Math.max(0, Math.min(boardSize - 1, Math.min(roi.xMin, roi.xMax)));
  const xMax = Math.max(0, Math.min(boardSize - 1, Math.max(roi.xMin, roi.xMax)));
  const yMin = Math.max(0, Math.min(boardSize - 1, Math.min(roi.yMin, roi.yMax)));
  const yMax = Math.max(0, Math.min(boardSize - 1, Math.max(roi.yMin, roi.yMax)));
  const isSinglePoint = xMin === xMax && yMin === yMax;
  const isWholeBoard = xMin === 0 && yMin === 0 && xMax === boardSize - 1 && yMax === boardSize - 1;
  if (isSinglePoint || isWholeBoard) return null; // KaTrain semantics.
  return { xMin, xMax, yMin, yMax };
};

export const isMoveInRegion = (m: CandidateMove, roi: RegionOfInterest): boolean => {
  if (m.x < 0 || m.y < 0) return true; // Pass always allowed.
  return m.x >= roi.xMin && m.x <= roi.xMax && m.y >= roi.yMin && m.y <= roi.yMax;
};

export const createNode = (
    parent: GameNode | null,
    move: Move | null,
    gameState: GameState,
    idOverride?: string
): GameNode => {
    return {
        id: idOverride || Math.random().toString(36).substr(2, 9),
        parent,
        children: [],
        move,
        gameState,
        endState: null,
        timeUsedSeconds: 0,
        analysis: null,
        analysisVisitsRequested: 0,
        autoUndo: null,
        undoThreshold: Math.random(),
        aiThoughts: '',
        note: '',
        properties: {}
    };
};

export const createRootNodeId = (): string => `root-${Math.random().toString(36).slice(2, 11)}`;

export const nodeAnalysisPositionKey = (node: GameNode, rules: GameRules): string =>
  makeGameStateAnalysisPositionKey(node.gameState, rules, repetitionHistoryForNode(node, rules));

export const parentAnalysisPositionKey = (node: GameNode, rules: GameRules): string | undefined =>
  node.parent ? nodeAnalysisPositionKey(node.parent, rules) : undefined;

export const nodeAnalysisVisitCount = (node: GameNode): number => {
  const rootVisits = node.analysis?.rootVisits;
  if (typeof rootVisits === 'number' && Number.isFinite(rootVisits)) return Math.max(0, Math.floor(rootVisits));
  const requested = node.analysisVisitsRequested ?? 0;
  return Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : 0;
};

export const findNodeById = (root: GameNode, id: string): GameNode | null => {
  if (root.id === id) return root;
  const stack: GameNode[] = [...root.children];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.id === id) return n;
    for (let i = 0; i < n.children.length; i++) stack.push(n.children[i]!);
  }
  return null;
};

export const MARKER_PROPERTIES = ['TR', 'SQ', 'CR', 'MA'] as const;
type MarkerProperty = (typeof MARKER_PROPERTIES)[number];
// Two-point segment markup: SGF AR (arrows) and LN (lines). Stored as
// 'startCoord:endCoord' and deliberately kept out of the point-list expansion.
export const SEGMENT_PROPERTIES = ['AR', 'LN'] as const;
export type SegmentProperty = (typeof SEGMENT_PROPERTIES)[number];
export const SETUP_PROPERTIES = ['AB', 'AW', 'AE'] as const;

/**
 * What a move written into an SGF root node takes with it when the loader
 * splits that node into our root and a first move. Everything else -- game
 * info, setup, the comment, properties we do not know -- stays on the root.
 * The first move used to get a copy of the whole node, so its comment and
 * game info were written twice on save and read back that way for good.
 */
export const ROOT_MOVE_NODE_PROPERTIES = new Set([
  'B', 'W', 'KO', 'MN',
  'BL', 'WL', 'OB', 'OW',
  'BM', 'DO', 'IT', 'TE',
  'DM', 'GB', 'GW', 'HO', 'UC', 'V',
  'AR', 'CR', 'DD', 'LB', 'LN', 'MA', 'SL', 'SQ', 'TR',
  'KT', 'KA',
]);

export const editToolToMarkerProperty = (tool: EditTool): MarkerProperty | null => {
  switch (tool) {
    case 'marker-triangle':
      return 'TR';
    case 'marker-square':
      return 'SQ';
    case 'marker-circle':
      return 'CR';
    case 'marker-cross':
      return 'MA';
    default:
      return null;
  }
};

export const cloneBoard = (board: BoardState): BoardState => board.map((row) => [...row]);


export const ensureNodeProperties = (node: GameNode): Record<string, string[]> => {
  node.properties = node.properties ?? {};
  return node.properties;
};

export const cloneNodeProperties = (props: Record<string, string[]> | undefined): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  if (!props) return out;
  for (const [key, values] of Object.entries(props)) out[key] = [...values];
  return out;
};

export const cloneDrawings = (drawings: BoardDrawing[] | undefined): BoardDrawing[] | undefined =>
  drawings?.map((drawing) => ({ ...drawing, points: drawing.points.map((point) => ({ ...point })) }));

export const copyBranchSnapshot = (node: GameNode): BranchClipboardNode => {
  const copyNode = (source: GameNode): BranchClipboardNode => ({
    move: source.move ? { ...source.move } : null,
    properties: cloneNodeProperties(source.properties),
    endState: source.endState ?? null,
    timeUsedSeconds: source.timeUsedSeconds ?? 0,
    note: source.note ?? '',
    aiThoughts: source.aiThoughts ?? '',
    drawings: cloneDrawings(source.drawings),
    children: [],
  });
  const root = copyNode(node);
  const pending = [{ source: node, target: root }];
  while (pending.length) {
    const { source, target } = pending.pop()!;
    for (const child of source.children) {
      const copy = copyNode(child);
      target.children.push(copy);
      pending.push({ source: child, target: copy });
    }
  }
  return root;
};

export const countClipboardNodes = (node: BranchClipboardNode): number => {
  let count = 0;
  const pending = [node];
  while (pending.length) {
    const current = pending.pop()!;
    count++;
    for (const child of current.children) pending.push(child);
  }
  return count;
};

export const removeValue = (props: Record<string, string[]>, key: string, shouldRemove: (value: string) => boolean): void => {
  const values = props[key];
  if (!values) return;
  const next = values.filter((value) => !shouldRemove(value));
  if (next.length > 0) props[key] = next;
  else delete props[key];
};

export const removeSetupCoord = (props: Record<string, string[]>, coord: string): void => {
  for (const key of SETUP_PROPERTIES) removeValue(props, key, (value) => value === coord);
};

export const removeSetupProperties = (props: Record<string, string[]>): number => {
  let removed = 0;
  for (const key of SETUP_PROPERTIES) {
    removed += props[key]?.length ?? 0;
    delete props[key];
  }
  return removed;
};

export const removeMarkupCoord = (props: Record<string, string[]>, coord: string): void => {
  for (const key of MARKER_PROPERTIES) removeValue(props, key, (value) => value === coord);
  removeValue(props, 'LB', (value) => value.split(':', 1)[0] === coord);
};

export const hasMarkupCoord = (props: Record<string, string[]>, coord: string): boolean =>
  MARKER_PROPERTIES.some((key) => props[key]?.includes(coord)) ||
  (props.LB ?? []).some((value) => value.split(':', 1)[0] === coord);

export const hasSetupCoord = (props: Record<string, string[]>, coord: string): boolean =>
  SETUP_PROPERTIES.some((key) => props[key]?.includes(coord));

export const addUniqueValue = (props: Record<string, string[]>, key: string, value: string): void => {
  const values = props[key] ?? [];
  if (!values.includes(value)) props[key] = [...values, value];
};

export const nextAlternateSetupStone = (props: Record<string, string[]>, currentStone: Player | null): Player | null => {
  if (currentStone === 'black') return 'white';
  if (currentStone === 'white') return null;
  const blackCount = props.AB?.length ?? 0;
  const whiteCount = props.AW?.length ?? 0;
  return blackCount <= whiteCount ? 'black' : 'white';
};

export const nextAlphaLabel = (props: Record<string, string[]>): string => {
  let max = -1;
  for (const value of props.LB ?? []) {
    const label = value.slice(value.indexOf(':') + 1).trim().toUpperCase();
    if (/^[A-Z]+$/.test(label)) {
      let n = 0;
      for (const ch of label) n = n * 26 + (ch.charCodeAt(0) - 64);
      max = Math.max(max, n - 1);
    }
  }
  let n = max + 1;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
};

export const nextNumberLabel = (props: Record<string, string[]>): string => {
  let max = 0;
  for (const value of props.LB ?? []) {
    const label = value.slice(value.indexOf(':') + 1).trim();
    if (/^\d+$/.test(label)) max = Math.max(max, Number.parseInt(label, 10));
  }
  return String(max + 1);
};

const applySetupPropsToBoard = (
  board: BoardState,
  props: Record<string, string[]> | undefined,
  boardSize = board.length
): BoardState => {
  if (!props?.AB?.length && !props?.AW?.length && !props?.AE?.length) return board;
  const next = cloneBoard(board);
  const place = (player: Player, coords: string[] | undefined) => {
    for (const coord of coords ?? []) {
      for (const { x, y } of expandSgfPointList(coord, boardSize)) {
        next[y]![x] = player;
      }
    }
  };
  place('black', props.AB);
  place('white', props.AW);
  for (const coord of props.AE ?? []) {
    for (const { x, y } of expandSgfPointList(coord, boardSize)) {
      next[y]![x] = null;
    }
  }
  return next;
};

export const applySetupPropsToNode = (node: GameNode, props: Record<string, string[]> | undefined, boardSize?: number): void => {
  const nextBoard = applySetupPropsToBoard(node.gameState.board, props, boardSize ?? node.gameState.board.length);
  if (nextBoard !== node.gameState.board) {
    node.gameState = { ...node.gameState, board: nextBoard };
  }
};

const playerFromSgfPlayerToMove = (props: Record<string, string[]> | undefined): Player | null => {
  const value = props?.PL?.[0]?.toUpperCase();
  if (value === 'B') return 'black';
  if (value === 'W') return 'white';
  return null;
};

export const applySgfPlayerToMoveToNode = (node: GameNode, props: Record<string, string[]> | undefined): void => {
  const player = playerFromSgfPlayerToMove(props);
  if (player) node.gameState = { ...node.gameState, currentPlayer: player };
};

export const countNodes = (node: GameNode): number => {
  let count = 0;
  const stack = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    count++;
    for (const child of n.children) stack.push(child);
  }
  return count;
};

export const clearAnalysisInSubtree = (node: GameNode): void => {
  const stack = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    n.analysis = null;
    n.analysisVisitsRequested = 0;
    for (const child of n.children) stack.push(child);
  }
};

export const countAnalyzedNodes = (node: GameNode): number => {
  let count = 0;
  const stack = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.analysis) count++;
    for (const child of n.children) stack.push(child);
  }
  return count;
};

export const getAnalysisCacheSize = (rootNode: GameNode): number =>
  Math.max(countAnalyzedNodes(rootNode), analysisQueue.getCacheSize());


const cloneMove = (move: Move | null): Move | null => (move ? { ...move } : null);

export const cloneGameState = (gameState: GameState): GameState => ({
  board: cloneBoard(gameState.board),
  currentPlayer: gameState.currentPlayer,
  // Shared: a history never changes once built, and copying it made each
  // clone O(moves played).
  moveHistory: gameState.moveHistory,
  capturedBlack: gameState.capturedBlack,
  capturedWhite: gameState.capturedWhite,
  komi: gameState.komi,
});

export const cloneGameNodeTree = (node: GameNode): GameNode => {
  // Positions are immutable: setup edits, replay and komi changes replace
  // gameState instead of mutating its board or move history. Reuse them here;
  // copying the full history at every node made each annotation cost O(n²)
  // on a long line, multiplied by up to 50 retained undo snapshots.
  const copyNode = (source: GameNode, parent: GameNode | null): GameNode => ({
    ...source,
    parent,
    children: [],
    move: cloneMove(source.move),
    properties: cloneNodeProperties(source.properties),
    drawings: cloneDrawings(source.drawings),
  });
  const copy = copyNode(node, null);
  const stack = [{ source: node, copy }];
  while (stack.length > 0) {
    const task = stack.pop()!;
    for (const child of task.source.children) {
      const childCopy = copyNode(child, task.copy);
      task.copy.children.push(childCopy);
      stack.push({ source: child, copy: childCopy });
    }
  }
  return copy;
};


export const applyKomiToSubtree = (node: GameNode, komi: number): void => {
  const stack = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    n.gameState = { ...n.gameState, komi };
    for (const child of n.children) stack.push(child);
  }
};

export const formatKomiProperty = (komi: number): string =>
  Number.isInteger(komi) ? String(komi) : String(Number(komi.toFixed(2)));

export const parseHandicapProperty = (props: Record<string, string[]> | undefined, boardSize: BoardSize): number => {
  const raw = props?.HA?.[0];
  const parsed = raw ? Number.parseInt(raw, 10) : 0;
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(parsed, getMaxHandicap(boardSize)));
};

export const applyRootHandicap = (board: BoardState, boardSize: BoardSize, oldHandicap: number, nextHandicap: number): BoardState => {
  const next = cloneBoard(board);
  for (const [x, y] of getHandicapPoints(boardSize, oldHandicap)) {
    if (next[y]?.[x] === 'black') next[y]![x] = null;
  }
  for (const [x, y] of getHandicapPoints(boardSize, nextHandicap)) {
    next[y]![x] = 'black';
  }
  return next;
};

const rootSetupPropertiesFromBoard = (
  board: BoardState,
  boardSize: BoardSize,
  handicap: number
): { AB?: string[]; AW?: string[] } => {
  const ab: string[] = [];
  const aw: string[] = [];
  const seenBlack = new Set<string>();
  const addBlack = (x: number, y: number) => {
    if (board[y]?.[x] !== 'black') return;
    const coord = coordinateToSgf(x, y);
    if (!seenBlack.has(coord)) {
      seenBlack.add(coord);
      ab.push(coord);
    }
  };

  for (const [x, y] of getHandicapPoints(boardSize, handicap)) addBlack(x, y);
  for (let y = 0; y < boardSize; y++) {
    for (let x = 0; x < boardSize; x++) {
      const stone = board[y]?.[x] ?? null;
      if (stone === 'black') addBlack(x, y);
      else if (stone === 'white') aw.push(coordinateToSgf(x, y));
    }
  }

  return {
    ...(ab.length > 0 ? { AB: ab } : {}),
    ...(aw.length > 0 ? { AW: aw } : {}),
  };
};

export const syncRootSetupPropertiesFromBoard = (
  props: Record<string, string[]>,
  board: BoardState,
  boardSize: BoardSize,
  handicap: number
): void => {
  const setup = rootSetupPropertiesFromBoard(board, boardSize, handicap);
  delete props.AB;
  delete props.AW;
  delete props.AE;
  if (setup.AB) props.AB = setup.AB;
  if (setup.AW) props.AW = setup.AW;
};

export const rootSetupPropertiesMatchBoard = (
  props: Record<string, string[]> | undefined,
  board: BoardState,
  boardSize: BoardSize,
  handicap: number
): boolean => {
  const setup = rootSetupPropertiesFromBoard(board, boardSize, handicap);
  return JSON.stringify({
    AB: props?.AB ?? [],
    AW: props?.AW ?? [],
    AE: props?.AE ?? [],
  }) === JSON.stringify({
    AB: setup.AB ?? [],
    AW: setup.AW ?? [],
    AE: [],
  });
};

export const replayChildMove = (parent: GameNode, child: GameNode, suicideLegal = false): GameState | null => {
  const move = child.move;
  const parentState = parent.gameState;
  if (!move) {
    // Comment/setup nodes do not add a move. Positions are immutable, and
    // applying setup properties already copies the board when stones change.
    return {
      ...parentState,
      board: applySetupPropsToBoard(parentState.board, child.properties),
      currentPlayer: playerFromSgfPlayerToMove(child.properties) ?? parentState.currentPlayer,
    };
  }
  const nextPlayer: Player = move.player === 'black' ? 'white' : 'black';

  if (move.x < 0 || move.y < 0) {
    const passMove: Move = { x: -1, y: -1, player: move.player };
    return {
      // Setup on a pass node applies here as on any other node; the loader
      // placed it, and a rebuild that skipped it lost the stones.
      board: applySetupPropsToBoard(cloneBoard(parentState.board), child.properties),
      currentPlayer: playerFromSgfPlayerToMove(child.properties) ?? nextPlayer,
      moveHistory: appendMove(parentState.moveHistory, passMove),
      capturedBlack: parentState.capturedBlack,
      capturedWhite: parentState.capturedWhite,
      komi: parentState.komi,
    };
  }

  if (parentState.board[move.y]?.[move.x] !== null) return null;

  const tentativeBoard = cloneBoard(parentState.board);
  tentativeBoard[move.y]![move.x] = move.player;
  const captured = applyCapturesInPlace(tentativeBoard, move.x, move.y, move.player);
  // A group played to death is legal under New Zealand and Tromp-Taylor
  // rules; playMove allows it, and a replay that refused it dropped the node
  // and its whole subtree from a loaded or rebuilt game.
  let selfCaptured = 0;
  if (captured.length === 0) {
    const { liberties, group } = getLiberties(tentativeBoard, move.x, move.y);
    if (liberties === 0) {
      if (!suicideLegal || group.length <= 1) return null;
      selfCaptured = applySelfCaptureInPlace(tentativeBoard, move.x, move.y).length;
    }
  }

  const koBoard = koReferenceBoard(parent);
  if (koBoard && boardsEqual(tentativeBoard, koBoard)) return null;

  const newCapturedBlack =
    parentState.capturedBlack + (move.player === 'white' ? captured.length : 0) + (move.player === 'black' ? selfCaptured : 0);
  const newCapturedWhite =
    parentState.capturedWhite + (move.player === 'black' ? captured.length : 0) + (move.player === 'white' ? selfCaptured : 0);
  return {
    board: applySetupPropsToBoard(tentativeBoard, child.properties),
    currentPlayer: playerFromSgfPlayerToMove(child.properties) ?? nextPlayer,
    moveHistory: appendMove(parentState.moveHistory, { x: move.x, y: move.y, player: move.player }),
    capturedBlack: newCapturedBlack,
    capturedWhite: newCapturedWhite,
    komi: parentState.komi,
  };
};

export const pasteBranchSnapshot = (parent: GameNode, source: BranchClipboardNode, suicideLegal = false): GameNode | null => {
  const pasteNode = (parent: GameNode, source: BranchClipboardNode): GameNode | null => {
    const node = createNode(parent, cloneMove(source.move), parent.gameState);
    node.properties = cloneNodeProperties(source.properties);
    node.endState = source.endState;
    node.timeUsedSeconds = source.timeUsedSeconds;
    node.note = source.note;
    node.aiThoughts = source.aiThoughts;
    node.drawings = cloneDrawings(source.drawings);

    const rebuiltState = replayChildMove(parent, node, suicideLegal);
    if (!rebuiltState) return null;
    node.gameState = rebuiltState;
    return node;
  };

  const root = pasteNode(parent, source);
  if (!root) return null;
  const pending = [{ source, target: root }];
  while (pending.length) {
    const { source, target } = pending.pop()!;
    for (const child of source.children) {
      const pastedChild = pasteNode(target, child);
      if (!pastedChild) continue;
      target.children.push(pastedChild);
      pending.push({ source: child, target: pastedChild });
    }
  }
  return root;
};

export const rebuildDescendants = (node: GameNode, suicideLegal = false): number => {
  let pruned = 0;
  const pending = [node];
  while (pending.length) {
    const parent = pending.pop()!;
    const kept: GameNode[] = [];
    for (const child of parent.children) {
      const rebuiltState = replayChildMove(parent, child, suicideLegal);
      if (!rebuiltState) {
        pruned += countNodes(child);
        continue;
      }
      child.gameState = rebuiltState;
      child.analysis = null;
      child.analysisVisitsRequested = 0;
      kept.push(child);
      pending.push(child);
    }
    parent.children = kept;
  }
  return pruned;
};

/** Replay a move for insert mode or adding a variation, under the same ko rules as playMove. */
export const createChildForMove = (parent: GameNode, move: Move, suicideLegal = false, koRule: KoRule = 'simple'): GameNode | null => {
  const st = parent.gameState;
  if (st.currentPlayer !== move.player) return null;

  if (isPassMove(move)) {
    const nextPlayer: Player = st.currentPlayer === 'black' ? 'white' : 'black';
    const nextState: GameState = {
      board: st.board,
      currentPlayer: nextPlayer,
      moveHistory: appendMove(st.moveHistory, move),
      capturedBlack: st.capturedBlack,
      capturedWhite: st.capturedWhite,
      komi: st.komi,
    };
    const child = createNode(parent, move, nextState);
    parent.children.push(child);
    return child;
  }

  if (st.board[move.y]?.[move.x] !== null) return null;
  const tentativeBoard = st.board.map((row) => [...row]);
  tentativeBoard[move.y]![move.x] = st.currentPlayer;
  const captured = applyCapturesInPlace(tentativeBoard, move.x, move.y, st.currentPlayer);
  const newBoard = tentativeBoard;
  let selfCaptured = 0;
  if (captured.length === 0) {
    const { liberties, group } = getLiberties(newBoard, move.x, move.y);
    if (liberties === 0) {
      if (!suicideLegal || group.length <= 1) return null;
      selfCaptured = applySelfCaptureInPlace(newBoard, move.x, move.y).length;
    }
  }
  const koBoard = koReferenceBoard(parent);
  if (koBoard && boardsEqual(newBoard, koBoard)) return null;
  const nextPlayer: Player = st.currentPlayer === 'black' ? 'white' : 'black';
  if (lineViolatesSuperko(parent, newBoard, nextPlayer, koRule)) return null;

  const newCapturedBlack =
    st.capturedBlack +
    (st.currentPlayer === 'white' ? captured.length : 0) +
    (st.currentPlayer === 'black' ? selfCaptured : 0);
  const newCapturedWhite =
    st.capturedWhite +
    (st.currentPlayer === 'black' ? captured.length : 0) +
    (st.currentPlayer === 'white' ? selfCaptured : 0);
  const nextState: GameState = {
    board: newBoard,
    currentPlayer: nextPlayer,
    moveHistory: appendMove(st.moveHistory, move),
    capturedBlack: newCapturedBlack,
    capturedWhite: newCapturedWhite,
    komi: st.komi,
  };

  const child = createNode(parent, move, nextState);
  parent.children.push(child);
  return child;
};
