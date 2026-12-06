import type { AnalysisResult, CandidateMove, GameNode, BoardState, Player, FloatArray, BoardSize } from "../types";
import { DEFAULT_BOARD_SIZE } from "../types";
import { encodeKaTrainKtFromAnalysis, KATRAIN_ANALYSIS_FORMAT_VERSION } from './katrainSgfAnalysis';
import { encodeKayaKaFromAnalysis } from './kayaSgfAnalysis';
import { MAX_BOARD_SIZE, createEmptyBoard, normalizeBoardSize } from './boardSize';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from './nodeAnalysis';
import { downloadBlob } from './objectUrl';
import { stripUnsafeFilenameControls } from './filename';
import { assertSgfImportSize } from './sgfImportLimits';
import { MAX_KOMI } from './komiInput';
import { formatGtpMove } from '../lib/gtp';

// KaTrain convention: auto-generated SGF comments are marked so user notes remain editable.
export const KATRAIN_SGF_INTERNAL_COMMENTS_MARKER = "\u3164\u200b";
const KATRAIN_SGF_SEPARATOR_MARKER = "\u3164\u3164";

const stripNewlines = (value: string): string => value.replace(/^\n+/, '').replace(/\n+$/, '');

export const formatSgfDate = (date = new Date()): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const formatSgfNumber = (value: number): string =>
    Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));

export function extractKaTrainUserNoteFromSgfComment(values: string[] | undefined): string {
    const comments: string[] = [];
    for (const v of values ?? []) {
        for (const c of v.split(KATRAIN_SGF_SEPARATOR_MARKER)) {
            if (!c.trim()) continue;
            if (c.includes(KATRAIN_SGF_INTERNAL_COMMENTS_MARKER)) continue;
            comments.push(c);
        }
    }
    return comments.join('').trim();
}

export function buildKaTrainSgfComment(opts: { note?: string; internalSegments?: string[] }): string | null {
    const note = (opts.note ?? '').trim();
    const segments: string[] = [];
    if (note) segments.push(`${note}\n`); // user note at top
    for (const seg of opts.internalSegments ?? []) {
        if (seg.trim()) segments.push(seg);
    }
    if (segments.length === 0) return null;
    return stripNewlines(segments.join(KATRAIN_SGF_SEPARATOR_MARKER));
}

type KaTrainSgfExportTrainerConfig = {
    evalThresholds: number[];
    saveFeedback: boolean[];
    saveCommentsPlayer: Record<Player, boolean>;
    saveAnalysis: boolean;
    saveMarks: boolean;
};

export type KaTrainSgfExportOptions = {
    trainer?: Partial<KaTrainSgfExportTrainerConfig>;
    /**
     * The game as the player made it: moves, setup, properties and notes, and
     * nothing the engine contributed -- no analysis blobs, no feedback comments,
     * no marks -- and no date stamped in for a record that lacks one. This is
     * what "unsaved changes" compares. With "Save analysis" on, browsing a game
     * while analysis ran turned it "unsaved", because each new evaluation went
     * into the SGF the comparison read, and Save then prompted on a game nobody
     * had touched.
     */
    contentOnly?: boolean;
};

type ResolvedTrainerConfig = KaTrainSgfExportTrainerConfig & {
    /** KaTrain's feedback text after a move, built from its analysis. */
    autoComments: boolean;
};

const DEFAULT_TRAINER_CONFIG: KaTrainSgfExportTrainerConfig = {
    evalThresholds: [...DEFAULT_EVAL_THRESHOLDS],
    saveFeedback: [true, true, true, true, false, false],
    saveCommentsPlayer: { black: true, white: true },
    saveAnalysis: true,
    saveMarks: false,
};

function normalizeTrainerConfig(opts: KaTrainSgfExportOptions | undefined): ResolvedTrainerConfig {
    const t = opts?.trainer;
    const contentOnly = !!opts?.contentOnly;
    return {
        evalThresholds: t?.evalThresholds?.length ? t.evalThresholds : DEFAULT_TRAINER_CONFIG.evalThresholds,
        saveFeedback: t?.saveFeedback?.length ? t.saveFeedback : DEFAULT_TRAINER_CONFIG.saveFeedback,
        saveCommentsPlayer: t?.saveCommentsPlayer ?? DEFAULT_TRAINER_CONFIG.saveCommentsPlayer,
        saveAnalysis: !contentOnly && (typeof t?.saveAnalysis === 'boolean' ? t.saveAnalysis : DEFAULT_TRAINER_CONFIG.saveAnalysis),
        saveMarks: !contentOnly && (typeof t?.saveMarks === 'boolean' ? t.saveMarks : DEFAULT_TRAINER_CONFIG.saveMarks),
        autoComments: !contentOnly,
    };
}

function playerToSgfShort(player: Player): 'B' | 'W' {
    return player === 'black' ? 'B' : 'W';
}

function formatScoreLead(scoreLead: number): string {
    const lead = scoreLead >= 0 ? 'B' : 'W';
    return `${lead}+${Math.abs(scoreLead).toFixed(1)}`;
}

function formatWinrate(winrateBlack: number): string {
    if (winrateBlack === 0.5) return 'Draw';
    const lead = winrateBlack > 0.5 ? 'B' : 'W';
    const pct = Math.max(winrateBlack, 1 - winrateBlack) * 100;
    return `${lead} ${pct.toFixed(1)}%`;
}

function bestMoveFromCandidates(moves: CandidateMove[] | undefined): CandidateMove | null {
    if (!moves || moves.length === 0) return null;
    return moves.find((m) => m.order === 0) ?? moves[0] ?? null;
}

function computePointsLost(node: GameNode): number | null {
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
    return typeof candidate?.pointsLost === 'number' ? candidate.pointsLost : null;
}

function policyStats(args: { policy: FloatArray; move: { x: number; y: number }; boardSize: BoardSize }): { rank: number; prob: number; bestMove: string; bestProb: number } | null {
    const policy = args.policy;
    const move = args.move;
    const boardSize = args.boardSize;
    const idx = move.x < 0 || move.y < 0 ? boardSize * boardSize : move.y * boardSize + move.x;
    const prob = policy[idx] ?? -1;
    if (!(prob > 0)) return null;

    let bestProb = -1;
    let bestIndex = -1;
    let betterCount = 0;
    for (let i = 0; i < boardSize * boardSize + 1; i++) {
        const p = policy[i] ?? -1;
        if (!(p > 0)) continue;
        if (p > bestProb) {
            bestProb = p;
            bestIndex = i;
        }
        if (p > prob) betterCount++;
    }
    if (!(bestProb > 0) || bestIndex < 0) return null;
    const bestMove = bestIndex === boardSize * boardSize ? 'pass' : formatGtpMove(bestIndex % boardSize, Math.floor(bestIndex / boardSize), boardSize);
    return { rank: betterCount + 1, prob, bestMove, bestProb };
}

function buildKaTrainAutoCommentSegment(args: { node: GameNode; trainer: KaTrainSgfExportTrainerConfig }): string | null {
    const node = args.node;
    const parent = node.parent;
    const move = node.move;
    if (!parent || !move) return null;

    const boardSize = normalizeBoardSize(node.gameState.board.length, DEFAULT_BOARD_SIZE);
    const depth = node.gameState.moveHistory.length;
    const player = playerToSgfShort(move.player);
    const moveGtp = formatGtpMove(move.x, move.y, boardSize);

    // KaTrain writes "No analysis available" into saved files; "Analyzing move..."
    // is what it shows live, and would read oddly in an exported record.
    if (!node.analysis) return 'No analysis available';

    let text = `Move ${depth}: ${player} ${moveGtp}\n`;
    text += `Score: ${formatScoreLead(node.analysis.rootScoreLead)}\n`;
    text += `Win rate: ${formatWinrate(node.analysis.rootWinRate)}\n`;

    const topMove = bestMoveFromCandidates(parent.analysis?.moves);
    if (topMove) {
        const topMoveGtp = formatGtpMove(topMove.x, topMove.y, boardSize);
        if (topMoveGtp !== moveGtp) {
            const pointsLost = computePointsLost(node);
            if (typeof pointsLost === 'number' && pointsLost > 0.5) text += `Estimated point loss: ${pointsLost.toFixed(1)}\n`;
            text += `Predicted top move was ${topMoveGtp} (${formatScoreLead(topMove.scoreLead)}).\n`;
        } else {
            text += 'Move was predicted best move\n';
        }
        if (topMove.pv && topMove.pv.length > 0) {
            text += `PV: ${player}${topMove.pv.join(' ')}\n`;
        }
    }

    const parentPolicy = parent.analysis?.policy;
    if (parentPolicy && parentPolicy.length >= boardSize * boardSize + 1) {
        const stats = policyStats({ policy: parentPolicy, move, boardSize });
        if (stats) {
            text += `Move was #${stats.rank} according to policy  (${(stats.prob * 100).toFixed(2)}%).\n`;
            if (stats.rank !== 1) text += `Top policy move was ${stats.bestMove} (${(stats.bestProb * 100).toFixed(1)}%).\n`;
        }
    }

    // KaTrain adds these for moves the teacher took back, so a review of a
    // teaching game explains both the undo and what it expected to follow.
    if (node.autoUndo) {
        text += 'Move was automatically undone in teaching mode.\n';
        const ownTop = bestMoveFromCandidates(node.analysis?.moves);
        if (ownTop?.pv && ownTop.pv.length > 0) {
            const nextPlayer = playerToSgfShort(move.player === 'black' ? 'white' : 'black');
            text += `Predicted follow-up: ${nextPlayer}${ownTop.pv.join(' ')}\n`;
        }
    }

    if (node.aiThoughts) text += `\n\nAI thought process: ${node.aiThoughts}`;
    return text.trimEnd();
}

// Helper to convert SGF coord (e.g. "pd") to {x,y}
export const sgfCoordToXy = (coord: string): { x: number, y: number } => {
    if (!coord || coord.length < 2) return { x: -1, y: -1 }; // Pass or empty
    if (coord === 'tt') return { x: -1, y: -1 }; // Pass in some SGF versions

    const aCode = 'a'.charCodeAt(0);
    const x = coord.charCodeAt(0) - aCode;
    const y = coord.charCodeAt(1) - aCode;
    // SGF coordinates start from top-left.
    return { x, y };
};

export const coordinateToSgf = (x: number, y: number): string => {
  // SGF uses 'aa' for top left 0,0. 'sa' for 18,0. 'ss' for 18,18.
  // x corresponds to letter index 'a' + x.
  const aCode = 'a'.charCodeAt(0);
  const xChar = String.fromCharCode(aCode + x);
  const yChar = String.fromCharCode(aCode + y);
  return xChar + yChar;
};

export const expandSgfPointList = (value: string, boardSize?: number): Array<{ x: number; y: number }> => {
  const isInBounds = (point: { x: number; y: number }) =>
    point.x >= 0 &&
    point.y >= 0 &&
    (boardSize === undefined || (point.x < boardSize && point.y < boardSize));

  const pointFromCoord = (coord: string): { x: number; y: number } | null => {
    const point = sgfCoordToXy(coord);
    return isInBounds(point) ? point : null;
  };

  const sep = value.indexOf(':');
  if (sep < 0) {
    const point = pointFromCoord(value);
    return point ? [point] : [];
  }

  const start = pointFromCoord(value.slice(0, sep));
  const end = pointFromCoord(value.slice(sep + 1));
  if (!start || !end) return [];

  const xMin = Math.min(start.x, end.x);
  const xMax = Math.max(start.x, end.x);
  const yMin = Math.min(start.y, end.y);
  const yMax = Math.max(start.y, end.y);
  const points: Array<{ x: number; y: number }> = [];

  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      points.push({ x, y });
    }
  }

  return points;
};

const POINT_LIST_PROPERTIES = ['AB', 'AW', 'AE', 'TR', 'SQ', 'CR', 'MA'] as const;

const expandPointListPropertyValues = (values: string[] | undefined, boardSize: BoardSize): string[] | undefined => {
  if (!values) return undefined;

  return values.flatMap((value) => {
    if (!value.includes(':')) return [value];
    const expanded = expandSgfPointList(value, boardSize).map(({ x, y }) => coordinateToSgf(x, y));
    return expanded.length > 0 ? expanded : [value];
  });
};

/**
 * Walks with an explicit stack rather than recursion. A linear game is a chain
 * one node deep per move, so recursing here spent one frame per node and threw
 * `RangeError: Maximum call stack size exceeded` at around 7,000 — reported to
 * the reader as "Invalid SGF", which is a different and untrue statement. The
 * scanner that builds this tree was already iterative; only the passes over it
 * were not.
 */
const expandPointListPropertiesInTree = (root: ParsedSgfNode, boardSize: BoardSize): void => {
  const stack: ParsedSgfNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    for (const key of POINT_LIST_PROPERTIES) {
      const expanded = expandPointListPropertyValues(node.props[key], boardSize);
      if (expanded) node.props[key] = expanded;
    }
    for (const child of node.children) stack.push(child);
  }
};

export function escapeSgfValue(value: string): string {
    return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\\/g, '\\\\').replace(/]/g, '\\]');
}

const sanitizeSgfFilenameStem = (value: string): string | null => {
    const cleaned = stripUnsafeFilenameControls(value)
        .trim()
        .replace(/[/\\?%*:|"<>]/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s-]+|[.\s-]+$/g, '')
        .slice(0, 96)
        .trim();
    return cleaned || null;
};

export const getSgfDownloadFilenameFromProperties = (
    properties: Record<string, string[]> | undefined,
    timestamp = Date.now()
): string => {
    const props = properties ?? {};
    const gameName = props.GN?.find((value) => value.trim());
    const gameStem = gameName ? sanitizeSgfFilenameStem(gameName) : null;
    if (gameStem) return `${gameStem}.sgf`;

    const black = sanitizeSgfFilenameStem(props.PB?.[0] ?? '');
    const white = sanitizeSgfFilenameStem(props.PW?.[0] ?? '');
    if (black && white) return `${black} vs ${white}.sgf`;
    if (black || white) return `${black ?? white}.sgf`;

    return `game_${timestamp}.sgf`;
};

export const getImportedSgfNameFromProperties = (
    properties: Record<string, string[]> | undefined,
    fallback: string
): string => {
    const props = properties ?? {};
    const hasNamedMetadata = Boolean(
        props.GN?.some((value) => value.trim()) ||
        props.PB?.[0]?.trim() ||
        props.PW?.[0]?.trim()
    );
    if (hasNamedMetadata) return getSgfDownloadFilenameFromProperties(props);

    return fallback.trim() || 'Loaded SGF';
};

export const getSgfDownloadFilename = (rootNode: GameNode, timestamp = Date.now()): string =>
    getSgfDownloadFilenameFromProperties(rootNode.properties, timestamp);

function cloneProps(props: Record<string, string[]> | undefined): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    if (!props) return out;
    for (const [k, v] of Object.entries(props)) out[k] = [...v];
    return out;
}

function serializeProps(props: Record<string, string[]>): string {
    const preferred = [
        'GM',
        'FF',
        'CA',
        'AP',
        'ST',
        'RU',
        'SZ',
        'KM',
        'DT',
        'PB',
        'PW',
        'BR',
        'WR',
        'RE',
        'EV',
        'GN',
        'SO',
        'US',
        'GC',
        'PC',
        'TM',
        'OT',
        'HA',
        'AB',
        'AW',
        'AE',
        'PL',
        'C',
        'N',
        'KTV',
        'KT',
        'KA',
    ] as const;
    const preferredSet = new Set<string>(preferred);

    const keys = Object.keys(props);
    const ordered = [
        ...preferred.filter((k) => keys.includes(k)),
        ...keys.filter((k) => !preferredSet.has(k)).sort(),
    ];

    let out = '';
    for (const key of ordered) {
        const values = props[key] ?? [];
        if (values.length === 0) {
            out += `${key}[]`;
            continue;
        }
        out += `${key}${values.map((value) => `[${escapeSgfValue(value)}]`).join('')}`;
    }
    return out;
}

function rootPlacementsFromBoard(board: BoardState): { AB?: string[]; AW?: string[] } {
    const ab: string[] = [];
    const aw: string[] = [];
    const size = board.length;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const v = board[y]?.[x] ?? null;
            if (v === 'black') ab.push(coordinateToSgf(x, y));
            else if (v === 'white') aw.push(coordinateToSgf(x, y));
        }
    }
    const out: { AB?: string[]; AW?: string[] } = {};
    if (ab.length > 0) out.AB = ab;
    if (aw.length > 0) out.AW = aw;
    return out;
}

/**
 * Encoding a node's analysis gzips its ownership and policy planes, and that is
 * where an SGF export spends nearly all of its time: a 231-move analysed game
 * measured at 45 ms an export, almost all of it here.
 *
 * Exports are not rare. The unsaved-changes check serializes the tree, and live
 * analysis replaces one node's analysis every few hundred milliseconds -- so
 * every other node gets re-gzipped to produce bytes it already produced.
 *
 * Analysis objects are replaced wholesale when they change and are never
 * mutated in place, so object identity is a sound cache key. A WeakMap lets the
 * entry die with the node. `kt` stays lazy because ownershipMode 'none' skips
 * it, and board size is checked because it decides the plane length.
 */
type EncodedAnalysisProps = { boardSize: BoardSize; ka: string; kt: string[] | null };

const encodedAnalysisProps = new WeakMap<AnalysisResult, EncodedAnalysisProps>();

function getEncodedAnalysisProps(analysis: AnalysisResult, boardSize: BoardSize): EncodedAnalysisProps {
    const cached = encodedAnalysisProps.get(analysis);
    if (cached && cached.boardSize === boardSize) return cached;
    const entry: EncodedAnalysisProps = {
        boardSize,
        ka: encodeKayaKaFromAnalysis({ analysis, boardSize }),
        kt: null,
    };
    encodedAnalysisProps.set(analysis, entry);
    return entry;
}

function encodedKt(entry: EncodedAnalysisProps, analysis: AnalysisResult): string[] {
    if (!entry.kt) entry.kt = encodeKaTrainKtFromAnalysis({ analysis, boardSize: entry.boardSize });
    // A copy of the array, not the array: the caller drops it into a property
    // bag that other code is free to edit, and an edit reaching back into the
    // cache would corrupt every later export of this node. The strings are
    // immutable and shared; only the three pointers are copied.
    return [...entry.kt];
}

function serializeMoveNode(node: GameNode, trainer: ResolvedTrainerConfig): string {
    const move = node.move;
    const boardSize = normalizeBoardSize(node.gameState.board.length, DEFAULT_BOARD_SIZE);
    const props = cloneProps(node.properties);
    delete props.B;
    delete props.W;
    delete props.C;
    delete props.KT;
    delete props.KA;
    // KT analysis caching (KaTrain trainer/save_analysis)
    // KA mirrors the compact Kaya SGF cache so games remain portable across both apps.
    // When disabled, we still export user notes and move tree without embedding analysis blobs.
    if (trainer.saveAnalysis && node.analysis) {
        const ownershipMode = node.analysis.ownershipMode ?? 'root';
        const encoded = getEncodedAnalysisProps(node.analysis, boardSize);
        props.KA = [encoded.ka];
        if (ownershipMode !== 'none') props.KT = encodedKt(encoded, node.analysis);
    }

    if (move) {
        const key = move.player === 'black' ? 'B' : 'W';
        const coord = move.x < 0 || move.y < 0 ? '' : coordinateToSgf(move.x, move.y);
        props[key] = [coord];
    }

    const noteTrim = (node.note ?? '').trim();

    let internalSegments: string[] | undefined;
    const parent = node.parent;
    if (trainer.autoComments && move && parent?.analysis && node.analysis) {
        const pointsLost = computePointsLost(node);
        const cls = typeof pointsLost === 'number'
            ? getEvaluationClass(pointsLost, trainer.evalThresholds, trainer.evalThresholds.length)
            : null;
        const showClass = cls === null ? false : !!trainer.saveFeedback?.[cls];
        const showPlayer = !!trainer.saveCommentsPlayer?.[move.player];
        const shouldSaveAutoComment = noteTrim.length > 0 || (showPlayer && showClass);
        if (shouldSaveAutoComment) {
            const autoComment = buildKaTrainAutoCommentSegment({ node, trainer });
            if (autoComment) {
                internalSegments = [`\n${autoComment}${KATRAIN_SGF_INTERNAL_COMMENTS_MARKER}`];
            }

            if (trainer.saveMarks && parent.analysis) {
                const top = bestMoveFromCandidates(parent.analysis.moves);
                if (top && top.x >= 0 && top.y >= 0 && !props.MA) props.MA = [coordinateToSgf(top.x, top.y)];
                if (!props.SQ) {
                    const bestSq = parent.analysis.moves
                        .filter((m) => m.order !== 0 && m.pointsLost <= 0.5 && m.x >= 0 && m.y >= 0)
                        .map((m) => coordinateToSgf(m.x, m.y));
                    if (bestSq.length > 0) props.SQ = bestSq;
                }
            }
        }
    }

    const c = buildKaTrainSgfComment({ note: node.note, internalSegments });
    if (c) props.C = [c];

    if (!move && Object.keys(props).length === 0) return '';
    return `;${serializeProps(props)}`;
}

/**
 * Everything below `root`, which the caller writes itself. Its lines are
 * serialized in one pass rather than one call per child, so an empty child
 * of the root is lifted like any other: wrapped per child, its branches came
 * out double-parenthesized.
 */
function serializeVariationsBelow(root: GameNode, trainer: ResolvedTrainerConfig): string {
    // First identify the nonempty subtrees. Empty annotation nodes are omitted,
    // and only surviving siblings need variation parentheses. Using an explicit
    // stack here lets every record the importer accepts be saved again without
    // spending one JavaScript call frame per move or study comment.
    const sequences = new Map<GameNode, { text: string; children: GameNode[] }>();
    const pending = [{ node: root, expanded: false }];
    while (pending.length > 0) {
        const task = pending.pop()!;
        if (!task.expanded) {
            pending.push({ node: task.node, expanded: true });
            for (let i = task.node.children.length - 1; i >= 0; i--) {
                pending.push({ node: task.node.children[i]!, expanded: false });
            }
            continue;
        }
        // An empty node writes nothing, so its lines become its parent's, as
        // the loader lifts them. Kept as one child, a branching empty node
        // beside a sibling of its own wrote `((;B[aa])(;B[bb]))(;B[cc])`,
        // which no reader opens -- removing the last marker from a comment
        // node with variations was enough. Children are done first, so their
        // lists are already lifted.
        const children: GameNode[] = [];
        for (const child of task.node.children) {
            const sequence = sequences.get(child);
            if (!sequence) continue;
            if (sequence.text) children.push(child);
            else children.push(...sequence.children);
        }
        const text = task.node === root ? '' : serializeMoveNode(task.node, trainer);
        if (text || children.length > 0) sequences.set(task.node, { text, children });
    }

    // Emit each node once, joining only at the end instead of rebuilding every
    // ancestor's complete SGF string as a deep sequence unwinds.
    const parts: string[] = [];
    const output: Array<GameNode | string> = [root];
    while (output.length > 0) {
        const item = output.pop()!;
        if (typeof item === 'string') {
            parts.push(item);
            continue;
        }
        const sequence = sequences.get(item);
        if (!sequence) continue;
        parts.push(sequence.text);
        const branches = sequence.children.length > 1;
        for (let i = sequence.children.length - 1; i >= 0; i--) {
            if (branches) output.push(')');
            output.push(sequence.children[i]!);
            if (branches) output.push('(');
        }
    }
    return parts.join('');
}

export const generateSgfFromTree = (rootNode: GameNode, opts?: KaTrainSgfExportOptions): string => {
    const date = formatSgfDate();
    const trainer = normalizeTrainerConfig(opts);
    const boardSize = normalizeBoardSize(rootNode.gameState.board.length, DEFAULT_BOARD_SIZE);

    const props = cloneProps(rootNode.properties);
    delete props.B;
    delete props.W;
    delete props.AB;
    delete props.AW;
    delete props.AE;
    delete props.KT;
    delete props.KA;

    props.GM = ['1'];
    props.FF = ['4'];
    props.CA = ['UTF-8'];
    props.AP = props.AP?.length ? props.AP : ['WebKatrain:0.1'];
    props.ST = props.ST?.length ? props.ST : ['2'];
    props.KTV = props.KTV?.length ? props.KTV : [KATRAIN_ANALYSIS_FORMAT_VERSION];
    props.SZ = [String(boardSize)];
    props.KM = [formatSgfNumber(rootNode.gameState.komi)];
    if (!props.DT?.length && !opts?.contentOnly) props.DT = [date];

    const placements = rootPlacementsFromBoard(rootNode.gameState.board);
    if (placements.AB) props.AB = placements.AB;
    if (placements.AW) props.AW = placements.AW;

    if (trainer.saveAnalysis && rootNode.analysis) {
        const ownershipMode = rootNode.analysis.ownershipMode ?? 'root';
        const encoded = getEncodedAnalysisProps(rootNode.analysis, boardSize);
        props.KA = [encoded.ka];
        if (ownershipMode !== 'none') props.KT = encodedKt(encoded, rootNode.analysis);
    }

    delete props.C;
    const rootSegments: string[] = [];
    if (trainer.saveMarks) {
        rootSegments.push(
            `Moves marked 'X' indicate the top move according to KataGo, those with a square are moves that lose less than 0.5 points${KATRAIN_SGF_INTERNAL_COMMENTS_MARKER}\n`
        );
    }
    rootSegments.push(`\nSGF generated by WebKatrain${KATRAIN_SGF_INTERNAL_COMMENTS_MARKER}\n`);
    const rootComment = buildKaTrainSgfComment({ note: rootNode.note, internalSegments: rootSegments });
    if (rootComment) props.C = [rootComment];

    let sgf = `(;${serializeProps(props)}`;

    sgf += serializeVariationsBelow(rootNode, trainer);
    sgf += ')';
    return sgf;
};

export const downloadSgfFromTree = (rootNode: GameNode, opts?: KaTrainSgfExportOptions): string => {
    const sgfContent = generateSgfFromTree(rootNode, opts);
    const blob = new Blob([sgfContent], { type: 'application/x-go-sgf' });
    if (!downloadBlob(blob, getSgfDownloadFilename(rootNode))) {
        throw new Error('Could not start SGF download in this browser.');
    }
    return sgfContent;
};

export interface ParsedSgfNode {
    props: Record<string, string[]>;
    children: ParsedSgfNode[];
}

export interface ParsedSgf {
    moves: { x: number, y: number, player: Player }[];
    initialBoard: BoardState;
    komi: number;
    tree: ParsedSgfNode;
    /** The text stopped before the game closed; `tree` is what came before. */
    truncated?: boolean;
}

/** Said when a cut-off file is opened anyway; see `truncated` above. */
export const SGF_TRUNCATED_WARNING =
    'This file is cut off before the end of the game. The part that could be read was opened.';


export const parseSgf = (sgfContent: string): ParsedSgf => {
    assertSgfImportSize(sgfContent);
    const moves: { x: number, y: number, player: Player }[] = [];
    let boardSize: BoardSize = DEFAULT_BOARD_SIZE;
    let initialBoard: BoardState = createEmptyBoard(boardSize);
    let komi = 6.5;

    type SgfNode = ParsedSgfNode;

    // Find the first game tree.
    let i = sgfContent.indexOf('(');
    if (i < 0) throw new Error('Invalid SGF: missing game tree');
    const len = sgfContent.length;

    const skipWhitespace = () => {
        while (i < len && /\s/.test(sgfContent[i]!)) i++;
    };

    // A file that stops partway -- an interrupted download, a copy cut short --
    // keeps everything before the break. It used to be refused whole, with the
    // parser's own `expected ")"` as the only explanation.
    let truncated = false;

    /** Null when the text ends inside the value, which is then not used. */
    const parseValue = (): string | null => {
        if (sgfContent[i] !== '[') return '';
        i++; // skip [
        let value = '';
        while (i < len) {
            const char = sgfContent[i]!;
            if (char === '\\') {
                // Escape next char (including ] or \). Escaped line breaks are SGF continuations.
                i++;
                if (i < len) {
                    const escaped = sgfContent[i]!;
                    if (escaped === '\r') {
                        i++;
                        if (i < len && sgfContent[i] === '\n') i++;
                        continue;
                    }
                    if (escaped === '\n') {
                        i++;
                        continue;
                    }
                    value += escaped;
                }
                i++;
                continue;
            }
            if (char === ']') break;
            value += char;
            i++;
        }
        if (sgfContent[i] !== ']') {
            truncated = true;
            return null;
        }
        i++; // skip ]
        return value;
    };

    /**
     * Reads a property identifier, returning both what was written and the
     * normalized key. Old SGF wrote identifiers with lowercase filler --
     * `SiZe` for `SZ` -- so the lowercase letters are dropped.
     *
     * `raw` matters because an identifier that is *entirely* lowercase
     * normalizes to nothing, and "no key" has to be told apart from "no
     * identifier here at all". Conflating them left the cursor parked on the
     * property's `[` with the node considered finished, and the whole file then
     * died on `Invalid SGF: expected ")"` -- one odd property taking the game
     * with it, from the very normalization meant to accept old files.
     */
    const parsePropIdent = (): { raw: string; key: string } => {
        let raw = '';
        while (i < len && /[A-Za-z]/.test(sgfContent[i]!)) {
            raw += sgfContent[i]!;
            i++;
        }
        return { raw, key: raw.replace(/[a-z]/g, '') };
    };

    const parseNode = (): SgfNode => {
        const props: Record<string, string[]> = {};
        skipWhitespace();
        while (i < len && /[A-Za-z]/.test(sgfContent[i]!)) {
            const { raw, key } = parsePropIdent();
            if (!raw) break;
            skipWhitespace();
            const values: string[] = [];
            let cut = false;
            while (i < len && sgfContent[i] === '[') {
                const value = parseValue();
                if (value === null) cut = true;
                else values.push(value);
                skipWhitespace();
            }
            if (i >= len && values.length === 0) cut = true;
            // An identifier that normalized away is consumed and dropped, values
            // and all. Skipping one property we cannot name beats refusing the
            // game it belongs to. So is one whose only value the file cut off:
            // `B[p` is no move, and must not read as a pass.
            if (!key || (cut && values.length === 0)) continue;
            if (values.length > 0) {
                props[key] = props[key] ? props[key]!.concat(values) : values;
            } else if (!props[key]) {
                props[key] = [];
            }
            skipWhitespace();
        }
        return { props, children: [] };
    };

    const parseSequence = (): { root: SgfNode; last: SgfNode } => {
        skipWhitespace();
        let root: SgfNode | null = null;
        let last: SgfNode | null = null;
        while (i < len && sgfContent[i] === ';') {
            i++; // skip ;
            const node = parseNode();
            if (!root) root = node;
            if (last) last.children.push(node); // continuation of the main line
            last = node;
            skipWhitespace();
        }
        if (!root || !last) throw new Error('Invalid SGF: missing node sequence');
        return { root, last };
    };

    const parseGameTree = (): SgfNode => {
        skipWhitespace();
        if (sgfContent[i] !== '(') throw new Error('Invalid SGF: expected "("');
        i++; // skip (
        const { root, last } = parseSequence();
        // Each frame is the endpoint to which that tree's variations attach.
        // Nesting is independent of game length: valid study archives can have
        // thousands of parenthesized variations around short node sequences.
        const endpoints: SgfNode[] = [last];
        while (endpoints.length > 0) {
            skipWhitespace();
            if (i >= len) {
                truncated = true;
                break;
            }
            if (sgfContent[i] === '(') {
                i++;
                skipWhitespace();
                if (i >= len) {
                    truncated = true;
                    break;
                }
                const child = parseSequence();
                endpoints[endpoints.length - 1]!.children.push(child.root);
                endpoints.push(child.last);
            } else if (sgfContent[i] === ')') {
                i++;
                endpoints.pop();
            } else {
                throw new Error('Invalid SGF: expected ")"');
            }
        }
        return root;
    };

    const root = parseGameTree();

    const rootKomi = root.props['KM']?.[0];
    if (rootKomi) {
        const k = parseFloat(rootKomi);
        // `KM` comes out of a file another program wrote. `parseFloat` returns
        // Infinity for "Infinity" and overflows "1e999" to it, and
        // `Number.isNaN` lets both through -- komi is subtracted from every
        // score the app shows, and goes to the net as a float32, where
        // anything past ~3.4e38 is Infinity again and the outputs come back
        // NaN. A whole 19x19 board is 361 points, so nothing beyond this can
        // describe a game; as with a komi that is not a number at all, the
        // default stands.
        if (Number.isFinite(k) && Math.abs(k) <= MAX_KOMI) komi = k;
    }

    const rootSize = root.props['SZ']?.[0];
    if (rootSize) {
        const sz = Number.parseInt(rootSize, 10);
        // Read as 19x19, such a game failed on its first move past line 19
        // with "B move ... is outside the 19x19 board", which blamed the file.
        if (sz > MAX_BOARD_SIZE) {
            throw new Error(`Boards larger than ${MAX_BOARD_SIZE}×${MAX_BOARD_SIZE} are not supported; this game is ${sz}×${sz}.`);
        }
        boardSize = normalizeBoardSize(sz, boardSize);
        initialBoard = createEmptyBoard(boardSize);
    }

    // Explicit stack, for the reason given on expandPointListPropertiesInTree:
    // depth here is game length, not variation depth.
    const validateMoveCoordinates = (rootNode: SgfNode): void => {
        const stack: SgfNode[] = [rootNode];
        while (stack.length > 0) {
            const node = stack.pop()!;
            for (const key of ['B', 'W'] as const) {
                for (const coord of node.props[key] ?? []) {
                    if (coord === '' || coord === 'tt') continue;
                    const point = sgfCoordToXy(coord);
                    if (
                        coord.length !== 2 ||
                        !/^[a-z]{2}$/.test(coord) ||
                        point.x < 0 ||
                        point.y < 0 ||
                        point.x >= boardSize ||
                        point.y >= boardSize
                    ) {
                        throw new Error(`Invalid SGF: ${key} move "${coord}" is outside the ${boardSize}x${boardSize} board`);
                    }
                }
            }
            for (const child of node.children) stack.push(child);
        }
    };

    validateMoveCoordinates(root);

    expandPointListPropertiesInTree(root, boardSize);

    const applyPlacement = (player: Player, coords: string[]) => {
        for (const coord of coords) {
            for (const { x, y } of expandSgfPointList(coord, boardSize)) {
                initialBoard[y][x] = player;
            }
        }
    };
    if (root.props['AB']) applyPlacement('black', root.props['AB']);
    if (root.props['AW']) applyPlacement('white', root.props['AW']);
    if (root.props['AE']) {
        for (const coord of root.props['AE']) {
            for (const { x, y } of expandSgfPointList(coord, boardSize)) {
                initialBoard[y][x] = null;
            }
        }
    }

    // Follow the main branch (first-child chain). Variations are ignored for this basic loader.
    let node: SgfNode | null = root;
    while (node) {
        const b = node.props['B']?.[0];
        const w = node.props['W']?.[0];
        if (typeof b === 'string') {
            const { x, y } = sgfCoordToXy(b);
            moves.push({ x, y, player: 'black' });
        } else if (typeof w === 'string') {
            const { x, y } = sgfCoordToXy(w);
            moves.push({ x, y, player: 'white' });
        }
        node = node.children[0] ?? null;
    }

    return { moves, initialBoard, komi, tree: root, ...(truncated ? { truncated } : {}) };
};
