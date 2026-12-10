// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandPaletteModal } from '../src/components/CommandPaletteModal';
import { appStylesheet, DESKTOP, lengthPx, PHONE } from './helpers/appStylesheet';

const sheet = await appStylesheet();

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('CommandPaletteModal', () => {
  it('prioritizes command names on narrow screens without losing shortcut context', () => {
    render(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[{
          id: 'save-library',
          label: 'Save copy to library',
          category: 'File',
          shortcutId: 'save-library',
          run: () => undefined,
        }]}
      />,
    );
    const option = screen.getByRole('option', { name: 'Save copy to library, File, Ctrl+Shift+S' });
    const chip = option.querySelector('kbd')!;

    // The chip is read as part of the option's name, not twice.
    expect(chip.getAttribute('aria-hidden')).toBe('true');
    expect(chip.textContent).toBe('Ctrl+Shift+S');
    // On a phone, which has no keyboard to press it on, the chip goes.
    expect(sheet.value(chip, 'display', DESKTOP)).not.toBe('none');
    expect(sheet.value(chip, 'display', PHONE)).toBe('none');
  });

  it('sets each command on one line so a screenful holds more of them', () => {
    render(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[
          { id: 'save-library', label: 'Save copy to library', category: 'File', shortcutId: 'save-library', run: () => undefined },
          { id: 'photo', label: 'Board from photo', category: 'File', run: () => undefined },
        ]}
      />,
    );

    // The category used to sit on a second line under the label, which halved
    // how many commands fit. Beside the shortcut chip it costs no height, and
    // the chip's slot keeps its width so the categories stay in one column
    // whether or not a command has a shortcut.
    for (const option of screen.getAllByRole('option')) {
      const category = option.querySelector('.command-palette-category')!;
      const slot = option.querySelector('.command-palette-shortcut-slot')!;
      expect(category.parentElement).toBe(option);
      expect(category.textContent).toBe('File');
      expect(slot.parentElement).toBe(option);
      expect(lengthPx(sheet, slot, 'min-width', DESKTOP)).toBe(112);
      expect(sheet.value(option, 'display', DESKTOP)).toBe('flex');
      // Neither reading survives on the shell with no keyboard, where the
      // label is the whole row.
      expect(sheet.value(slot, 'display', PHONE)).toBe('none');
      expect(sheet.value(category, 'display', PHONE)).toBe('none');
    }
  });

  it('does not let a stationary launch pointer replace the initial selection', () => {
    render(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[
          { id: 'first', label: 'First command', category: 'File', run: () => undefined },
          { id: 'second', label: 'Second command', category: 'File', run: () => undefined },
        ]}
      />,
    );
    const selected = () => screen.getAllByRole('option').find((option) => option.getAttribute('aria-selected') === 'true')!;
    const second = screen.getByRole('option', { name: /^Second command/ });
    expect(selected().textContent).toContain('First command');

    // Opening the palette can put its list under a pointer that has not
    // moved; entering it is not a choice.
    fireEvent.mouseEnter(second);
    fireEvent.mouseOver(second);
    expect(selected().textContent).toContain('First command');
    // A touch is not a hover either.
    fireEvent.pointerMove(second, { pointerType: 'touch' });
    expect(selected().textContent).toContain('First command');
    // Moving the mouse over it is.
    fireEvent.pointerMove(second, { pointerType: 'mouse' });
    expect(selected()).toBe(second);
  });

  it('uses one explicit clear action instead of a duplicate native search control', () => {
    render(<CommandPaletteModal onClose={() => undefined} commands={[{ id: 'x', label: 'Open settings', category: 'Settings', run: () => undefined }]} />);
    const search = screen.getByRole('combobox', { name: 'Search commands' }) as HTMLInputElement;

    expect(sheet.value(search, 'display', { ...DESKTOP, pseudo: '::-webkit-search-cancel-button' })).toBe('none');
    expect(screen.queryByRole('button', { name: 'Clear command search' })).toBeNull();
    fireEvent.change(search, { target: { value: 'set' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear command search' }));
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
  });

  it('explains and blocks commands that are unavailable in the current position', () => {
    const run = vi.fn();
    render(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[{
          id: 'previous-move',
          label: 'Previous move',
          category: 'Navigation',
          run,
          disabledReason: 'No previous move',
        }]}
      />,
    );
    const option = screen.getByRole('option', { name: /^Previous move, Unavailable: No previous move/ }) as HTMLButtonElement;

    expect(option.disabled).toBe(true);
    expect(option.title).toBe('No previous move');
    expect(option.textContent).toContain('No previous move');
    fireEvent.click(option);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(run).not.toHaveBeenCalled();
  });

  it('places unavailable commands after actionable commands until search narrows the list', () => {
    const html = renderToStaticMarkup(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[
          {
            id: 'previous-move',
            label: 'Previous move',
            category: 'Navigation',
            run: () => undefined,
            disabledReason: 'No previous move',
          },
          {
            id: 'settings',
            label: 'Open settings',
            category: 'Settings',
            run: () => undefined,
          },
        ]}
      />,
    );

    expect(html.indexOf('>Open settings</span>')).toBeLessThan(html.indexOf('>Previous move</span>'));
  });

  it('announces the highlighted command from the focused search field', () => {
    const html = renderToStaticMarkup(
      <CommandPaletteModal
        onClose={() => undefined}
        commands={[{
          id: 'settings',
          label: 'Open settings',
          category: 'Settings',
          run: () => undefined,
        }]}
      />,
    );
    const controlsId = html.match(/aria-controls="([^"]+)"/)?.[1];
    const activeOptionId = html.match(/aria-activedescendant="([^"]+)"/)?.[1];

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-expanded="true"');
    expect(controlsId).toBeTruthy();
    expect(activeOptionId).toBeTruthy();
    expect(html).toContain(`id="${controlsId}"`);
    expect(html).toContain(`id="${activeOptionId}"`);
  });
});
