import { translate, type PlainMessageKey } from '../i18n/translate';
import type { AppLocaleId, GameRules } from '../types';
import { rulesOf } from './goRules';

type SgfRootProperties = Record<string, string[] | undefined>;

type GameInfoDetail = {
  key: 'EV' | 'RO' | 'DT' | 'PC' | 'RE' | 'TM' | 'OT';
  label: string;
  value: string;
};

type GameInfoLink = {
  href: string;
  sourceKey: GameInfoDetail['key'];
  sourceLabel: string;
};

/**
 * Read in the order a game is normally cited: event and round, then when and
 * where, then how it ended and what clock it was played on.
 *
 * `RO` and `OT` were the two the file kept and the panel never showed. Both are
 * written back out on export, so a game arrived, was edited and re-saved with a
 * round and a byo-yomi setting its owner could not see -- and `OT` sat right
 * beside a `TM` that was on screen, which is how it was noticed.
 */
const detailFieldLabels: Array<{ key: GameInfoDetail['key']; label: PlainMessageKey }> = [
  { key: 'EV', label: 'gameInfo.field.event' },
  { key: 'RO', label: 'gameInfo.field.round' },
  { key: 'DT', label: 'gameInfo.field.date' },
  { key: 'PC', label: 'gameInfo.field.place' },
  { key: 'RE', label: 'gameInfo.field.result' },
  { key: 'TM', label: 'gameInfo.field.time' },
  { key: 'OT', label: 'gameInfo.field.overtime' },
];

const HTTP_URL_RE = /https?:\/\/[^\s<>"']+/i;
const TRAILING_URL_PUNCTUATION_RE = /[\]),.;:!?]+$/;

export const readRootInfoValue = (rootProps: SgfRootProperties, key: string): string =>
  rootProps[key]?.[0]?.trim() ?? '';

export const formatGameInfoPlayer = (name: string, rank: string, fallback: string): string => {
  const displayName = name.trim() || fallback;
  const displayRank = rank.trim();
  return displayRank ? `${displayName} (${displayRank})` : displayName;
};

export const formatGameInfoTitle = (rootProps: SgfRootProperties, locale: AppLocaleId = 'en'): string => {
  const gameName = readRootInfoValue(rootProps, 'GN');
  if (gameName) return gameName;

  const blackName = readRootInfoValue(rootProps, 'PB');
  const whiteName = readRootInfoValue(rootProps, 'PW');
  if (blackName || whiteName) {
    return translate(locale, 'gameInfo.title.players', {
      black: blackName || translate(locale, 'common.black'),
      white: whiteName || translate(locale, 'common.white'),
    });
  }

  return readRootInfoValue(rootProps, 'EV') || translate(locale, 'gameInfo.title.untitled');
};

export const formatRulesLabel = (rules: GameRules, locale: AppLocaleId = 'en'): string =>
  translate(locale, `rules.label.${rulesOf(rules).id}`);

export const formatKomiLabel = (komi: number): string =>
  Number.isFinite(komi) ? String(Number(komi.toFixed(2))) : '6.5';

export const getVisibleGameInfoDetails = (rootProps: SgfRootProperties, locale: AppLocaleId = 'en'): GameInfoDetail[] =>
  detailFieldLabels.flatMap(({ key, label }) => {
    const value = readRootInfoValue(rootProps, key);
    return value ? [{ key, label: translate(locale, label), value }] : [];
  });

export const getFirstGameInfoLink = (rootProps: SgfRootProperties, locale: AppLocaleId = 'en'): GameInfoLink | null => {
  for (const detail of getVisibleGameInfoDetails(rootProps, locale)) {
    const match = detail.value.match(HTTP_URL_RE);
    const rawHref = match?.[0]?.replace(TRAILING_URL_PUNCTUATION_RE, '');
    if (!rawHref) continue;

    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      return {
        href: parsed.href,
        sourceKey: detail.key,
        sourceLabel: detail.label,
      };
    } catch {
      // Ignore malformed metadata links and keep rendering the plain text value.
    }
  }

  return null;
};

export const hasGameInfoMetadata = (rootProps: SgfRootProperties): boolean =>
  Boolean(
    readRootInfoValue(rootProps, 'GN') ||
      readRootInfoValue(rootProps, 'PB') ||
      readRootInfoValue(rootProps, 'PW') ||
      readRootInfoValue(rootProps, 'BR') ||
      readRootInfoValue(rootProps, 'WR') ||
      Number.parseInt(readRootInfoValue(rootProps, 'HA'), 10) > 0 ||
      getVisibleGameInfoDetails(rootProps).length > 0
  );
