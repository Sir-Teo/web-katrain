// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShortcutSettingsPanel } from '../src/components/ShortcutSettingsPanel';
import { installAppStylesheets, pseudoElementStyle } from './helpers/installedStylesheets';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('ShortcutSettingsPanel', () => {
  it('keeps the default mobile editor focused on search and commands', () => {
    const html = renderToStaticMarkup(<ShortcutSettingsPanel />);
    const { container } = render(<ShortcutSettingsPanel />);
    const root = container.firstElementChild!;

    // Tighter spacing on a phone, the roomier one from sm: up.
    expect(root.className.split(/\s+/)).toEqual(expect.arrayContaining(['space-y-3', 'sm:space-y-4']));
    expect(container.querySelector('.p-3.sm\\:p-4')).not.toBeNull();
    // Nothing edited yet: no filter, no summary, no reset-all.
    expect(html).not.toContain('0 edited / 0 disabled');
    expect(html).not.toContain('aria-label="Shortcut filter"');
    expect(html).not.toContain('data-shortcut-reset-all="true"');
  });

  it('brings in the filter and the summary once a shortcut is edited', () => {
    const { container, getByTitle } = render(<ShortcutSettingsPanel />);
    fireEvent.click(getByTitle('Disable Previous move'));

    expect([...container.querySelectorAll('[data-shortcut-filter]')].map((button) => button.getAttribute('data-shortcut-filter'))).toEqual([
      'all',
      'custom',
      'disabled',
    ]);
    expect(container.querySelector('[data-shortcut-custom-summary="true"]')!.textContent).toBe('1 edited / 1 disabled');
  });

  it('hides the browser’s own clear button in the search field, which has its own', () => {
    const removeStyles = installAppStylesheets();
    try {
      const { getByLabelText } = render(<ShortcutSettingsPanel />);
      const search = getByLabelText('Search shortcuts');
      expect(pseudoElementStyle(search, '::-webkit-search-cancel-button', 'display')).toBe('none');
      fireEvent.change(search, { target: { value: 'move' } });
      expect(getByLabelText('Clear shortcut search')).toBeTruthy();
    } finally {
      removeStyles();
    }
  });

  it('marks default rows as reset no-ops but still recordable', () => {
    const html = renderToStaticMarkup(<ShortcutSettingsPanel />);

    expect(html).toContain('aria-label="Record shortcut for Previous move"');
    expect(html).toContain('title="Shortcut is already using the default"');
  });
});
