import { translate, type PlainMessageKey } from '../i18n/translate';
import type { AppLocaleId, GameNode } from '../types';

type AnalysisCoverageTone = 'empty' | 'partial' | 'complete';

export interface AnalysisCoverageSummary {
  analyzed: number;
  total: number;
  percent: number;
  valueLabel: string;
  stateLabel: string;
  title: string;
  tone: AnalysisCoverageTone;
}

export function isReportReadyAnalysis(analysis: GameNode['analysis']): boolean {
  if (!analysis) return false;
  if (!Number.isFinite(analysis.rootScoreLead) || !Number.isFinite(analysis.rootWinRate)) return false;
  if (analysis.moves.length > 0) return true;
  return typeof analysis.rootVisits === 'number' && Number.isFinite(analysis.rootVisits) && analysis.rootVisits > 1;
}

const COVERAGE_STATE_KEYS = {
  noLine: 'phonePanel.coverage.noLine',
  empty: 'phonePanel.coverage.none',
  complete: 'phonePanel.coverage.complete',
  partial: 'phonePanel.coverage.partial',
} as const satisfies Record<string, PlainMessageKey>;

/** How much of a line is analyzed, worded in `options.locale` (English by default). */
export function summarizeAnalysisCoverage(
  nodes: readonly Pick<GameNode, 'analysis'>[],
  options: { isAnalyzed?: (node: Pick<GameNode, 'analysis'>) => boolean; locale?: AppLocaleId } = {}
): AnalysisCoverageSummary {
  const locale = options.locale ?? 'en';
  const total = nodes.length;
  const isAnalyzed = options.isAnalyzed ?? ((node: Pick<GameNode, 'analysis'>) => !!node.analysis);
  const analyzed = nodes.reduce((count, node) => count + (isAnalyzed(node) ? 1 : 0), 0);
  const percent = total > 0 ? analyzed / total : 0;
  const tone: AnalysisCoverageTone =
    total === 0 || analyzed === 0 ? 'empty' : analyzed === total ? 'complete' : 'partial';
  const stateLabel = translate(locale, COVERAGE_STATE_KEYS[total === 0 ? 'noLine' : tone]);

  return {
    analyzed,
    total,
    percent,
    valueLabel: total > 0 ? `${analyzed}/${total}` : '-',
    stateLabel,
    title:
      total > 0
        ? translate(locale, 'phonePanel.coverage.title', { analyzed, total })
        : translate(locale, 'phonePanel.coverage.unavailable'),
    tone,
  };
}
