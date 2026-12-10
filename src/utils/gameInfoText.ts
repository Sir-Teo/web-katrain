import { translate } from '../i18n/translate';
import type { AppLocaleId, GameNode, GameRules } from '../types';
import { RULES, rulesOf } from './goRules';

const formatInfoKomi = (komi: number): string =>
  Number.isInteger(komi) ? String(komi) : String(Number(komi.toFixed(2)));

export function formatRootInfoText(
  opts: {
    rootNode: Pick<GameNode, 'properties'>;
    currentNode: Pick<GameNode, 'gameState' | 'properties'>;
    gameRules: GameRules;
  },
  locale: AppLocaleId = 'en'
): string {
  // An RU value the app writes itself ("Japanese", "AGA") names one of its
  // rulesets, so it reads in the reader's language, as the New game dialog
  // names it. Any other value is the file's own and is shown as written.
  const rulesRaw = opts.rootNode.properties?.RU?.[0] ?? opts.currentNode.properties?.RU?.[0];
  const written = typeof rulesRaw === 'string' ? rulesRaw.trim() : '';
  const appRules = written
    ? Object.values(RULES).find((definition) => definition.sgf.toLowerCase() === written.toLowerCase())
    : rulesOf(opts.gameRules);
  const rules = appRules ? translate(locale, `rules.label.${appRules.id}`) : written;
  const komi = translate(locale, 'notes.panel.komiLine', { komi: formatInfoKomi(opts.currentNode.gameState.komi) });
  return `${komi}\n${translate(locale, 'notes.panel.rulesetLine', { rules })}\n`;
}
