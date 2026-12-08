// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CandidatePvTiles } from '../src/components/CandidatePvTiles';
import { useGameStore } from '../src/store/gameStore';
import type { CandidateMove } from '../src/types';
import { DESKTOP, PHONE, PHONE_LANDSCAPE, appStylesheet, lengthPx } from './helpers/appStylesheet';

const sheet = await appStylesheet();

const candidate = (x: number, y: number, order: number): CandidateMove => ({
  x, y, winRate: 0.5, winRateLost: 0, scoreLead: 1 - order, scoreSelfplay: 1 - order, scoreStdev: 8,
  visits: 300, pointsLost: order, relativePointsLost: order, order, prior: 0.2, pv: ['D4', 'Q16', 'C3'],
});

beforeEach(() => {
  useGameStore.getState().resetGame();
  useGameStore.getState().currentNode.analysis = {
    rootWinRate: 0.5, rootScoreLead: 1, rootScoreSelfplay: 1, rootScoreStdev: 8, rootVisits: 500,
    moves: [candidate(3, 3, 0), candidate(15, 15, 1), candidate(3, 15, 2)], territory: [],
  };
});

afterEach(() => {
  cleanup();
  useGameStore.getState().resetGame();
});

describe('CandidatePvTiles mobile affordances', () => {
  it('pins a tile and clears it with an explicitly labelled button', () => {
    const onPin = vi.fn();
    const { rerender } = render(<CandidatePvTiles pinnedKey={null} onPin={onPin} />);
    const strip = screen.getByLabelText('Preview continuations');
    expect(strip.classList.contains('candidate-pv-strip')).toBe(true);
    const tiles = strip.querySelectorAll('.candidate-pv-tile');
    expect(tiles).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Clear continuation preview' })).toBeNull();

    fireEvent.click(tiles[0]!);
    expect(onPin).toHaveBeenLastCalledWith(expect.objectContaining({ x: 3, y: 3 }));

    rerender(<CandidatePvTiles pinnedKey="3,3" onPin={onPin} />);
    const clear = screen.getByRole('button', { name: 'Clear continuation preview' });
    expect(clear.classList.contains('candidate-pv-tile')).toBe(true);
    fireEvent.click(clear);
    expect(onPin).toHaveBeenLastCalledWith(null);
  });

  it('provides touch-sized, snapping tiles with a trailing overflow fade', () => {
    render(<CandidatePvTiles pinnedKey={null} onPin={() => undefined} />);
    const strip = screen.getByLabelText('Preview continuations');
    const tile = strip.querySelector('.candidate-pv-tile')!;
    // The built stylesheet spells transparent as #0000.
    const mask = () => sheet.value(strip, 'mask-image', PHONE)?.replace(/\s+/g, ' ').replace(/#0000(?![0-9a-f])/g, 'transparent');

    expect(lengthPx(sheet, tile, 'min-height', PHONE)).toBe(44);
    expect(sheet.value(tile, 'scroll-snap-align', PHONE)).toBe('start');
    expect(sheet.value(strip, 'scroll-snap-type', PHONE)).toBe('x proximity');

    strip.classList.add('has-overflow-right');
    expect(mask()).toBe('linear-gradient(to right, #000 calc(100% - 24px), transparent)');
    strip.classList.add('has-overflow-left');
    // Opaque from 24px to 24px short of the end (one two-position stop).
    expect(mask()).toBe('linear-gradient(to right, transparent, #000 24px calc(100% - 24px), transparent)');
    expect(sheet.value(strip, 'mask-image', DESKTOP)).toBeUndefined();
  });

  it('really hides the strip on a short landscape phone', () => {
    // The strip carries Tailwind's `flex` utility, and utilities outrank the
    // components layer this rule lives in -- a bare `display: none` left the
    // band on screen, stealing height from a board that is height-bound there.
    const { container } = render(
      <div className="mobile-board-shell">
        <CandidatePvTiles pinnedKey={null} onPin={() => undefined} />
      </div>,
    );
    const strip = container.querySelector('.candidate-pv-strip')!;
    expect(strip.classList.contains('flex')).toBe(true);
    expect(sheet.cascaded(strip, 'display', PHONE_LANDSCAPE)).toEqual({ value: 'none', important: true });
    expect(sheet.value(strip, 'display', PHONE)).toBe('flex');
  });
});
