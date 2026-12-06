import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { nodeAnalysisPositionKey } from '../src/store/gameTree';
import { buildReviewGame, mainLineNodes, reviewGameKey } from '../src/utils/reviewGameTree';
import { parseSgf } from '../src/utils/sgf';

const keysOf = (line: ReturnType<typeof mainLineNodes>, rules: Parameters<typeof nodeAnalysisPositionKey>[1]) =>
  line.map((node) => nodeAnalysisPositionKey(node, rules));

/** The main line `loadGame` builds for `sgf`, read straight off the store. */
const openedLine = (sgf: string) => {
  useGameStore.getState().resetGame();
  useGameStore.setState((state) => ({ settings: { ...state.settings, loadSgfFastAnalysis: false, gameRules: 'japanese' } }));
  useGameStore.getState().loadGame(parseSgf(sgf));
  const state = useGameStore.getState();
  return { line: mainLineNodes(state.rootNode), rules: state.settings.gameRules, root: state.rootNode };
};

const SAMPLES: Record<string, string> = {
  plain: '(;GM[1]SZ[9]KM[7];B[cc];W[gg];B[cg];W[gc];B[ee];W[ef])',
  handicap: '(;GM[1]SZ[19]HA[4]KM[0.5]RU[Chinese];W[cc];B[ee];W[cq];B[];W[qe])',
  explicitSetup: '(;GM[1]SZ[13]AB[dd][jj]AW[dj]PL[W]KM[5.5];W[jd];B[gg])',
  rootMove: '(;GM[1]SZ[9]KM[6.5]B[ee];W[cc];B[gg])',
  emptyAndComment: '(;GM[1]SZ[9];B[ee];;W[cc]C[a note];B[gg]C[x];LB[aa:A];W[gc])',
  illegalFirstVariation: '(;GM[1]SZ[9];B[ee](;W[ee];B[aa])(;W[cc];B[gg]))',
  capturesAndKo: '(;GM[1]SZ[9];B[ba];W[ca];B[ab];W[bb];B[ac];W[aa])',
};

describe('a game built for batch review', () => {
  for (const [name, sgf] of Object.entries(SAMPLES)) {
    it(`reads every main-line position as the opened game does: ${name}`, () => {
      const opened = openedLine(sgf);
      const built = buildReviewGame(sgf, 'japanese');
      expect(built.rules).toBe(opened.rules);
      expect(keysOf(built.line, built.rules)).toEqual(keysOf(opened.line, opened.rules));
      expect(built.key).toBe(reviewGameKey(opened.root));
    });
  }

  it('agrees on the bundled professional games', () => {
    const dir = 'src/data/sgf';
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.sgf')).slice(0, 3)) {
      const sgf = readFileSync(`${dir}/${file}`, 'utf8');
      const opened = openedLine(sgf);
      const built = buildReviewGame(sgf, 'japanese');
      expect(built.line.length, file).toBe(opened.line.length);
      expect(keysOf(built.line, built.rules), file).toEqual(keysOf(opened.line, opened.rules));
      expect(built.key, file).toBe(reviewGameKey(opened.root));
    }
  });

  it('files a game under its moves, not its name or comments', () => {
    const a = buildReviewGame('(;GM[1]SZ[9]PB[Ann];B[ee];W[cc])', 'japanese').key;
    expect(buildReviewGame('(;GM[1]SZ[9]PB[Bob]C[hello];B[ee]C[nice];W[cc])', 'japanese').key).toBe(a);
    expect(buildReviewGame('(;GM[1]SZ[9];B[ee];W[cd])', 'japanese').key).not.toBe(a);
    expect(buildReviewGame('(;GM[1]SZ[9]KM[0.5];B[ee];W[cc])', 'japanese').key).not.toBe(a);
  });

  it('keeps the rules the file names, and the fallback when it names none', () => {
    expect(buildReviewGame('(;GM[1]SZ[9]RU[Chinese];B[ee])', 'japanese').rules).toBe('chinese');
    expect(buildReviewGame('(;GM[1]SZ[9];B[ee])', 'korean').rules).toBe('korean');
  });
});
