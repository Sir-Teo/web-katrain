import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildStudyMenuItems } from '../src/components/dashboard/studyMenu';

const noop = () => undefined;

describe('the desktop Study menu', () => {
  it('offers every trainer the phone menu does, under the same names', () => {
    const items = buildStudyMenuItems({
      onLessons: noop,
      onPractice: noop,
      practiceDueCount: 3,
      onDrillMistakes: noop,
      onGuessMove: noop,
      onProblem: noop,
      onScoreQuiz: noop,
      onRankLadder: noop,
      onProGames: noop,
      onBatchReview: noop,
      onProgress: noop,
    });
    expect(items.map((item) => item.label)).toEqual([
      'Learn Go', 'Score quiz', 'Drill mistakes', 'Practice', 'Batch review', 'Progress', 'Guess the move', 'Problem practice', 'Rank ladder', 'Pro game library',
    ]);
    const drawer = readFileSync('src/components/layout/MenuDrawer.tsx', 'utf8');
    for (const { label } of items) expect(drawer).toContain(`/> ${label}`);
    const practice = items.find((item) => item.id === 'practice');
    expect(practice?.badge).toBe('3 due');
    expect(practice?.ariaLabel).toContain('3');
  });

  it('runs the action it names', () => {
    const calls: string[] = [];
    const items = buildStudyMenuItems({ onScoreQuiz: () => calls.push('quiz'), onProGames: () => calls.push('pro') });
    for (const item of items) item.run();
    expect(calls).toEqual(['quiz', 'pro']);
  });

  it('offers nothing it was not given', () => {
    expect(buildStudyMenuItems({})).toEqual([]);
  });

  it('is a labelled header button on the dashboard, wired by Layout', () => {
    const dashboard = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    expect(dashboard).toContain('id="wk-study-menu-btn"');
    expect(dashboard).toContain('<span className="vlabel">Study</span>');
    const layout = readFileSync('src/components/Layout.tsx', 'utf8');
    // Once for the phone drawer, once for the dashboard.
    for (const prop of ['onScoreQuiz', 'onRankLadder', 'onProGames', 'onGuessMove', 'onProblem', 'onDrillMistakes', 'onBatchReview', 'onProgress']) {
      expect(layout.match(new RegExp(`\\b${prop}=\\{`, 'g'))?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
  });
});
