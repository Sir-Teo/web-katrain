// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';
import { useGameStore } from '../src/store/gameStore';
import type { GameSettings } from '../src/types';
import { SETTINGS_SEARCH_INDEX, searchAvailableSettings, searchSettings } from '../src/utils/settingsSearch';
import type { SettingsTabId } from '../src/utils/settingsTabs';

const initialSettings = useGameStore.getState().settings;

beforeEach(() => {
  // The model picker asks for the tier manifest; there is no server here.
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
});
afterEach(() => {
  cleanup();
  useGameStore.getState().updateSettings(initialSettings);
  localStorage.clear();
  vi.unstubAllGlobals();
});

const openSettings = () => render(createElement(SettingsModal, { onClose: () => undefined }));
const TABS: Array<[SettingsTabId, string]> = [
  ['general', 'General'],
  ['analysis', 'Analysis'],
  ['ai', 'AI/Engine'],
  ['shortcuts', 'Shortcuts'],
];

type RenderedControl = { id: string; tab: SettingsTabId; strategy: GameSettings['aiStrategy'] };

/**
 * Every labelled control the modal renders, with the tab it is on and the AI
 * strategy it was drawn under: a `<label for="settings-…">`, or a composite
 * control that names its own search id. The index exists because only the
 * active tab is mounted, so nothing at runtime can catch it going stale --
 * this walks every tab, every AI strategy and the controls behind a toggle,
 * so it finds what a person can reach.
 *
 * Two kinds of label are left to something else. A field inside a composite
 * (the Bridge URL inside the engine source) is found through the composite.
 * And the Teach Mode table repeats the same four fields for each of its six
 * rows, numbered by row (`settings-teach-threshold-0` to `-5`); the index has
 * never listed them, and six identical "≥ Threshold" results would not help.
 */
let walked: RenderedControl[] | null = null;
function renderedControls(): RenderedControl[] {
  walked ??= walkTheModal();
  return walked;
}

function walkTheModal(): RenderedControl[] {
  // The controls that only appear with Human SL on, or with the handicap
  // bot's stones set by hand.
  useGameStore.getState().updateSettings({ humanSlEnabled: true, aiHandicapAutomatic: false });
  openSettings();
  const found: RenderedControl[] = [];
  const collect = (tab: SettingsTabId) => {
    const strategy = useGameStore.getState().settings.aiStrategy;
    const modal = document.querySelector('.settings-modal')!;
    for (const label of modal.querySelectorAll<HTMLLabelElement>('label[for^="settings-"]')) {
      if (label.closest('[data-settings-search-id]') || /-\d+$/.test(label.htmlFor)) continue;
      found.push({ id: label.htmlFor, tab, strategy });
    }
    for (const composite of modal.querySelectorAll<HTMLElement>('[data-settings-search-id^="settings-"]')) {
      found.push({ id: composite.dataset.settingsSearchId!, tab, strategy });
    }
  };
  for (const [tab, name] of TABS) {
    fireEvent.click(screen.getByRole('tab', { name }));
    if (tab !== 'ai') {
      collect(tab);
      continue;
    }
    fireEvent.click(screen.getByRole('button', { name: /Advanced engine tuning/ }));
    const select = document.getElementById('settings-ai-strategy') as HTMLSelectElement;
    for (const strategy of [...select.options].map((option) => option.value)) {
      fireEvent.change(select, { target: { value: strategy } });
      collect(tab);
    }
  }
  cleanup();
  return found;
}

describe('settings search index', () => {
  it('covers every labelled control in the modal', () => {
    const indexed = new Set(SETTINGS_SEARCH_INDEX.map((entry) => entry.id));
    const missing = [...new Set(renderedControls().map((control) => control.id))].filter((id) => !indexed.has(id));

    expect(missing).toEqual([]);
  });

  it('files every control under the tab it actually renders on', () => {
    const tabsOf = new Map<string, Set<SettingsTabId>>();
    for (const control of renderedControls()) {
      tabsOf.set(control.id, (tabsOf.get(control.id) ?? new Set()).add(control.tab));
    }
    const misfiled = SETTINGS_SEARCH_INDEX
      .filter((entry) => {
        const tabs = tabsOf.get(entry.id);
        return tabs !== undefined && !(tabs.size === 1 && tabs.has(entry.tab));
      })
      .map((entry) => ({ id: entry.id, indexed: entry.tab, rendered: [...tabsOf.get(entry.id)!] }));

    expect(misfiled).toEqual([]);
  });

  it('does not index a control the modal no longer has', () => {
    const present = new Set(renderedControls().map((control) => control.id));
    const stale = SETTINGS_SEARCH_INDEX.filter((entry) => !present.has(entry.id)).map((entry) => entry.id);

    expect(stale).toEqual([]);
  });

  it("offers a strategy's own controls exactly while that strategy shows them", () => {
    // A result for a control the current strategy hides would switch tabs
    // and reveal nothing.
    const controls = renderedControls();
    const strategies = [...new Set(controls.map((control) => control.strategy))];
    expect(strategies.length).toBeGreaterThan(10);
    const wrong: string[] = [];
    for (const entry of SETTINGS_SEARCH_INDEX.filter((item) => item.tab === 'ai')) {
      for (const strategy of strategies) {
        const drawn = controls.some((control) => control.id === entry.id && control.strategy === strategy);
        const offered = searchAvailableSettings(entry.label, strategy, [entry]).length > 0;
        if (offered !== drawn) wrong.push(`${entry.id} under ${strategy}: ${offered ? 'offered, not drawn' : 'drawn, not offered'}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('settings search', () => {
  it('finds the board-size setting by a supported dimension', () => {
    for (const query of ['5x5', '7×7', '11x11', '15×15', '17x17']) {
      expect(searchSettings(query)[0]?.id, query).toBe('settings-default-board-size');
    }
  });
  it('finds a setting by a word from its label', () => {
    expect(searchSettings('komi').length + searchSettings('handicap').length).toBeGreaterThan(0);
    expect(searchSettings('handicap')[0]?.id).toBe('settings-default-handicap');
  });

  it('is case and punctuation insensitive', () => {
    expect(searchSettings('BOARD SIZE')[0]?.id).toBe('settings-default-board-size');
    expect(searchSettings('board-size')[0]?.id).toBe('settings-default-board-size');
  });

  it('narrows as more terms are typed rather than widening', () => {
    const broad = searchSettings('show');
    const narrow = searchSettings('show coordinates');

    expect(broad.length).toBeGreaterThan(narrow.length);
    expect(narrow.every((entry) => /show/i.test(entry.label) && /coordinates/i.test(entry.label))).toBe(true);
  });

  it('ranks a label that starts with the query above one that merely contains it', () => {
    const results = searchSettings('sound');
    const soundEffects = results.findIndex((entry) => entry.id === 'settings-sound-enabled');
    const timerSound = results.findIndex((entry) => entry.id === 'settings-timer-sound');

    expect(soundEffects).toBeGreaterThanOrEqual(0);
    expect(timerSound).toBeGreaterThan(soundEffects);
  });

  it('returns nothing for an empty or blank query', () => {
    expect(searchSettings('')).toEqual([]);
    expect(searchSettings('   ')).toEqual([]);
  });

  it('caps how many results it offers', () => {
    expect(searchSettings('a', SETTINGS_SEARCH_INDEX, 3).length).toBeLessThanOrEqual(3);
  });

  it('only offers strategy-specific controls that are currently available', () => {
    expect(searchAvailableSettings('max pt lost', 'rank')).toEqual([]);
    expect(searchAvailableSettings('max pt lost', 'simple')[0]?.id).toBe('settings-ai-ownership-max-points-lost');
    expect(searchAvailableSettings('kyu rank', 'rank')[0]?.id).toBe('settings-ai-rank-kyu');
    expect(searchAvailableSettings('kyu rank', 'simple')).toEqual([]);
  });

  it('moves an active result with the arrow keys, which the search box names for assistive tech', () => {
    openSettings();
    const box = screen.getByRole('combobox', { name: 'Search settings' });
    expect(box.getAttribute('aria-autocomplete')).toBe('list');
    expect(box.getAttribute('aria-expanded')).toBe('false');

    fireEvent.change(box, { target: { value: 'show' } });
    expect(box.getAttribute('aria-expanded')).toBe('true');
    const listbox = screen.getByRole('listbox');
    expect(box.getAttribute('aria-controls')).toBe(listbox.id);
    const options = within(listbox).getAllByRole('option');
    expect(options.length).toBeGreaterThan(2);

    const active = () => box.getAttribute('aria-activedescendant');
    const selected = () => options.filter((option) => option.getAttribute('aria-selected') === 'true').map((option) => option.id);
    expect(active()).toBeNull();
    expect(selected()).toEqual([]);

    // Each key is the box's own: the page does not scroll under it.
    expect(fireEvent.keyDown(box, { key: 'ArrowDown' })).toBe(false);
    expect(active()).toBe(options[0]!.id);
    expect(selected()).toEqual([options[0]!.id]);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(active()).toBe(options[1]!.id);
    expect(selected()).toEqual([options[1]!.id]);
    expect(fireEvent.keyDown(box, { key: 'ArrowUp' })).toBe(false);
    expect(active()).toBe(options[0]!.id);
    // Past either end, round to the other.
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(active()).toBe(options.at(-1)!.id);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(active()).toBe(options[0]!.id);

    // A mouse moving over a result makes it the active one; a finger
    // sliding past on its way to scroll does not.
    fireEvent.pointerMove(options[2]!, { pointerType: 'mouse' });
    expect(active()).toBe(options[2]!.id);
    fireEvent.pointerMove(options[1]!, { pointerType: 'touch' });
    expect(active()).toBe(options[2]!.id);

    // Typing again starts the choice over.
    fireEvent.change(box, { target: { value: 'show coordinates' } });
    expect(active()).toBeNull();
  });
});

describe('a setting whose meaning is in its options', () => {
  // Only the label was searched, so a control could not be found by what it
  // actually offers. Measured before this: "colorblind" returned nothing,
  // while "Evaluation Theme" is exactly the control whose option reads
  // "Red/Green colorblind".
  const labels = (query: string) => searchSettings(query).map((entry) => entry.label);

  it('finds the colorblind palette by its own name', () => {
    // "colour blind" arrives through the shared dialect rewrite, so no
    // British spelling has to live in src for it to be findable.
    for (const query of ['colorblind', 'colour blind', 'color blind', 'red green', 'accessibility']) {
      expect(labels(query), query).toContain('Evaluation Theme');
    }
  });

  it('finds the UI theme by the option someone is looking for', () => {
    expect(labels('dark')).toContain('UI Theme');
    expect(labels('light')).toContain('UI Theme');
  });

  it('finds the clock settings by the name of the time system', () => {
    for (const query of ['byo-yomi', 'byoyomi', 'overtime', 'time control', 'clock']) {
      expect(labels(query), query).toEqual(
        expect.arrayContaining(['Byo Length (sec)', 'Byo Periods']),
      );
    }
  });

  it('finds the engine backend by the backends it offers', () => {
    for (const query of ['webgpu', 'gpu', 'wasm', 'cpu', 'engine']) {
      expect(labels(query), query).toContain('Backend');
    }
  });

  it('does not let a keyword widen an unrelated search', () => {
    // Every term still has to match, so a keyword cannot drag in a control
    // that has nothing to do with the query.
    expect(labels('colorblind coordinates')).toEqual([]);
    expect(labels('board size')).toEqual(['Default Board Size']);
  });
});

describe('the rest of the controls whose meaning is in their options', () => {
  const labels = (query: string) => searchSettings(query).map((entry) => entry.label);

  it('finds the density control by the size it changes', () => {
    // Its options are Compact / Comfortable / Large, and what they change is
    // how big controls and text are -- none of which is in "UI Density".
    for (const query of ['compact', 'comfortable', 'large', 'text size', 'spacing']) {
      expect(labels(query), query).toContain('UI Density');
    }
  });

  it('finds a board theme by the name of the theme', () => {
    for (const query of ['hikaru', 'yunzi', 'shell', 'kifu', 'happy stones', 'baduktv', 'bamboo']) {
      expect(labels(query), query).toContain('Board Theme');
    }
  });

  it('finds the language control by the other word for it', () => {
    // Called "Document language metadata" until it translated anything; the
    // old name still finds it.
    for (const query of ['locale', 'translation', 'document language', 'japanese']) {
      expect(labels(query), query).toContain('Language');
    }
  });

  it('offers both controls that have a Dark option, and only those', () => {
    expect(labels('dark').sort()).toEqual(['Board Theme', 'UI Theme']);
  });

  it('has not widened the searches that were already narrow', () => {
    expect(labels('board size')).toEqual(['Default Board Size']);
    expect(labels('coordinates')).toEqual(['Show Coordinates']);
    expect(labels('colorblind')).toEqual(['Evaluation Theme']);
  });
});

