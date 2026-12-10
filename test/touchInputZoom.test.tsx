// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

const html = readFileSync('index.html', 'utf8');

let removeSheets: () => void = () => undefined;
beforeAll(preloadLayout, 60_000);
afterEach(() => {
  cleanup();
  removeSheets();
});
// Back to a desktop window with no touch screen.
afterAll(() => installAppStylesheets()());

/** Every kind of form control, each set as small as Tailwind's text-xs. */
const formControls = () => {
  const small = { fontSize: '12px' };
  render(
    <form>
      <input aria-label="text" type="text" style={small} />
      <input aria-label="search" type="search" style={small} />
      <input aria-label="number" type="number" style={small} />
      <input aria-label="untyped" style={small} />
      <select aria-label="select" style={small}><option>a</option></select>
      <textarea aria-label="textarea" style={small} />
      <input aria-label="checkbox" type="checkbox" style={small} />
      <input aria-label="radio" type="radio" style={small} />
      <input aria-label="range" type="range" style={small} />
      <input aria-label="color" type="color" style={small} />
      <input aria-label="file" type="file" style={small} />
    </form>
  );
  const size = (name: string) => computed(screen.getByLabelText(name), 'font-size');
  return {
    text: ['text', 'search', 'number', 'untyped', 'select', 'textarea'].map((name) => [name, size(name)]),
    other: ['checkbox', 'radio', 'range', 'color', 'file'].map((name) => [name, size(name)]),
  };
};

describe('focusing a field on a phone does not zoom the app', () => {
  it('floors form controls at 16px where there is no hover', () => {
    // iOS Safari zooms the page in when a control smaller than 16px takes
    // focus, and does not zoom back out on blur. Every text field here is
    // Tailwind's text-sm (14px) or text-xs (12px).
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    const { text, other } = formControls();
    for (const [name, size] of text) expect(size, name).toBe('16px');
    // Checkboxes, radios, sliders, colour and file pickers have no text to
    // zoom for and are laid out by size.
    for (const [name, size] of other) expect(size, name).toBe('12px');
  });

  it('leaves them as drawn where there is a mouse', () => {
    removeSheets = installAppStylesheets({ touch: false });
    for (const [name, size] of formControls().text) expect(size, name).toBe('12px');
  });

  it('does not buy the fix by disabling pinch-zoom', () => {
    // maximum-scale=1 would stop the zoom by taking zoom away from everyone.
    expect(html).toContain('content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
    expect(html).not.toContain('maximum-scale');
    expect(html).not.toContain('user-scalable');
  });

  it('exempts the desktop rail move counter', async () => {
    // A 38px slot in a 34px pill on a rail measured at 5.8px of headroom; a
    // coarse pointer reaches it only on a tablet in the desktop shell.
    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 }, touch: true });
    await renderLayout();
    const counter = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('.wk-dashboard .move-counter input');
      expect(found).not.toBeNull();
      return found!;
    }, { timeout: 10_000 });
    expect(computed(counter, 'font-size')).toBe('12.5px');
  }, 30_000);
});

describe('the library search field', () => {
  it('reserves the clear button room only while the button is there', async () => {
    // 36px of right padding was held on an empty field for a button that only
    // renders with a query -- and held it from the placeholder, which is the
    // only text an empty field has.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Library' }, { timeout: 10_000 }));
    });
    const search = await screen.findByRole('searchbox', { name: 'Search library' }, { timeout: 10_000 });
    const classes = () => search.className.split(/\s+/);
    expect(classes()).toContain('pr-2');
    expect(classes()).not.toContain('pr-9');
    expect(screen.queryByRole('button', { name: 'Clear library search' })).toBeNull();

    fireEvent.change(search, { target: { value: 'club' } });
    expect(classes()).toContain('pr-9');
    fireEvent.click(screen.getByRole('button', { name: 'Clear library search' }));
    expect((search as HTMLInputElement).value).toBe('');
    expect(classes()).toContain('pr-2');
    expect(screen.queryByRole('button', { name: 'Clear library search' })).toBeNull();
  }, 30_000);
});
