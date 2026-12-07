import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLocaleCatalog } from '../src/i18n/translate';
import type { AnalysisResult, CandidateMove, GameNode, GameState, Move } from '../src/types';
import { resolveSwingBaseline } from '../src/utils/territorySwing';
import {
  collectDrillMistakes,
  drillEvaluatingText,
  drillPromptText,
  drillSummaryText,
  drillVerdictText,
  gradeDrillGuess,
  isAnswerHidden,
  isDrillSolved,
} from '../src/utils/mistakeDrill';

const EMPTY_BOARD: GameState['board'] = Array.from({ length: 19 }, () => Array<null>(19).fill(null));

const state = (moveCount: number): GameState => ({
  board: EMPTY_BOARD,
  currentPlayer: 'black',
  moveHistory: Array.from({ length: moveCount }, () => ({ x: 0, y: 0, player: 'black' as const })),
  capturedBlack: 0,
  capturedWhite: 0,
  komi: 6.5,
});

const candidate = (x: number, y: number, pointsLost: number, order: number): CandidateMove => ({
  x,
  y,
  winRate: 0.5,
  scoreLead: 0,
  visits: 100,
  pointsLost,
  order,
});

const analysis = (scoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
  rootScoreLead: scoreLead,
  rootWinRate: 0.5,
  territory: [[0]],
  moves,
});

/**
 * Builds a line where the score lead moves by `drop` points against the mover,
 * which is how `computeNodePointsLost` reads a mistake.
 */
const line = (): { root: GameNode; blunder: GameNode; quiet: GameNode } => {
  const root: GameNode = { id: 'root', parent: null, children: [], move: null, gameState: state(0) };
  root.analysis = analysis(10, [candidate(3, 3, 0, 0), candidate(15, 3, 0.4, 1), candidate(9, 9, 4, 2)]);

  const blunderMove: Move = { x: 9, y: 9, player: 'black' };
  const blunder: GameNode = { id: 'blunder', parent: root, children: [], move: blunderMove, gameState: state(1) };
  // Black played and the lead fell from +10 to +4: six points given up.
  blunder.analysis = analysis(4, [candidate(0, 0, 0, 0)]);
  root.children.push(blunder);

  const quietMove: Move = { x: 0, y: 0, player: 'white' };
  const quiet: GameNode = { id: 'quiet', parent: blunder, children: [], move: quietMove, gameState: state(2) };
  quiet.analysis = analysis(4, [candidate(0, 0, 0, 0)]);
  blunder.children.push(quiet);

  return { root, blunder, quiet };
};

describe('collectDrillMistakes', () => {
  it('finds the moves that gave up at least the threshold, in play order', () => {
    const { root } = line();

    const mistakes = collectDrillMistakes({ rootNode: root, threshold: 3 });

    expect(mistakes).toHaveLength(1);
    expect(mistakes[0]).toMatchObject({
      nodeId: 'blunder',
      parentNodeId: 'root',
      moveNumber: 1,
      player: 'black',
      played: { x: 9, y: 9 },
    });
    expect(mistakes[0]!.pointsLost).toBeCloseTo(6);
  });

  it('respects the threshold and the side filter', () => {
    const { root } = line();

    expect(collectDrillMistakes({ rootNode: root, threshold: 8 })).toHaveLength(0);
    expect(collectDrillMistakes({ rootNode: root, threshold: 3, side: 'black' })).toHaveLength(1);
    expect(collectDrillMistakes({ rootNode: root, threshold: 3, side: 'white' })).toHaveLength(0);
  });

  it('skips a move whose position was never analysed, because nothing could grade it', () => {
    const { root } = line();
    root.analysis = undefined;

    expect(collectDrillMistakes({ rootNode: root, threshold: 3 })).toHaveLength(0);
  });

  it('skips passes, which have no board answer to look for', () => {
    const root: GameNode = { id: 'root', parent: null, children: [], move: null, gameState: state(0) };
    root.analysis = analysis(10, [candidate(3, 3, 0, 0)]);
    const pass: GameNode = {
      id: 'pass',
      parent: root,
      children: [],
      move: { x: -1, y: -1, player: 'black' },
      gameState: state(1),
    };
    pass.analysis = analysis(0, [candidate(0, 0, 0, 0)]);
    root.children.push(pass);

    expect(collectDrillMistakes({ rootNode: root, threshold: 3 })).toHaveLength(0);
  });

  it('follows the branch the reviewer is on', () => {
    const { root, blunder } = line();
    const sideline: GameNode = {
      id: 'sideline',
      parent: root,
      children: [],
      move: { x: 15, y: 3, player: 'black' },
      gameState: state(1),
    };
    sideline.analysis = analysis(10, [candidate(0, 0, 0, 0)]);
    root.children.push(sideline);

    expect(collectDrillMistakes({ rootNode: root, threshold: 3 })).toHaveLength(1);
    expect(
      collectDrillMistakes({ rootNode: root, threshold: 3, activeBranchChildIds: { [root.id]: sideline.id } })
    ).toHaveLength(0);
    expect(blunder.id).toBe('blunder');
  });
});

describe('gradeDrillGuess', () => {
  it('calls the engine top move solved', () => {
    const { root } = line();

    const verdict = gradeDrillGuess(root, { x: 3, y: 3 }, 6)!;

    expect(verdict.kind).toBe('best');
    expect(verdict.bestLabel).toBe('D16');
    expect(isDrillSolved(verdict.kind)).toBe(true);
    expect(drillVerdictText(verdict)).toContain('Solved');
  });

  it('accepts a move that gives up almost nothing', () => {
    const { root } = line();

    const verdict = gradeDrillGuess(root, { x: 15, y: 3 }, 6)!;

    expect(verdict.kind).toBe('good');
    expect(verdict.guessPointsLost).toBeCloseTo(0.4);
    expect(isDrillSolved(verdict.kind)).toBe(true);
  });

  it('does not call a guess worse than the drilled move good enough', () => {
    const { root } = line();
    root.analysis = analysis(10, [candidate(3, 3, 0, 0), candidate(15, 15, 0.6, 1), candidate(9, 9, 0.95, 2)]);

    const verdict = gradeDrillGuess(root, { x: 9, y: 9 }, 0.6, { x: 15, y: 15 })!;

    expect(verdict.kind).toBe('miss');
    expect(isDrillSolved(verdict.kind)).toBe(false);
  });

  it('separates a real improvement from repeating the mistake', () => {
    const { root } = line();
    root.analysis = analysis(10, [candidate(3, 3, 0, 0), candidate(4, 4, 3, 1), candidate(9, 9, 5.5, 2)]);

    const better = gradeDrillGuess(root, { x: 4, y: 4 }, 6)!;
    expect(better.kind).toBe('better');
    expect(isDrillSolved(better.kind)).toBe(false);
    expect(drillVerdictText(better)).toContain('better');

    // Within a point of what was played is not an improvement worth calling one.
    const same = gradeDrillGuess(root, { x: 9, y: 9 }, 6)!;
    expect(same.kind).toBe('miss');
  });

  it('says the engine did not consider a point rather than inventing a loss for it', () => {
    const { root } = line();

    const verdict = gradeDrillGuess(root, { x: 18, y: 18 }, 6)!;

    expect(verdict.kind).toBe('miss');
    expect(verdict.guessPointsLost).toBeNull();
    expect(drillVerdictText(verdict)).toContain('did not consider');
  });

  it('does not write "gives up -1.1 points" when a candidate scores above the top move', () => {
    const { root } = line();
    root.analysis = analysis(10, [candidate(3, 3, 0, 0), candidate(15, 3, -1.1, 1)]);

    const verdict = gradeDrillGuess(root, { x: 15, y: 3 }, 6)!;

    expect(verdict.kind).toBe('good');
    expect(drillVerdictText(verdict)).toBe('Q16 gives up nothing. The engine plays D16.');
  });

  it('grades nothing without analysis to grade against', () => {
    const { root } = line();
    root.analysis = undefined;

    expect(gradeDrillGuess(root, { x: 3, y: 3 }, 6)).toBeNull();
  });
});

describe('drill copy', () => {
  it('names the position, the side and the cost', () => {
    const { root } = line();
    const mistake = collectDrillMistakes({ rootNode: root, threshold: 3 })[0]!;

    const prompt = drillPromptText(mistake, 0, 3);

    expect(prompt).toContain('1/3');
    expect(prompt).toContain('Move 1');
    expect(prompt).toContain('Black');
    expect(prompt).toContain('6.0 pts');
  });

  it('reports the tally at the end', () => {
    expect(drillSummaryText(3, 3)).toContain('all 3');
    expect(drillSummaryText(1, 3)).toContain('1 of 3');
    expect(drillSummaryText(0, 0)).toContain('No mistakes');
  });

  it('asks and tallies in the reader\'s language', async () => {
    await Promise.all((['zh', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
    const { root } = line();
    const mistake = collectDrillMistakes({ rootNode: root, threshold: 3 })[0]!;

    expect(drillPromptText(mistake, 0, 3, 'zh')).toBe('1/3 · 第 1 手：黑方损失 6.0 目 — 请找一手更好的棋。');
    expect(drillSummaryText(1, 3, 'ko')).toBe('훈련 완료: 3문제 중 1문제를 찾았습니다.');
    expect(drillEvaluatingText('ko')).toBe('내 수를 평가하는 중…');
  });
});

describe('a drill cannot outlive the tree it describes', () => {
  it('is cleared wherever the store replaces the root node', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/store/gameStore.ts', 'utf8');

    // A session is a list of node ids on one line of one tree. Loading a game,
    // starting a new one or resetting swaps that tree out from under it, and a
    // drill left running then points at positions that no longer exist.
    const replacements = [...source.matchAll(/^[ \t]*rootNode: newRoot,$/gm)];
    expect(replacements.length).toBeGreaterThanOrEqual(3);
    for (const match of replacements) {
      const preceding = source.slice(Math.max(0, match.index - 400), match.index);
      expect(preceding, `no drill clear before offset ${match.index}`).toContain('mistakeDrill: null,');
    }
  });
});

describe('nothing on screen answers the position the drill is asking about', () => {
  const read = async (path: string) => {
    const { readFileSync } = await import('node:fs');
    return readFileSync(path, 'utf8');
  };

  it('withholds the engine top move wherever it is named', async () => {
    // Hiding the board hints is not enough on its own: a metric strip reading
    // "BEST MOVE G4", a panel readout labelled "Best", a row of candidate
    // tiles or a candidate list all answer the question in full while the
    // board sits there withholding it. Each of these was found on screen
    // during a drill before it was gated.
    for (const path of [
      'src/components/AnalysisPanel.tsx',
      'src/components/AnalysisCommandBar.tsx',
      'src/components/CandidatePvTiles.tsx',
      'src/components/CandidateMoveList.tsx',
    ]) {
      // Through read-first's gate, which is this drill's gate plus read-first.
      expect(await read(path), path).toContain('areEngineHintsHidden');
    }
    // The dashboard takes the answer as a prop rather than reading the store.
    expect(await read('src/components/dashboard/DesktopDashboard.tsx')).toContain('drillHidesAnswer ? null :');
    expect(await read('src/components/Layout.tsx')).toContain('areEngineHintsHidden({ mistakeDrill, punishQuizArmedNodeId, readFirst }, currentNode.id)');
  });

  it('covers every reader of the best-move summary', async () => {
    // `getCurrentNodeBestMoveSummary` is the shared way to name the engine's
    // move; a new caller that does not check the drill would leak it again.
    const { execSync } = await import('node:child_process');
    const hits = execSync("grep -rl 'getCurrentNodeBestMoveSummary' src/components || true")
      .toString()
      .split('\n')
      .filter(Boolean);
    expect(hits.length).toBeGreaterThan(0);
    for (const path of hits) {
      expect(await read(path), path).toContain('areEngineHintsHidden');
    }
  });

  it('keeps the swing map\u2019s baseline off the answer the drill is withholding', () => {
    /**
     * The drill sits on `parentNodeId` -- the position *before* the mistake --
     * so the answer is the best move at the node the board is showing. The
     * swing map's "compare with the engine's move" reads one level further up,
     * `parent.analysis`, which is the previous position's best move and not the
     * answer. That is the only reason its chip may name a move during a drill,
     * and it is worth pinning: pointing the baseline at the current node's own
     * analysis would turn that tooltip into an answer key.
     */
    const answerAtTheDrillPosition = { x: 7, y: 7, order: 0 };
    const bestOneMoveEarlier = { x: 3, y: 3, order: 0 };
    type Fake = {
      move?: { x: number; y: number } | null;
      analysis?: {
        territory?: number[][];
        moves?: Array<{ x: number; y: number; order: number }>;
      } | null;
      parent?: Fake | null;
      children?: Fake[];
    };
    const parent: Fake = {
      analysis: { territory: [[0]], moves: [bestOneMoveEarlier] },
      children: [],
    };
    const node: Fake = {
      parent,
      move: { x: 1, y: 1 },
      analysis: { territory: [[0]], moves: [answerAtTheDrillPosition] },
    };
    parent.children = [node];

    const baseline = resolveSwingBaseline(node, 'best', (x, y) => `${x},${y}`);
    expect(baseline.kind).toBe('unavailable');
    expect(baseline.kind === 'unavailable' && baseline.reason).toContain('3,3');
    expect(baseline.kind === 'unavailable' && baseline.reason).not.toContain('7,7');
  });

  it('hides the candidates without blaming the engine for the silence', async () => {
    expect(await read('src/components/CandidateMoveList.tsx')).toContain(
      'Hidden while the drill is asking about this position.'
    );
  });
});

describe('what a drill will not accept or ask', () => {
  it('never grades the move actually played as an answer', () => {
    const { root } = line();
    // K10 lost six by the score change, four by the candidate list.
    const verdict = gradeDrillGuess(root, { x: 9, y: 9 }, 6, { x: 9, y: 9 });
    expect(verdict?.kind).toBe('miss');
    expect(isDrillSolved(verdict!.kind)).toBe(false);
  });

  it('skips a position whose best move is the one played, or a pass', () => {
    const { root, blunder } = line();
    root.analysis = analysis(10, [candidate(9, 9, 0, 0), candidate(3, 3, 1, 1)]);
    expect(collectDrillMistakes({ rootNode: root, threshold: 3 })).toHaveLength(0);

    root.analysis = analysis(10, [candidate(-1, -1, 0, 0), candidate(3, 3, 2.5, 1)]);
    expect(collectDrillMistakes({ rootNode: root, threshold: 3 })).toHaveLength(0);
    expect(blunder.move).toMatchObject({ x: 9, y: 9 });
  });
});

describe('isAnswerHidden', () => {
  it('hides the answer for an armed punish quiz as well as for a drill', () => {
    expect(isAnswerHidden({ mistakeDrill: null, punishQuizArmedNodeId: 'blunder' }, 'blunder')).toBe(true);
    expect(isAnswerHidden({ mistakeDrill: null, punishQuizArmedNodeId: 'blunder' }, 'other')).toBe(false);
    expect(isAnswerHidden({ mistakeDrill: null, punishQuizArmedNodeId: null }, 'blunder')).toBe(false);
  });

  it('is what every panel that names the engine move asks', () => {
    for (const file of ['CandidateMoveList', 'CandidatePvTiles', 'AnalysisCommandBar', 'AnalysisPanel']) {
      const source = readFileSync(`src/components/${file}.tsx`, 'utf8');
      expect(source).toContain('areEngineHintsHidden(state, state.currentNode.id)');
      expect(source).not.toContain('isDrillHidingAnswer(');
    }
    expect(readFileSync('src/components/GoBoard.tsx', 'utf8')).toContain('setPunishQuizArmedNodeId(armedNodeId)');
  });
});

