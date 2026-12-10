import { translate } from '../i18n/translate';
import type { AppLocaleId, GameSettings } from '../types';

type TopMoveMetric = GameSettings['trainerTopMovesShow'];
type PolicyHeatmapMetric = GameSettings['analysisPolicyMetric'];

/** In the order the analysis bar's Hint chip cycles them. */
export const TOP_MOVE_METRIC_OPTIONS: Array<{ value: TopMoveMetric }> = [
  { value: 'top_move_delta_score' },
  { value: 'top_move_visits' },
  { value: 'top_move_score' },
  { value: 'top_move_winrate' },
  { value: 'top_move_delta_winrate' },
  { value: 'top_move_nothing' },
];

export const TOP_MOVE_METRIC_SELECT_OPTIONS: Array<{ value: TopMoveMetric; label: string }> = [
  { value: 'top_move_delta_score', label: 'Delta Score (points lost)' },
  { value: 'top_move_visits', label: 'Visits' },
  { value: 'top_move_score', label: 'Score' },
  { value: 'top_move_winrate', label: 'Winrate' },
  { value: 'top_move_delta_winrate', label: 'Delta Winrate' },
  { value: 'top_move_nothing', label: 'Nothing' },
];

/** In the order the analysis bar's Map chip cycles them. */
export const POLICY_HEATMAP_METRIC_OPTIONS: Array<{ value: PolicyHeatmapMetric }> = [
  { value: 'policy' },
  { value: 'delta_score' },
  { value: 'delta_winrate' },
];

export const POLICY_HEATMAP_METRIC_SELECT_OPTIONS: Array<{ value: PolicyHeatmapMetric; label: string }> = [
  { value: 'policy', label: 'Move Probability' },
  { value: 'delta_score', label: 'Score Change' },
  { value: 'delta_winrate', label: 'Win-rate Change' },
];

/**
 * The metric's name: `short` as the analysis bar's chip prints it ("Delta"),
 * `long` as Settings names it ("Delta Score (points lost)").
 */
export function getTopMoveMetricLabel(
  metric: TopMoveMetric,
  variant: 'long' | 'short' = 'long',
  locale: AppLocaleId = 'en'
): string {
  const option = TOP_MOVE_METRIC_OPTIONS.find((item) => item.value === metric) ?? TOP_MOVE_METRIC_OPTIONS[0]!;
  return variant === 'short'
    ? translate(locale, `metric.topShort.${option.value}`)
    : translate(locale, `metric.top.${option.value}`);
}

export function nextTopMoveMetric(metric: TopMoveMetric): TopMoveMetric {
  const index = TOP_MOVE_METRIC_OPTIONS.findIndex((item) => item.value === metric);
  return TOP_MOVE_METRIC_OPTIONS[(index + 1) % TOP_MOVE_METRIC_OPTIONS.length]!.value;
}

export function getPolicyHeatmapMetricLabel(
  metric: PolicyHeatmapMetric | undefined,
  variant: 'long' | 'short' = 'long',
  locale: AppLocaleId = 'en'
): string {
  const option = POLICY_HEATMAP_METRIC_OPTIONS.find((item) => item.value === metric) ?? POLICY_HEATMAP_METRIC_OPTIONS[0]!;
  return variant === 'short'
    ? translate(locale, `metric.policyShort.${option.value}`)
    : translate(locale, `metric.policy.${option.value}`);
}

export function nextPolicyHeatmapMetric(metric: PolicyHeatmapMetric | undefined): PolicyHeatmapMetric {
  // An unset metric already reads as the first option everywhere else, so
  // findIndex's -1 would advance it back onto itself and the control would
  // look stuck. Treat "unset" as the option the label is showing.
  const index = Math.max(0, POLICY_HEATMAP_METRIC_OPTIONS.findIndex((item) => item.value === metric));
  return POLICY_HEATMAP_METRIC_OPTIONS[(index + 1) % POLICY_HEATMAP_METRIC_OPTIONS.length]!.value;
}
