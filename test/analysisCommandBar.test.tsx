import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { defaultUiState } from '../src/components/layout/types';
import { summarizeAnalysisCoverage } from '../src/utils/analysisCoverage';
import { getFastReviewButtonState } from '../src/utils/fastReviewButtonState';
import type { AnalysisResult } from '../src/types';

const noop = () => undefined;
const baseProps = {
  mode: 'analyze' as const,
  isAnalysisMode: true,
  statusText: 'Analysis mode on (Tab toggles)',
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

  it('uses adaptive scroll-edge affordances for narrow action rows', () => {
    const source = readFileSync('src/components/AnalysisCommandBar.tsx', 'utf8');
    const styles = readFileSync('src/index.css', 'utf8');

    expect(source).toContain("actionScrollEdges.overflow ? 'is-scrollable' : ''");
    expect(source).toContain("!actionScrollEdges.atStart ? 'has-overflow-left' : ''");
    expect(source).toContain("!actionScrollEdges.atEnd ? 'has-overflow-right' : ''");
    expect(source).toContain("!metricScrollEdges.atEnd ? 'has-overflow-right' : ''");
    expect(source).toContain('data-analysis-metrics-overflow={horizontalOverflowLabel(metricScrollEdges)}');
    expect(source).toContain('void treeVersion');
    // Node analysis mutates in place, so the summary has to be keyed on
    // treeVersion as well as the node. Matched loosely because the same memo
    // also depends on whether a drill is withholding the answer.
    expect(source).toMatch(/\}, \[currentNode,[^\]]*treeVersion\]\);/);
    expect(styles).toContain('.analysis-command-bar__actions.has-overflow-left.has-overflow-right');
    expect(styles).toContain('.analysis-command-bar__metrics.has-overflow-left.has-overflow-right');
    expect(styles).toContain('overscroll-behavior-x: contain;');
    expect(styles).toContain('scroll-snap-type: x proximity;');
    // The status track is a floor rather than a fixed width: what has to fit
    // in it is the word "Loading", whose pixel width follows the tier's font
    // size, and 4.75rem left 52px for 53.8px on every common phone.
    expect(styles).toContain(
      'grid-template-columns: minmax(4.75rem, auto) minmax(6rem, 1fr) minmax(6.5rem, 36vw);'
    );
    expect(styles).toContain('.analysis-command-bar__status-detail');
    expect(styles).toContain('.analysis-command-bar:has(.analysis-command-bar__status-copy)');
  });

  it('uses shorter primary metric labels on phones without changing desktop copy', () => {
    const html = renderToStaticMarkup(<AnalysisCommandBar {...baseProps} />);
    const styles = readFileSync('src/index.css', 'utf8');

    expect(html).toContain('analysis-command-bar__label-full">Black win');
    expect(html).toContain('analysis-command-bar__label-compact">B win');
    expect(html).toContain('analysis-command-bar__label-full">Score lead');
    expect(html).toContain('analysis-command-bar__label-compact">Score');
    expect(html).toContain('analysis-command-bar__label-full">Move quality');
    expect(html).toContain('analysis-command-bar__label-compact">Quality');
    expect(html).toContain('analysis-command-bar__label-full">Fast review');
    expect(html).toContain('analysis-command-bar__label-compact">Review');
    expect(styles).toContain('.analysis-command-bar__metric:nth-child(-n + 2)');
    // Narrow floor, content-sized lane: a fixed basis ellipsised readouts like
    // "50.9%" and "B+10.5" inside the (scrollable) metric strip.
    expect(styles).toContain('flex: 0 0 auto;\n      min-width: 3.5rem;');
    expect(styles).not.toContain('flex: 0 0 3.5rem;');
  });

  it('reclaims the duplicate ready-status column on phones while preserving errors', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    expect(styles).toContain('.analysis-command-bar:has(> .analysis-command-bar__status--header-duplicate)');
    expect(styles).toContain('grid-template-columns: minmax(0, 1fr) minmax(9.5rem, 46vw);');
    expect(styles).toContain('.analysis-command-bar-slot .analysis-command-bar__status--header-duplicate');
    expect(styles).toContain('display: none;');
    expect(styles).not.toContain('.analysis-command-bar-slot .analysis-command-bar__status--error {\n      display: none;');
  });

  it('keeps the phone metric strip on one scrollable row', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    // A wrapping grid defeated the strip's own overflow affordances: three
    // stats fell into a ragged 2 + 1 block that also stranded the bar's second
    // column empty, costing ~37px of board column for nothing.
    expect(styles).toContain('display: flex;\n      grid-column: 1 / -1;\n      scroll-padding-inline: 0 1rem;');
    expect(styles).toContain(
      '.analysis-command-bar__metrics > .analysis-command-bar__metric:first-child',
    );
    expect(styles).not.toContain('.analysis-command-bar__metrics:has(> :nth-child(4))');
  });

  it('docks the analysis readout in the empty margin on landscape phones', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    // Landscape used to hide the bar outright so a height-bound board would
    // not lose a 52px band, which left analysis mode with no readout at all
    // while ~280px of margin sat unused either side of the board.
    expect(styles).not.toContain(
      '.analysis-command-bar-slot,\n    .analysis-command-bar-slot--reserve {\n      display: none;\n    }',
    );
    expect(styles).toContain(
      '.mobile-board-shell {\n      /* Tailwind\'s `flex` utility outranks this layer on cascade order. */\n      display: grid !important;\n      grid-template-columns: minmax(0, 1fr) auto;',
    );
    // The canvas sizes the board off its own height, so it has to keep
    // filling the row rather than centring in it.
    expect(styles).toContain(
      '.mobile-board-shell > .mobile-board-canvas {\n      grid-column: 1;\n      grid-row: 1;\n      align-self: stretch;',
    );
    expect(styles).toMatch(
      /\.analysis-command-bar-slot \.analysis-command-bar \{[^}]*width: 8\.5rem;/,
    );
    expect(styles).toMatch(
      /\.analysis-command-bar-slot \.analysis-command-bar__actions \{\s*display: none;/,
    );
  });

  it('lets the engine line wrap in the landscape rail instead of ellipsising', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    // The status is one nowrap row sized for a full-width band; in the 136px
    // rail it cut mid-word ("Ready fallbac…", "Loading · We…").
    expect(styles).toMatch(
      /\.analysis-command-bar-slot \.analysis-command-bar__status \{\s*align-items: flex-start;\s*gap: 0\.375rem;\s*white-space: normal;/,
    );
    // The text box clips its own overflow, which would defeat the wrap.
    expect(styles).toMatch(
      /\.analysis-command-bar-slot \.analysis-command-bar__status-text \{\s*overflow: visible;/,
    );
    // The dot has to hang at the first line rather than centre on the block.
    expect(styles).toMatch(
      /\.analysis-command-bar-slot \.analysis-command-bar__dot \{\s*margin-top: 0\.3125rem;/,
    );
  });

  it('marks active phone toggles with a fill rather than a detached underline', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    // 44px touch targets left `inset 0 -2px` floating ~20px under the label.
    expect(styles).not.toContain('box-shadow: inset 0 -2px 0 var(--ui-accent);');
    expect(styles).toContain(
      '.analysis-command-bar__button.active {\n      background: var(--ui-accent-soft);',
    );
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
