import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BotPersonaPicker } from '../src/components/BotPersonaPicker';
import { BOT_PERSONAS } from '../src/data/botPersonas';
import { defaultSettings } from '../src/store/settingsPersistence';
import { estimateAiRank } from '../src/utils/aiStrength';
import { formatKyuRank } from '../src/utils/tournament';

describe('BotPersonaPicker', () => {
  it('starts as a compact two-column roster', () => {
    const html = renderToStaticMarkup(<BotPersonaPicker selectedId={null} onSelect={() => undefined} />);

    expect(html).toContain('grid grid-cols-2 gap-2');
    // Counted from the roster rather than pinned, so adding a bot is a
    // one-line change here instead of a puzzle about which number is stale.
    expect(html.match(/role="radio"/g)).toHaveLength(BOT_PERSONAS.length);
    expect(html).toContain('Gentle · Balanced');
    expect(html).not.toContain('A patient beginner.');
    expect(html).not.toContain('>Reading</span>');
  });

  it('expands only the selected bot with its decision-making detail', () => {
    const html = renderToStaticMarkup(<BotPersonaPicker selectedId="pebble" onSelect={() => undefined} />);

    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('col-span-2');
    expect(html).toContain('A patient beginner.');
    expect(html).toContain('>Reading</span>');
    expect(html).not.toContain('Solid single-digit kyu.');
  });

  it('lists the bots weakest first, whatever order they are declared in', () => {
    const html = renderToStaticMarkup(<BotPersonaPicker selectedId={null} onSelect={() => undefined} />);
    const shown = [...html.matchAll(/font-mono[^>]*>([^<]+)</g)].map((match) => match[1]!.trim());
    const expected = [...BOT_PERSONAS]
      .sort((a, b) => b.rankKyu - a.rankKyu)
      .map((persona) => formatKyuRank(persona.rankKyu));

    expect(shown).toEqual(expected);
    // Declaration order ran 15k, 7k, 1d, 9d, so the strongest bot in the app
    // sat fourth. Someone picking an opponent scans for a rank near their own.
    expect(shown).not.toEqual(BOT_PERSONAS.map((persona) => formatKyuRank(persona.rankKyu)));
  });

  it('offers a bot at the weak end, and does not invent a rank below the calibration', () => {
    const ranks = BOT_PERSONAS.map((persona) => persona.rankKyu);
    // The roster ran 15k, 7k, then eight bots at 3k and stronger: one option
    // for a beginner and an eight-stone gap for anyone improving.
    expect(Math.max(...ranks)).toBe(18);
    expect(ranks.filter((kyu) => kyu >= 10).length).toBeGreaterThanOrEqual(3);
    // 18k is the weakest rank the calibration names: the strength estimate
    // for a calibrated strategy bottoms out there however weak it is set.
    // Anything below it would be a calibration this app does not have.
    const kyu = (estimate: { rank: number | null }) => 1 - (estimate.rank ?? Number.NaN);
    const weakest = Math.max(
      ...[0, 0.001, 0.01, 0.1].flatMap((value) => [
        kyu(estimateAiRank('pick', { ...defaultSettings, aiPickPickFrac: value, aiPickPickN: value })),
        kyu(estimateAiRank('local', { ...defaultSettings, aiLocalPickFrac: value, aiLocalPickN: value })),
      ]),
      ...[0.01, 1, 100].map((aiWeightedWeakenFac) => kyu(estimateAiRank('weighted', { ...defaultSettings, aiWeightedWeakenFac }))),
    );
    expect(weakest).toBe(18);
    expect(Math.max(...ranks)).toBeLessThanOrEqual(weakest);
  });

  it('sorts stably, so bots sharing a rank keep their declared order', () => {
    const shared = BOT_PERSONAS.filter(
      (persona, _, all) => all.filter((other) => other.rankKyu === persona.rankKyu).length > 1
    );
    expect(shared.length, 'the stability guarantee only means something with a shared rank').toBeGreaterThan(1);

    const html = renderToStaticMarkup(<BotPersonaPicker selectedId={null} onSelect={() => undefined} />);
    const shownNames = [...html.matchAll(/font-semibold text-\[var\(--ui-text\)\]">([^<]+)</g)].map((match) => match[1]!);
    expect(shownNames).toHaveLength(BOT_PERSONAS.length);
    for (const rank of new Set(shared.map((persona) => persona.rankKyu))) {
      const declared = BOT_PERSONAS.filter((persona) => persona.rankKyu === rank).map((persona) => persona.name);
      expect(shownNames.filter((name) => declared.includes(name))).toEqual(declared);
    }
  });
});
