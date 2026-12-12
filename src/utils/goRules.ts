import type { GameRules } from '../types';

/**
 * Rulesets, as KataGo defines them.
 *
 * The parameters below are a direct transcription of `parseRulesHelper` in
 * KataGo's `cpp/game/rules.cpp`. They drive three things: the rule inputs the
 * network is given (`featuresV7Fast`), whether multi-stone suicide is a legal
 * move, and how the position is scored.
 */

type ScoringRule = 'area' | 'territory';
export type KoRule = 'simple' | 'positional' | 'situational';
type TaxRule = 'none' | 'seki' | 'all';
/** Compensation White gets for Black's N handicap stones. */
type HandicapBonusRule = 'zero' | 'n' | 'n-minus-one';

type RulesDefinition = {
  id: GameRules;
  label: string;
  /** Short line for pickers, describing what actually differs. */
  summary: string;
  scoring: ScoringRule;
  ko: KoRule;
  tax: TaxRule;
  multiStoneSuicideLegal: boolean;
  hasButton: boolean;
  /** KataGo's friendly-pass suppression; Tromp–Taylor deliberately disables it. */
  friendlyPassOk: boolean;
  handicapBonus: HandicapBonusRule;
  /** KataGo's default komi for this ruleset. */
  defaultKomi: number;
  /** Value written to the SGF `RU` property. */
  sgf: string;
};

const presets = {
  japanese: {
    id: 'japanese',
    label: 'Japanese',
    summary: 'Territory scoring, seki tax, simple ko.',
    scoring: 'territory',
    ko: 'simple',
    tax: 'seki',
    multiStoneSuicideLegal: false,
    hasButton: false,
    friendlyPassOk: false,
    handicapBonus: 'zero',
    defaultKomi: 6.5,
    sgf: 'Japanese',
  },
  korean: {
    id: 'korean',
    label: 'Korean',
    summary: 'Same as Japanese: territory scoring, seki tax, simple ko.',
    scoring: 'territory',
    ko: 'simple',
    tax: 'seki',
    multiStoneSuicideLegal: false,
    hasButton: false,
    friendlyPassOk: false,
    handicapBonus: 'zero',
    defaultKomi: 6.5,
    sgf: 'Korean',
  },
  chinese: {
    id: 'chinese',
    label: 'Chinese',
    summary: 'Area scoring, simple ko, White gets a point per handicap stone.',
    scoring: 'area',
    ko: 'simple',
    tax: 'none',
    multiStoneSuicideLegal: false,
    hasButton: false,
    friendlyPassOk: true,
    handicapBonus: 'n',
    defaultKomi: 7.5,
    sgf: 'Chinese',
  },
  aga: {
    id: 'aga',
    label: 'AGA',
    summary: 'Area scoring, situational superko, White gets N−1 for handicap.',
    scoring: 'area',
    ko: 'situational',
    tax: 'none',
    multiStoneSuicideLegal: false,
    hasButton: false,
    friendlyPassOk: true,
    handicapBonus: 'n-minus-one',
    defaultKomi: 7.5,
    sgf: 'AGA',
  },
  'new-zealand': {
    id: 'new-zealand',
    label: 'New Zealand',
    summary: 'Area scoring, situational superko, suicide is legal.',
    scoring: 'area',
    ko: 'situational',
    tax: 'none',
    multiStoneSuicideLegal: true,
    hasButton: false,
    friendlyPassOk: true,
    handicapBonus: 'zero',
    defaultKomi: 7.0,
    sgf: 'New Zealand',
  },
  'stone-scoring': {
    id: 'stone-scoring',
    label: 'Ancient Chinese',
    summary: 'Area scoring with a two-point tax per living group (stone scoring).',
    scoring: 'area',
    ko: 'simple',
    tax: 'all',
    multiStoneSuicideLegal: false,
    hasButton: false,
    friendlyPassOk: true,
    handicapBonus: 'zero',
    defaultKomi: 7.5,
    sgf: 'Stone Scoring',
  },
  'tromp-taylor': {
    id: 'tromp-taylor',
    label: 'Tromp-Taylor',
    summary: 'Area scoring, positional superko, suicide is legal.',
    scoring: 'area',
    ko: 'positional',
    tax: 'none',
    multiStoneSuicideLegal: true,
    hasButton: false,
    friendlyPassOk: false,
    handicapBonus: 'zero',
    defaultKomi: 7.5,
    sgf: 'Tromp-Taylor',
  },
} satisfies Partial<Record<GameRules, RulesDefinition>>;

export const RULES: Record<GameRules, RulesDefinition> = {
  ...presets,
  'chinese-ogs': {
    ...presets.chinese, id: 'chinese-ogs', label: 'Chinese (OGS / KGS)', sgf: 'Chinese-OGS',
    ko: 'positional', summary: 'Chinese scoring with positional superko.',
  },
  'ancient-territory': {
    ...presets.japanese, id: 'ancient-territory', label: 'Ancient territory', sgf: 'Ancient-Territory',
    tax: 'all', summary: 'Territory scoring with a two-point tax per living group.',
  },
  'aga-button': {
    ...presets.aga, id: 'aga-button', label: 'AGA button', sgf: 'AGA-Button',
    hasButton: true, defaultKomi: 7, summary: 'The first pass earns half a point. Two more passes end play.',
  },
  ing: {
    ...presets['tromp-taylor'], id: 'ing', label: 'Ing / GOE', sgf: 'Ing',
    friendlyPassOk: true, summary: 'Area scoring, positional superko, multi-stone suicide and friendly pass.',
  },
};

export const RULES_OPTIONS: RulesDefinition[] = [
  RULES.japanese,
  RULES.chinese,
  RULES.korean,
  RULES.aga,
  RULES['new-zealand'],
  RULES['tromp-taylor'],
  RULES['stone-scoring'],
  RULES['chinese-ogs'],
  RULES['ancient-territory'],
  RULES['aga-button'],
  RULES.ing,
];

export const isGameRules = (value: unknown): value is GameRules =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(RULES, value);

export const rulesOf = (rules: GameRules): RulesDefinition => RULES[rules] ?? RULES.japanese;

export const rulesLabel = (rules: GameRules): string => rulesOf(rules).label;

export const isAreaScoring = (rules: GameRules): boolean => rulesOf(rules).scoring === 'area';

export const isSuicideLegal = (rules: GameRules): boolean => rulesOf(rules).multiStoneSuicideLegal;

/**
 * The rulesets that do allow multi-stone suicide, by name, for a translator's
 * list ("New Zealand and Tromp-Taylor").
 *
 * A message that has just told the reader their ruleset forbids something owes
 * them the way out, and reading it off the table keeps the sentence true if the
 * table changes.
 */
export const suicideAllowingRulesLabels = (): string[] =>
  Object.values(RULES)
    .filter((definition) => definition.multiStoneSuicideLegal)
    .map((definition) => definition.label);

/**
 * Which "current area" input planes the network gets.
 *
 * KataGo computes them from pass-alive area for area scoring without a group
 * tax, and from independent-life area when a group tax applies. Territory
 * scoring omits the feature outside the encore.
 */
type AreaFeatureMode = 'none' | 'pass-alive' | 'independent-life';

export const areaFeatureModeForRules = (rules: GameRules): AreaFeatureMode => {
  const def = rulesOf(rules);
  if (def.scoring !== 'area') return 'none';
  return def.tax === 'none' ? 'pass-alive' : 'independent-life';
};

/** Points each living group costs its owner under this ruleset's group tax. */
export const groupTaxPerRegion = (rules: GameRules): number => (rulesOf(rules).tax === 'all' ? 2 : 0);

/** Points White receives for Black's handicap stones under these rules. */
export const handicapBonusForWhite = (rules: GameRules, handicapStones: number): number => {
  if (handicapStones <= 0) return 0;
  switch (rulesOf(rules).handicapBonus) {
    case 'n':
      return handicapStones;
    case 'n-minus-one':
      return handicapStones - 1;
    default:
      return 0;
  }
};

const SGF_ALIASES: Array<{ match: RegExp; rules: GameRules }> = [
  { match: /^(japanese|jp)$/i, rules: 'japanese' },
  { match: /^(korean|kr)$/i, rules: 'korean' },
  { match: /^(chinese|cn)$/i, rules: 'chinese' },
  { match: /^chinese[-_ ]?(ogs|kgs)$/i, rules: 'chinese-ogs' },
  { match: /^ancient[-_ ]?territory$/i, rules: 'ancient-territory' },
  { match: /^aga[-_ ]?button$/i, rules: 'aga-button' },
  { match: /^(goe|ing)$/i, rules: 'ing' },
  { match: /^(aga|bga|french)$/i, rules: 'aga' },
  { match: /^(nz|new[-_ ]?zealand)$/i, rules: 'new-zealand' },
  { match: /^(tromp[-_ ]?taylor|tromptaylor|tt)$/i, rules: 'tromp-taylor' },
  {
    match: /^(stone[-_ ]?scoring|ancient[-_ ]?area|ancient[-_ ]?chinese)$/i,
    rules: 'stone-scoring',
  },
];

/** Read an SGF `RU` value, falling back to null when it names something else. */
export const rulesFromSgf = (value: string | null | undefined): GameRules | null => {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  for (const alias of SGF_ALIASES) {
    if (alias.match.test(trimmed)) return alias.rules;
  }
  return null;
};

export const rulesToSgf = (rules: GameRules): string => rulesOf(rules).sgf;
