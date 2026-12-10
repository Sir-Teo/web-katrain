// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { useGameStore } from '../src/store/gameStore';
import { defaultSettings } from '../src/store/settingsPersistence';
import type { AnalysisResult, CandidateMove } from '../src/types';
import {
  formatCandidatePointsLost,
  formatCandidateScore,
  formatCandidateVisits,
  formatCandidateWinRate,
} from '../src/utils/candidateMoveFormat';
import { DESKTOP, appStylesheet, lengthPx } from './helpers/appStylesheet';
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT, analyzeCurrentPosition, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();

describe('candidate move columns', () => {
  it('signs the score so the side it favours is never in doubt', () => {
    expect(formatCandidateScore(1.24)).toBe('+1.2');
    expect(formatCandidateScore(-3)).toBe('−3.0');
    expect(formatCandidateScore(0)).toBe('0.0');
    // Rounding to a tenth first, so a value that displays as zero is not
    // printed with a sign the digits do not support.
    expect(formatCandidateScore(-0.02)).toBe('0.0');
    expect(formatCandidateScore(undefined)).toBe('—');
    expect(formatCandidateScore(Number.NaN)).toBe('—');
  });

  it('uses a minus sign, not a hyphen, so the column stays aligned', () => {
    expect(formatCandidateScore(-1)).toContain('−');
    expect(formatCandidatePointsLost(1)).toContain('−');
  });

  it('shows points lost as a loss and never as a gain', () => {
    expect(formatCandidatePointsLost(2.4)).toBe('−2.4');
    expect(formatCandidatePointsLost(0)).toBe('0.0');
    // Search noise puts a candidate marginally above the engine's own pick.
    expect(formatCandidatePointsLost(-1.1)).toBe('0.0');
    expect(formatCandidatePointsLost(undefined)).toBe('—');
  });

  it('keeps visits inside a narrow column', () => {
    expect(formatCandidateVisits(812)).toBe('812');
    expect(formatCandidateVisits(1949)).toBe('1.9k');
    expect(formatCandidateVisits(120_400)).toBe('120k');
    expect(formatCandidateVisits(undefined)).toBe('—');
  });

  it('formats the win rate as a percentage', () => {
    expect(formatCandidateWinRate(0.5153)).toBe('51.5%');
    expect(formatCandidateWinRate(undefined)).toBe('—');
  });
});

const s = () => useGameStore.getState();

const candidate = (x: number, y: number, order: number, extra: Partial<CandidateMove> = {}): CandidateMove => ({
  x,
  y,
  winRate: 0.5 - order * 0.02,
  winRateLost: order * 0.02,
  scoreLead: 1 - order,
  scoreSelfplay: 1 - order,
  scoreStdev: 8,
  visits: 400 - order * 50,
  pointsLost: order,
  relativePointsLost: order,
  order,
  prior: 0.3 - order * 0.05,
  pv: ['D4', 'Q16'],
  ...extra,
});

const analysis = (moves: CandidateMove[]): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead: 1,
  rootScoreSelfplay: 1,
  rootScoreStdev: 8,
  rootVisits: 500,
  moves,
  territory: [],
});

const renderList = (moves: CandidateMove[]) => {
  s().currentNode.analysis = analysis(moves);
  return render(<CandidateMoveList hoveredKey={null} onHover={() => undefined} />);
};

const rows = (container: HTMLElement) => Array.from(container.querySelectorAll('.candidate-row'));

const fiveMoves = () => [candidate(3, 3, 0), candidate(15, 15, 1), candidate(3, 15, 2), candidate(15, 3, 3), candidate(9, 9, 4)];

beforeEach(() => {
  s().resetGame();
  if (!s().isAnalysisMode) s().toggleAnalysisMode();
  s().updateSettings({ analysisExperience: 'coach', katagoTopK: 10, trainerLowVisits: 25 });
});

afterEach(() => {
  cleanup();
  useGameStore.setState({ readFirst: null });
  s().stopMistakeDrill();
  s().updateSettings({ analysisExperience: defaultSettings.analysisExperience, katagoTopK: defaultSettings.katagoTopK, trainerLowVisits: defaultSettings.trainerLowVisits });
  s().resetGame();
});

describe('the candidate list', () => {
  it('withholds the list while a drill is asking for exactly these moves', () => {
    // Black played K10 where the review wanted Q4; the drill asks for a better move.
    const parent = s().currentNode;
    parent.analysis = analysis([candidate(15, 15, 0), candidate(3, 15, 1)]);
    s().playMove(9, 9);
    s().currentNode.analysis = { ...analysis([candidate(3, 3, 0)]), rootScoreLead: -5.2 };
    s().startMistakeDrill('both');
    expect(s().mistakeDrill?.phase).toBe('asking');

    const { container } = render(<CandidateMoveList hoveredKey={null} onHover={() => undefined} />);
    expect(rows(container)).toEqual([]);
    expect(container.textContent).toContain('Hidden while the drill is asking about this position.');
  });

  it('withholds the list while read-first waits for a move', () => {
    useGameStore.setState({ readFirst: { revealedNodeIds: [] } });
    const { container } = renderList(fiveMoves());

    expect(rows(container)).toEqual([]);
    expect(container.textContent).toContain('Read first');
  });

  it('is reachable from both shells, which have separate panels', async () => {
    // The desktop dashboard and the mobile RightPanel are two different panel
    // implementations; a section added to one is absent from the other.
    await freshTab();
    await renderApp(DESKTOP_VIEWPORT);
    await analyzeCurrentPosition();
    expect(document.querySelectorAll('.candidate-list .candidate-row').length).toBeGreaterThan(0);
    cleanup();

    await renderApp(PHONE_VIEWPORT);
    await analyzeCurrentPosition();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Review' }));
    });
    const toggle = screen.getAllByRole('button').find((button) => button.textContent?.trim().startsWith('Candidates') && button.hasAttribute('aria-expanded'));
    if (toggle?.getAttribute('aria-expanded') === 'false') {
      await act(async () => {
        fireEvent.click(toggle);
      });
    }
    expect(document.querySelectorAll('.candidate-list .candidate-row').length).toBeGreaterThan(0);
    await freshTab();
  }, 30_000);

  it('uses plain-language quality in Coach and comparative engine columns in Pro', () => {
    const coach = renderList(fiveMoves());
    const list = coach.container.querySelector<HTMLElement>('.candidate-list')!;
    expect(list.dataset.analysisExperience).toBe('coach');
    expect(coach.container.querySelector('.candidate-list-head')!.textContent).toContain('Quality');
    expect(coach.queryByRole('button', { name: 'Sort by visits' })).toBeNull();
    expect(rows(coach.container)[0]!.querySelector('.cl-quality')!.textContent).toBe('Best');
    cleanup();

    s().updateSettings({ analysisExperience: 'pro' });
    const pro = renderList(fiveMoves());
    expect(pro.container.querySelector<HTMLElement>('.candidate-list')!.dataset.analysisExperience).toBe('pro');
    for (const name of ['Sort by b win', 'Sort by score', 'Sort by lost', 'Sort by visits']) {
      pro.getByRole('button', { name });
    }
  });

  it('shows as many rows as Settings asks the engine for, up to its 50', () => {
    // Pro honours the Settings cap instead of a private 24-row limit.
    s().updateSettings({ analysisExperience: 'pro', katagoTopK: 3 });
    expect(rows(renderList(fiveMoves()).container)).toHaveLength(3);
    cleanup();

    const many = Array.from({ length: 60 }, (_, index) => candidate(index % 19, Math.floor(index / 19), index));
    s().updateSettings({ katagoTopK: 40 });
    expect(rows(renderList(many).container)).toHaveLength(40);
    cleanup();
    s().updateSettings({ katagoTopK: 100 });
    expect(rows(renderList(many).container)).toHaveLength(50);
  });
});

describe('candidate list controls', () => {
  /**
   * These four are Pro-only, and a Pro candidate list needs analysis data to
   * render at all, so `npm run test:viewport` -- which drives the app in its
   * default Coach experience with no engine -- cannot see them. It measured
   * every other target at the WCAG 2.2 SC 2.5.8 floor while these four sat at
   * 16-21px tall. Measured live at 1440x900 after the fix: all 24px or more,
   * with the detail columns open and closed.
   */
  it('holds every Pro control at the 24px WCAG floor', () => {
    s().updateSettings({ analysisExperience: 'pro' });
    const { container, getByRole } = renderList(fiveMoves());
    fireEvent.click(getByRole('button', { name: 'Show the variation after D16 as text' }));

    const sort = getByRole('button', { name: 'Sort by visits' });
    const detail = getByRole('button', { name: 'Show prior and spread columns' });
    const pvToggle = getByRole('button', { name: 'Hide the variation after D16' });
    const pvAction = container.querySelector('.cl-pv-action')!;
    expect(lengthPx(sheet, sort, 'min-height', DESKTOP)).toBe(24);
    expect(lengthPx(sheet, detail, 'width', DESKTOP)).toBe(24);
    expect(lengthPx(sheet, detail, 'height', DESKTOP)).toBe(24);
    expect(lengthPx(sheet, pvToggle, 'width', DESKTOP)).toBe(24);
    expect(lengthPx(sheet, pvToggle, 'height', DESKTOP)).toBe(24);
    expect(lengthPx(sheet, pvAction, 'min-height', DESKTOP)).toBe(24);
    // The head budgets exactly 1.5rem in the list's max-height, so the taller
    // controls have to replace its padding rather than stack on top of it.
    const head = container.querySelector('.candidate-list-head')!;
    expect(lengthPx(sheet, head, 'padding-top', DESKTOP)).toBe(0);
    expect(lengthPx(sheet, head, 'min-height', DESKTOP)).toBe(24);
    expect(container.querySelector<HTMLElement>('.candidate-list')!.style.maxHeight).toBe('calc(8 * var(--candidate-row-height, 1.75rem) + 1.5rem)');
  });

  it('distinguishes candidates the search has barely read', () => {
    s().updateSettings({ trainerLowVisits: 25 });
    const { container } = renderList([
      // The engine's own pick stays the best reading available, however thin.
      candidate(3, 3, 0, { visits: 3 }),
      candidate(15, 15, 1, { visits: 200 }),
      candidate(3, 15, 2, { visits: 4 }),
    ]);
    const [top, read, thin] = rows(container);
    expect(top!.classList.contains('is-uncertain')).toBe(false);
    expect(read!.classList.contains('is-uncertain')).toBe(false);
    expect(thin!.classList.contains('is-uncertain')).toBe(true);
    expect(thin!.getAttribute('data-candidate-uncertain')).toBe('true');
    expect(sheet.value(thin!.querySelector('.cl-quality')!, 'font-style', DESKTOP)).toBe('italic');
    expect(sheet.value(read!.querySelector('.cl-quality')!, 'font-style', DESKTOP)).not.toBe('italic');
  });
});
