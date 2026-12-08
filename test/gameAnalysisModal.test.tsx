// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameAnalysisModal } from '../src/components/GameAnalysisModal';
import { useGameStore } from '../src/store/gameStore';
import { DESKTOP, PHONE, PHONE_LANDSCAPE, appStylesheet, lengthPx } from './helpers/appStylesheet';

const sheet = await appStylesheet();
const original = useGameStore.getState();

afterEach(() => {
  cleanup();
  useGameStore.setState({
    isGameAnalysisRunning: false,
    gameAnalysisType: null,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
    stopGameAnalysis: original.stopGameAnalysis,
  });
});

describe('GameAnalysisModal', () => {
  it('uses explicit labels for re-analysis form controls', () => {
    const html = renderToStaticMarkup(<GameAnalysisModal onClose={() => undefined} />);

    for (const id of [
      'game-analysis-max-visits',
      'game-analysis-limit-moves',
      'game-analysis-start-move',
      'game-analysis-end-move',
      'game-analysis-mistakes-only',
    ]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }

    expect(html).not.toContain('data-game-analysis-progress="true"');
    expect(html).not.toContain('>Stop</button>');
    expect(html).not.toContain('role="status"');
    expect(html).toContain('grid gap-3 grid-cols-1');
    expect(html).toContain('Analysis depth presets');
    expect(html).not.toContain('MCTS depth presets');
    expect(html).toContain('id="game-analysis-depth-presets-label"');
    expect(html).toContain('aria-labelledby="game-analysis-depth-presets-label"');
    expect(html).toContain('game-analysis-modal ui-panel');
  });

  it('fits phones and short landscape screens with touch-sized controls', () => {
    render(<GameAnalysisModal onClose={() => undefined} />);
    const modal = screen.getByRole('dialog');
    const body = modal.querySelector('.game-analysis-body')!;
    const [, lastColumn] = Array.from(body.querySelectorAll(':scope > .game-analysis-column'));

    expect(sheet.cascaded(modal, 'max-height', PHONE)).toEqual({ value: 'calc(100dvh - 24px)', important: true });
    expect(sheet.cascaded(modal, 'max-height', DESKTOP)?.important ?? false).toBe(false);
    for (const control of [screen.getByRole('button', { name: 'Analyze' }), screen.getByLabelText('Max Visits')]) {
      expect(lengthPx(sheet, control, 'min-height', PHONE)).toBe(44);
    }
    expect(sheet.value(screen.getByLabelText(/Mistakes only/i), 'min-height', PHONE)).toBeUndefined();

    // On a phone on its side the dialog widens, gets the height back, and
    // lays its columns out across instead of down.
    // min(720px, calc(100vw - 32px)), as the build writes it.
    expect(sheet.cascaded(modal, 'max-width', PHONE_LANDSCAPE)).toEqual({ value: 'min(720px, 100vw - 32px)', important: true });
    expect(sheet.cascaded(modal, 'max-height', PHONE_LANDSCAPE)).toEqual({ value: 'calc(100dvh - 16px)', important: true });
    expect(sheet.value(body, 'display', PHONE_LANDSCAPE)).toBe('grid');
    expect(sheet.value(body.querySelector('.game-analysis-column')!, 'display', PHONE_LANDSCAPE)).toBe('flex');
    expect(lengthPx(sheet, body.querySelector('.game-analysis-column')!, 'row-gap', PHONE_LANDSCAPE)).toBe(8);
    expect(sheet.value(lastColumn!, 'display', PHONE_LANDSCAPE)).toBe('contents');
    expect(sheet.value(body.querySelector('.game-analysis-range')!, 'grid-column', PHONE_LANDSCAPE)).toBe('2');
    expect(sheet.value(body.querySelector('.game-analysis-mistakes')!, 'grid-column', PHONE_LANDSCAPE)).toBe('3');
    // Portrait keeps one column.
    expect(sheet.value(lastColumn!, 'display', PHONE)).not.toBe('contents');
  });

  it('shows live progress and a stop action while full re-analysis is running', () => {
    const stopGameAnalysis = vi.fn();
    useGameStore.setState({
      isGameAnalysisRunning: true,
      gameAnalysisType: 'full',
      gameAnalysisDone: 4,
      gameAnalysisTotal: 10,
      stopGameAnalysis,
    });
    render(<GameAnalysisModal onClose={() => undefined} />);

    const status = screen.getByRole('status', { name: 'Progress' });
    expect(status.textContent).toBe('4/10');
    expect(status.closest('[data-game-analysis-progress="true"]')).not.toBeNull();
    expect(status.closest('.game-analysis-primary')!.classList.contains('grid-cols-2')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stopGameAnalysis).toHaveBeenCalledTimes(1);
  });

  it('shows no progress for a fast review, which is not this dialog\'s run', () => {
    useGameStore.setState({ isGameAnalysisRunning: true, gameAnalysisType: 'fast', gameAnalysisDone: 4, gameAnalysisTotal: 10 });
    render(<GameAnalysisModal onClose={() => undefined} />);

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });
});
