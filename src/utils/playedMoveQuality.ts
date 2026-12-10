import type { AppLocaleId, CandidateMove, GameNode, Player } from '../types';
import { translate } from '../i18n/translate';
import { NO_VALUE, summarizePointsLost, type PointsLostSummary } from './analysisSummary';
import { getActiveChild, type ActiveBranchMap } from './branchNavigation';
import { formatLocalizedMoveLabel } from './localizedMoveLabel';
import { computeNodePointsLost } from './nodeAnalysis';

interface PlayedMoveQuality {
  moveLabel: string;
  playerLabel: 'B' | 'W';
  rank: number | null;
  rankLabel: string;
  valueLabel: string;
  detailLabel: string;
  tone: PointsLostSummary['tone'];
  title: string;
}

function playerLabel(player: Player): 'B' | 'W' {
  return player === 'black' ? 'B' : 'W';
}

function candidateRank(candidate: CandidateMove, candidates: CandidateMove[]): number {
  if (Number.isFinite(candidate.order) && candidate.order >= 0) return Math.floor(candidate.order) + 1;
  const index = candidates.indexOf(candidate);
  return index >= 0 ? index + 1 : 1;
}

function findBestCandidate(candidates: CandidateMove[]): CandidateMove | null {
  return candidates.find((candidate) => candidate.order === 0) ?? candidates[0] ?? null;
}

export function getPlayedMoveQuality(
  node: GameNode,
  pointsLostOverride?: number | null,
  locale: AppLocaleId = 'en'
): PlayedMoveQuality | null {
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;

  const candidates = parent.analysis?.moves ?? [];
  const candidate = candidates.find((item) => item.x === move.x && item.y === move.y) ?? null;
  const pointsLost = typeof pointsLostOverride === 'number' && Number.isFinite(pointsLostOverride)
    ? pointsLostOverride
    : computeNodePointsLost(node);

  if (!candidate && typeof pointsLost !== 'number') return null;

  const rank = candidate ? candidateRank(candidate, candidates) : null;
  const boardSize = node.gameState.board.length;
  const moveLabel = formatLocalizedMoveLabel(move, boardSize, locale);
  const side = playerLabel(move.player);
  const sideLabel = translate(locale, move.player === 'black' ? 'moveQuality.side.black' : 'moveQuality.side.white');
  const rankLabel = rank ? `#${rank}` : translate(locale, 'moveQuality.unranked');
  const summary = summarizePointsLost(pointsLost, locale);
  // The engine's own first choice is the best move even before its loss is known.
  const isBest = summary.label === NO_VALUE && rank === 1;
  const valueLabel = isBest ? translate(locale, 'moveQuality.label.best') : summary.label;
  const tone = isBest ? 'success' : summary.tone;
  const bestCandidate = findBestCandidate(candidates);
  const bestLabel = bestCandidate ? formatLocalizedMoveLabel(bestCandidate, boardSize, locale) : null;
  const played = translate(locale, 'moveQuality.played', { side: sideLabel, move: moveLabel });

  const titleParts = [played];
  if (rank) titleParts.push(translate(locale, 'moveQuality.engineCandidate', { rank: rankLabel }));
  if (summary.label !== NO_VALUE) titleParts.push(summary.label.toLowerCase());
  if (bestLabel && bestLabel !== moveLabel) titleParts.push(translate(locale, 'moveQuality.bestWas', { move: bestLabel }));

  return {
    moveLabel,
    playerLabel: side,
    rank,
    rankLabel,
    valueLabel,
    detailLabel: rank
      ? translate(locale, 'moveQuality.playedRank', { side: sideLabel, move: moveLabel, rank: rankLabel })
      : played,
    tone,
    title: titleParts.join(' - '),
  };
}

export function getNextMoveQuality(
  node: GameNode,
  activeBranches: ActiveBranchMap = {},
  locale: AppLocaleId = 'en'
): PlayedMoveQuality | null {
  const nextNode = getActiveChild(node, activeBranches);
  return nextNode ? getPlayedMoveQuality(nextNode, undefined, locale) : null;
}
