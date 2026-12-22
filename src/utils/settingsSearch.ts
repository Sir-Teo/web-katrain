import { translate, type PlainMessageKey } from '../i18n/translate';
import { applySearchDialect } from './searchTerms';
import { type SettingsTabId } from './settingsTabs';
import type { AppLocaleId, GameSettings } from '../types';
import { BOARD_SIZES } from './boardSize';

export interface SettingsSearchEntry {
  /** DOM id of the control's label target, used to scroll and focus it. */
  id: string;
  tab: SettingsTabId;
  /** The control's own label in the catalog, so a result reads as the control does. */
  labelKey: PlainMessageKey;
  /** The English label. Always searched, so English words find a setting in any language. */
  label: string;
  /**
   * Words the control answers to that its label does not contain.
   *
   * Only the label was searched, so a control whose meaning lives in its
   * *options* could not be found by that meaning. The sharpest case was
   * accessibility: "Evaluation Theme" offers "Red/Green colorblind", and
   * searching the settings for "colorblind" returned nothing at all.
   *
   * These are the app's own words for the same thing -- option text, or the
   * name the rest of the UI uses -- not guesses at what someone might type.
   */
  keywords?: readonly string[];
}

/**
 * Every labelled control in the settings modal, with the tab it lives on.
 *
 * The modal only mounts the active tab's panel, so a search box cannot find a
 * control by walking the DOM — it has to know where things are before going
 * there. Generated from the modal's own `<label htmlFor="settings-…">` markup
 * and `data-settings-search-id` markers on composite controls;
 * `settingsSearch.test.ts` re-derives it from the source and fails if the two
 * drift apart, so a control added to the modal cannot quietly go unsearchable.
 */
const SETTINGS_SEARCH_SOURCE: ReadonlyArray<Omit<SettingsSearchEntry, 'label'>> = [
  // Searched by both layout names and by what someone new would type.
  { id: 'settings-layout-preset', tab: 'general', labelKey: 'settings.search.layout', keywords: ['simple', 'pro', 'beginner', 'expert', 'declutter', 'experience', 'level'] },
  { id: 'settings-show-coordinates', tab: 'general', labelKey: 'settings.showCoordinates' },
  { id: 'settings-next-move-preview', tab: 'general', labelKey: 'settings.nextMovePreview' },
  { id: 'settings-show-move-numbers', tab: 'general', labelKey: 'settings.showMoveNumbers' },
  { id: 'settings-show-board-controls', tab: 'general', labelKey: 'settings.showBoardControls' },
  { id: 'settings-fuzzy-stone-placement', tab: 'general', labelKey: 'settings.fuzzyStones' },
  { id: 'settings-default-board-size', tab: 'general', labelKey: 'settings.defaultBoardSize', keywords: BOARD_SIZES.flatMap(size => [`${size}x${size}`, `${size}×${size}`]) },
  { id: 'settings-default-handicap', tab: 'general', labelKey: 'settings.defaultHandicap' },
  { id: 'settings-app-locale', tab: 'general', labelKey: 'language.heading', keywords: ['locale', 'translation', 'document language', 'chinese', 'japanese', 'korean'] },
  { id: 'settings-ui-theme', tab: 'general', labelKey: 'settings.uiTheme', keywords: ['dark', 'light', 'system', 'kaya', 'studio', 'appearance'] },
  // The nine board themes by name, so the one someone remembers finds the
  // control that offers it.
  { id: 'settings-board-theme', tab: 'general', labelKey: 'settings.boardTheme', keywords: ['bamboo', 'classic', 'flat color', 'dark mode', 'hikaru', 'shell', 'slate', 'yunzi', 'happy stones', 'kifu', 'baduktv', 'stones', 'wood', 'appearance'] },
  // Its options are Compact / Comfortable / Large, and what they change is the
  // size of controls and text -- which is what someone searching for it types.
  { id: 'settings-ui-density', tab: 'general', labelKey: 'settings.uiDensity', keywords: ['compact', 'comfortable', 'large', 'spacing', 'text size', 'control size'] },
  { id: 'settings-sound-enabled', tab: 'general', labelKey: 'settings.sound' },
  { id: 'settings-timer-sound', tab: 'general', labelKey: 'settings.timerSound' },
  { id: 'settings-main-time', tab: 'general', labelKey: 'settings.timer.mainTime' },
  { id: 'settings-byo-length', tab: 'general', labelKey: 'settings.timer.byoLength', keywords: ['byo-yomi', 'byoyomi', 'overtime', 'clock', 'time control'] },
  { id: 'settings-byo-periods', tab: 'general', labelKey: 'settings.timer.byoPeriods', keywords: ['byo-yomi', 'byoyomi', 'overtime', 'clock', 'time control'] },
  { id: 'settings-minimal-use', tab: 'general', labelKey: 'settings.timer.minimalUse' },
  { id: 'settings-gamepad-navigation', tab: 'general', labelKey: 'settings.gamepad' },
  { id: 'settings-touch-haptics', tab: 'general', labelKey: 'settings.haptics' },
  { id: 'settings-legacy-game-encoding', tab: 'general', labelKey: 'settings.legacyEncoding' },
  { id: 'settings-load-sgf-rewind', tab: 'general', labelKey: 'settings.loadRewind' },
  { id: 'settings-load-sgf-fast-analysis', tab: 'general', labelKey: 'settings.loadFastAnalysis' },
  { id: 'settings-pv-animation-time', tab: 'general', labelKey: 'settings.pvAnimTime' },
  { id: 'settings-pv-animation-moves', tab: 'general', labelKey: 'settings.pvAnimMoves' },
  { id: 'settings-game-rules', tab: 'general', labelKey: 'settings.rules', keywords: ['komi', 'scoring', 'japanese', 'chinese', 'aga', 'korean', 'tromp-taylor'] },
  { id: 'settings-analysis-show-children', tab: 'analysis', labelKey: 'settings.overlay.children' },
  { id: 'settings-analysis-evaluation-dots', tab: 'analysis', labelKey: 'settings.overlay.evalDots' },
  { id: 'settings-analysis-top-moves', tab: 'analysis', labelKey: 'settings.overlay.topMoves' },
  { id: 'settings-analysis-experience', tab: 'analysis', labelKey: 'settings.search.detail' },
  { id: 'settings-analysis-policy', tab: 'analysis', labelKey: 'settings.overlay.heatmap' },
  { id: 'settings-analysis-ownership', tab: 'analysis', labelKey: 'settings.overlay.ownership' },
  { id: 'settings-analysis-evaluation-theme', tab: 'analysis', labelKey: 'settings.evalTheme', keywords: ['colorblind', 'color blind', 'red green', 'accessibility'] },
  { id: 'settings-analysis-low-visits-threshold', tab: 'analysis', labelKey: 'settings.lowVisits' },
  { id: 'settings-analysis-primary-label', tab: 'analysis', labelKey: 'settings.primaryLabel' },
  { id: 'settings-analysis-secondary-label', tab: 'analysis', labelKey: 'settings.secondaryLabel' },
  { id: 'settings-analysis-policy-heatmap', tab: 'analysis', labelKey: 'settings.heatmapMetric' },
  { id: 'settings-analysis-extra-precision', tab: 'analysis', labelKey: 'settings.extraPrecision' },
  { id: 'settings-analysis-show-ai-dots', tab: 'analysis', labelKey: 'settings.showAiDots' },
  { id: 'settings-analysis-save-analysis', tab: 'analysis', labelKey: 'settings.saveAnalysis' },
  { id: 'settings-analysis-save-sgf-marks', tab: 'analysis', labelKey: 'settings.saveMarks' },
  { id: 'settings-analysis-lock-ai-details', tab: 'analysis', labelKey: 'settings.lockAi' },
  // Not 'rank': "kyu rank" is the AI opponent's strength, and a search for it
  // under another AI strategy must still come back empty.
  { id: 'settings-student-level', tab: 'analysis', labelKey: 'settings.studentLevel', keywords: ['kyu', 'dan', 'strength', 'skill', 'beginner', 'newcomer', 'inaccuracy', 'blunder', 'strict'] },
  { id: 'settings-analysis-last-n-eval-dots', tab: 'analysis', labelKey: 'settings.lastDots' },
  { id: 'settings-analysis-mistake-threshold', tab: 'analysis', labelKey: 'settings.mistakeThreshold' },
  { id: 'settings-ai-strategy', tab: 'ai', labelKey: 'ai.strategy' },
  // Searching bots only; the policy bots need one evaluation and show no control.
  { id: 'settings-ai-think-time', tab: 'ai', labelKey: 'settings.thinkTime', keywords: ['ai speed', 'thinking time', 'time per move', 'slow ai', 'fast ai'] },
  { id: 'settings-ai-handicap-automatic', tab: 'ai', labelKey: 'settings.ai.handicap.automatic' },
  { id: 'settings-ai-handicap-pda', tab: 'ai', labelKey: 'settings.ai.handicap.pda' },
  { id: 'settings-ai-rank-kyu', tab: 'ai', labelKey: 'settings.ai.kyuRank' },
  { id: 'settings-ai-scoreloss-strength', tab: 'ai', labelKey: 'ai.param.scoreLossStrength' },
  { id: 'settings-ai-jigo-target-score', tab: 'ai', labelKey: 'ai.param.targetScore' },
  { id: 'settings-ai-ownership-max-points-lost', tab: 'ai', labelKey: 'ai.param.maxPointsLost' },
  { id: 'settings-ai-ownership-settled-weight', tab: 'ai', labelKey: 'ai.param.settledWeight' },
  { id: 'settings-ai-ownership-opponent-factor', tab: 'ai', labelKey: 'ai.param.opponentFactor' },
  { id: 'settings-ai-ownership-min-visits', tab: 'ai', labelKey: 'ai.param.minVisits' },
  { id: 'settings-ai-ownership-attach-penalty', tab: 'ai', labelKey: 'ai.param.attachPenalty' },
  { id: 'settings-ai-ownership-tenuki-penalty', tab: 'ai', labelKey: 'ai.param.tenukiPenalty' },
  { id: 'settings-ai-policy-opening-moves', tab: 'ai', labelKey: 'ai.param.openingMoves' },
  { id: 'settings-ai-weighted-override', tab: 'ai', labelKey: 'ai.param.override' },
  { id: 'settings-ai-weighted-weaken', tab: 'ai', labelKey: 'ai.param.weaken' },
  { id: 'settings-ai-weighted-lower', tab: 'ai', labelKey: 'ai.param.lower' },
  { id: 'settings-ai-pick-override', tab: 'ai', labelKey: 'ai.param.override' },
  { id: 'settings-ai-pick-n', tab: 'ai', labelKey: 'ai.param.pickN' },
  { id: 'settings-ai-pick-frac', tab: 'ai', labelKey: 'ai.param.pickFrac' },
  { id: 'settings-ai-local-override', tab: 'ai', labelKey: 'ai.param.override' },
  { id: 'settings-ai-local-stddev', tab: 'ai', labelKey: 'ai.param.stddev' },
  { id: 'settings-ai-local-endgame', tab: 'ai', labelKey: 'ai.param.endgame' },
  { id: 'settings-ai-local-pick-n', tab: 'ai', labelKey: 'ai.param.pickN' },
  { id: 'settings-ai-local-pick-frac', tab: 'ai', labelKey: 'ai.param.pickFrac' },
  { id: 'settings-ai-tenuki-override', tab: 'ai', labelKey: 'ai.param.override' },
  { id: 'settings-ai-tenuki-stddev', tab: 'ai', labelKey: 'ai.param.stddev' },
  { id: 'settings-ai-tenuki-endgame', tab: 'ai', labelKey: 'ai.param.endgame' },
  { id: 'settings-ai-tenuki-pick-n', tab: 'ai', labelKey: 'ai.param.pickN' },
  { id: 'settings-ai-tenuki-pick-frac', tab: 'ai', labelKey: 'ai.param.pickFrac' },
  { id: 'settings-ai-edge-override', tab: 'ai', labelKey: 'ai.param.override' },
  { id: 'settings-ai-edge-threshold', tab: 'ai', labelKey: 'ai.param.threshold' },
  { id: 'settings-ai-edge-line-weight', tab: 'ai', labelKey: 'ai.param.lineWeight' },
  { id: 'settings-ai-edge-pick-n', tab: 'ai', labelKey: 'ai.param.pickN' },
  { id: 'settings-ai-edge-pick-frac', tab: 'ai', labelKey: 'ai.param.pickFrac' },
  { id: 'settings-ai-edge-endgame', tab: 'ai', labelKey: 'ai.param.endgame' },
  { id: 'settings-human-sl-enabled', tab: 'ai', labelKey: 'settings.human.enable' },
  { id: 'settings-human-sl-profile', tab: 'ai', labelKey: 'settings.human.profile' },
  { id: 'settings-human-sl-bot-style', tab: 'ai', labelKey: 'settings.human.botStyle' },
  { id: 'settings-human-sl-adaptive', tab: 'ai', labelKey: 'settings.human.adaptive', keywords: ['adaptive', 'ladder', 'level', 'handicap'] },
  { id: 'settings-human-sl-source', tab: 'ai', labelKey: 'settings.human.policySource' },
  { id: 'settings-human-sl-url', tab: 'ai', labelKey: 'settings.human.url' },
  { id: 'settings-katago-root-policy-temperature', tab: 'ai', labelKey: 'settings.engine.rootPolicyTemperature' },
  { id: 'settings-katago-model-url', tab: 'ai', labelKey: 'settings.model.url' },
  { id: 'settings-katago-backend', tab: 'ai', labelKey: 'settings.backend', keywords: ['webgpu', 'gpu', 'wasm', 'cpu', 'engine'] },
  // The native engine is a different program, so it answers to the words people
  // use for running KataGo outside the browser.
  { id: 'settings-engine-source', tab: 'ai', labelKey: 'localEngine.source', keywords: ['engine source', 'browser', 'gpu'] },
  { id: 'settings-local-bridge', tab: 'ai', labelKey: 'localEngine.heading', keywords: ['native', 'bridge', 'websocket', 'desktop'] },
  { id: 'settings-local-engine-url', tab: 'ai', labelKey: 'localEngine.url', keywords: ['url', 'websocket', 'localhost'] },
  { id: 'settings-embedded', tab: 'ai', labelKey: 'embedded.title', keywords: ['native', 'wasm', 'offline', 'reference', 'parallel', 'threads', 'genmove'] },
  { id: 'settings-tuning', tab: 'ai', labelKey: 'settings.tuning.title', keywords: ['search', 'exploration', 'cpuct', 'humanSL', 'ai game time'] },
  { id: 'settings-katago-visits', tab: 'ai', labelKey: 'settings.visits' },
  { id: 'settings-katago-fast-review-depth', tab: 'ai', labelKey: 'settings.fastReviewDepth' },
  { id: 'settings-katago-max-time', tab: 'ai', labelKey: 'settings.engine.maxTime' },
  { id: 'settings-katago-batch-size', tab: 'ai', labelKey: 'settings.engine.batchSize' },
  { id: 'settings-katago-max-children', tab: 'ai', labelKey: 'settings.engine.maxChildren' },
  { id: 'settings-katago-top-moves', tab: 'ai', labelKey: 'settings.engine.topMoves' },
  { id: 'settings-katago-wide-root-noise', tab: 'ai', labelKey: 'settings.engine.wideRootNoise' },
  { id: 'settings-katago-pv-len', tab: 'ai', labelKey: 'settings.engine.pvLen' },
  { id: 'settings-katago-ownership', tab: 'ai', labelKey: 'settings.engine.ownership' },
  { id: 'settings-katago-reuse-tree', tab: 'ai', labelKey: 'settings.engine.reuseTree' },
  { id: 'settings-katago-randomize-symmetry', tab: 'ai', labelKey: 'settings.engine.randomizeSymmetry' },
  { id: 'settings-katago-conservative-pass', tab: 'ai', labelKey: 'settings.engine.conservativePass' },
  { id: 'settings-katago-fill-dame-before-pass', tab: 'ai', labelKey: 'settings.engine.fillDame' },
  { id: 'settings-shortcuts-list', tab: 'shortcuts', labelKey: 'settings.tab.shortcuts', keywords: ['shortcut', 'shortcuts', 'hotkey', 'hotkeys', 'keybind', 'keybinding', 'keyboard'] },
];

export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchEntry[] = SETTINGS_SEARCH_SOURCE.map((entry) => ({
  ...entry,
  label: translate('en', entry.labelKey),
}));

/** Expose direct links only for the tools the chosen engine can open. */
export function engineSettingsIndex(source: GameSettings['engineSource']): readonly SettingsSearchEntry[] {
  if (source === 'browser') return SETTINGS_SEARCH_INDEX;
  const tools: Omit<SettingsSearchEntry, 'label'>[] = [
    { id: 'settings-study', tab: 'ai', labelKey: 'nativeRecord.title', keywords: ['study', 'sgf', 'rectangle'] },
  ];
  if (source === 'embedded') tools.push(
    { id: 'settings-console', tab: 'ai', labelKey: 'embedded.console', keywords: ['gtp', 'json', 'commands'] },
    { id: 'settings-overrides', tab: 'ai', labelKey: 'embedded.extra', keywords: ['config', 'overrides'] },
  );
  return [...SETTINGS_SEARCH_INDEX, ...tools.map(entry => ({ ...entry, label: translate('en', entry.labelKey) }))];
}

/** Human-readable tab names, for labelling a result with where it will take you. */
export const SETTINGS_TAB_LABELS: Record<SettingsTabId, string> = {
  general: 'General',
  analysis: 'Analysis',
  ai: 'AI',
  shortcuts: 'Shortcuts',
};

const STRATEGY_SPECIFIC_SETTING_GROUPS: ReadonlyArray<readonly [string, readonly GameSettings['aiStrategy'][]]> = [
  ['settings-ai-think-', ['default', 'human', 'handicap', 'antimirror', 'scoreloss', 'jigo', 'simple', 'settle']],
  ['settings-ai-rank-', ['rank']],
  ['settings-ai-scoreloss-', ['scoreloss']],
  ['settings-ai-jigo-', ['jigo']],
  ['settings-ai-ownership-', ['simple', 'settle']],
  ['settings-ai-policy-', ['policy']],
  ['settings-ai-weighted-', ['weighted']],
  ['settings-ai-pick-', ['pick']],
  ['settings-ai-local-', ['local']],
  ['settings-ai-tenuki-', ['tenuki']],
  ['settings-ai-edge-', ['influence', 'territory']],
  ['settings-ai-handicap-', ['handicap']],
  ['settings-human-sl-bot-style', ['human']],
  ['settings-human-sl-adaptive', ['human']],
];

/** Keep search results actionable without silently changing the selected AI strategy. */
function isSettingAvailable(entry: SettingsSearchEntry, aiStrategy: GameSettings['aiStrategy']): boolean {
  const group = STRATEGY_SPECIFIC_SETTING_GROUPS.find(([prefix]) => entry.id.startsWith(prefix));
  return !group || group[1].includes(aiStrategy);
}

// Letters and digits of any script, so a query in Chinese, Japanese or Korean
// matches the translated label; everything else separates words.
const normalize = (value: string) =>
  applySearchDialect(value.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Settings matching `query`, best first.
 *
 * Ranking is deliberately blunt — a label that starts with what was typed comes
 * before one that merely contains it — because the list is short and a settings
 * search is a lookup, not a discovery tool. Every term must appear, so "board
 * size" narrows rather than widening to everything about boards.
 */
export function searchSettings(
  query: string,
  index: readonly SettingsSearchEntry[] = SETTINGS_SEARCH_INDEX,
  limit = 8,
  locale: AppLocaleId = 'en'
): SettingsSearchEntry[] {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (terms.length === 0) return [];

  const scored: Array<{ entry: SettingsSearchEntry; score: number; shown: string }> = [];
  for (const entry of index) {
    // English stays in the haystack beside the translation: a reader of the
    // Chinese UI can still type "komi" or "webgpu" and find the setting.
    const shown = translate(locale, entry.labelKey);
    const tabShown = translate(locale, `settings.tab.${entry.tab}`);
    const nativeTools: string[] = [];
    if (entry.id === 'settings-embedded') {
      nativeTools.push(translate(locale, 'embedded.reference'), translate(locale, 'embedded.threads'), translate(locale, 'embedded.gpu'));
      if (!index.some(item => item.id === 'settings-study')) nativeTools.push('rectangular board', translate(locale, 'nativeRecord.title'));
      if (!index.some(item => item.id === 'settings-console')) nativeTools.push('gtp json console', translate(locale, 'embedded.console'));
    }
    const haystack = normalize(
      `${entry.label} ${shown} ${SETTINGS_TAB_LABELS[entry.tab]} ${tabShown} ${nativeTools.join(' ')} ${(entry.keywords ?? []).join(' ')}`
    );
    if (!terms.every((term) => haystack.includes(term))) continue;
    const first = terms[0]!;
    const rank = (label: string) => (label.startsWith(first) ? 0 : label.includes(` ${first}`) ? 1 : 2);
    const score = Math.min(rank(normalize(entry.label)), rank(normalize(shown)));
    scored.push({ entry, score, shown });
  }

  return scored
    .sort((a, b) => a.score - b.score || a.shown.localeCompare(b.shown, locale))
    .slice(0, limit)
    .map((item) => item.entry);
}

export function searchAvailableSettings(
  query: string,
  aiStrategy: GameSettings['aiStrategy'],
  index: readonly SettingsSearchEntry[] = SETTINGS_SEARCH_INDEX,
  limit = 8,
  locale: AppLocaleId = 'en'
): SettingsSearchEntry[] {
  return searchSettings(query, index.filter((entry) => isSettingAvailable(entry, aiStrategy)), limit, locale);
}
