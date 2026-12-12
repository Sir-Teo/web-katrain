// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from '../src/engine/katago/limits';
import { useGameStore } from '../src/store/gameStore';
import type { GameSettings } from '../src/types';
import { BOARD_THEME_OPTIONS } from '../src/utils/boardThemes';
import { computed, declaredStyle, installAppStylesheets, pseudoElementStyle } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';

const initialSettings = useGameStore.getState().settings;
let removeSheets: (() => void) | null = null;

afterEach(() => {
  cleanup();
  removeSheets?.();
  removeSheets = null;
  act(() => {
    useGameStore.getState().updateSettings(initialSettings);
  });
  useGameStore.setState({ engineBackend: null });
  // The open tab is remembered between visits; each test starts on General.
  localStorage.clear();
  vi.unstubAllGlobals();
});
afterAll(() => installAppStylesheets()());
// The model picker asks for the tier manifest; there is no server here.
beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
});

const openSettings = () => render(<SettingsModal onClose={() => undefined} />);
const openTab = (name: 'General' | 'Analysis' | 'AI/Engine' | 'Shortcuts') => {
  fireEvent.click(screen.getByRole('tab', { name }));
};
const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  expect(element, `#${id}`).not.toBeNull();
  return element as T;
};
const labelFor = (id: string): HTMLLabelElement | null => document.querySelector<HTMLLabelElement>(`label[for="${id}"]`);
const settings = () => useGameStore.getState().settings;

/** Every value the AI strategy select offers, in its order. */
const aiStrategies = (): GameSettings['aiStrategy'][] =>
  [...byId<HTMLSelectElement>('settings-ai-strategy').options].map((option) => option.value as GameSettings['aiStrategy']);
const chooseStrategy = (strategy: string) => {
  fireEvent.change(byId('settings-ai-strategy'), { target: { value: strategy } });
};
const openAdvancedEngine = () => {
  const toggle = screen.getByRole('button', { name: /Advanced engine tuning/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
};

/** Types `value` into a number field and leaves it, as a person would. */
const typeNumber = (input: HTMLInputElement, value: string) => {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

describe('SettingsModal', () => {
  it('uses theme-aware tab classes instead of hard-coded dark colors', () => {
    const html = renderToStaticMarkup(<SettingsModal onClose={() => undefined} />);

    expect(html).toContain('settings-modal');
    expect(html).toContain('settings-tabs');
    expect(html).toContain('settings-tab-active');
    expect(html).toContain('aria-label="AI/Engine"');
    expect(html).toContain('settings-tab-label-full');
    expect(html).toContain('settings-tab-label-compact');
    expect(html).toContain('>Engine</span>');
    expect(html).toContain('>Keys</span>');
    expect(html).not.toContain('border-blue-500');
    expect(html).not.toContain('text-white border-b-2');
    expect(html).not.toContain('text-white');
    expect(html).not.toContain('bg-slate-900/60');
    expect(html).not.toContain('bg-slate-800/70');

    // At 360px the four full names do not fit, so each tab shows its short one.
    const labels = () => {
      const tab = screen.getByRole('tab', { name: 'AI/Engine' });
      return {
        full: computed(tab.querySelector('.settings-tab-label-full')!, 'display'),
        compact: computed(tab.querySelector('.settings-tab-label-compact')!, 'display'),
      };
    };
    removeSheets = installAppStylesheets({ viewport: { width: 360, height: 740 }, touch: true });
    openSettings();
    expect(labels()).toEqual({ full: 'none', compact: 'inline' });
    cleanup();
    removeSheets();

    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    openSettings();
    expect(labels().full).not.toBe('none');
    expect(labels().compact).toBe('none');
  });

  it('pairs plain rows into two columns on a wide dialog', () => {
    // The dialog is 960px wide, so a right-aligned switch sat ~690px from its
    // label. Pairing the rows brings that under 300px and halves the run of
    // toggles; blocks with their own internal layout keep the full width.
    const layout = () => {
      // The Board section: plain rows, then the theme picker block.
      const row = labelFor('settings-show-coordinates')!.closest('.settings-row')!;
      const group = row.parentElement!;
      const block = byId('settings-board-theme').closest('.space-y-2')!;
      expect(block.parentElement).toBe(group);
      return {
        display: computed(group, 'display'),
        columns: computed(group, 'grid-template-columns'),
        row: computed(row, 'grid-column'),
        block: computed(block, 'grid-column'),
        // Declared rather than computed: Tailwind's space-y-4, which this
        // overrides, is not in the test stylesheets.
        blockMarginTop: declaredStyle(block, 'margin-top'),
      };
    };

    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    openSettings();
    const wide = layout();
    expect(wide.display).toBe('grid');
    expect(wide.columns).toBe('repeat(2, minmax(0, 1fr))');
    expect(wide.row).toBe('span 1');
    // Everything that is not a plain row spans both columns, and the grid gap
    // replaces the margins Tailwind's space-y-4 puts on the siblings.
    expect(wide.block).toBe('1 / -1');
    expect(wide.blockMarginTop).toBe('0');
    cleanup();
    removeSheets();

    removeSheets = installAppStylesheets({ viewport: { width: 800, height: 1100 } });
    openSettings();
    const narrow = layout();
    expect(narrow.display).not.toBe('grid');
    expect(narrow.blockMarginTop).toBe('');
  });

  it('keeps settings content scrollable in short landscape dialogs', () => {
    const part = (name: string) => document.querySelector<HTMLElement>(`.settings-modal .settings-modal-${name}`)!;

    // Everywhere: the header and footer stay put while the content between
    // them scrolls on its own. These are Tailwind utilities, which the test
    // stylesheets do not build, so the rendered classes stand for them.
    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    openSettings();
    const classes = (name: string) => [...part(name).classList];
    expect(classes('header')).toEqual(expect.arrayContaining(['sticky', 'top-0']));
    expect(classes('footer')).toEqual(expect.arrayContaining(['sticky']));
    expect(classes('body')).toEqual(expect.arrayContaining(['min-h-0', 'flex', 'flex-col', 'flex-1', 'overflow-hidden']));
    expect(classes('content')).toEqual(expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto']));
    expect(computed(part('body'), 'display')).not.toBe('grid');
    cleanup();
    removeSheets();

    // A phone on its side: thin bars, and search and tabs share one row
    // above the content instead of stacking.
    removeSheets = installAppStylesheets({ viewport: { width: 844, height: 390 }, touch: true });
    openSettings();
    expect(computed(part('header'), 'padding-top')).toBe('8px');
    expect(computed(part('body'), 'padding-bottom')).toBe('8px');
    expect(computed(part('body'), 'display')).toBe('grid');
    expect(computed(part('body'), 'grid-template-columns')).toMatch(/^minmax\((9rem|144px), 0\.42fr\) minmax\(0(px)?, 1fr\)$/);
    expect(computed(document.querySelector('.settings-modal .settings-search')!, 'margin-bottom')).toMatch(/^0(px)?$/);
    expect(computed(document.querySelector('.settings-modal .settings-tabs')!, 'margin-bottom')).toMatch(/^0(px)?$/);
    expect(computed(part('content'), 'grid-column')).toBe('1 / -1');
    expect(computed(part('content'), 'grid-row')).toBe('2');
  });

  it('keeps deep settings labels on theme tokens', () => {
    // Every tab, every AI strategy's fields and both folded sections.
    openSettings();
    const seen: string[] = [];
    const collect = () => seen.push(document.body.innerHTML);
    for (const tab of ['General', 'Analysis', 'Shortcuts'] as const) {
      openTab(tab);
      collect();
    }
    openTab('AI/Engine');
    fireEvent.click(screen.getByRole('button', { name: /Official model downloads/ }));
    openAdvancedEngine();
    for (const strategy of aiStrategies()) {
      chooseStrategy(strategy);
      collect();
    }

    expect(seen.length).toBeGreaterThan(10);
    for (const html of seen) {
      expect(html).not.toMatch(/\btext-slate-300\b/);
      expect(html).not.toMatch(/\btext-slate-400\b/);
      expect(html).not.toContain('border-slate-700/50');
    }
  });

  it('shows board theme descriptions in the theme picker', async () => {
    const html = renderToStaticMarkup(<SettingsModal onClose={() => undefined} />);

    // The native name is only appended when it differs from the English one, so
    // English renders bare rather than as "English (English)".
    expect(html).not.toContain('English (English)');
    expect(html).toContain('Japanese (日本語)');
    expect(html).toContain('data-settings-locale="true"');
    expect(html).toContain('Traditional clamshell and slate stones');
    expect(html).toContain('id="settings-board-theme-label"');
    expect(html).toContain('id="settings-board-theme"');
    expect(html).toContain('aria-labelledby="settings-board-theme-label"');
    expect(html).not.toMatch(/<input[^>]*id="settings-board-theme"/);
    expect(html.match(/role="radio"[^>]*tabindex="0"/g) ?? []).toHaveLength(1);
    expect(html.match(/role="radio"[^>]*tabindex="-1"/g) ?? []).toHaveLength(BOARD_THEME_OPTIONS.length - 1);
    expect(html).not.toContain('<label class="ui-text-muted block">Board Theme</label>');

    // The picker is one radio group: the arrow keys move the choice and the
    // focus together, wrapping at the ends.
    openSettings();
    const values = BOARD_THEME_OPTIONS.map((theme) => theme.value);
    const choice = (value: string) => document.querySelector<HTMLElement>(`[data-board-theme-choice="${value}"]`)!;
    const start = values.indexOf(settings().boardTheme);
    const next = values[(start + 1) % values.length]!;
    const afterNext = values[(start + 2) % values.length]!;

    fireEvent.keyDown(choice(settings().boardTheme), { key: 'ArrowRight' });
    expect(settings().boardTheme).toBe(next);
    await waitFor(() => expect(document.activeElement).toBe(choice(next)));
    expect(choice(next).getAttribute('aria-checked')).toBe('true');
    expect(choice(next).tabIndex).toBe(0);

    fireEvent.keyDown(choice(next), { key: 'ArrowDown' });
    expect(settings().boardTheme).toBe(afterNext);
    await waitFor(() => expect(document.activeElement).toBe(choice(afterNext)));

    fireEvent.keyDown(choice(afterNext), { key: 'End' });
    expect(settings().boardTheme).toBe(values.at(-1));
    fireEvent.keyDown(choice(values.at(-1)!), { key: 'ArrowRight' });
    expect(settings().boardTheme).toBe(values[0]);

    // Found by search, the group hands focus to its checked choice rather
    // than to the group itself.
    act(() => useGameStore.getState().updateSettings({ boardTheme: afterNext }));
    const search = screen.getByRole('combobox', { name: 'Search settings' });
    fireEvent.change(search, { target: { value: 'Board Theme' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(choice(afterNext)));
  });

  it('binds General settings labels to their controls', () => {
    const html = renderToStaticMarkup(<SettingsModal onClose={() => undefined} />);

    [
      ['settings-sound-enabled', 'Sound Effects'],
      ['settings-timer-sound', 'Timer Sound'],
      ['settings-main-time', 'Main Time (min)'],
      ['settings-byo-length', 'Byo Length (sec)'],
      ['settings-byo-periods', 'Byo Periods'],
      ['settings-minimal-use', 'Minimal Use (sec)'],
      ['settings-show-coordinates', 'Show Coordinates'],
      ['settings-next-move-preview', 'Next Move Preview'],
      ['settings-show-move-numbers', 'Show Move Numbers'],
      ['settings-show-board-controls', 'Show Board Controls'],
      ['settings-fuzzy-stone-placement', 'Fuzzy Stone Placement'],
      ['settings-default-board-size', 'Default Board Size'],
      ['settings-default-handicap', 'Default Handicap'],
      ['settings-app-locale', 'Language'],
      ['settings-ui-theme', 'UI Theme'],
      ['settings-ui-density', 'UI Density'],
      ['settings-gamepad-navigation', 'Gamepad Navigation'],
      ['settings-touch-haptics', 'Touch Haptics'],
      ['settings-legacy-game-encoding', 'GIB / NGF encoding'],
      ['settings-load-sgf-rewind', 'Load SGF Rewind'],
      ['settings-load-sgf-fast-analysis', 'Load SGF Fast Analysis'],
      ['settings-pv-animation-time', 'PV Animation Time (sec)'],
      ['settings-game-rules', 'Rules'],
    ].forEach(([id, label]) => {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`>${label}</label>`);
    });
  });

  it('binds Analysis settings labels to their controls', () => {
    openSettings();
    openTab('Analysis');

    [
      ['settings-analysis-show-children', 'Show Children ('],
      ['settings-analysis-evaluation-dots', 'Evaluation Dots ('],
      ['settings-analysis-top-moves', 'Top Moves (Hints) ('],
      ['settings-analysis-policy', 'Move Heatmap ('],
      ['settings-analysis-ownership', 'Ownership (Territory) ('],
      ['settings-analysis-evaluation-theme', 'Evaluation Theme'],
      ['settings-analysis-low-visits-threshold', 'Low Visits Threshold'],
      ['settings-analysis-primary-label', 'Primary Label'],
      ['settings-analysis-secondary-label', 'Secondary Label'],
      ['settings-analysis-policy-heatmap', 'Heatmap Metric ('],
      ['settings-analysis-extra-precision', 'Extra Precision'],
      ['settings-analysis-show-ai-dots', 'Show AI Dots'],
      ['settings-analysis-save-analysis', 'Save analysis in SGF'],
      ['settings-analysis-save-sgf-marks', 'Save SGF marks (X / square)'],
      ['settings-analysis-lock-ai-details', 'Lock AI details (Play mode)'],
      ['settings-analysis-last-n-eval-dots', 'Show Last N Eval Dots'],
      ['settings-analysis-mistake-threshold', 'Mistake Threshold (Points)'],
    ].forEach(([id, label]) => {
      byId(id);
      expect(labelFor(id)?.textContent, id).toContain(label);
    });

    // Six bands of the same four fields: each label names its band for a
    // screen reader, which cannot see the band heading.
    const bands = document.querySelectorAll('[id^="settings-teach-threshold-"]').length;
    expect(bands).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < bands; i++) {
      for (const field of ['settings-teach-threshold', 'settings-teach-undo', 'settings-teach-show-dots', 'settings-teach-save-sgf']) {
        const id = `${field}-${i}`;
        byId(id);
        expect(labelFor(id)?.querySelector('.sr-only')?.textContent, id).toBe(` row ${i + 1}`);
      }
    }
  });

  it('binds AI and engine settings labels to their controls', () => {
    openSettings();
    openTab('AI/Engine');
    openAdvancedEngine();

    // Each strategy shows its own fields; every one of them is labelled.
    const labelled = new Set<string>();
    for (const strategy of aiStrategies()) {
      chooseStrategy(strategy);
      for (const label of document.querySelectorAll<HTMLLabelElement>('.settings-modal label[for]')) {
        if (document.getElementById(label.htmlFor)) labelled.add(label.htmlFor);
      }
    }
    for (const id of [
      'settings-ai-strategy',
      'settings-ai-rank-kyu',
      'settings-ai-scoreloss-strength',
      'settings-ai-jigo-target-score',
      'settings-ai-ownership-max-points-lost',
      'settings-ai-ownership-settled-weight',
      'settings-ai-ownership-opponent-factor',
      'settings-ai-ownership-min-visits',
      'settings-ai-ownership-attach-penalty',
      'settings-ai-ownership-tenuki-penalty',
      'settings-ai-policy-opening-moves',
      'settings-ai-weighted-override',
      'settings-ai-weighted-weaken',
      'settings-ai-weighted-lower',
      'settings-ai-pick-override',
      'settings-ai-pick-n',
      'settings-ai-pick-frac',
      'settings-ai-local-override',
      'settings-ai-local-stddev',
      'settings-ai-local-endgame',
      'settings-ai-local-pick-n',
      'settings-ai-local-pick-frac',
      'settings-ai-tenuki-override',
      'settings-ai-tenuki-stddev',
      'settings-ai-tenuki-endgame',
      'settings-ai-tenuki-pick-n',
      'settings-ai-tenuki-pick-frac',
      'settings-ai-edge-override',
      'settings-ai-edge-threshold',
      'settings-ai-edge-line-weight',
      'settings-ai-edge-pick-n',
      'settings-ai-edge-pick-frac',
      'settings-ai-edge-endgame',
      'settings-katago-model-url',
      'settings-katago-visits',
      'settings-katago-fast-review-depth',
      'settings-katago-max-time',
      'settings-katago-batch-size',
      'settings-katago-max-children',
      'settings-katago-top-moves',
      'settings-katago-wide-root-noise',
      'settings-katago-pv-len',
      'settings-katago-ownership',
      'settings-katago-reuse-tree',
      'settings-katago-randomize-symmetry',
      'settings-katago-conservative-pass',
    ]) {
      expect(labelled.has(id), id).toBe(true);
    }

    // The fast review field is named by its visible label, not a second name.
    expect(document.querySelector('[aria-label="Fast review visits"]')).toBeNull();
    expect(screen.getByLabelText('Fast review depth')).toBe(byId('settings-katago-fast-review-depth'));
    expect(screen.getByText('Upload weights (.bin, .txt, .gz)')).toBeTruthy();
  });

  it('folds the model downloads and engine tuning, naming the region only while it is there', () => {
    openSettings();
    openTab('AI/Engine');

    // Declared only while open: the region is unmounted when collapsed, and a
    // reference to an element that is not there is worse than none at all.
    for (const [name, region] of [
      [/Official model downloads/, 'settings-official-models'],
      [/Advanced engine tuning/, 'settings-advanced-engine'],
    ] as const) {
      const toggle = screen.getByRole('button', { name });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.hasAttribute('aria-controls')).toBe(false);
      expect(document.getElementById(region)).toBeNull();

      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.getAttribute('aria-controls')).toBe(region);
      expect(document.getElementById(region)).not.toBeNull();

      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById(region)).toBeNull();
    }
  });

  it('opens the engine tuning when search lands on a setting inside it', async () => {
    openSettings();
    const search = screen.getByRole('combobox', { name: 'Search settings' });
    fireEvent.change(search, { target: { value: 'Max Time' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(screen.getByRole('tab', { name: 'AI/Engine' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /Advanced engine tuning/ }).getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(byId('settings-katago-max-time')));
  });

  it('summarises an uploaded model as the active browser upload', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    openSettings();
    openTab('AI/Engine');
    expect(document.querySelector('[data-katago-uploaded-model-summary="true"]')).toBeNull();

    const input = document.querySelector<HTMLInputElement>('.settings-modal input[type="file"][accept*=".bin.gz"]')!;
    const file = new File([new Uint8Array(64)], 'my-net.bin.gz', { type: 'application/gzip' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    const summary = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-katago-uploaded-model-summary="true"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(summary.textContent).toContain('Active browser upload');
    expect(summary.textContent).toContain('my-net.bin.gz');
    expect(settings().katagoModelUrl.startsWith('blob:')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Upload' }));
    expect(document.querySelector('[data-katago-uploaded-model-summary="true"]')).toBeNull();
    expect(settings().katagoModelUrl.startsWith('blob:')).toBe(false);
  });

  it('offers the backends as one radio group that skips what this browser cannot run', async () => {
    // happy-dom has no navigator.gpu, so WebGPU is unavailable here.
    act(() => useGameStore.getState().updateSettings({ katagoBackend: 'wasm' }));
    openSettings();
    openTab('AI/Engine');

    const group = document.querySelector<HTMLElement>('[data-katago-backend-selector="true"]')!;
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.id).toBe('settings-katago-backend');
    expect(byId(group.getAttribute('aria-labelledby')!).textContent).toBe('Backend');
    expect(document.querySelector('input#settings-katago-backend')).toBeNull();

    const option = (value: string) => group.querySelector<HTMLElement>(`[data-katago-backend-option="${value}"]`)!;
    expect([...group.querySelectorAll('[role="radio"]')].map((radio) => radio.getAttribute('data-katago-backend-option'))).toEqual([
      'webgpu',
      'wasm',
      'cpu',
    ]);
    expect(option('webgpu').getAttribute('aria-disabled')).toBe('true');
    expect(option('webgpu').getAttribute('data-katago-backend-available')).toBe('false');
    expect(option('webgpu').textContent).toContain('Not available in this browser');
    expect(option('wasm').getAttribute('aria-disabled')).toBe('false');
    expect(option('wasm').getAttribute('aria-checked')).toBe('true');
    expect([option('webgpu'), option('wasm'), option('cpu')].map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
    // The chosen card carries a check, hidden from the accessible name.
    const checks = (radio: HTMLElement) => radio.querySelectorAll('svg[aria-hidden="true"]').length;
    expect(checks(option('wasm'))).toBe(checks(option('cpu')) + 1);

    // A click on an unavailable backend does nothing.
    fireEvent.click(option('webgpu'));
    expect(settings().katagoBackend).toBe('wasm');

    // The arrows step over it, in both directions, and take the focus along.
    fireEvent.keyDown(option('wasm'), { key: 'ArrowLeft' });
    expect(settings().katagoBackend).toBe('cpu');
    await waitFor(() => expect(document.activeElement).toBe(option('cpu')));
    fireEvent.keyDown(option('cpu'), { key: 'ArrowRight' });
    expect(settings().katagoBackend).toBe('wasm');
    await waitFor(() => expect(document.activeElement).toBe(option('wasm')));

    // Enter or Space chooses, but not an unavailable one.
    fireEvent.keyDown(option('cpu'), { key: 'Enter' });
    expect(settings().katagoBackend).toBe('cpu');
    fireEvent.keyDown(option('webgpu'), { key: ' ' });
    expect(settings().katagoBackend).toBe('cpu');
  });

  it('names the backend the engine fell back from', () => {
    Object.defineProperty(globalThis.navigator, 'gpu', { value: {}, configurable: true });
    try {
      act(() => useGameStore.getState().updateSettings({ katagoBackend: 'webgpu' }));
      useGameStore.setState({ engineBackend: 'wasm' });
      openSettings();
      openTab('AI/Engine');

      const webgpu = document.querySelector<HTMLElement>('[data-katago-backend-option="webgpu"]')!;
      expect(webgpu.getAttribute('data-katago-backend-available')).toBe('true');
      expect(webgpu.textContent).toContain('Fast GPU path');
      const status = document.querySelector<HTMLElement>('[data-katago-backend-status="true"]')!;
      expect(status.textContent).toContain('Engine: CPU (WASM) fallback from WebGPU');
      expect([...status.querySelectorAll('.font-mono')].map((span) => span.textContent)).toContain('WebGPU');
    } finally {
      delete (globalThis.navigator as { gpu?: unknown }).gpu;
    }
  });

  it('shares the themed switch with every other boolean control', () => {
    // Scoping these rules to `.settings-modal` left the identical `toggle`
    // class rendering a bare 13px native checkbox in the other dialogs that
    // use it — a third of the minimum touch target.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    const { container } = render(<input type="checkbox" className="toggle" aria-label="Elsewhere" />);
    const toggle = container.querySelector('input')!;
    expect(toggle.closest('.settings-modal')).toBeNull();
    expect(computed(toggle, 'width')).toBe('44px');
    expect(computed(toggle, 'height')).toBe('44px');
    expect(pseudoElementStyle(toggle, '::after', 'transform')).toBe('translateY(-50%)');
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(pseudoElementStyle(toggle, '::after', 'transform')).toBe('translate(14px, -50%)');
  });

  it('shows a board theme description in full instead of clipping it', () => {
    // The cards are 127px wide at phone width, which cut up to 109px off a
    // description, and the title attribute holding the rest never opens on
    // touch. The caption exists to explain the theme, so let it wrap.
    openSettings();
    const captions = [...document.querySelectorAll<HTMLElement>('[data-board-theme-choice] span[title]')];
    expect(captions.length).toBeGreaterThan(0);
    for (const caption of captions) {
      expect(caption.textContent).toBe(caption.title);
      // Tailwind utilities, which the test stylesheets do not build: the
      // rendered classes are what the browser styles.
      const classes = [...caption.classList];
      expect(classes).toContain('text-[0.625rem]');
      expect(classes).toContain('block');
      for (const clipping of ['truncate', 'whitespace-nowrap', 'overflow-hidden', 'text-ellipsis', 'line-clamp-1']) {
        expect(classes).not.toContain(clipping);
      }
    }
  });

  it('lets a backend option name and its badge share the row without crushing the name', () => {
    // "Recommended" is one unbreakable word, so on a single-line row it holds
    // its ~85px while the truncating name shrinks: measured at 320px wide the
    // name got 15px of the 60px it needs and read as "W...". Wrapping drops the
    // badge to its own line there and stays inline at every wider width.
    openSettings();
    openTab('AI/Engine');
    const webgpu = document.querySelector<HTMLElement>('[data-katago-backend-option="webgpu"]')!;
    const name = [...webgpu.querySelectorAll('span')].find((span) => span.textContent === 'WebGPU')!;
    const badge = [...webgpu.querySelectorAll('span')].find((span) => span.textContent === 'Recommended')!;
    const row = name.parentElement!;
    expect(badge.parentElement).toBe(row);
    // Tailwind utilities, which the test stylesheets do not build.
    expect([...row.classList]).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
    expect([...name.classList]).toContain('truncate');
  });
});

describe('visit fields cannot exceed what the engine will run', () => {
  /**
   * `max={ENGINE_MAX_VISITS}` only governs the spinner: a typed number sails
   * past it and reaches `onChange`. The Fast-review field beside it already
   * clamped; the Visits field, one line above, was `Math.max(16, ...)` and so
   * had a lower bound only.
   *
   * That fed the live-analysis loop's ceiling, and `runAnalysis` caps what it
   * requests at ENGINE_MAX_VISITS -- so a larger setting made the loop's
   * "settled" branch unreachable and it re-ran a full search every 50ms.
   */
  it('clamps every visits field on the way in, not just in the spinner', () => {
    openSettings();
    openTab('AI/Engine');
    for (const [id, field] of [
      ['settings-katago-visits', 'katagoVisits'],
      ['settings-katago-fast-review-depth', 'katagoFastVisits'],
    ] as const) {
      const input = byId<HTMLInputElement>(id);
      expect(Number(input.max), id).toBe(ENGINE_MAX_VISITS);
      typeNumber(input, String(ENGINE_MAX_VISITS * 20));
      expect(settings()[field], id).toBe(ENGINE_MAX_VISITS);
      expect(input.value, id).toBe(String(ENGINE_MAX_VISITS));
    }
  });

  it('clamps to the engine ceiling, not just away from zero', () => {
    openSettings();
    openTab('AI/Engine');
    for (const [id, field] of [
      ['settings-katago-visits', 'katagoVisits'],
      ['settings-katago-fast-review-depth', 'katagoFastVisits'],
    ] as const) {
      const input = byId<HTMLInputElement>(id);
      typeNumber(input, '3');
      expect(settings()[field], id).toBe(16);
      // A number with no whole part parses to NaN; it lands on the floor
      // rather than being stored.
      typeNumber(input, '.5');
      expect(settings()[field], id).toBe(16);
      typeNumber(input, '2000');
      expect(settings()[field], id).toBe(2000);
    }
  });
});

describe('engine fields agree with the engine', () => {
  /**
   * The worker re-clamps every request it gets, so a field that accepts a
   * bigger number does not make the engine do more -- it just displays one
   * thing while the search does another, and drags that number into the
   * analysis cache key on the way.
   *
   * Both halves used to be written out separately: `max={50}` on the input and
   * `Math.max(1, parseInt(...))` in `onChange`. `max` only governs the spinner.
   */
  it('enforces the ceiling each field declares, not just in the spinner', () => {
    openSettings();
    const checked = new Set<string>();
    const checkVisible = () => {
      for (const input of document.querySelectorAll<HTMLInputElement>('.settings-modal input[type="number"][max]')) {
        const max = Number(input.max);
        typeNumber(input, String(max * 10 + 1000));
        expect(Number(input.value), `${input.id} declares a max it does not apply`).toBeLessThanOrEqual(max);
        checked.add(input.id);
      }
    };
    for (const tab of ['General', 'Analysis'] as const) {
      openTab(tab);
      checkVisible();
    }
    openTab('AI/Engine');
    openAdvancedEngine();
    for (const strategy of aiStrategies()) {
      chooseStrategy(strategy);
      checkVisible();
    }
    expect(checked.size, 'the number fields moved').toBeGreaterThanOrEqual(10);
  });

  // [field id, setting, lowest, highest] as the worker clamps each request.
  const ENGINE_FIELDS = [
    ['settings-katago-max-time', 'katagoMaxTimeMs', 25, ENGINE_MAX_TIME_MS],
    ['settings-katago-batch-size', 'katagoBatchSize', 1, 64],
    ['settings-katago-max-children', 'katagoMaxChildren', 4, 361],
    ['settings-katago-top-moves', 'katagoTopK', 1, 50],
    ['settings-katago-pv-len', 'katagoAnalysisPvLen', 0, 60],
  ] as const;

  /** What each engine field will store at either extreme, found by typing. */
  const measureEngineFields = () => {
    openSettings();
    openTab('AI/Engine');
    openAdvancedEngine();
    const measured = new Map<string, { min: number; max: number; declared: [number, number] }>();
    for (const [id, field] of ENGINE_FIELDS) {
      const input = byId<HTMLInputElement>(id);
      typeNumber(input, '1000000');
      const max = settings()[field];
      typeNumber(input, '-1000');
      const min = settings()[field];
      measured.set(field, { min, max, declared: [Number(input.min), Number(input.max)] });
    }
    return measured;
  };

  it('covers every engine field the settings screen exposes', () => {
    const measured = measureEngineFields();
    for (const [, field, min, max] of ENGINE_FIELDS) {
      expect(measured.get(field), field).toEqual({ min, max, declared: [min, max] });
    }
  });

  it('code rule: the worker clamps engine requests to the bounds the fields store', () => {
    // The worker applies these inside its message handler, which only runs
    // with a model loaded, so its side is read from the source. Drift here is
    // invisible: the engine silently wins, and the field lies.
    const worker = readFileSync('src/engine/katago/worker.ts', 'utf8');
    const measured = measureEngineFields();
    const symbols: Record<string, number> = { ENGINE_MAX_TIME_MS, BOARD_AREA: 361 };
    const resolve = (raw: string) => symbols[raw] ?? Number(raw);

    const compared: string[] = [];
    for (const [, min, field, max] of worker.matchAll(
      /Math\.max\((\d+), Math\.min\(msg\.(\w+) \?\?[^,]*, (\w+|\d+)\)\)/g
    )) {
      const uiField = `katago${field![0]!.toUpperCase()}${field!.slice(1)}`;
      const range = measured.get(uiField);
      if (!range) continue; // not every worker knob is exposed in Settings
      expect(range.min, `${uiField} min`).toBe(Number(min));
      expect(range.max, `${uiField} max`).toBe(resolve(max!));
      compared.push(uiField);
    }
    expect(compared.length, 'the worker clamps moved').toBeGreaterThanOrEqual(4);
  });
});
