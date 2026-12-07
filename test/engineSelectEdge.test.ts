import { describe, expect, it } from 'vitest';
import { selectEdgeForTest } from '../src/engine/katago/analyzeMcts';
import { BOARD_AREA, PASS_MOVE, setBoardSize } from '../src/engine/katago/fastBoard';

// ---------------------------------------------------------------------------
// Below the root, selectEdge scores only the candidates a playout has tried,
// then the first untried one and the pass: the untried ones before the pass are
// in prior order and score scaling * prior + FPU, so no later one can win. These
// checks compare that shortcut with scoring every candidate, on random nodes.
// ---------------------------------------------------------------------------

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Candidates = Parameters<typeof selectEdgeForTest>[0]['candidates'];

function randomNode(rand: () => number) {
  const count = 2 + Math.floor(rand() * 60);
  const raw = Array.from({ length: count - 1 }, () => rand() ** 4);
  // Some exact ties, which go to the earlier candidate.
  if (count > 4 && rand() < 0.3) raw[2] = raw[1]!;
  const passRaw = rand() < 0.5 ? rand() ** 2 : rand() ** 8;
  const total = raw.reduce((a, b) => a + b, passRaw);
  const order = raw.map((p, i) => ({ move: i * 3, prior: p / total })).sort((a, b) => b.prior - a.prior || a.move - b.move);
  const candidates: Candidates = [...order, { move: PASS_MOVE, prior: passRaw / total }];

  // Children on a prefix of the candidates, some missing, some only in flight.
  const tried = Math.floor(rand() * Math.min(count, 12));
  let parentVisits = 1;
  for (let i = 0; i < tried; i++) {
    if (rand() < 0.2) continue;
    const inFlightOnly = rand() < 0.15;
    const visits = inFlightOnly ? 0 : 1 + Math.floor(rand() * 40);
    parentVisits += visits;
    candidates[i] = {
      ...candidates[i]!,
      child: {
        visits,
        weightSum: visits * (0.5 + rand()),
        utilityAvg: rand() * 2 - 1,
        inFlight: inFlightOnly || rand() < 0.2 ? 1 + Math.floor(rand() * 3) : 0,
        edgeVisits: visits > 0 && rand() < 0.2 ? Math.max(1, visits - 2) : visits,
      },
    };
  }
  if (rand() < 0.1) {
    // The pass tried too, which leaves no untried pass for the shortcut.
    candidates[count - 1] = { ...candidates[count - 1]!, child: { visits: 3, weightSum: 3, utilityAvg: 0.1, inFlight: 0, edgeVisits: 3 } };
    parentVisits += 3;
  }

  let avoidMoveUntil: Int32Array | null = null;
  if (rand() < 0.3) {
    avoidMoveUntil = new Int32Array(BOARD_AREA + 1);
    for (const c of candidates) if (rand() < 0.3) avoidMoveUntil[c.move] = 1 + Math.floor(rand() * 3);
  }

  const utilityAvg = rand() * 1.6 - 0.8;
  return {
    playerToMove: rand() < 0.5 ? ('black' as const) : ('white' as const),
    parent: {
      visits: parentVisits,
      weightSum: parentVisits * (0.5 + rand()),
      utilityAvg,
      utilitySqAvg: utilityAvg * utilityAvg + rand() * 0.3,
      nnUtility: rand() * 2 - 1,
    },
    candidates,
    avoidMoveUntil,
    depth: 1 + Math.floor(rand() * 3),
  };
}

describe('selection below the root', () => {
  it('picks what scoring every candidate picks', () => {
    setBoardSize(19);
    const rand = mulberry32(20261206);
    let shortcutsTaken = 0;
    for (let n = 0; n < 4000; n++) {
      const node = randomNode(rand);
      const full = selectEdgeForTest({ ...node, fullScan: true });
      const quick = selectEdgeForTest({ ...node, fullScan: false });
      expect(quick, `node ${n}`).toBe(full);
      let tried = 0;
      node.candidates.forEach((c, i) => {
        if (c.child) tried = i + 1;
      });
      if (tried < node.candidates.length - 1) shortcutsTaken++;
    }
    expect(shortcutsTaken).toBeGreaterThan(3000);
  });

  it('picks an untried candidate or the pass when they are what scores best', () => {
    setBoardSize(19);
    const candidates: Candidates = [
      { move: 10, prior: 0.5, child: { visits: 20, weightSum: 20, utilityAvg: -0.9, inFlight: 0, edgeVisits: 20 } },
      { move: 11, prior: 0.2 },
      { move: 12, prior: 0.1 },
      { move: PASS_MOVE, prior: 0.15 },
    ];
    const parent = { visits: 21, weightSum: 21, utilityAvg: -0.85, utilitySqAvg: 0.8, nnUtility: 0 };
    // Black to move and the tried child is a disaster, so the best untried move wins.
    expect(selectEdgeForTest({ playerToMove: 'black', parent, candidates, fullScan: false })).toBe(1);
    // With that move off limits, the pass outscores the next one.
    const avoid = new Int32Array(BOARD_AREA + 1);
    avoid[11] = 5;
    expect(selectEdgeForTest({ playerToMove: 'black', parent, candidates, avoidMoveUntil: avoid, fullScan: false })).toBe(3);
    expect(selectEdgeForTest({ playerToMove: 'black', parent, candidates, avoidMoveUntil: avoid, fullScan: true })).toBe(3);
  });
});
