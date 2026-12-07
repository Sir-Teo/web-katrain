// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameReportModal } from '../src/components/GameReportModal';
import { useGameStore } from '../src/store/gameStore';
import { appStylesheet, DESKTOP, lengthPx, PHONE, PHONE_LANDSCAPE } from './helpers/appStylesheet';

const sheet = await appStylesheet();

const renderReport = () =>
  render(<GameReportModal onClose={() => undefined} setReportHoverMove={() => undefined} />);

beforeEach(() => {
  useGameStore.getState().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
});
afterEach(cleanup);

describe('GameReportModal empty state', () => {
  it('replaces empty report controls with one useful explanation', () => {
    renderReport();

    const empty = document.querySelector('[data-game-report-empty]')!;
    expect(empty.textContent).toContain('Play a game on the board or open an SGF with moves.');
    // Tall enough to read as the report's content, not as a stretched panel.
    expect(lengthPx(sheet, empty, 'min-height', PHONE)).toBe(12 * 16);
    expect(lengthPx(sheet, empty, 'min-height', DESKTOP)).toBe(14 * 16);

    // Nothing to print and no coverage to show.
    expect(screen.queryByRole('button', { name: /Print \/ Save PDF/ })).toBeNull();
    expect(document.body.textContent).not.toContain('Print / Save PDF');
    expect(screen.queryByRole('progressbar', { name: 'Report analysis coverage' })).toBeNull();
  });

  it('does not repeat the selected phase and coverage below their controls', () => {
    const { playMove } = useGameStore.getState();
    playMove(3, 3);
    playMove(15, 15);
    playMove(15, 3);
    renderReport();

    expect(document.querySelector('[data-game-report-empty]')).toBeNull();
    screen.getByRole('progressbar', { name: 'Report analysis coverage' });
    expect(document.body.textContent).not.toContain('Filter applies to report metrics.');
    expect(document.body.textContent).not.toContain('Based on moves with analysis data.');
  });

  it('keeps the empty explanation above the footer in short landscape', () => {
    renderReport();
    const modal = document.querySelector('.game-report-modal')!;
    const header = document.querySelector('.game-report-modal-header')!;
    const body = document.querySelector('.game-report-modal-body')!;
    const empty = document.querySelector('.game-report-modal-empty')!;
    const footer = document.querySelector('.game-report-modal-footer')!;
    expect(empty.closest('.game-report-modal-body')).toBe(body);

    // The modal fits the short screen, the bars give back their padding and
    // the body scrolls between them...
    expect(sheet.cascaded(modal, 'max-height', PHONE_LANDSCAPE)).toEqual({ value: 'calc(100dvh - 16px)', important: true });
    for (const bar of [header, footer]) {
      expect(sheet.cascaded(bar, 'padding-top', PHONE_LANDSCAPE)).toEqual({ value: '8px', important: true });
      expect(sheet.cascaded(bar, 'padding-bottom', PHONE_LANDSCAPE)).toEqual({ value: '8px', important: true });
    }
    expect(sheet.value(body, 'overflow-y', PHONE_LANDSCAPE)).toBe('auto');

    // ...and the explanation drops its minimum height, so it no longer pushes
    // the footer below the fold.
    expect(sheet.cascaded(empty, 'min-height', PHONE_LANDSCAPE)).toEqual({ value: '0', important: true });
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(sheet.cascaded(empty, `padding-${side}`, PHONE_LANDSCAPE)).toEqual({ value: '8px', important: true });
    }
  });
});
