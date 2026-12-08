// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { GuessMoveModal } from '../src/components/GuessMoveModal';
import { ScoreQuizModal } from '../src/components/ScoreQuizModal';
import { TournamentModal } from '../src/components/TournamentModal';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { LessonsModal } from '../src/components/LessonsModal';
import { StaticBoard } from '../src/components/StaticBoard';
import { boardFromRows } from '../src/data/lessons';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { computed, declaredStyle, installAppStylesheets } from './helpers/installedStylesheets';

const noop = () => {};

/** A short phone in portrait: the study dialogs' compact layout. */
const SHORT_PHONE = { width: 375, height: 667 };
const DESKTOP = { width: 1280, height: 800 };

let removeSheets: () => void = () => undefined;
const at = (viewport: { width: number; height: number }) => {
  removeSheets();
  removeSheets = installAppStylesheets({ viewport, touch: viewport.width < 1024 });
};
const one = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const shown = (selector: string) => computed(one(selector), 'display') !== 'none';

afterEach(() => {
  cleanup();
  removeSheets();
  removeSheets = () => undefined;
  act(() => useGameStore.getState().resetGame());
});
// Back to a desktop window with a mouse.
afterAll(() => installAppStylesheets()());

describe('study tool components render without crashing', () => {
  it('StaticBoard renders an SVG goban', () => {
    const html = renderToString(<StaticBoard board={boardFromRows(['x.o', '...', 'o.x'])} />);
    expect(html).toContain('<svg');
    expect(html).toContain('sb-black');
  });

  it('ScoreQuizModal renders the prompt and board', () => {
    const html = renderToString(<ScoreQuizModal onClose={noop} />);

    expect(html).toContain('Score Estimation Quiz');
    expect(html).toContain('Who is ahead');
    expect(html).toContain('aria-label="Predicted leader"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Black</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>White</);
    expect(html).toContain('This is the starting position.');
    expect(html).toContain('class="min-h-11 w-24');
    expect(html).toContain('<svg');
  });

  it('ScoreQuizModal compacts itself on a short phone', () => {
    // A game with moves, so there is a position to read and instructions.
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dp];B[pp];W[dd])')));
    at(SHORT_PHONE);
    render(<ScoreQuizModal onClose={noop} />);
    expect(computed(one('.score-quiz-board'), 'max-width')).toBe('176px');
    expect(computed(one('.score-quiz-footer'), 'flex-wrap')).toBe('nowrap');
    // Short labels, and the instructions the heading already gives go.
    expect(shown('.score-quiz-label-full')).toBe(false);
    expect(shown('.score-quiz-label-compact')).toBe(true);
    expect(shown('.score-quiz-instructions')).toBe(false);
    expect(shown('.score-quiz-leader-label')).toBe(false);
    cleanup();

    at(DESKTOP);
    render(<ScoreQuizModal onClose={noop} />);
    expect(computed(one('.score-quiz-board'), 'max-width')).not.toBe('176px');
    expect(shown('.score-quiz-label-full')).toBe(true);
    expect(shown('.score-quiz-label-compact')).toBe(false);
    expect(shown('.score-quiz-instructions')).toBe(true);
  });

  it('GuessMoveModal offers somewhere to go when the game has no moves', () => {
    const onBrowseProGames = vi.fn();
    const onOpenSgf = vi.fn();
    render(<GuessMoveModal onClose={noop} onBrowseProGames={onBrowseProGames} onOpenSgf={onOpenSgf} />);
    expect(screen.getByRole('heading', { name: 'No moves to guess' })).toBeTruthy();
    act(() => screen.getByRole('button', { name: /Browse pro games/ }).click());
    expect(onBrowseProGames).toHaveBeenCalledTimes(1);
    act(() => screen.getByRole('button', { name: /Open SGF/ }).click());
    expect(onOpenSgf).toHaveBeenCalledTimes(1);
  });

  it('keeps compact study inputs and filters touch-sized', () => {
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dp];B[pp];W[dd])')));
    at(SHORT_PHONE);
    render(<GuessMoveModal onClose={noop} onBrowseProGames={noop} onOpenSgf={noop} />);
    const filters = within(screen.getByRole('group', { name: 'Which moves to guess' })).getAllByRole('button');
    expect(filters.length).toBeGreaterThan(1);
    for (const filter of filters) expect(filter.className.split(/\s+/)).toContain('min-h-11');

    const body = one('.guess-move-body');
    expect(body.dataset.guessMovePhase).toBe('guess');
    expect(computed(one('.guess-move-footer'), 'flex-wrap')).toBe('nowrap');
    expect(shown('.guess-move-label-full')).toBe(false);
    expect(shown('.guess-move-label-compact')).toBe(true);
    expect(computed(one('.guess-move-board'), 'max-width')).not.toBe('176px');

    // Revealed, the board shrinks so the verdict and Next stay on screen.
    act(() => screen.getByRole('button', { name: 'Show answer' }).click());
    expect(body.dataset.guessMovePhase).toBe('revealed');
    expect(computed(one('.guess-move-board'), 'max-width')).toBe('176px');
  });

  it('TournamentModal renders the ladder setup', () => {
    const html = renderToString(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);
    expect(html).toContain('Rank ladder');
    expect(html).toContain('Gauntlet');
    expect(html).toContain('Start ladder');
    expect(html).toMatch(/aria-pressed="true"[^>]*>9<!-- -->×/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>black</);
    expect(html).toMatch(/aria-pressed="true" class="min-h-11 rounded-t-lg[^>]*>Rank ladder</);
    expect(html).toContain('class="min-h-11 w-full rounded-lg');
    expect(html).toContain('tournament-board-sizes grid grid-cols-3');
    expect(html).toContain('tournament-color-options grid grid-cols-2');
  });

  it('TournamentModal lays its setup out in a row on a landscape phone or tablet', () => {
    at({ width: 800, height: 500 });
    render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);
    expect(computed(one('.tournament-setup'), 'grid-template-columns')).toBe('minmax(0, 1.35fr) minmax(0, 0.9fr) minmax(0, 1fr)');
    // happy-dom does not parse padding-inline, so it is read as declared.
    for (const selector of ['.tournament-board-sizes button', '.tournament-color-options button']) {
      expect(declaredStyle(one(selector), 'padding-inline')).toBe('8px');
    }
    cleanup();

    at({ width: 390, height: 844 });
    render(<TournamentModal onClose={noop} onPlayGame={noop} onPlayGauntletGame={noop} />);
    expect(computed(one('.tournament-setup'), 'grid-template-columns')).toBe('');
    expect(declaredStyle(one('.tournament-board-sizes button'), 'padding-inline')).toBe('');
  });

  it('ProGamesModal parses and lists the bundled pro games', () => {
    const html = renderToString(<ProGamesModal onClose={noop} onLoadGame={noop} />);
    // Player names parsed from the bundled SGF headers.
    expect(html).toContain('Lee Sedol');
    expect(html).toContain('Search by player');
    expect(html).toContain('aria-label="Search pro games"');
    expect(html).toContain('class="min-h-11 w-full rounded-lg');
    // desktop-shell:, not lg: — the mobile shell also runs on wide-but-short
    // windows, where a width-only variant dropped these below 44px.
    expect(html).toContain('desktop-shell:min-h-0');
    expect(html).toContain('min-h-11 min-w-11 shrink-0');
    expect(html).toContain('desktop-shell:min-h-0 desktop-shell:min-w-0');
    expect(html).toContain('pro-games-featured flex flex-nowrap');
    expect(html).toContain('min-h-11 shrink-0 rounded-full');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('aria-pressed="true"');
    // Final-position preview board replayed from real SGF moves.
    expect(html).toContain('<svg');
  });

  it('LessonsModal lists the lessons', () => {
    const html = renderToString(<LessonsModal onClose={noop} />);

    expect(html).toContain('Capturing a stone');
    expect(html).toContain('Two eyes mean life');
  });

  it('LessonsModal keeps a lesson step on one short phone screen', () => {
    at(SHORT_PHONE);
    render(<LessonsModal onClose={noop} />);
    fireEvent.click(screen.getByText('Capturing a stone'));
    expect(computed(one('.lessons-board'), 'max-width')).toBe('208px');
    expect(computed(one('.lessons-copy'), 'line-height')).toBe('20px');
  });
});
