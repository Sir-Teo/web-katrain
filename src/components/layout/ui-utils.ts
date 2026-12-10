import { formatReadableScoreLead } from '../../utils/analysisSummary';
import { formatBoardMoveLabel } from '../../lib/gtp';
import { translate } from '../../i18n/translate';
import { formatLocalizedMoveLabel } from '../../utils/localizedMoveLabel';
import type { AppLocaleId } from '../../types';
export function rgba(color: readonly [number, number, number, number], alphaOverride?: number): string {
  const a = typeof alphaOverride === 'number' ? alphaOverride : color[3];
  return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)}, ${a})`;
}

/** Loose-coordinate adapter for the panels that never build a Move object. */
export function formatMoveLabel(x: number, y: number, boardSize = 19): string {
  return formatBoardMoveLabel({ x, y }, boardSize);
}

/**
 * What a screen reader hears when the board position changes.
 *
 * The board itself carries a static "Go board" label and the move counter is an
 * input whose value changes silently, so navigating a game announced nothing.
 * Keep this to the position — number, colour, point — which is what the move
 * counter and the tree node labels already say in text.
 */
export function formatBoardAnnouncement(args: {
  move: { x: number; y: number; player: 'black' | 'white' } | null;
  moveNumber: number;
  totalMoves: number;
  boardSize?: number;
  winRate?: number | null;
  scoreLead?: number | null;
  locale?: AppLocaleId;
}): string {
  const { move, moveNumber, totalMoves, boardSize = 19, winRate, scoreLead, locale = 'en' } = args;
  const position = move
    ? translate(locale, 'announce.move', {
        number: moveNumber,
        total: totalMoves,
        player: translate(locale, move.player === 'black' ? 'common.black' : 'common.white'),
        move: formatLocalizedMoveLabel(move, boardSize, locale),
      })
    : totalMoves > 0
      ? translate(locale, 'announce.start', { count: totalMoves })
      : translate(locale, 'announce.empty');

  // Evaluation only once it has arrived, and rounded coarser than the display.
  // The engine keeps refining a position as it deepens — 38.1% became 38.3%,
  // +5.7 became +5.5 — and every refinement that changes this string is another
  // thing spoken aloud. Whole percent and half a point are as precise as speech
  // needs, and they hold steady across those refinements.
  if (typeof winRate !== 'number' || !Number.isFinite(winRate)) return position;
  const spokenWinRate = `${Math.round(winRate * 100)}%`;
  return typeof scoreLead === 'number' && Number.isFinite(scoreLead)
    ? translate(locale, 'announce.evaluationScore', {
        position,
        winRate: spokenWinRate,
        score: formatReadableScoreLead(Math.round(scoreLead * 2) / 2, locale),
      })
    : translate(locale, 'announce.evaluation', { position, winRate: spokenWinRate });
}

export function playerToShort(p: 'black' | 'white'): string {
  return p === 'black' ? 'B' : 'W';
}

export function formatPositionSummary(args: {
  move: { x: number; y: number; player: 'black' | 'white' } | null;
  currentPlayer: 'black' | 'white';
  moveNumber: number;
  boardSize?: number;
  positionLabel?: string;
  locale?: AppLocaleId;
}): { playerLabel: string; moveNumberLabel: string; pointLabel: string; title: string } {
  const locale = args.locale ?? 'en';
  const player = args.move?.player ?? args.currentPlayer;
  const playerLabel = playerToShort(player);
  const isRoot = !args.move && args.positionLabel === undefined;
  const pointLabel = args.move
    ? formatLocalizedMoveLabel(args.move, args.boardSize, locale)
    : args.positionLabel ?? translate(locale, 'position.root');
  const playerName = translate(locale, player === 'black' ? 'common.black' : 'common.white');
  return {
    playerLabel,
    moveNumberLabel: String(args.moveNumber),
    pointLabel,
    title: args.move
      ? translate(locale, 'position.played', { player: playerName, point: pointLabel })
      : isRoot
        ? translate(locale, 'position.toPlayRoot', { player: playerName })
        : translate(locale, 'position.toPlayAt', { player: playerName, point: pointLabel }),
  };
}

export const panelCardBase = 'panel-section';
export const panelCardOpen = '';
export const panelCardClosed = '';
