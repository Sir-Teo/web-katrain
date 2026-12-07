import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReviewGameEntryView, type ReviewGameEntryViewProps } from '../src/components/ReviewGameEntry';
import { layoutSource } from './helpers/sourceFiles';
import { readEnglishSource } from './helpers/englishSource';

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

describe('Review game is the single prominent way in', () => {
  it('heads the desktop dashboard’s analysis section, with the old actions under More', () => {
    const source = readEnglishSource('src/components/dashboard/DesktopDashboard.tsx');
    const entry = source.indexOf('<ReviewGameEntry');
    const block = source.slice(entry, source.indexOf('{/* Mounted whether or not a review runs', entry));

    expect(entry).toBeGreaterThan(-1);
    expect(block).toContain('variant="dashboard"');
    // Before the graph, and the three review actions inside its More.
    expect(entry).toBeLessThan(source.indexOf('<ScoreWinrateGraph'));
    // Pro's More; Simple has none (test/reviewGameOnly.test.tsx).
    expect(block).toContain('more={surfaces.analysisShortcuts && (');
    expect(block).toContain('className="overlay-row overlay-row--actions"');
    expect(block).toContain('aria-label="Run quick graph analysis"');
    expect(block).toContain('aria-label="Open game report"');
  });

  it('heads the classic panel and the phone’s Review tab, outside the collapsible section', () => {
    const source = readFileSync('src/components/layout/RightPanel.tsx', 'utf8');
    const entry = source.indexOf('<ReviewGameEntry variant="panel"');

    expect(entry).toBeGreaterThan(-1);
    expect(entry).toBeLessThan(source.indexOf("title: 'Analysis',"));
    // The compact panel's own Report / Analyze moved under More.
    expect(source).toContain('<AnalysisStatsActions onOpenGameAnalysis={onOpenGameAnalysis} onOpenGameReport={onOpenGameReport} />');
    expect(readFileSync('src/components/AnalysisPanel.tsx', 'utf8')).not.toContain('{statsActions}');
  });

  it('is in the command palette, with read-first beside it', () => {
    const source = layoutSource();

    expect(source).toContain("id: 'review-game'");
    expect(source).toContain("id: 'read-first'");
    // The review is answered on the board, so the phone goes back to it.
    expect(source).toMatch(/const openGuidedReview = \(\) => \{[\s\S]{0,400}handleMobileTabChange\('board'\)/);
  });
});
