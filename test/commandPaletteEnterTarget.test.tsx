// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandPaletteModal } from '../src/components/CommandPaletteModal';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const renderPalette = () => {
  const quickNewGame = vi.fn();
  const openSettings = vi.fn();
  render(
    <CommandPaletteModal
      onClose={() => undefined}
      commands={[
        { id: 'quick-new-game', label: 'Quick new game', category: 'Game', run: quickNewGame },
        { id: 'settings', label: 'Open settings', category: 'Settings', run: openSettings },
      ]}
    />,
  );
  return { quickNewGame, openSettings, search: screen.getByRole('combobox', { name: 'Search commands' }) };
};

describe('Enter in the command palette', () => {
  // Caught at the dialog, Enter on the focused Close button ran the first
  // command (Quick new game), and on Clear ran the command being filtered.
  it('runs the highlighted command from the search field', () => {
    const { quickNewGame, search } = renderPalette();

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(quickNewGame).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter on the Close button to the button', () => {
    const { quickNewGame, openSettings } = renderPalette();
    const close = screen.getByRole('button', { name: 'Close command palette' });

    close.focus();
    fireEvent.keyDown(close, { key: 'Enter' });
    expect(quickNewGame).not.toHaveBeenCalled();
    expect(openSettings).not.toHaveBeenCalled();
  });

  it('leaves Enter on the Clear button to the button', () => {
    const { openSettings, search } = renderPalette();
    fireEvent.change(search, { target: { value: 'settings' } });
    const clear = screen.getByRole('button', { name: 'Clear command search' });

    clear.focus();
    fireEvent.keyDown(clear, { key: 'Enter' });
    expect(openSettings).not.toHaveBeenCalled();
  });
});
