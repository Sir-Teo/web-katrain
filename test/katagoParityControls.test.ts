import { describe, expect, it } from 'vitest';
import type { GameNode, Move } from '../src/types';
import { KataGoBinModelParser } from '../src/engine/katago/binModelParser';
import { setNativeSession } from '../src/engine/katago/engineSource';
import { normalizeTuning } from '../src/engine/katago/tuning';
import { allocateAiTime } from '../src/utils/aiMoveBudget';
import { persistedEvaluationModelId } from '../src/utils/analysisPersistence';
import { createEmptyBoard } from '../src/utils/boardSize';
import { buttonOwner, gameEndedByPasses } from '../src/utils/button';
import { isModelImport } from '../src/utils/modelUpload';
import { nativeRecord } from '../src/utils/nativeRecord';
import { computeManualScoreEstimate } from '../src/utils/scoring';
import { humanProfileOptions } from '../src/utils/humanProfileLabel';

describe('KataGo analysis settings', () => {
  it('limits the sum of exploration probabilities and drops unknown or unusable options', () => {
    expect(normalizeTuning({
      humanSLPlaExploreProbWeightful: 0.75, humanSLPlaExploreProbWeightless: 0.5,
      cpuctExploration: NaN, rootNumSymmetriesToSample: 9, visitCapContempt: 50.9, modelFile: 'file',
    })).toEqual({ humanSLPlaExploreProbWeightful: 0.75, humanSLPlaExploreProbWeightless: 0.25, visitCapContempt: 50 });
    expect(humanProfileOptions([], 'rank_1d_10k')).toEqual(['rank_1d_10k']);
    expect(humanProfileOptions([], 'proyear_1949')).toEqual(['proyear_1949']);
  });

  it('isolates endpoints and native engine restarts without persisting the token', () => {
    const url = 'ws://localhost:12777/?token=sensitive';
    const id = (localEngineUrl: string) => persistedEvaluationModelId({ engineSource: 'local', katagoModelUrl: '', localEngineUrl });
    expect(id(url)).not.toBe(id(url + '2'));
    setNativeSession(url, 'first');
    const before = id(url);
    expect(before).not.toContain('sensitive');
    setNativeSession(url, 'second');
    expect(id(url)).not.toBe(before);
    setNativeSession(url);
    expect(id(url)).not.toBe(before);
  });

  it('reserves time for later moves, accounting for only the side to play', () => {
    const node = {
      gameState: { currentPlayer: 'white', board: createEmptyBoard(9), moveHistory: [] },
      move: { player: 'black' }, aiTimeUsedMs: 50000, parent: { move: { player: 'white' }, aiTimeUsedMs: 3000 },
    } as unknown as GameNode;
    expect(allocateAiTime({ node, budgetMs: 2000 })).toBe(2000);
    expect(allocateAiTime({ node, budgetMs: 2000, gameSeconds: 31.5 })).toBe(1000);
    expect(allocateAiTime({ node, budgetMs: 2000, gameSeconds: 2 })).toBe(25);
  });

  it('separates the AGA button from territory and the two ending passes', () => {
    const b: Move = { player: 'black', x: -1, y: -1 };
    const w: Move = { player: 'white', x: -1, y: -1 };
    expect(gameEndedByPasses([b, w], 'aga-button')).toBe(false);
    expect(gameEndedByPasses([b, w, b], 'aga-button')).toBe(true);
    expect(gameEndedByPasses([w, b], 'aga')).toBe(true);
    const result = computeManualScoreEstimate({
      board: createEmptyBoard(9), rules: 'aga-button', komi: 7, capturedBlack: 0, capturedWhite: 0,
      deadStones: new Set(), buttonOwner: buttonOwner('aga-button', [w, b, w]),
    });
    expect(result.points.white.button).toBe(0.5);
    expect(result.points.white.territory).toBe(0);
    expect(result.whiteScore).toBe(7.5);
  });

  it('accepts decimal tensors and distinguishes text networks from ordinary notes', async () => {
    const parse = (s: string) => new KataGoBinModelParser(new TextEncoder().encode(s));
    const weights = parse(' 1.25 -2e-1 +3.0\nnext');
    expect(weights.readBinaryFloats(3)).toEqual(new Float32Array([1.25, -0.2, 3]));
    expect(weights.readToken()).toBe('next');
    expect(() => parse('1 NaN').readBinaryFloats(2)).toThrow();
    expect(() => parse('1').readBinaryFloats(2000000)).toThrow();
    expect(await isModelImport(new File(['model\n17\n22\n19\n0\n'], 'model.txt'))).toBe(true);
    expect(await isModelImport(new File(['A note'], 'notes.txt'))).toBe(false);
  });

  it('replays a rectangular SGF on the correct axes and rejects points beyond a short edge', () => {
    const record = nativeRecord('(;SZ[4:2]AB[da];W[cb];B[db])', 'japanese');
    expect(record.at(2).board).toEqual([[null, null, null, 'black'], [null, null, 'white', 'black']]);
    expect(record.at(0).currentPlayer).toBe('white');
    expect(() => nativeRecord('(;SZ[4:2];B[ac])', 'japanese').at(1)).toThrow();
    expect(() => nativeRecord('(;SZ[4:2]AB[ac])', 'japanese')).toThrow();
  });
});
