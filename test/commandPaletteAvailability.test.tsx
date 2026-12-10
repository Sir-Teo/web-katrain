// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();

/** Open the palette, search, and read the options it offers. */
const search = async (query: string): Promise<HTMLButtonElement[]> => {
  if (!screen.queryByRole('combobox', { name: 'Search commands' })) {
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    });
  }
  const box = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 5_000 });
  await act(async () => {
    fireEvent.change(box, { target: { value: query } });
  });
  return screen.queryAllByRole<HTMLButtonElement>('option');
};

const option = async (label: string): Promise<HTMLButtonElement> => {
  const found = (await search(label)).find((element) => element.getAttribute('aria-label')?.startsWith(`${label},`));
  if (!found) throw new Error(`no palette command "${label}"`);
  return found;
};

const closePalette = async () => {
  const box = screen.queryByRole('combobox', { name: 'Search commands' });
  if (!box) return;
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Escape' });
  });
};

const at = async (change: () => void) => {
  await closePalette();
  await act(async () => {
    change();
  });
};

beforeAll(async () => {
  await freshTab();
  s().resetGame();
  await renderApp();
}, 20_000);

afterAll(async () => {
  cleanup();
  s().clearPinnedVariations();
  s().resetGame();
  await freshTab();
});

describe('command palette availability', () => {
  it('uses the same navigation capabilities as the visible board controls', async () => {
    // A new game: nowhere to go, no branches, no analysed mistakes.
    await at(() => s().resetGame());
    const reasons: Record<string, string> = {
      'Previous move': 'No previous move',
      'Next move': 'No next move',
      'Previous branch': 'No alternate branch',
      'Next branch': 'No alternate branch',
      'Previous mistake': 'No earlier analyzed mistake',
      'Next mistake': 'No later analyzed mistake',
    };
    for (const [label, reason] of Object.entries(reasons)) {
      const command = await option(label);
      expect(command.disabled, label).toBe(true);
      expect(command.title, label).toBe(reason);
      expect(command.getAttribute('aria-label')).toContain(`Unavailable: ${reason}`);
    }

    // Two branches, standing in the middle: back, forward and the branch
    // commands open up as the board's own buttons do.
    await at(() => {
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee];B[cc])(;W[ff]))'));
      s().navigateStart();
      s().navigateForward();
      s().navigateForward();
    });
    for (const label of ['Previous move', 'Next move', 'Previous branch', 'Next branch']) {
      const command = await option(label);
      expect(command.disabled, label).toBe(false);
      expect(command.title, label).toBe('');
    }
    await closePalette();
  });

  it('offers a way to drop one pinned line without dropping the rest', async () => {
    // The palette pinned a line, recalled it, and cleared them all -- nothing
    // in between. A fifth pin you regretted cost you the four you wanted. The
    // store had unpinVariation(id) the whole time and no surface called it.
    await at(() => {
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee])(;W[ff]))'));
      const [first, second] = s().rootNode.children[0]!.children;
      s().jumpToNode(first!);
      s().pinCurrentVariation();
      s().jumpToNode(second!);
      s().pinCurrentVariation();
    });
    const pins = s().pinnedVariations;
    expect(pins).toHaveLength(2);

    // Per pin, a recall and an unpin, and one command to clear them all.
    for (const pin of pins) {
      await option(`Recall pinned: ${pin.label}`);
      await option(`Unpin: ${pin.label}`);
    }
    await option('Clear pinned lines');

    const dropped = pins[0]!;
    const unpin = await option(`Unpin: ${dropped.label}`);
    await act(async () => {
      fireEvent.click(unpin);
    });
    expect(s().pinnedVariations.map((pin) => pin.id)).toEqual([pins[1]!.id]);
  });

  it('does not offer a no-op finish scoring command outside scoring mode', async () => {
    await at(() => s().resetGame());
    const finish = await option('Finish scoring');
    expect(finish.disabled).toBe(true);
    expect(finish.title).toBe('Scoring mode is not active');
    await closePalette();
  });
});
