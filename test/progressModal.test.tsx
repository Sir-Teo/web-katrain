import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProgressReport } from '../src/components/ProgressModal';
import { computeProgressStats } from '../src/utils/progressStats';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import type { ReviewPlayerStats, ReviewSummary } from '../src/utils/reviewSummary';
import { readEnglishSource } from './helpers/englishSource';

const side = (losses: number[], accuracy: number): ReviewPlayerStats => ({
  moves: losses.length,
  accuracy,
  totalPtLoss: losses.reduce((a, b) => a + b, 0),
  phases: {
    opening: { moves: losses.length, accuracy, totalPtLoss: losses.reduce((a, b) => a + b, 0) },
    middleGame: { moves: 0, accuracy: null, totalPtLoss: 0 },
    endgame: { moves: 0, accuracy: null, totalPtLoss: 0 },
  },
  losses,
  onlyMoves: 0,
  misses: 0,
});

const summary = (key: string, day: number): ReviewSummary => ({
  key,
  version: 1,
  libraryItemId: null,
  title: `Game <${key}>`,
  black: 'Me',
  white: 'Rival',
  date: null,
  playedAt: Date.UTC(2026, 10, day),
  result: null,
  boardSize: 19,
  moveCount: 4,
  reviewedAt: Date.UTC(2026, 11, 1),
  source: 'batch',
  studentSide: 'black',
  stats: { black: side([0, 4], 70 + day), white: side([0, 0], 99) },
  puzzles: { onlyMove: 0, missed: 1, missedTags: { ko: 1 } },
});

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the Progress view', () => {
  const stats = computeProgressStats([summary('a', 1), summary('b', 5), summary('c', 9)], {
    thresholds: DEFAULT_EVAL_THRESHOLDS,
    perspective: 'student',
  });

  it('draws each chart as a labelled image with a table twin', () => {
    const html = renderToStaticMarkup(<ProgressReport stats={stats} level={[]} perspective="student" onPracticeTag={() => undefined} />);
    const charts = html.match(/role="img"/g) ?? [];
    expect(charts.length).toBe(5);
    expect(html.match(/<details/g)?.length).toBe(5);
    expect(text(html)).toContain('Accuracy by phase');
    expect(text(html)).toContain('By color');
    expect(text(html)).toContain('Missed positions by topic');
    expect(text(html)).toContain('Practice ko');
    // Titles are data: escaped, never markup.
    expect(html).toContain('Game &lt;a&gt;');
    // No playing-level readings yet: says how to get one instead of an empty chart.
    expect(text(html)).toContain('“This was me”');
  });

  it('is themed by the app, not by fixed colors', () => {
    const charts = readFileSync('src/components/ProgressCharts.tsx', 'utf8');
    expect(charts).toContain("const MARK = 'var(--ui-accent)';");
    expect(charts).not.toMatch(/fill="#|stroke="#/);
  });

  it('points an empty view to Batch review', () => {
    const modal = readEnglishSource('src/components/ProgressModal.tsx');
    expect(modal).toContain('Open Batch review');
    expect(modal).toContain('PROGRESS_MIN_GAMES');
  });
});
