// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { openDialog, useDialogStore } from '../src/store/dialogStore';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

afterEach(() => {
  cleanup();
  useDialogStore.setState({ stack: [] });
});

const sweep = readFileSync('scripts/check-viewports.mjs', 'utf8');

const classesOf = (element: Element) => element.className.split(/\s+/);

/**
 * `min-h-11 ... desktop-shell:min-h-0` appears in eleven files: 44px under a
 * finger, no floor at all under a mouse. Almost everywhere the element's own
 * padding carries it well past 24px anyway. The featured-game chips are the
 * exception -- py-0.5 around 11px text measures 23px, one pixel under WCAG 2.2
 * SC 2.5.8, which is the floor this app's own sweep holds every other desktop
 * dialog target to.
 */
describe('the featured pro-game chips', () => {
  const featuredChips = () => {
    const { container } = render(<ProGamesModal onClose={() => undefined} onLoadGame={() => undefined} />);
    const chips = [...container.querySelectorAll('button[aria-pressed]')].filter((button) =>
      button.parentElement?.textContent?.includes('Featured'),
    );
    expect(chips.length).toBeGreaterThan(0);
    return { container, chips };
  };

  it('keeps a floor under a mouse instead of dropping to none', () => {
    for (const chip of featuredChips().chips) {
      expect(classesOf(chip)).toContain('desktop-shell:min-h-6');
      expect(classesOf(chip)).not.toContain('desktop-shell:min-h-0');
    }
  });

  it('still carries the touch floor', () => {
    // The desktop variant narrows the floor; it must not remove the 44px one.
    for (const chip of featuredChips().chips) expect(classesOf(chip)).toContain('min-h-11');
  });

  it('leaves the controls that clear 24px on their own padding alone', () => {
    // The search field and Surprise me button are py-2 and text-sm; their own
    // box is already past the floor, so they keep the plain min-h-0.
    const { container } = featuredChips();
    const search = container.querySelector('input[type="search"], input[aria-label*="Search" i]')!;
    const surprise = container.querySelector('button[title="Jump to a random pro game"]')!;
    for (const control of [search, surprise]) {
      expect(classesOf(control)).toEqual(expect.arrayContaining(['py-2', 'text-sm', 'desktop-shell:min-h-0']));
    }
  });
});

// A rule about the viewport sweep script itself (scripts/, not the app): it
// must keep reaching the dialogs that have no shortcut.
describe('the sweep opens dialogs that have no shortcut', () => {
  it('reaches them through the palette', () => {
    expect(sweep).toContain('const openViaPalette = (commandId) => async () => {');
    expect(sweep).toContain("document.querySelector('[data-command-palette-item=\"' + commandId + '\"]')?.click();");
  });

  it('smoke-tests the three read-only dialogs it unlocked', () => {
    for (const [name, title, id] of [
      ['about', 'about-title', 'about'],
      ['lessons', 'lessons-title', 'lessons'],
      ['pro games', 'pro-games-title', 'pro-games'],
    ]) {
      expect(sweep, name).toContain(`name: '${name}',`);
      expect(sweep, name).toContain(`selector: '[aria-labelledby="${title}"]',`);
      expect(sweep, name).toContain(`open: openViaPalette('${id}'),`);
    }
  });

  it('also smoke-tests the two that only act on submit', () => {
    // The print preview renders the kifu it would print and the save dialog
    // writes to the library only when its form is submitted, so opening and
    // closing either leaves the board as it was.
    for (const [name, title, id] of [
      ['kifu print', 'kifu-print-title', 'print-kifu'],
      ['save to library', 'save-to-library-title', 'save-library'],
    ]) {
      expect(sweep, name).toContain(`name: '${name}',`);
      expect(sweep, name).toContain(`selector: '[aria-labelledby="${title}"]',`);
      expect(sweep, name).toContain(`open: openViaPalette('${id}'),`);
    }
  });

  it('opens each one through a command the palette actually offers', async () => {
    // A renamed command id would open nothing, which reads as "did not open" --
    // a real failure, but one that points at the sweep rather than at the app.
    // print-kifu is the reason this test exists: the dialog is kifu-print and
    // the command is print-kifu, and the first attempt used the wrong one.
    const app = await renderLayout();
    act(() => openDialog('commandPalette'));
    await app.findByRole('dialog', { name: /command palette/i });
    for (const id of ['about', 'lessons', 'pro-games', 'print-kifu', 'save-library']) {
      expect(document.querySelector(`[data-command-palette-item="${id}"]`), id).not.toBeNull();
    }
  });
});
