import * as tf from '@tensorflow/tfjs-core';
import type { BoardState, GameRules, Move, Player } from '../../types';
import { BOARD_AREA, BOARD_SIZE } from './fastBoard';
import { humanSlMetadataRow } from './humanSlProfile';
import type { KataGoModelV8Tf } from './modelV8';
import { fillInputsV7FastForPosition } from './positionInputsV7';

const SPATIAL_CHANNELS = 22;
const GLOBAL_CHANNELS = 19;

export interface ScoredPosition {
  board: BoardState;
  previousBoard?: BoardState;
  previousPreviousBoard?: BoardState;
  currentPlayer: Player;
  moveHistory: Move[];
  territoryBalance?: number;
  repetitionHistory?: readonly string[];
  komi: number;
  /** The move played from this position. */
  move: { x: number; y: number };
}

/** The part of the human net this needs: a policy for a batch with metadata. */
export type HumanPolicyNet = Pick<KataGoModelV8Tf, 'forwardPolicyValue' | 'policyOutChannels'>;

/**
 * For each position, the natural-log probability of the move played there
 * under each human SL profile, as [position][profile] -- the input to
 * utils/rankEstimate.ts. Each position is one batch with a row per profile,
 * so the board inputs are built once and only the metadata differs.
 *
 * Occupied points are left out of the softmax: the net's logits there mean
 * nothing, since no training target ever lands on them. Ko and suicide points
 * are kept, which costs little because the net already gives them almost
 * nothing. The caller sets the board size (fastBoard.setBoardSize) first.
 */
export async function humanMoveLogLikelihoods(
  net: HumanPolicyNet,
  args: { positions: readonly ScoredPosition[]; profiles: readonly string[]; rules: GameRules; conservativePass: boolean },
): Promise<number[][]> {
  const { profiles } = args;
  if (profiles.length === 0) return args.positions.map(() => []);
  const size = BOARD_SIZE;
  const spatialStride = BOARD_AREA * SPATIAL_CHANNELS;
  const batch = profiles.length;
  const one = { spatial: new Float32Array(spatialStride), global: new Float32Array(GLOBAL_CHANNELS) };
  const spatialBatch = new Float32Array(batch * spatialStride);
  const globalBatch = new Float32Array(batch * GLOBAL_CHANNELS);

  const results: number[][] = [];
  for (const pos of args.positions) {
    if (pos.board.length !== size) throw new Error(`Expected a ${size}x${size} board, got ${pos.board.length}x${pos.board.length}`);
    const played = pos.move.y * size + pos.move.x;
    if (pos.move.x < 0 || pos.move.x >= size || pos.move.y < 0 || pos.move.y >= size || pos.board[pos.move.y]![pos.move.x] !== null) {
      throw new Error('The scored move must be on an empty point');
    }
    fillInputsV7FastForPosition({
      board: pos.board,
      previousBoard: pos.previousBoard,
      previousPreviousBoard: pos.previousPreviousBoard,
      currentPlayer: pos.currentPlayer,
      moveHistory: pos.moveHistory,
      territoryBalance: pos.territoryBalance,
      repetitionHistory: pos.repetitionHistory,
      komi: pos.komi,
      rules: args.rules,
      conservativePassAndIsRoot: args.conservativePass,
      outSpatial: one.spatial,
      outGlobal: one.global,
    });
    let metaFlat: Float32Array | null = null;
    for (let i = 0; i < batch; i++) {
      spatialBatch.set(one.spatial, i * spatialStride);
      globalBatch.set(one.global, i * GLOBAL_CHANNELS);
      const row = humanSlMetadataRow({ profile: profiles[i]!, nextPlayer: pos.currentPlayer, boardArea: BOARD_AREA });
      if (!row) throw new Error(`Unknown human profile "${profiles[i]}"`);
      metaFlat ??= new Float32Array(batch * row.length);
      metaFlat.set(row, i * row.length);
    }
    const metaWidth = metaFlat!.length / batch;

    const spatial = tf.tensor4d(spatialBatch, [batch, size, size, SPATIAL_CHANNELS]);
    const global = tf.tensor2d(globalBatch, [batch, GLOBAL_CHANNELS]);
    const meta = tf.tensor2d(metaFlat!, [batch, metaWidth]);
    let out: ReturnType<HumanPolicyNet['forwardPolicyValue']> | null = null;
    try {
      out = net.forwardPolicyValue(spatial, global, meta);
      const [policy, pass] = (await Promise.all([out.policy.data(), out.policyPass.data()])) as [Float32Array, Float32Array];
      const channels = net.policyOutChannels;
      const empty = (p: number) => pos.board[Math.floor(p / size)]![p % size] === null;
      const row: number[] = [];
      for (let i = 0; i < batch; i++) {
        const base = i * BOARD_AREA * channels;
        const passLogit = pass[i * channels]!;
        let max = passLogit;
        for (let p = 0; p < BOARD_AREA; p++) if (empty(p) && policy[base + p * channels]! > max) max = policy[base + p * channels]!;
        let sum = Math.exp(passLogit - max);
        for (let p = 0; p < BOARD_AREA; p++) if (empty(p)) sum += Math.exp(policy[base + p * channels]! - max);
        row.push(policy[base + played * channels]! - max - Math.log(sum));
      }
      results.push(row);
    } finally {
      spatial.dispose();
      global.dispose();
      meta.dispose();
      out?.policy.dispose();
      out?.policyPass.dispose();
      out?.value.dispose();
      out?.scoreValue.dispose();
    }
  }
  return results;
}
