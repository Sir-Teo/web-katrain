// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DESKTOP_LAYOUT_MIN_HEIGHT, DESKTOP_LAYOUT_MIN_WIDTH } from '../src/utils/layoutBreakpoints';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/viewport';
import { ManualScorePanel } from '../src/components/ManualScorePanel';
import { computeManualScoreEstimate, type ManualScoreEstimate } from '../src/utils/scoring';
import type { BoardState } from '../src/types';

const score: ManualScoreEstimate = {
  rules: 'japanese',
  points: {
    black: { territory: 2, prisoners: 2, deadStones: 0, livingStones: 0, komi: 0, handicapBonus: 0, groupTax: 0 },
    white: { territory: 2, prisoners: 1, deadStones: 1, livingStones: 0, komi: 6.5, handicapBonus: 0, groupTax: 0 },
  },
  territory: [
    [1, 0, -1],
    [1, 0, -1],
    [0, 0, 0],
  ],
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

const baseProps = {
  active: true,
  score,
  blackName: 'Black',
  whiteName: 'White',
  deadStoneCount: 1,
  onToggle: () => undefined,
  onClear: () => undefined,
  onDone: () => undefined,
};

const settledBoard: BoardState = [
  'XXXXOOOOO', 'X.XXO.O.O', 'XXXXOOOOO',
  'XXXXXXXXX', 'XXXXXXXXX', 'XXXXXXXXX',
  'XXXXOOOOO', 'X.XXO.O.O', 'XXXXOOOOO',
].map(row => Array.from(row, cell => cell === 'X' ? 'black' : cell === 'O' ? 'white' : null));
const countArgs = { board: settledBoard, capturedBlack: 3, capturedWhite: 5, komi: 7, deadStones: new Set<string>() };
const renderedRow = (html: string, label: string) => {
  const row = html.split(`<div><span>${label}</span>`)[1]?.split('</div>')[0];
  return row ? [...row.matchAll(/<b[^>]*>(.*?)<\/b>/g)].map(cell => cell[1]!.replace(/<[^>]*>/g, '')) : undefined;
};

describe('manual score contributions shown to the player', () => {
  it.each([
    ['japanese', 7, 14], ['korean', 7, 14],
    ['chinese', 51, 37], ['aga', 51, 37], ['new-zealand', 51, 37],
    ['tromp-taylor', 51, 37], ['stone-scoring', 49, 33],
  ] as const)('shows the counted contributions under %s', (rules, black, white) => {
    const result = computeManualScoreEstimate({ ...countArgs, rules });
    expect(result.blackScore).toBe(black);
    expect(result.whiteScore).toBe(white);
    expect(Object.values(result.points.black).reduce((a, b) => a + b, 0)).toBe(black);
    expect(Object.values(result.points.white).reduce((a, b) => a + b, 0)).toBe(white);
    const html = renderToStaticMarkup(<ManualScorePanel {...baseProps} score={result} />);
    expect(renderedRow(html, 'Territory')).toEqual(['Black 2', 'White 4']);
    expect(renderedRow(html, 'Komi')).toEqual(['-', 'White 7']);
    if (rules === 'japanese' || rules === 'korean') {
      expect(renderedRow(html, 'Prisoners')).toEqual(['Black 5', 'White 3']);
      expect(renderedRow(html, 'Living stones')).toBeUndefined();
      expect(html).toContain('Territory scoring');
    } else {
      expect(renderedRow(html, 'Living stones')).toEqual(['Black 49', 'White 26']);
      expect(renderedRow(html, 'Prisoners')).toBeUndefined();
      expect(renderedRow(html, 'Dead stones')).toBeUndefined();
      expect(html).toContain('Area scoring');
    }
    expect(renderedRow(html, 'Group tax')).toEqual(rules === 'stone-scoring' ? ['Black -2', 'White -4'] : undefined);
  });

  it.each([['chinese', 4], ['aga', 3], ['new-zealand', 0], ['japanese', 0]] as const)(
    'shows White’s handicap compensation under %s', (rules, bonus) => {
      const result = computeManualScoreEstimate({ ...countArgs, rules, handicapStones: 4 });
      const html = renderToStaticMarkup(<ManualScorePanel {...baseProps} score={result} />);
      expect(result.points.white.handicapBonus).toBe(bonus);
      expect(renderedRow(html, 'Handicap bonus')).toEqual(bonus > 0 ? ['-', `White ${bonus}`] : undefined);
    },
  );

  it('removes dead stones from area and group tax without adding them as prisoners', () => {
    const deadStones = new Set<string>();
    settledBoard.forEach((row, y) => row.forEach((stone, x) => { if (stone === 'black') deadStones.add(`${x},${y}`); }));
    const result = computeManualScoreEstimate({ ...countArgs, rules: 'stone-scoring', deadStones });
    // White owns 81, plus 7 komi, minus 2 group tax: with every black stone
    // dead, White's two chains and the board they hold are one group.
    expect(result.result).toBe('W+86.0');
    expect(result.points.black.livingStones).toBe(0);
    expect(result.points.black.groupTax).toBe(0);
    expect(result.points.white.deadStones).toBe(0);
    expect(result.points.white.prisoners).toBe(0);
    const html = renderToStaticMarkup(<ManualScorePanel {...baseProps} score={result} deadStoneCount={49} />);
    expect(renderedRow(html, 'Group tax')).toEqual(['Black 0', 'White -2']);
    expect(renderedRow(html, 'Living stones')).toEqual(['Black 0', 'White 26']);
  });
});

let removeStyles: (() => void) | null = null;
afterEach(() => {
  cleanup();
  removeStyles?.();
  removeStyles = null;
  resetViewport();
});

describe('ManualScorePanel', () => {
  it('keeps compact expanded details scrollable without losing the actions', async () => {
    setViewport(390, 844);
    removeStyles = applyAppStylesheets();
    const { container } = render(<ManualScorePanel {...baseProps} isCompact />);
    const panel = container.querySelector<HTMLElement>('.manual-score-panel')!;
    expect(panel.classList.contains('manual-score-compact')).toBe(true);
    expect(getComputedStyle(panel).overflowY).toBe('auto');
    const actions = getComputedStyle(container.querySelector('.manual-score-actions')!);
    expect([actions.position, actions.bottom]).toEqual(['sticky', '0px']);

    // Opening Details scrolls the bar to them; closing scrolls back.
    const details = container.querySelector<HTMLElement>('.manual-score-details')!;
    Object.defineProperty(details, 'offsetTop', { configurable: true, get: () => 120 });
    // happy-dom lays nothing out, so it would clamp any scroll to 0.
    let scrolledTo = -1;
    Object.defineProperty(panel, 'scrollTop', { configurable: true, get: () => scrolledTo, set: (value: number) => { scrolledTo = value; } });
    const toggle = container.querySelector<HTMLButtonElement>('.manual-score-details-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const nextFrame = () => act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    fireEvent.click(toggle);
    await nextFrame();
    expect(panel.scrollTop).toBe(120);
    fireEvent.click(toggle);
    await nextFrame();
    expect(panel.scrollTop).toBe(0);
  });

  it('renders neutral points in the score breakdown', () => {
    const html = renderToStaticMarkup(<ManualScorePanel {...baseProps} />);

    expect(html).toContain('Manual score');
    expect(html).toContain('Neutral');
    // The B/W column heads are aria-hidden, so each number names its own
    // column; the empty half of a row is decorative, not a spoken "hyphen".
    expect(html).toContain('<span class="sr-only">Black </span>');
    expect(html).toContain('<span class="sr-only">White </span>');
    expect(html).toContain('aria-hidden="true">-</b>');
    expect(html).toContain('W+6.5');
    expect(html).toContain('data-manual-score-result-detail="true"');
    expect(html).toContain('White by 6.5');
    expect(html).toContain('data-manual-score-status="true"');
    expect(html).toContain('data-manual-score-status-item="mode"');
    expect(html).toContain('Manual');
    expect(html).toContain('data-manual-score-status-item="dead"');
    expect(html).toContain('data-manual-score-status-item="neutral"');
    expect(html).toContain('data-manual-score-help="true"');
    expect(html).toContain('Click board stones to toggle dead chains · 1 marked dead stone');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-pressed="true"');
  });

  it('names the gesture the pointer can actually make', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        matchMedia: (query: string) => ({
          matches: query === '(pointer: coarse) and (hover: none)',
        }),
      },
    });

    try {
      const html = renderToStaticMarkup(<ManualScorePanel {...baseProps} />);
      expect(html).toContain('Tap board stones to toggle dead chains');
      expect(html).not.toContain('Click board stones');
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
      else delete (globalThis as { window?: unknown }).window;
    }
  });

  it('disables the clear action when no dead stones are marked', () => {
    const html = renderToStaticMarkup(
      <ManualScorePanel {...baseProps} deadStoneCount={0} />,
    );

    expect(html).toContain('title="No dead stones to clear"');
    expect(html).toMatch(/disabled="" title="No dead stones to clear"/);
  });

  it('marks ownership estimates as approximate', () => {
    const html = renderToStaticMarkup(
      <ManualScorePanel
        {...baseProps}
        scoreMode="estimate"
        onAutoEstimate={() => undefined}
        canAutoEstimate
        estimateSource="ownership"
      />,
    );

    expect(html).toContain('manual-score-estimate-mark');
    expect(html).toContain('≈');
    expect(html).toContain('data-score-estimate-source="ownership"');
    expect(html).toContain('Ownership');
  });

  it('exposes local playout estimates when ownership is unavailable', () => {
    const html = renderToStaticMarkup(
      <ManualScorePanel
        {...baseProps}
        scoreMode="estimate"
        onAutoEstimate={() => undefined}
        canAutoEstimate
        estimateSource="playout"
      />,
    );

    expect(html).toContain('Estimate dead stones with local playouts');
    expect(html).toContain('data-score-estimate-source="playout"');
    expect(html).toContain('Playout');
  });

  it('keeps final scoring unavailable when no manual handler is wired', () => {
    const html = renderToStaticMarkup(
      <ManualScorePanel
        {...baseProps}
        scoreMode="estimate"
        onAutoEstimate={() => undefined}
        canAutoEstimate
        estimateSource="ownership"
      />,
    );

    expect(html).toContain('<button type="button" class="" aria-pressed="false" disabled=""');
  });

  it('explains black leads and even scores in beginner-friendly language', () => {
    const blackLeadHtml = renderToStaticMarkup(
      <ManualScorePanel
        {...baseProps}
        score={{
          ...score,
          scoreLead: 3,
          result: 'B+3.0',
        }}
      />,
    );

    const jigoHtml = renderToStaticMarkup(
      <ManualScorePanel
        {...baseProps}
        score={{
          ...score,
          scoreLead: 0,
          result: 'Jigo',
        }}
      />,
    );

    expect(blackLeadHtml).toContain('Black by 3');
    expect(jigoHtml).toContain('Even game');
  });


  it('sizes its controls for touch whenever the mobile shell is running', () => {
    // The mobile shell also runs on short, wide windows (width >= 1024 but
    // height < 500). A width-only query left these at their 26-31px desktop
    // heights there while the app was in touch mode -- measured 7 targets
    // under 44px at 1280x460, and none at 844x390. Measured against the shell's
    // own thresholds, so a deliberate breakpoint change moves this with it.
    const minHeights = (width: number, height: number) => {
      setViewport(width, height);
      const remove = applyAppStylesheets();
      const { container, unmount } = render(<ManualScorePanel {...baseProps} />);
      const controls = [
        ...container.querySelectorAll('.manual-score-method button'),
        container.querySelector('.manual-score-details-toggle')!,
        ...container.querySelectorAll('.manual-score-actions button'),
      ];
      const heights = new Set(controls.map((control) => getComputedStyle(control).minHeight));
      unmount();
      remove();
      return [...heights];
    };
    const W = DESKTOP_LAYOUT_MIN_WIDTH;
    const H = DESKTOP_LAYOUT_MIN_HEIGHT;
    expect(minHeights(1280, H - 40)).toEqual(['44px']);
    expect(minHeights(W, H - 1)).toEqual(['44px']);
    expect(minHeights(W - 1, 800)).toEqual(['44px']);
    expect(minHeights(844, 390)).toEqual(['44px']);
    expect(minHeights(W, H)).not.toContain('44px');
  });
});
