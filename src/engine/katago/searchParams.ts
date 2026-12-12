// Mirrors KataGo analysis defaults (see cpp/configs/analysis_example.cfg).
export const ROOT_POLICY_OPTIMISM = 0.2;
export const POLICY_OPTIMISM = 1.0;

/** KataGo humanSLProfile values this app offers, in the order they are shown. */
export const HUMAN_RANKS = [
  ...Array.from({ length: 20 }, (_, i) => (20 - i) + 'k'),
  ...Array.from({ length: 9 }, (_, i) => (i + 1) + 'd'),
];
export const KATAGO_HUMAN_PROFILES: string[] = [
  ...HUMAN_RANKS.map((rank) => 'rank_' + rank),
  ...HUMAN_RANKS.map((rank) => 'preaz_' + rank),
  ...[1800, 1850, 1900, 1950, 1980, 2000, 2010, 2016, 2023].map((year) => 'proyear_' + year),
];
export const KATAGO_HUMAN_PROFILE_DEFAULT = 'rank_5k';
