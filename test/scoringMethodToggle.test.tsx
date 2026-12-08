// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualScorePanel } from '../src/components/ManualScorePanel';
import type { ManualScoreEstimate } from '../src/utils/scoring';

const score: ManualScoreEstimate = {
  rules: 'japanese',
  points: {
    black: { territory: 2, prisoners: 2, deadStones: 0, livingStones: 0, komi: 0, handicapBonus: 0, groupTax: 0 },
    white: { territory: 2, prisoners: 1, deadStones: 1, livingStones: 0, komi: 6.5, handicapBonus: 0, groupTax: 0 },
  },
  territory: [[1, 0, -1], [1, 0, -1], [0, 0, 0]],
  blackTerritory: 2,
  whiteTerritory: 2,
  neutralPoints: 5,
  blackDeadStones: 1,
  whiteDeadStones: 0,
  blackScore: 4,
  whiteScore: 10.5,
  scoreLead: -6.5,
  result: 'W+6.5',
};

const renderToggle = (props: Partial<Parameters<typeof ManualScorePanel>[0]> = {}) => {
  render(
    <ManualScorePanel
      active
      score={score}
      blackName="Black"
      whiteName="White"
      deadStoneCount={1}
      onToggle={() => undefined}
      onClear={() => undefined}
      onDone={() => undefined}
      {...props}
    />
  );
  const group = within(screen.getByRole('group', { name: 'Scoring method' }));
  return {
    estimate: group.getByRole('button', { name: 'Estimate' }) as HTMLButtonElement,
    manual: group.getByRole('button', { name: 'Final' }) as HTMLButtonElement,
  };
};

describe('scoring method toggle', () => {
  afterEach(cleanup);

  it('does not disable the mode that is currently selected', () => {
    // aria-pressed says "this is the chosen option"; disabled says "this control
    // is unavailable". Setting both made the selected half of the pair
    // unfocusable and announced as dimmed, so the only mode a keyboard or
    // screen-reader user could perceive was the one they had not picked.
    const onUseManualScore = vi.fn();
    const { manual } = renderToggle({ scoreMode: 'manual', onUseManualScore, onAutoEstimate: () => undefined, canAutoEstimate: true });
    expect(manual.disabled).toBe(false);
    manual.focus();
    expect(document.activeElement).toBe(manual);
    fireEvent.click(manual);
    expect(onUseManualScore).toHaveBeenCalledTimes(1);
  });

  it('disables Final only when there is nothing to apply it with', () => {
    expect(renderToggle({ scoreMode: 'estimate' }).manual.disabled).toBe(true);
  });

  it('still gates Estimate on whether an estimate is possible', () => {
    // That one is a real capability check, not a restatement of selection.
    expect(renderToggle({ onAutoEstimate: () => undefined, canAutoEstimate: false }).estimate.disabled).toBe(true);
    cleanup();
    expect(renderToggle({ canAutoEstimate: true }).estimate.disabled).toBe(true);
    cleanup();
    const onAutoEstimate = vi.fn();
    const { estimate } = renderToggle({ scoreMode: 'estimate', onAutoEstimate, canAutoEstimate: true });
    expect(estimate.disabled).toBe(false);
    fireEvent.click(estimate);
    expect(onAutoEstimate).toHaveBeenCalledTimes(1);
  });

  it('keeps selection on aria-pressed for both halves', () => {
    const both = { onAutoEstimate: () => undefined, onUseManualScore: () => undefined, canAutoEstimate: true };
    let pair = renderToggle({ ...both, scoreMode: 'estimate' });
    expect([pair.estimate.getAttribute('aria-pressed'), pair.manual.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    cleanup();
    pair = renderToggle({ ...both, scoreMode: 'manual' });
    expect([pair.estimate.getAttribute('aria-pressed'), pair.manual.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
  });
});
