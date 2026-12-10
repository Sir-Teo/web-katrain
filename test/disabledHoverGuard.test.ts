// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { appStylesheet, DESKTOP, PHONE, type Media } from './helpers/appStylesheet';
import { DESKTOP_VIEWPORT, freshTab, PHONE_VIEWPORT, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();

const collectTsxFiles = (dir: string): string[] => {
  const files: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectTsxFiles(path));
    else if (path.endsWith('.tsx')) files.push(path);
  }

  return files;
};

// A `hover:` that is not already inside a variant chain -- so `disabled:hover:`,
// `not-disabled:hover:`, `group-hover:` and `peer-hover:` are all left alone.
const BARE_HOVER = /(?<![\w:-])hover:/;

const sources = collectTsxFiles('src').map((path) => ({ path, source: readFileSync(path, 'utf8') }));

afterEach(() => {
  cleanup();
});
afterAll(async () => {
  useGameStore.getState().resetGame();
  await freshTab();
});

describe('hovering a disabled control on screen', () => {
  // What hover can change on a control: its fill, its ink, its edge, and the
  // filters and shadows some controls lift with.
  const PROPERTIES = ['background-color', 'background', 'color', 'border-color', 'opacity', 'filter', 'box-shadow', 'text-decoration-line'];

  const disabledControls = () =>
    [...document.querySelectorAll<HTMLElement>('button:disabled, [role="button"][aria-disabled="true"], [role="menuitem"][aria-disabled="true"], [role="tab"][aria-disabled="true"]')];

  const changedOnHover = (media: Media) =>
    disabledControls().flatMap((control) =>
      PROPERTIES.filter((property) =>
        sheet.value(control, property, { ...media, states: [':hover'] }) !== sheet.value(control, property, media),
      ).map((property) =>
        `${control.getAttribute('aria-label') ?? control.textContent?.trim()} (${control.className}): ${property} ` +
        `${sheet.value(control, property, media)} -> ${sheet.value(control, property, { ...media, states: [':hover'] })}`),
    );

  it('leaves every disabled control in the desktop shell as it was', async () => {
    // Tailwind's `hover:` fires whatever the element's disabled state, so a
    // dimmed button still lit up under the mouse -- reading as more clickable
    // disabled than at rest. A new game: nothing to undo, nothing to step
    // back to, so the shell's own controls are disabled.
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(DESKTOP_VIEWPORT);
    // The navigation strip, Undo and the dashboard's own buttons.
    expect(disabledControls().length).toBeGreaterThanOrEqual(8);
    expect(changedOnHover(DESKTOP)).toEqual([]);
  }, 30_000);

  it('leaves every disabled control in the phone shell as it was', async () => {
    // A phone has no hover, but a tablet with a mouse runs the same shell.
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(PHONE_VIEWPORT);
    // Back and Forward, at the start of a new game.
    expect(disabledControls().length).toBeGreaterThanOrEqual(2);
    expect(changedOnHover({ ...PHONE, hover: 'hover', pointer: 'fine' })).toEqual([]);
  }, 30_000);
});

/*
 * The rendered checks above see the controls one screen shows. These see
 * every class string in the app, including controls on screens no unit test
 * opens, which only the code can show.
 */
describe('hover styling on controls that can be disabled', () => {
  it('code rule: every hover utility that shares a line with a disabled utility is guarded', () => {
    // `not-disabled:hover:` compiles to `:not(:disabled):hover`.
    const offenders = sources.flatMap(({ path, source }) =>
      source
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => line.includes('disabled:') && BARE_HOVER.test(line))
        // pointer-events-none takes the element out of hit-testing, so no
        // hover rule of any kind can fire on it.
        .filter(({ line }) => !line.includes('disabled:pointer-events-none'))
        .map(({ index }) => `${path}:${index + 1}`),
    );

    expect(offenders).toEqual([]);
  });

  it('code rule: the sweep finds the guarded controls it is meant to be watching', () => {
    // Without this the assertion above passes on a codebase where the pairing
    // simply stopped occurring -- including one where a bad regex sees nothing.
    const guarded = sources.filter(({ source }) => source.includes('not-disabled:hover:'));

    expect(guarded.length).toBeGreaterThanOrEqual(12);
  });

  it('code rule: no hand-written disabled:hover: override is left beside the variant that replaced it', () => {
    // Four controls restored their resting value one property at a time. The
    // variant says the same thing once, and keeping both invites them to drift.
    // `not-` matters: without the lookbehind this matches the variant that
    // replaced them and never passes.
    const offenders = sources
      .filter(({ source }) => /(?<!not-)disabled:hover:/.test(source))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
