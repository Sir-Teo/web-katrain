// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Layout } from '../src/components/Layout';
import { FirstRunChooserView } from '../src/components/FirstRunChooser';
import { useGameStore } from '../src/store/gameStore';
import { SETTINGS_STORAGE_KEY } from '../src/store/settingsPersistence';
import { FIRST_RUN_OPTIONS, FIRST_RUN_STORAGE_KEY, getFirstRunOptionText } from '../src/utils/firstRun';
import { DESKTOP_VIEWPORT, freshTab, renderApp, runPaletteCommand, setViewport } from './helpers/renderApp';
// Loaded up front, so the palette's lazy chunk is ready when a test opens it.
import '../src/components/CommandPaletteModal';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const noop = () => undefined;

describe('FirstRunChooser', () => {
  it('asks once, as a labelled modal dialog, with the four answers and a Skip', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} />);

    expect(html).toContain('data-first-run-chooser="first-run"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="first-run-title"');
    expect(html).toContain('aria-describedby="first-run-description"');
    expect(html).toContain('Welcome to Web KaTrain');
    for (const option of FIRST_RUN_OPTIONS) {
      expect(html).toContain(`data-first-run-choice="${option.choice}"`);
      expect(html).toContain(getFirstRunOptionText(option.choice).title);
    }
    expect(html).toContain('New to Go');
    expect(html).toContain('I know the rules');
    expect(html).toContain('Kyu player');
    expect(html).toContain('Dan player');
    expect(html).toContain('data-first-run-skip="true"');
    expect(html).toContain('>Skip</button>');
    expect(html).toContain('aria-label="Skip the welcome question"');
    expect(html).toContain('Skip keeps the full layout.');
  });

  it('reads as Cancel when reopened, since leaving changes nothing', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} reopened />);

    expect(html).toContain('data-first-run-chooser="reopened"');
    expect(html).toContain('Choose your level');
    expect(html).not.toContain('Welcome to Web KaTrain');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('aria-label="Close without changing anything"');
  });

  it('gives every control a comfortable target', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} />);
    const buttons = html.match(/<button[^>]*>/g) ?? [];

    expect(buttons).toHaveLength(FIRST_RUN_OPTIONS.length + 2);
    for (const button of buttons) {
      // ui-control is the shared icon-button size: 34px at its smallest, 44px
      // on a coarse pointer. min-h-11 is 44px; min-h-14 is the answer cards.
      expect(button).toMatch(/min-h-1[14]|ui-control/);
    }
  });
});

describe('FirstRunChooser in the app', () => {
  const chooser = () => document.querySelector<HTMLElement>('[data-first-run-chooser]');

  afterEach(async () => {
    cleanup();
    await freshTab();
  });

  afterAll(() => {
    useGameStore.getState().resetGame();
  });

  it('is offered again from the command palette, as Choose your level', async () => {
    await freshTab();
    await renderApp();
    expect(chooser()).toBeNull();

    await runPaletteCommand('Choose your level (new to Go, kyu, dan)');
    const dialog = await screen.findByRole('dialog', { name: 'Choose your level' });
    expect(dialog.closest('[data-first-run-chooser]')!.getAttribute('data-first-run-chooser')).toBe('reopened');

    // Leaving it changes nothing, including the answer on record.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close without changing anything' }));
    });
    await waitFor(() => expect(chooser()).toBeNull());
    expect(localStorage.getItem(FIRST_RUN_STORAGE_KEY)).toBe('skipped');
  }, 20_000);

  it('is offered again from Settings', async () => {
    await freshTab();
    await renderApp();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    });
    const general = await screen.findByRole('tab', { name: 'General' }, { timeout: 5_000 });
    await act(async () => {
      fireEvent.click(general);
    });
    const again = await screen.findByRole('button', { name: 'Choose your level again\u2026' });
    await act(async () => {
      fireEvent.click(again);
    });

    const dialog = await screen.findByRole('dialog', { name: 'Choose your level' }, { timeout: 5_000 });
    expect(dialog.closest('[data-first-run-chooser]')!.getAttribute('data-first-run-chooser')).toBe('reopened');
    expect(screen.queryByRole('tab', { name: 'General' })).toBeNull();
  }, 20_000);

  it('asks a newcomer, and records that it asked for the next load', async () => {
    await freshTab();
    setViewport(DESKTOP_VIEWPORT);
    render(<Layout />);

    const dialog = await screen.findByRole('dialog', { name: 'Welcome to Web KaTrain' }, { timeout: 10_000 });
    expect(dialog.closest('[data-first-run-chooser]')!.getAttribute('data-first-run-chooser')).toBe('first-run');
    // Unanswered, so the next load asks again rather than taking this for a
    // returning player once settings have been saved.
    await waitFor(() => expect(localStorage.getItem(FIRST_RUN_STORAGE_KEY)).toBe('pending'));
  }, 20_000);

  it('does not ask a player from before the question, and records that too', async () => {
    await freshTab();
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({}));
    setViewport(DESKTOP_VIEWPORT);
    render(<Layout />);

    await waitFor(() => expect(localStorage.getItem(FIRST_RUN_STORAGE_KEY)).toBe('returning'), { timeout: 10_000 });
    expect(chooser()).toBeNull();
  }, 20_000);
});
