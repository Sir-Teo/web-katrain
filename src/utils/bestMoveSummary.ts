import type { AnalysisResult, AppLocaleId, CandidateMove, GameNode } from '../types';
import { translate } from '../i18n/translate';
import { formatAnalysisScoreLead, formatAnalysisWinRate } from './analysisSummary';
import { formatLocalizedMoveLabel } from './localizedMoveLabel';
import { formatVisitCount } from './visitPresets';

interface BestMoveSummary {
  moveLabel: string;
  detailLabel: string;
  title: string;
}

function candidateOrder(candidate: CandidateMove, fallbackIndex: number): number {
  return Number.isFinite(candidate.order) && candidate.order >= 0 ? candidate.order : fallbackIndex;
}

function bestCandidate(moves: CandidateMove[]): { candidate: CandidateMove; rank: number } | null {
  if (moves.length === 0) return null;

  let best = moves[0]!;
  let bestIndex = 0;
  let bestOrder = candidateOrder(best, 0);
  for (let i = 1; i < moves.length; i += 1) {
    const candidate = moves[i]!;
    const order = candidateOrder(candidate, i);
    if (order < bestOrder) {
      best = candidate;
      bestIndex = i;
      bestOrder = order;
    }
  }

  return { candidate: best, rank: Math.floor(candidateOrder(best, bestIndex)) + 1 };
}

export function formatPolicyPrior(prior: number | null | undefined): string | null {
  if (typeof prior !== 'number' || !Number.isFinite(prior) || prior <= 0) return null;
  const pct = prior * 100;
  const places = pct < 10 ? 1 : 0;
  return `${pct.toFixed(places)}%`;
}

export function getBestMoveSummary(
  analysis: AnalysisResult | null | undefined,
  boardSize: number,
  locale: AppLocaleId = 'en'
): BestMoveSummary | null {
  const best = bestCandidate(analysis?.moves ?? []);
  if (!best) return null;

  const move = best.candidate;
  const moveLabel = formatLocalizedMoveLabel(move, boardSize, locale);
  const policyPrior = formatPolicyPrior(move.prior);
  const visitsLabel = translate(locale, 'analysisBar.visits', { count: formatVisitCount(move.visits) });
  const rankLabel = best.rank === 1 ? null : `#${best.rank}`;
  const detailLabel = [rankLabel, policyPrior ? translate(locale, 'bestMove.policy', { prior: policyPrior }) : visitsLabel]
    .filter(Boolean)
    .join(' · ');

  const titleParts = [
    translate(locale, 'bestMove.title.move', { move: moveLabel }),
    rankLabel ? translate(locale, 'bestMove.title.candidate', { rank: rankLabel }) : null,
    visitsLabel,
    policyPrior ? translate(locale, 'bestMove.title.prior', { prior: policyPrior }) : null,
    translate(locale, 'bestMove.title.score', { score: formatAnalysisScoreLead(move.scoreLead, locale) }),
    translate(locale, 'bestMove.title.blackWin', { winRate: formatAnalysisWinRate(move.winRate) }),
  ].filter(Boolean);

  return {
    moveLabel,
    detailLabel,
    title: titleParts.join(' - '),
  };
}

export function getCurrentNodeBestMoveSummary(
  node: Pick<GameNode, 'analysis' | 'gameState'>,
  locale: AppLocaleId = 'en'
): BestMoveSummary | null {
  return getBestMoveSummary(node.analysis, node.gameState.board.length, locale);
}
