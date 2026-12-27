import { markImportedAnalysis } from './importedAnalysis';
import type { BoardSize, BoardState, GameNode, GameRules, GameState, Move, Player } from '../types';
import { parseSgf, extractKaTrainUserNoteFromSgfComment, type ParsedSgf, type ParsedSgfNode } from './sgf';
import {
  applyHandicapStones,
  cloneBoard,
  createNode,
  createRootNodeId,
  getBoardSizeFromBoard,
  parseSgfRu,
  replayChildMove,
} from '../store/gameTree';
import { getMaxHandicap } from './boardSize';
import { isSuicideLegal } from './goRules';
import { decodeKaTrainKt, kaTrainAnalysisToAnalysisResult } from './katrainSgfAnalysis';
import { decodeKayaKa } from './kayaSgfAnalysis';
import { ENGINE_MAX_VISITS } from '../engine/katago/limits';
import { persistedEvaluationKey } from './analysisPersistence';

/**
 * A game's main line as the review reads it, built from its SGF without
 * opening it on the board.
 *
 * Batch review searches games nobody has open, and what it finds has to be
 * found again when the game *is* opened: the store keys stored evaluations by
 * the position (board, side to move, komi, rules, the moves that led there),
 * so this builds every position the way `loadGame` does -- the same handicap
 * placement, the same root player, the same rules fallback, the same skipping
 * of empty nodes and of moves the rules refuse -- and only the main line,
 * which is what "Review game" searches. `test/reviewGameTree.test.ts` holds
 * the two to the same position keys.
 */
export interface ReviewGame {
  root: GameNode;
  /** Root first, then the main line, as `getCurrentLineNodes` lists it on a freshly opened game. */
  line: GameNode[];
  rules: GameRules;
  boardSize: number;
  /** The root's SGF properties: names, date, result. */
  properties: Record<string, string[]>;
  /** One per game, however and wherever it is stored: see `reviewGameKey`. */
  key: string;
}

const extractMove = (props: Record<string, string[]>, boardSize: number): Move | null => {
  const toPoint = (coord: string): { x: number; y: number } => {
    if (!coord || coord.length < 2 || coord === 'tt') return { x: -1, y: -1 };
    const x = coord.charCodeAt(0) - 97;
    const y = coord.charCodeAt(1) - 97;
    if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return { x: -1, y: -1 };
    return { x, y };
  };
  const b = props['B']?.[0];
  if (typeof b === 'string') return { ...toPoint(b), player: 'black' };
  const w = props['W']?.[0];
  if (typeof w === 'string') return { ...toPoint(w), player: 'white' };
  return null;
};

const cloneProps = (props: Record<string, string[]> | undefined): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(props ?? {})) out[key] = [...values];
  return out;
};

const applyStoredAnalysis = (node: GameNode, props: Record<string, string[]>, boardSize: BoardSize): void => {
  if (node.analysis) return;
  const kt = props['KT'];
  if (kt) {
    const decoded = decodeKaTrainKt({ kt, boardSize });
    const analysis = decoded
      ? kaTrainAnalysisToAnalysisResult({ analysis: decoded, currentPlayer: node.gameState.currentPlayer, boardSize })
      : null;
    if (analysis && decoded) {
      node.analysis = markImportedAnalysis(analysis);
      const visitsRaw = (decoded.root as { visits?: unknown } | null)?.visits;
      const visits = typeof visitsRaw === 'number' && Number.isFinite(visitsRaw) ? Math.max(0, Math.floor(visitsRaw)) : 0;
      if (visits > 0) node.analysisVisitsRequested = Math.min(visits, ENGINE_MAX_VISITS);
      return;
    }
  }
  const ka = props['KA'];
  if (ka) {
    const analysis = decodeKayaKa({ ka, currentPlayer: node.gameState.currentPlayer, boardSize });
    if (!analysis) return;
    node.analysis = markImportedAnalysis(analysis);
    const visits = typeof analysis.rootVisits === 'number' && Number.isFinite(analysis.rootVisits)
      ? Math.max(0, Math.floor(analysis.rootVisits))
      : 0;
    if (visits > 0) node.analysisVisitsRequested = Math.min(visits, ENGINE_MAX_VISITS);
  }
};

/** A node `loadGame` drops without trace: no move, and nothing else worth keeping. */
const isEmptyNode = (node: ParsedSgfNode): boolean => {
  if (extractMove(node.props, 19)) return false;
  const note = extractKaTrainUserNoteFromSgfComment(node.props['C']);
  const withoutComment = Object.keys(node.props).filter((key) => key !== 'C');
  return withoutComment.length === 0 && !note;
};

/**
 * The children a node's moves hang off once empty nodes are skipped: an empty
 * node's children become its parent's, in order, as `loadGame` builds them.
 */
const effectiveChildren = (children: readonly ParsedSgfNode[], depth = 0): ParsedSgfNode[] => {
  const out: ParsedSgfNode[] = [];
  for (const child of children) {
    if (depth < 64 && isEmptyNode(child)) out.push(...effectiveChildren(child.children, depth + 1));
    else out.push(child);
  }
  return out;
};

/** The node an SGF node becomes under `parent`, or null when the rules refuse its move. */
const buildChild = (parent: GameNode, source: ParsedSgfNode, rules: GameRules, boardSize: BoardSize, restoreAnalysis: boolean): GameNode | null => {
  const move = extractMove(source.props, boardSize);
  const props = cloneProps(source.props);
  const note = extractKaTrainUserNoteFromSgfComment(props['C']);
  delete props['C'];
  const child = createNode(parent, move, parent.gameState);
  child.properties = props;
  if (note) child.note = note;
  // The move, then the node's own setup and "player to move", as loadGame applies them.
  const state = replayChildMove(parent, child, isSuicideLegal(rules));
  if (!state) return null;
  child.gameState = state;
  if (restoreAnalysis) applyStoredAnalysis(child, source.props, boardSize);
  parent.children.push(child);
  return child;
};

const sgfMoveText = (move: Move): string => `${move.player === 'black' ? 'B' : 'W'}${move.x},${move.y}`;

const boardText = (board: BoardState): string =>
  board.map((row) => row.map((stone) => (stone === 'black' ? 'b' : stone === 'white' ? 'w' : '.')).join('')).join('/');

/**
 * The key a game's review is filed under: its size, komi, starting stones and
 * main-line moves. The same record opened from the library, a file, a link or
 * the Recent list gives the same key; renaming it or editing a comment does
 * not change it, and playing a different game does.
 */
export function reviewGameKey(root: GameNode): string {
  const moves: string[] = [];
  let node: GameNode | undefined = root.children[0];
  if (root.move) moves.push(sgfMoveText(root.move));
  let guard = 0;
  while (node && guard++ < 10_000) {
    if (node.move) moves.push(sgfMoveText(node.move));
    node = node.children[0];
  }
  const text = [
    `size=${root.gameState.board.length}`,
    `komi=${root.gameState.komi}`,
    `board=${boardText(root.gameState.board)}`,
    `moves=${moves.join(';')}`,
  ].join('|');
  return persistedEvaluationKey('game-review', text);
}

/** Root first, then every first child: the line a freshly opened game shows. */
export function mainLineNodes(root: GameNode): GameNode[] {
  const line: GameNode[] = [root];
  let node = root.children[0];
  while (node) {
    line.push(node);
    node = node.children[0];
  }
  return line;
}

/**
 * Builds the main line of `sgf` as `loadGame` would, with `fallbackRules`
 * standing in for the rules setting when the file names none. Throws what
 * `parseSgf` throws for a file that is not a game.
 */
export function buildReviewGame(
  sgf: string | ParsedSgf,
  fallbackRules: GameRules,
  { restoreAnalysis = true } = {},
): ReviewGame {
  const parsed = typeof sgf === 'string' ? parseSgf(sgf) : sgf;
  let board = parsed.initialBoard;
  const boardSize = getBoardSizeFromBoard(board);
  const props = parsed.tree.props;
  const hasExplicitRootSetup = !!(props['AB']?.length || props['AW']?.length || props['AE']?.length);
  const plRaw = props['PL']?.[0]?.toUpperCase();
  const pl: Player | null = plRaw === 'B' ? 'black' : plRaw === 'W' ? 'white' : null;
  const ha = Number.parseInt(props['HA']?.[0] ?? '0', 10);
  const handicap = Number.isFinite(ha) ? Math.max(0, Math.min(ha, getMaxHandicap(boardSize))) : 0;
  const firstChildProps = parsed.tree.children[0]?.props;
  const firstChildPlacesStones = !!(firstChildProps?.['AB']?.length || firstChildProps?.['AW']?.length);
  if (handicap >= 2 && !hasExplicitRootSetup && !firstChildPlacesStones) {
    board = cloneBoard(board);
    applyHandicapStones(board, boardSize, handicap);
  }
  const rootPlayer: Player = pl ?? parsed.moves[0]?.player ?? (handicap > 0 ? 'white' : 'black');
  const rules = parseSgfRu(props['RU']?.[0]) ?? fallbackRules;
  const rootState: GameState = {
    board,
    currentPlayer: rootPlayer,
    moveHistory: [],
    capturedBlack: 0,
    capturedWhite: 0,
    komi: parsed.komi ?? 6.5,
  };
  const root = createNode(null, null, rootState, createRootNodeId());
  const rootProps = cloneProps(props);
  delete rootProps['C'];
  root.properties = rootProps;

  let parent = root;
  let sources: ParsedSgfNode[] = parsed.tree.children;
  const rootMove = extractMove(props, boardSize);
  if (rootMove) {
    // A move in the root node is its own first node; the root keeps the setup.
    const first = createNode(root, rootMove, root.gameState);
    const state = replayChildMove(root, first, isSuicideLegal(rules));
    if (!state) sources = [];
    else {
      first.gameState = state;
      if (restoreAnalysis) applyStoredAnalysis(first, props, boardSize);
      root.children.push(first);
      parent = first;
    }
  } else if (restoreAnalysis) {
    applyStoredAnalysis(root, props, boardSize);
  }

  let guard = 0;
  while (guard++ < 10_000) {
    let next: GameNode | null = null;
    let nextSource: ParsedSgfNode | null = null;
    for (const candidate of effectiveChildren(sources)) {
      next = buildChild(parent, candidate, rules, boardSize, restoreAnalysis);
      if (next) {
        nextSource = candidate;
        break;
      }
    }
    if (!next || !nextSource) break;
    parent = next;
    sources = nextSource.children;
  }

  return { root, line: mainLineNodes(root), rules, boardSize, properties: root.properties ?? {}, key: reviewGameKey(root) };
}
