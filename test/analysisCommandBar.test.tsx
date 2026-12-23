// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { defaultUiState } from '../src/components/layout/types';
import { useGameStore } from '../src/store/gameStore';
import { summarizeAnalysisCoverage } from '../src/utils/analysisCoverage';
import { getFastReviewButtonState } from '../src/utils/fastReviewButtonState';
import type { AnalysisResult, CandidateMove } from '../src/types';
import { DESKTOP, PHONE, PHONE_LANDSCAPE, appStylesheet, lengthPx } from './helpers/appStylesheet';

const sheet = await appStylesheet();

afterEach(() => {
  cleanup();
});

const noop = () => undefined;
const baseProps = {
  mode: 'analyze' as const,
  isAnalysisMode: true,
  statusText: 'Analysis mode on (Shift+A toggles)',
  engineDot: 'bg-green-400',
  engineStatus: 'ready' as const,
  engineError: null,
  engineBackend: 'webgpu',
  engineModelLabel: 'kata1-b18',
  requestedBackend: 'webgpu',
  modelUrl: '/models/kata1-b18.bin.gz',
  winRate: null,
  scoreLead: null,
  pointsLost: null,
  analysisControls: defaultUiState().analysisControls.analyze,
  updateControls: noop,
  toggleAnalysisMode: noop,
  isGameAnalysisRunning: false,
  gameAnalysisType: null,
  gameAnalysisDone: 0,
  gameAnalysisTotal: 0,
  startFastGameAnalysis: noop,
  stopGameAnalysis: noop,
  onOpenGameReport: noop,
};

const analysis = (): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead: 0,
  rootScoreSelfplay: 0,
  rootScoreStdev: 1,
  rootVisits: 16,
  moves: [],
  territory: Array.from({ length: 19 }, () => Array.from({ length: 19 }, () => 0)),
  ownershipMode: 'none',
});

const candidate = (): CandidateMove => ({
  x: 3,
  y: 3,
  winRate: 0.55,
  winRateLost: 0,
  scoreLead: 1.2,
  scoreSelfplay: 1.2,
  scoreStdev: 8,
  visits: 400,
  pointsLost: 0,
  relativePointsLost: 0,
  order: 0,
  prior: 0,
  pv: [],
});

/** The bar where the app puts it on a phone: in the board column's slot. */
const renderInSlot = (bar: ReactElement) =>
  render(<div className="analysis-command-bar-slot">{bar}</div>);

describe('AnalysisCommandBar', () => {
  it('surfaces a compact engine status pill with backend and model context', () => {
    const html = renderToStaticMarkup(<AnalysisCommandBar {...baseProps} />);

    expect(html).toContain('data-analysis-engine-status="ready"');
    expect(html).toContain('Engine status: Ready · WebGPU');
    expect(html).toContain('analysis-command-bar__status--ready');
    expect(html).toContain('analysis-command-bar__status--header-duplicate');
    expect(html).toContain('analysis-command-bar__status-state');
    expect(html).toContain('analysis-command-bar__status-detail');
    expect(html).toContain('Ready · WebGPU');
    expect(html).toContain('Source: Bundled');
    expect(html).toContain('data-analysis-live-depth="true"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    // Closed, so the depth popover is not in the DOM: the trigger must not
    // point aria-controls at a missing id. The association appears with the
    // popover itself (see modalAccessibility).
    expect(html).not.toMatch(/aria-controls=/);
    expect(html).toContain('aria-label="Turn live analysis off"');
    expect(html).toContain('aria-label="Run a fast review of the game"');
    // Toggles: visible chip text is the accessible name, aria-pressed the state.
    expect(html).toContain('title="Show or hide top move hints"');
    expect(html).toContain('title="Show move heatmap"');
    expect(html).toContain('title="Hide territory ownership"');
    expect(html).not.toContain('aria-label="Hide top move hints"');
    // Coach mode (the default) keeps the metric cyclers and the visit count
    // off the bar; they are engine vocabulary.
    expect(html).not.toContain('aria-label="Hint: Delta');
    expect(html).not.toContain('aria-label="Map: Prob.');
    expect(html).toContain('Depth: Thorough');
    // Value chips in Pro: the name opens with the text printed on the chip.
    // Server rendering reads the store's initial snapshot, so Pro is passed
    // as the override prop the component keeps for exactly this.
    const pro = renderToStaticMarkup(<AnalysisCommandBar {...baseProps} analysisExperienceOverride="pro" />);
    expect(pro).toContain('aria-label="Hint: Delta \u2014 cycle top move hint label"');
    expect(pro).toContain('aria-label="Map: Prob. \u2014 cycle move heatmap metric"');
    expect(pro).toContain('aria-label="Depth: 5k \u2014 5000 visits"');
    expect(pro).toContain('Depth: 5k');
    expect(html).toContain('aria-label="Open the full game report"');
    expect(html).toContain('data-analysis-metrics-overflow="none"');
    expect(html).toContain('data-analysis-actions-overflow="none"');
  });

  it('pages the analysis controls from the next clipped label and back to the start', () => {
    const { container, getByRole } = render(<AnalysisCommandBar {...baseProps} />);
    const actions = container.querySelector<HTMLElement>('.analysis-command-bar__actions')!;
    Object.defineProperties(actions, {
      scrollWidth: { configurable: true, value: 750 },
      clientWidth: { configurable: true, value: 300 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
    });
    actions.getBoundingClientRect = () => new DOMRect(10, 0, 300, 44);
    actions.children[0]!.getBoundingClientRect = () => new DOMRect(10, 0, 245, 44);
    actions.children[1]!.getBoundingClientRect = () => new DOMRect(261, 0, 80, 44);
    fireEvent.scroll(actions);
    fireEvent.click(getByRole('button', { name: 'Show more analysis controls' }));
    expect(actions.scrollLeft).toBeGreaterThan(200);
    expect(actions.scrollLeft).toBeLessThanOrEqual(251);
    actions.scrollLeft = 450;
    fireEvent.scroll(actions);
    fireEvent.click(getByRole('button', { name: 'Back to the first analysis controls' }));
    expect(actions.scrollLeft).toBe(0);
  });

  it('marks the action and metric rows by which way they still scroll', () => {
    const { container } = render(<AnalysisCommandBar {...baseProps} />);
    const actions = container.querySelector<HTMLElement>('.analysis-command-bar__actions')!;
    const metrics = container.querySelector<HTMLElement>('.analysis-command-bar__metrics')!;
    const scrollTo = (element: HTMLElement, left: number) => {
      Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 600 });
      Object.defineProperty(element, 'clientWidth', { configurable: true, value: 300 });
      Object.defineProperty(element, 'scrollLeft', { configurable: true, value: left });
      fireEvent.scroll(element);
    };
    const edges = (element: HTMLElement) =>
      ['is-scrollable', 'has-overflow-left', 'has-overflow-right'].filter((name) => element.classList.contains(name));

    // Nothing to scroll yet: no fades.
    expect(edges(actions)).toEqual([]);
    expect(actions.dataset.analysisActionsOverflow).toBe('none');

    scrollTo(actions, 0);
    expect(edges(actions)).toEqual(['is-scrollable', 'has-overflow-right']);
    expect(actions.dataset.analysisActionsOverflow).toBe('right');
    scrollTo(actions, 150);
    expect(edges(actions)).toEqual(['is-scrollable', 'has-overflow-left', 'has-overflow-right']);
    expect(actions.dataset.analysisActionsOverflow).toBe('both');
    scrollTo(actions, 300);
    expect(edges(actions)).toEqual(['is-scrollable', 'has-overflow-left']);
    expect(actions.dataset.analysisActionsOverflow).toBe('left');

    // The metric strip tracks its own edges.
    expect(metrics.dataset.analysisMetricsOverflow).toBe('none');
    scrollTo(metrics, 0);
    expect(edges(metrics)).toEqual(['is-scrollable', 'has-overflow-right']);
    expect(metrics.dataset.analysisMetricsOverflow).toBe('right');
  });

  it('fades whichever edge of a phone row still has more, and scrolls it without dragging the page', () => {
    const { container } = render(<AnalysisCommandBar {...baseProps} />);
    const actions = container.querySelector<HTMLElement>('.analysis-command-bar__actions')!;
    const metrics = container.querySelector<HTMLElement>('.analysis-command-bar__metrics')!;
    // The built stylesheet spells transparent as #0000.
    const mask = () => sheet.value(actions, 'mask-image', PHONE)?.replace(/\s+/g, ' ').replace(/#0000(?![0-9a-f])/g, 'transparent');

    expect(sheet.value(actions, 'overscroll-behavior-x', PHONE)).toBe('contain');
    expect(sheet.value(metrics, 'scroll-snap-type', PHONE)).toBe('x proximity');

    actions.classList.add('is-scrollable', 'has-overflow-right');
    expect(mask()).toBe('linear-gradient(to right, #000 calc(100% - 1.25rem), transparent)');
    expect(lengthPx(sheet, actions, 'padding-right', PHONE)).toBe(20);
    actions.classList.add('has-overflow-left');
    // Opaque from 1.25rem to 1.25rem short of the end (one two-position stop).
    expect(mask()).toBe('linear-gradient(to right, transparent, #000 1.25rem calc(100% - 1.25rem), transparent)');
    actions.classList.remove('has-overflow-right');
    expect(mask()).toBe('linear-gradient(to right, transparent, #000 1.25rem)');
    // The desktop bar does not scroll, so it never fades.
    expect(sheet.value(actions, 'mask-image', DESKTOP)).toBeUndefined();
  });

  it('shows the best move once a search settles on the node, which mutates in place', () => {
    useGameStore.getState().resetGame();
    const { container } = render(<AnalysisCommandBar {...baseProps} />);
    expect(container.querySelector('[data-analysis-best-move]')).toBeNull();

    // A settled search writes onto the node and bumps treeVersion; the node
    // object and the live result stay the same.
    act(() => {
      useGameStore.getState().currentNode.analysis = { ...analysis(), moves: [candidate()] };
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    const best = container.querySelector('[data-analysis-best-move]');
    expect(best?.textContent).toContain('D16');
    expect(best?.textContent).toContain('Best move');
  });

  it('uses shorter primary metric labels on phones without changing desktop copy', () => {
    const html = renderToStaticMarkup(<AnalysisCommandBar {...baseProps} />);

    expect(html).toContain('analysis-command-bar__label-full">Black win');
    expect(html).toContain('analysis-command-bar__label-compact">B win');
    expect(html).toContain('analysis-command-bar__label-full">Score lead');
    expect(html).toContain('analysis-command-bar__label-compact">Score');
    expect(html).toContain('analysis-command-bar__label-full">Move quality');
    expect(html).toContain('analysis-command-bar__label-compact">Quality');
    expect(html).toContain('analysis-command-bar__label-full">Fast review');
    expect(html).toContain('analysis-command-bar__label-compact">Review');

    const { container } = renderInSlot(<AnalysisCommandBar {...baseProps} engineStatus="loading" />);
    const full = container.querySelector('.analysis-command-bar__label-full')!;
    const compact = container.querySelector('.analysis-command-bar__label-compact')!;
    expect(sheet.value(full, 'display', PHONE)).toBe('none');
    expect(sheet.value(compact, 'display', PHONE)).toBe('inline');
    expect(sheet.value(full, 'display', DESKTOP)).not.toBe('none');
    expect(sheet.value(compact, 'display', DESKTOP)).toBe('none');

    // Narrow floor, content-sized lane: a fixed basis ellipsised readouts like
    // "50.9%" and "B+10.5" inside the (scrollable) metric strip.
    const [win, score, quality] = Array.from(container.querySelectorAll('.analysis-command-bar__metric'));
    for (const metric of [win!, score!]) {
      // `flex: 0 0 auto`, which the built stylesheet writes as `none`.
      expect(sheet.value(metric, 'flex', PHONE)).toBe('none');
      expect(lengthPx(sheet, metric, 'min-width', PHONE)).toBe(56);
    }
    expect(lengthPx(sheet, quality!, 'min-width', PHONE)).toBe(72);
  });

  it('sizes the phone status column to fit "Loading" and narrows it for the Copy button', () => {
    const loading = renderInSlot(<AnalysisCommandBar {...baseProps} engineStatus="loading" />);
    const bar = loading.container.querySelector('.analysis-command-bar')!;
    // A floor rather than a fixed width: 4.75rem left 52px for "Loading",
    // which needs 53.8px on every common phone.
    expect(sheet.value(bar, 'grid-template-columns', PHONE)).toBe('minmax(4.75rem, auto) minmax(6rem, 1fr) minmax(6.5rem, 36vw)');
    expect(sheet.value(bar, 'grid-template-columns', { ...PHONE, width: 360 })).toBe('minmax(4rem, auto) minmax(6rem, 1fr) minmax(6.5rem, 36vw)');
    expect(sheet.value(loading.container.querySelector('.analysis-command-bar__status-detail')!, 'display', PHONE)).toBe('none');
    cleanup();

    const error = renderInSlot(<AnalysisCommandBar {...baseProps} engineStatus="error" engineError="WebGPU unavailable" engineBackend="wasm" />);
    expect(error.container.querySelector('.analysis-command-bar__status-copy')).not.toBeNull();
    expect(sheet.value(error.container.querySelector('.analysis-command-bar')!, 'grid-template-columns', PHONE))
      .toBe('6.25rem minmax(5rem, 1fr) minmax(6.5rem, 32vw)');
  });

  it('reclaims the duplicate ready-status column on phones while preserving errors', () => {
    const ready = renderInSlot(<AnalysisCommandBar {...baseProps} />);
    const bar = ready.container.querySelector('.analysis-command-bar')!;
    const status = ready.container.querySelector('.analysis-command-bar__status')!;
    expect(status.classList.contains('analysis-command-bar__status--header-duplicate')).toBe(true);
    expect(sheet.value(status, 'display', PHONE)).toBe('none');
    expect(sheet.value(bar, 'grid-template-columns', PHONE)).toBe('minmax(0, 1fr) minmax(9.5rem, 46vw)');
    // The desktop bar keeps its status.
    expect(sheet.value(status, 'display', DESKTOP)).not.toBe('none');
    cleanup();

    const error = renderInSlot(<AnalysisCommandBar {...baseProps} engineStatus="error" engineError="WebGPU unavailable" engineBackend="wasm" />);
    expect(sheet.value(error.container.querySelector('.analysis-command-bar__status')!, 'display', PHONE)).not.toBe('none');
  });

  it('keeps the phone metric strip on one scrollable row', () => {
    // A wrapping grid defeated the strip's own overflow affordances: three
    // stats fell into a ragged 2 + 1 block that also stranded the bar's second
    // column empty, costing ~37px of board column for nothing. Four stats
    // (with a best move) stay on the row too.
    useGameStore.getState().resetGame();
    useGameStore.getState().currentNode.analysis = { ...analysis(), moves: [candidate()] };
    const { container } = renderInSlot(<AnalysisCommandBar {...baseProps} />);
    const metrics = container.querySelector('.analysis-command-bar__metrics')!;
    const stats = Array.from(metrics.querySelectorAll('.analysis-command-bar__metric'));
    expect(stats).toHaveLength(4);

    expect(sheet.value(metrics, 'display', PHONE)).toBe('flex');
    expect(sheet.value(metrics, 'flex-wrap', PHONE)).toBe('nowrap');
    expect(sheet.value(metrics, 'overflow-x', PHONE)).toBe('auto');
    expect(sheet.value(metrics, 'grid-column', PHONE)).toBe('1 / -1');
    expect(sheet.value(metrics, 'scroll-padding-inline', PHONE)).toBe('0 1rem');
    // A single row needs no rule before the leading stat.
    expect(sheet.value(stats[0]!, 'border-left-style', PHONE) ?? 'none').toBe('none');
    useGameStore.getState().currentNode.analysis = null;
  });

  it('docks the analysis readout in the empty margin on landscape phones', () => {
    // Landscape used to hide the bar outright so a height-bound board would
    // not lose a 52px band, which left analysis mode with no readout at all
    // while ~280px of margin sat unused either side of the board.
    const { container } = render(
      <div className="flex-1 flex flex-col justify-center mobile-board-shell">
        <div className="mobile-board-canvas flex-1 flex justify-center min-h-0 min-w-0 relative" />
        <div className="analysis-command-bar-slot analysis-command-bar-slot--reserve">
          <AnalysisCommandBar {...baseProps} />
        </div>
      </div>,
    );
    const shell = container.querySelector('.mobile-board-shell')!;
    const canvas = container.querySelector('.mobile-board-canvas')!;
    const slot = container.querySelector('.analysis-command-bar-slot')!;
    const bar = container.querySelector('.analysis-command-bar')!;

    expect(sheet.value(slot, 'display', PHONE_LANDSCAPE)).not.toBe('none');
    // Tailwind's `flex` on the shell would otherwise win.
    expect(sheet.cascaded(shell, 'display', PHONE_LANDSCAPE)).toEqual({ value: 'grid', important: true });
    expect(sheet.value(shell, 'grid-template-columns', PHONE_LANDSCAPE)).toBe('minmax(0, 1fr) auto');
    // The canvas sizes the board off its own height, so it has to keep
    // filling the row rather than centring in it.
    // grid-column: 1 and grid-row: 1, merged by the build.
    expect(sheet.value(canvas, 'grid-area', PHONE_LANDSCAPE)).toBe('1 / 1');
    expect(sheet.value(canvas, 'align-self', PHONE_LANDSCAPE)).toBe('stretch');
    expect(sheet.value(slot, 'grid-area', PHONE_LANDSCAPE)).toBe('1 / 2');
    expect(lengthPx(sheet, bar, 'width', PHONE_LANDSCAPE)).toBe(136);
    expect(sheet.value(container.querySelector('.analysis-command-bar__actions')!, 'display', PHONE_LANDSCAPE)).toBe('none');
    // Portrait keeps the stacked shell.
    expect(sheet.value(shell, 'display', PHONE)).toBe('flex');
  });

  it('lets the engine line wrap in the landscape rail instead of ellipsising', () => {
    // The status is one nowrap row sized for a full-width band; in the 136px
    // rail it cut mid-word ("Ready fallbac…", "Loading · We…").
    const { container } = renderInSlot(<AnalysisCommandBar {...baseProps} engineStatus="loading" />);
    const status = container.querySelector('.analysis-command-bar__status')!;
    expect(sheet.value(status, 'white-space', PHONE_LANDSCAPE)).toBe('normal');
    expect(sheet.value(status, 'align-items', PHONE_LANDSCAPE)).toBe('flex-start');
    expect(lengthPx(sheet, status, 'column-gap', PHONE_LANDSCAPE)).toBe(6);
    // The text box clips its own overflow, which would defeat the wrap.
    expect(sheet.value(container.querySelector('.analysis-command-bar__status-text')!, 'overflow-x', PHONE_LANDSCAPE)).toBe('visible');
    // The dot hangs at the first line rather than centring on the block.
    expect(lengthPx(sheet, container.querySelector('.analysis-command-bar__dot')!, 'margin-top', PHONE_LANDSCAPE)).toBe(5);
  });

  it('marks active phone toggles with a fill rather than a detached underline', () => {
    // 44px touch targets left `inset 0 -2px` floating ~20px under the label.
    const { container } = render(<AnalysisCommandBar {...baseProps} />);
    const active = container.querySelector('.analysis-command-bar__button.active')!;
    expect(active).not.toBeNull();
    expect(sheet.value(active, 'background', PHONE)).toBe('var(--ui-accent-soft)');
    expect(sheet.value(active, 'box-shadow', PHONE) ?? 'none').toBe('none');
  });

  it('keeps fallback and error states visible in the status pill', () => {
    const html = renderToStaticMarkup(
      <AnalysisCommandBar
        {...baseProps}
        engineStatus="error"
        engineError="WebGPU unavailable"
        engineBackend="wasm"
      />,
    );

    expect(html).toContain('data-analysis-engine-status="error"');
    expect(html).toContain('analysis-command-bar__status--error');
    expect(html).toContain('analysis-command-bar__status--fallback');
    expect(html).not.toContain('analysis-command-bar__status--header-duplicate');
    expect(html).toContain('Error fallback · CPU (WASM)');
    expect(html).toContain('Copy engine error details');
  });

  it('marks fast review complete once the current line is fully analyzed', () => {
    const state = getFastReviewButtonState({
      isGameAnalysisRunning: false,
      gameProgress: null,
      analysisCoverage: summarizeAnalysisCoverage([{ analysis: analysis() }, { analysis: analysis() }]),
    });

    expect(state).toEqual({
      state: 'complete',
      label: 'Reviewed',
      title: 'Current line is fully analyzed (2/2). Use Re-analyze game for a deeper pass.',
      disabled: true,
      ariaLabel: 'Current line fully analyzed',
    });
  });

  it('keeps fast review as an actionable stop button while review is running', () => {
    const state = getFastReviewButtonState({
      isGameAnalysisRunning: true,
      gameProgress: {
        buttonLabel: '4/10',
        title: 'Analyzing 4 of 10 moves',
      },
      analysisCoverage: summarizeAnalysisCoverage([{ analysis: analysis() }, { analysis: null }]),
    });

    expect(state).toEqual({
      state: 'running',
      label: 'Stop 4/10',
      title: 'Analyzing 4 of 10 moves',
      disabled: false,
      ariaLabel: 'Stop game analysis',
    });
  });
});

describe('AnalysisCommandBar compact row', () => {
  it('folds the readouts and the candidate chips into one row that opens the full bar', () => {
    const html = renderToStaticMarkup(
      <AnalysisCommandBar
        {...baseProps}
        winRate={0.616}
        scoreLead={1.7}
        compact
        onToggleCompact={noop}
        compactSlot={<div className="candidate-pv-strip">chips</div>}
      />
    );
    expect(html).toContain('data-mobile-analysis-row="true"');
    expect(html).toContain('data-analysis-expand="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('61.6%');
    expect(html).toContain('B+1.7');
    expect(html).toContain('candidate-pv-strip');
    // The engine line, the four readouts and the chip toolbar wait behind it.
    expect(html).not.toContain('data-analysis-live-depth="true"');
    expect(html).not.toContain('analysis-command-bar__metrics');
  });

  it('offers the way back from the full bar', () => {
    const html = renderToStaticMarkup(<AnalysisCommandBar {...baseProps} onToggleCompact={noop} />);
    expect(html).toContain('aria-label="Hide analysis details"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-analysis-live-depth="true"');
  });

  it('opens the full bar for an engine error, which needs its words and Copy', () => {
    const html = renderToStaticMarkup(
      <AnalysisCommandBar {...baseProps} engineStatus="error" engineError="WebGPU device lost" compact onToggleCompact={noop} />
    );
    expect(html).not.toContain('data-mobile-analysis-row="true"');
    expect(html).toContain('Copy engine error details');
  });
});
