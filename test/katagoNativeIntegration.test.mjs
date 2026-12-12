import { it, expect } from 'vitest';
import WebSocket from 'ws';
import { DEFAULT_ALLOWED_ORIGINS, startBridge } from '../scripts/katago-bridge.mjs';
import { KataGoRemoteClient } from '../src/engine/katago/remoteClient';
import { nativeRecord } from '../src/utils/nativeRecord';

// Optional exercise of the real transport. Pass absolute paths to a local
// KataGo analysis binary and its analysis_example.cfg. No network downloads.
it.skipIf(!process.env.KATAGO_BINARY || !process.env.KATAGO_CONFIG)('exercises a real native analysis session', async () => {
  const bridge = startBridge({
    katago: process.env.KATAGO_BINARY, config: process.env.KATAGO_CONFIG, model: 'public/models/katago-small.bin.gz',
    port: 0, allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
    extraArgs: ['-override-config', 'nnCacheSizePowerOfTwo=12,nnMutexPoolSizePowerOfTwo=10,numAnalysisThreads=2,numSearchThreadsPerAnalysisThread=1,nnMaxBatchSize=2,nnRandomize=false,nnForcedSymmetry=0'],
  }, { log: () => {}, exit: () => {} });
  const { url } = await bridge.listening;
  const client = new KataGoRemoteClient(url, {
    createSocket: (uri) => new WebSocket(uri, { origin: 'https://sir-teo.github.io' }),
  });
  try {
    await client.init();
    const record = nativeRecord('(;GM[1]SZ[9:6]KM[6.5]RU[Japanese];B[if];W[dd];B[fc])', 'japanese');
    const entries = [1, 0, 3, 2].map((turn) => ({ ...record.at(turn), visits: 8, ownershipMode: 'tree' }));
    const results = await client.analyzeGroup({ entries });
    expect(results.map((a) => a.rootVisits)).toEqual([8, 8, 8, 8]);
    expect(results[0].policy[53]).toBe(-1);
    expect(results[1].policy[53]).toBeGreaterThanOrEqual(0);
    for (const a of results) {
      expect(a.ownership).toHaveLength(54);
      expect(a.ownershipStdev).toHaveLength(54);
      expect(a.moves[0].noResultValue).toBeTypeOf('number');
      expect(a.thisHash).toBeTruthy();
    }
    const square = nativeRecord('(;GM[1]SZ[9]KM[6.5]RU[Japanese];B[cc];W[gg])', 'japanese');
    const mixed = await client.analyze({
      ...square.at(2), visits: 10, includeMovesOwnership: true,
      regionOfInterest: { xMin: 0, xMax: 4, yMin: 0, yMax: 4 }, avoidMoves: [{ x: 3, y: 3 }],
      tuning: { rootFpuReductionMax: 0.15, rootNumSymmetriesToSample: 2, cpuctExploration: 1.1, avoidRepeatedPatternUtility: 0.01 },
    });
    expect(mixed.moves[0].ownershipStdev).toHaveLength(81);
    expect(mixed.moves.every((m) => m.x <= 4 && m.y <= 4 && !(m.x === 3 && m.y === 3))).toBe(true);
    if (process.env.KATAGO_FOCUS) {
      const focused = await client.analyze({
        ...square.at(2), visits: 32, focus: { moves: [{ x: 0, y: 0 }], probability: 0.9 },
        tuning: { visitCapContempt: 4 }, antiMirror: true, topK: 50,
      });
      expect(focused.moves.find((m) => !m.x && !m.y)?.visits).toBeGreaterThan(1);
    }
    await client.clearCache();
  } finally {
    client.dispose();
    bridge.close();
  }
}, 60000);
