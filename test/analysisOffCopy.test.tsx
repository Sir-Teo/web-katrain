// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { DESKTOP, appStylesheet } from './helpers/appStylesheet';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();
const s = () => useGameStore.getState();

/** The desktop sidebar's card for live analysis being off, in a game with moves and no analysis. */
const card = () => screen.getByText('Live analysis is off').closest<HTMLElement>('.coach-card')!;

beforeAll(async () => {
  await freshTab();
  s().resetGame();
  s().playMove(3, 3);
  s().playMove(15, 15);
  if (s().isAnalysisMode) s().toggleAnalysisMode();
  await renderApp();
}, 20_000);

afterAll(async () => {
  s().stopGameAnalysis();
  cleanup();
  s().resetGame();
  await freshTab();
});

describe('analysis-off coach card', () => {
  it('does not claim the win-rate graph is paused', () => {
    // "Analyze game" in the graph's own empty state runs a review with live
    // analysis off and fills the chart, so the card sat directly above a
    // populated graph while saying that graph was paused.
    expect(card().textContent).not.toMatch(/graph (is|are) paused/);
  });

  it('names what actually stops: per-move evaluation and board hints', () => {
    const text = card().textContent ?? '';

    expect(text).toContain('Moves are not evaluated as you play them');
    // It used to add that a game review still charts the whole game, to correct
    // an earlier claim that the graph was paused. With no claim left about the
    // graph, that sentence only restated the CTA sitting directly above it.
    expect(text).not.toContain('A game review still charts the whole game');
  });

  it('puts the switch on the line that names the state', () => {
    // Title, then a paragraph, then a button on its own row cost 136px of a
    // 750px sidebar to say one thing; the head row brings it to 90px.
    const button = screen.getByRole('button', { name: 'Turn on live analysis' });
    const head = button.parentElement!;
    expect(head.textContent).toContain('Live analysis is off');
    expect(card().contains(head)).toBe(true);
    expect(sheet.value(head, 'display', DESKTOP)).toBe('flex');
    expect(sheet.value(head, 'justify-content', DESKTOP)).toBe('space-between');
  });

  it('keeps the graph empty state offering a review as its way out', async () => {
    const cta = screen.getByRole('button', { name: 'Analyze game' });
    expect(cta.dataset.analysisGraphEmptyCta).toBe('true');

    await act(async () => {
      fireEvent.click(cta);
    });
    expect(s().isGameAnalysisRunning).toBe(true);
    expect(s().gameAnalysisType).toBe('fast');
  });
});
