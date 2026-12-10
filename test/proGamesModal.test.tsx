// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { PRO_GAMES } from '../src/utils/proGames';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';

afterEach(cleanup);

const renderModal = () => render(<ProGamesModal onClose={() => undefined} onLoadGame={() => undefined} />);

/** The "Featured" strip's chips, in order. */
const featuredChips = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].filter((button) =>
    button.parentElement?.textContent?.includes('Featured'),
  );

describe('ProGamesModal responsive detail', () => {
  it('keeps the study action ahead of optional editorial context', () => {
    const { container, getAllByText } = renderModal();
    // Pick a game that has a write-up.
    const withEditorial = PRO_GAMES.find((game) => game.editorial)!;
    expect(withEditorial).toBeDefined();
    const line = (name: string, rank?: string) => (rank ? `${name} (${rank})` : name);
    const title = `${line(withEditorial.black, withEditorial.blackRank)} vs ${line(withEditorial.white, withEditorial.whiteRank)}`;
    fireEvent.click(within(container.querySelector('ul')!).getByText(title).closest('button')!);

    const load = getAllByText(/Load & study this game/)[0]!.closest('button')!;
    const editorial = container.querySelector('[data-pro-game-editorial]')!;
    expect(editorial.textContent).toBe(withEditorial.editorial);
    expect(load.compareDocumentPosition(editorial) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names featured games by the half of the name that identifies a player', () => {
    // Every bundled game is an East Asian name written family-name-first.
    // Taking the last word made "Cho Chikun vs O Rissei" read "Chikun v
    // Rissei", and "Lee Sedol vs Gu Li" read "Sedol v Li" — two given names,
    // one of which looks like a surname that is not his.
    const { container } = renderModal();
    const chips = featuredChips(container);
    expect(chips.length).toBeGreaterThan(0);
    chips.forEach((chip, index) => {
      const game = PRO_GAMES[index]!;
      expect(chip.textContent).toBe(`${game.black.split(' ')[0]} v ${game.white.split(' ')[0]}`);
      // The full names and ranks stay on the chip's title either way.
      expect(chip.title).toContain(game.black);
      expect(chip.title).toContain(game.white);
      if (game.blackRank) expect(chip.title).toContain(`${game.black} (${game.blackRank})`);
    });
  });

  it('uses the final board as a compact thumbnail on narrow screens', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    try {
      const { container } = renderModal();
      fireEvent.click(featuredChips(container)[0]!);
      expect(computed(container.querySelector('.pro-games-preview')!, 'max-width')).toBe('176px'); // 11rem
      expect(computed(container.querySelector('.pro-games-load')!, 'margin-top')).toBe('12px');
    } finally {
      removeStyles();
    }
  });
});
