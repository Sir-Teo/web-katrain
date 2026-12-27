// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReviewGameEntryView, type ReviewGameEntryViewProps } from '../src/components/ReviewGameEntry';
import { openDialog } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

// This test exercises starting a review from the palette on a site with
// only the bundled network. A real manifest lookup may still be pending
// when the UI settles. The download offer has its own reviewNetwork tests.
vi.mock('../src/utils/modelTierDownload', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/utils/modelTierDownload')>(),
  fetchModelTierManifest: async () => null,
}));

// No engine here: a review that starts analysing waits on it, harmlessly.
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: vi.fn(() => new Promise(() => undefined)),
    evaluateBatch: vi.fn(() => new Promise(() => undefined)),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

const noop = () => undefined;
const render = (props: Partial<ReviewGameEntryViewProps> = {}) =>
  renderToStaticMarkup(
    <ReviewGameEntryView
      variant="panel"
      status="idle"
      readFirst={false}
      onReview={noop}
      onToggleReadFirst={noop}
      onEndReview={noop}
      more={<button type="button">Report</button>}
      {...props}
    />
  );

describe('the Review game entry', () => {
  it('leads with one primary action and says what it does', () => {
    const html = render();

    expect(html).toContain('data-review-game-entry="idle"');
    expect(html).toMatch(/data-review-game-primary="true"[^>]*>.*Review game/);
    expect(html).toContain('Finds the moments that decided the game and asks what you would have played.');
  });

  it('keeps the other tools behind a More disclosure that names what it controls', () => {
    const html = render();
    const controls = html.match(/aria-controls="([^"]+)"/)?.[1];

    expect(html).toContain('aria-expanded="false"');
    expect(controls).toBeTruthy();
    // Present but hidden, so the disclosure's IDREF always resolves.
    expect(html).toMatch(new RegExp(`id="${controls}" hidden=""`));
    expect(html).toContain('>Report<');

    const open = render({ defaultMoreOpen: true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toMatch(/data-review-game-more-panel="true"[^>]*hidden/);
    expect(open).not.toMatch(/hidden=""[^>]*data-review-game-more-panel/);
  });

  it('carries read-first as a toggle with its state', () => {
    expect(render()).toMatch(/aria-pressed="false"[^>]*data-read-first-toggle/);
    expect(render({ readFirst: true })).toMatch(/aria-pressed="true"[^>]*data-read-first-toggle/);
  });

  it('shows progress while analyzing and offers to continue a running review', () => {
    const analyzing = render({ status: 'analyzing', progress: { done: 4, total: 13 } });
    expect(analyzing).toContain('Analyzing… 31%');
    expect(analyzing).toContain('End review');

    const active = render({ status: 'active' });
    expect(active).toContain('Continue review');
    expect(active).toContain('End review');
  });

  it('is a full touch target on phones', () => {
    const buttons = render().match(/<button[^>]*data-(review-game|read-first)[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) expect(button).toMatch(/min-h-11 min-w-11/);
  });
});

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

/** Is `a` before `b` in the document? */
const precedes = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('Review game is the single prominent way in', () => {
  beforeAll(preloadLayout, 60_000);

  afterEach(() => {
    cleanup();
    setViewport(1024, 768);
  });

  afterAll(() => {
    act(() => {
      useGameStore.getState().resetGame();
    });
  });

  it('heads the desktop dashboard’s analysis section, with the old actions under More', async () => {
    setViewport(1280, 800);
    const app = await renderLayout();
    // The dashboard opens in Play; its Review workspace carries the entry.
    const reviewTab = await screen.findByRole('button', { name: 'Review', pressed: false }, { timeout: 10_000 });
    await act(async () => {
      fireEvent.click(reviewTab);
    });
    const entry = await screen.findByText('Review game', { selector: '[data-review-game-entry] span' }, { timeout: 10_000 });
    const box = entry.closest<HTMLElement>('[data-review-game-entry]')!;
    expect(box.className).toContain('review-entry--dashboard');
    // Before the graph, and the review actions inside its More.
    const graph = app.container.querySelector('[data-analysis-score-winrate-graph="true"]')!;
    expect(precedes(box, graph)).toBe(true);

    const more = box.querySelector<HTMLElement>('[data-review-game-more-panel="true"]')!;
    expect(more.hidden).toBe(true);
    fireEvent.click(within(box).getByRole('button', { name: /More/ }));
    expect(more.hidden).toBe(false);
    const actions = more.querySelector<HTMLElement>('.overlay-row.overlay-row--actions')!;
    expect(within(actions).getByRole('button', { name: 'Run quick graph analysis' })).toBeTruthy();
    expect(within(actions).getByRole('button', { name: 'Open game report' })).toBeTruthy();
  }, 30_000);

  it('heads the phone’s Review tab, outside the collapsible Analysis section', async () => {
    setViewport(390, 844);
    await renderLayout();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Review' }));
    });
    await settle();
    const box = document.querySelector<HTMLElement>('[data-review-game-entry]')!;
    expect(box.className).not.toContain('review-entry--dashboard');
    const analysisHeading = screen.getAllByText('Analysis').find((node) => node.closest('button, h2, h3, [role="button"]'))!;
    expect(precedes(box, analysisHeading)).toBe(true);
    expect(box.contains(analysisHeading)).toBe(false);
    // The compact panel's own Report and Analyze moved under More: nothing
    // else in the panel opens the report.
    const panel = box.parentElement!;
    expect(panel.contains(analysisHeading)).toBe(true);
    const reportButtons = within(panel).queryAllByRole('button', { name: /game report/i, hidden: true });
    expect(reportButtons.length).toBeGreaterThan(0);
    for (const button of reportButtons) expect(button.closest('[data-review-game-more-panel="true"]')).not.toBeNull();
  }, 30_000);

  it('is in the command palette, with read-first beside it, and goes back to the board on a phone', async () => {
    setViewport(390, 844);
    await renderLayout();
    act(() => {
      useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[cc];W[gg];B[cg];W[gc])'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Review' }));
    });
    expect(screen.getByRole('tab', { name: 'Review' }).getAttribute('aria-selected')).toBe('true');

    act(() => {
      openDialog('commandPalette');
    });
    const search = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 10_000 });
    fireEvent.change(search, { target: { value: 'read first' } });
    expect(screen.getByRole('option', { name: /^Read first: hide engine hints until I move,/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'review game' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: /^Review game,/ }));
    });
    await settle();
    // The review is answered on the board, so the phone goes back to it.
    expect(useGameStore.getState().guidedReview).not.toBeNull();
    expect(screen.getByRole('tab', { name: 'Board' }).getAttribute('aria-selected')).toBe('true');
  }, 30_000);
});
