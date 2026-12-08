import { translate } from '../i18n/translate';
import type { AppLocaleId, GameNode, GameRules } from '../types';
import { rulesOf } from './goRules';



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
  // The SGF's own RU value is shown as written; only the app's ruleset is named.
  const rulesRaw = opts.rootNode.properties?.RU?.[0] ?? opts.currentNode.properties?.RU?.[0];
  const rules =
    typeof rulesRaw === 'string' && rulesRaw.trim()
      ? rulesRaw.trim()
      : translate(locale, `rules.label.${rulesOf(opts.gameRules).id}`);
  const komi = translate(locale, 'notes.panel.komiLine', { komi: formatInfoKomi(opts.currentNode.gameState.komi) });
  return `${komi}\n${translate(locale, 'notes.panel.rulesetLine', { rules })}\n`;
}
