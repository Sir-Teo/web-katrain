// @vitest-environment happy-dom
import { createElement, Fragment } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CommandPaletteModal } from '../src/components/CommandPaletteModal';
import { KeyboardHelpModal } from '../src/components/KeyboardHelpModal';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/viewport';

let removeStylesheets: (() => void) | null = null;

afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
});

/** The palette (with shortcut chips) and the shortcuts dialog (with its keyboard hint) at a viewport. */
function renderHints(width: number, height: number) {
  cleanup();
  removeStylesheets?.();
  setViewport(width, height);
  removeStylesheets = applyAppStylesheets();
  render(
    createElement(
      Fragment,
      null,
      createElement(CommandPaletteModal, {
        commands: [{ id: 'new-game', label: 'New game', category: 'Game', run: () => undefined, shortcutId: 'new-game' }],
        onClose: () => undefined,
      }),
      createElement(KeyboardHelpModal, { onClose: () => undefined }),
    ),
  );
  const display = (selector: string) => {
    const element = document.querySelector(selector);
    expect(element, selector).not.toBeNull();
    return getComputedStyle(element!).display;
  };
  return {
    chip: () => display('.command-palette-shortcut'),
    hint: () => display('.mobile-shortcut-hint'),
  };
}

describe('command palette shortcut chips', () => {
  it('hides at the same breakpoint as every other keyboard hint', () => {
    // These were hidden only below 360px, so every phone wider than that showed
    // 62 Ctrl+... labels while the menu drawer and the shortcuts-modal footer
    // dropped theirs. Same rule now, so they cannot drift apart again.
    const phone = renderHints(390, 844);
    expect(phone.chip()).toBe('none');
    expect(phone.hint()).toBe('none');

    // A phone wider than 360px used to keep them.
    const widePhone = renderHints(430, 932);
    expect(widePhone.chip()).toBe('none');

    // ...and the rule tracks the mobile shell, which also runs on short windows.
    const short = renderHints(1280, 450);
    expect(short.chip()).toBe('none');
    expect(short.hint()).toBe('none');

    const desktop = renderHints(1280, 800);
    expect(desktop.chip()).not.toBe('none');
    expect(desktop.hint()).not.toBe('none');
  });
});
