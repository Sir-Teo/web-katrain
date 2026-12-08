// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildStudyMenuItems } from '../src/components/dashboard/studyMenu';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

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

  it('names the trainers in the reader\'s language', async () => {
    await loadLocaleCatalog('ko');
    const items = buildStudyMenuItems({ onLessons: noop, onPractice: noop, practiceDueCount: 2, onProGames: noop }, 'ko');
    expect(items.map((item) => item.label)).toEqual(['바둑 배우기', '연습', '프로 기보 라이브러리']);
    const practice = items.find((item) => item.id === 'practice')!;
    expect(practice.badge).toBe('복습 2');
    // The accessible name starts with the label on screen.
    expect(practice.ariaLabel?.startsWith('연습')).toBe(true);
    expect(practice.title).not.toMatch(/[A-Za-z]{3,}/);
  });

  it('offers nothing it was not given', () => {
    expect(buildStudyMenuItems({})).toEqual([]);
  });
});

describe('the Study menus in the app', () => {
  const TRAINERS = [
    'Learn Go', 'Score quiz', 'Drill mistakes', 'Practice', 'Batch review', 'Progress', 'Guess the move', 'Problem practice', 'Rank ladder', 'Pro game library',
  ];

  beforeAll(preloadLayout, 60_000);
  afterEach(() => {
    cleanup();
    setViewport(1024, 768);
  });

  it('is a labelled header button on the dashboard, offering every trainer', async () => {
    setViewport(1280, 800);
    await renderLayout();
    const study = await screen.findByRole('button', { name: 'Study' }, { timeout: 10_000 });
    expect(study.id).toBe('wk-study-menu-btn');
    expect(study.textContent?.trim()).toBe('Study');
    fireEvent.click(study);
    const menu = screen.getByRole('dialog', { name: 'Study' });
    const labels = [...menu.querySelectorAll('.mi-label')].map((label) => label.textContent);
    // Each one is there only if Layout handed the dashboard its action.
    expect(labels).toEqual(TRAINERS);
  }, 30_000);

  it('offers the same trainers, under the same names, in the phone menu', async () => {
    setViewport(390, 844);
    await renderLayout();
    fireEvent.click(await screen.findByRole('button', { name: 'Menu' }, { timeout: 10_000 }));
    const grid = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-menu-action-grid="study"]');
      expect(found).not.toBeNull();
      return found!;
    });
    const names = within(grid).getAllByRole('button').map((button) => button.textContent?.trim());
    for (const trainer of TRAINERS) expect(names, trainer).toContain(trainer);
  }, 30_000);
});
