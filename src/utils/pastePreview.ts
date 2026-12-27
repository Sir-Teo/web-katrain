import type { GameRules } from '../types';
import { sgfFromBoardTextDiagram } from './boardTextDiagram';
import { buildReviewGame } from './reviewGameTree';
import { parseSgf } from './sgf';
import { countSgfGames } from './sgfScan';
import { decodeSgfFromShareUrl } from './shareLink';
import type { getPasteSgfInputInfo } from './pasteSgfInput';

// Keep replay bounded while editing. Large studies still open through the
// normal importer. A semicolon in a comment only makes this estimate stricter.
const PREVIEW_LIMIT = 32 * 1024;
const NODE_LIMIT = 768;

export function pastePreview(text: string, kind: ReturnType<typeof getPasteSgfInputInfo>['kind'], rules: GameRules) {
  if (text.length > PREVIEW_LIMIT) return null;
  const sgf = kind === 'sgf' ? text
    : kind === 'diagram' ? sgfFromBoardTextDiagram(text)
    : kind === 'share' ? decodeSgfFromShareUrl(text, PREVIEW_LIMIT)
    : null;
  if (!sgf || (sgf.match(/;/g)?.length ?? 0) > NODE_LIMIT) return null;

  try {
    const parsed = parseSgf(sgf);
    if (parsed.truncated) return null;
    const { properties, line } = buildReviewGame(parsed, rules, { restoreAnalysis: false });
    const { board, currentPlayer, moveHistory } = line.at(-1)!.gameState;
    if (moveHistory.length !== parsed.moves.length) return null;
    return {
      board, currentPlayer, moveCount: moveHistory.length, gameCount: countSgfGames(sgf),
      black: properties.PB?.[0], white: properties.PW?.[0],
      name: properties.GN?.[0], result: properties.RE?.[0],
    };
  } catch {
    // An incomplete edit can fail to parse. Keep the format hint until Open.
    return null;
  }
}
