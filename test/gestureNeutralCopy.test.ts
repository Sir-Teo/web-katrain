// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditToolbar } from '../src/components/EditToolbar';
import { LessonsModal } from '../src/components/LessonsModal';
import { LESSONS } from '../src/data/lessons';
import { useGameStore } from '../src/store/gameStore';
import { renderGoBoard, touchList } from './helpers/goBoardDom';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { renderLibraryPanel } from './helpers/libraryDom';

// Components that render on both desktop and mobile cannot name a gesture: on a
// phone "click" is wrong, and on a desktop "tap" is. Device-specific components
// (MobileHome, the mobile bars) say "Tap" and are right to -- they only render
// there. Lessons, the board and the edit toolbar are shared.

vi.setConfig({ testTimeout: 30_000 });

/** Everything a reader can be told: text, and the names and tips on controls. */
const copyOf = (root: Element): string =>
  [
    root.textContent ?? '',
    ...[...root.querySelectorAll('[title], [aria-label], [placeholder]')].flatMap((el) =>
      ['title', 'aria-label', 'placeholder'].map((name) => el.getAttribute(name) ?? '')),
  ].join('\n');

const expectGestureNeutral = (copy: string, where: string) => {
  expect(copy, where).not.toMatch(/\b[Cc]lick (the|a|on) /);
  expect(copy, where).not.toMatch(/\b[Tt]ap (the|a|to) /);
};

beforeEach(() => {
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isAnalysisMode: false, isEditMode: false, isSelectingRegionOfInterest: false, regionOfInterest: null });
  });
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('gesture-neutral copy in shared components', () => {
  it('Lessons does not tell the user to click or tap, on any step', () => {
    const { container } = render(createElement(LessonsModal, { onClose: () => undefined }));
    const dialog = () => container.querySelector('[role="dialog"]') ?? container;
    const seen: string[] = [copyOf(dialog())];
    // The wording that replaced it.
    expect(dialog().textContent).toContain('then play on the board when asked');

    for (const lesson of LESSONS) {
      fireEvent.click(within(dialog() as HTMLElement).getByText(lesson.title, { exact: false }).closest('button')!);
      lesson.steps.forEach((step, index) => {
        seen.push(copyOf(dialog()));
        if (step.answers?.length) {
          expect(dialog().textContent, `${lesson.id} step ${index + 1}`).toContain('Choose a point on the board.');
          // A wrong point, for the hint, then a right one, for the praise.
          const hits = [...dialog().querySelectorAll('svg circle[fill="transparent"]')];
          const size = Math.round(Math.sqrt(hits.length));
          const wrong = hits.findIndex((_, i) => !step.answers!.some((a) => a.y * size + a.x === i));
          fireEvent.click(hits[wrong]!);
          seen.push(copyOf(dialog()));
          const answer = step.answers[0]!;
          fireEvent.click(hits[answer.y * size + answer.x]!);
          seen.push(copyOf(dialog()));
        }
        const next = within(dialog() as HTMLElement).getByRole('button', { name: /Next|Finish/ });
        expect(next).not.toHaveProperty('disabled', true);
        fireEvent.click(next);
      });
    }
    seen.forEach((copy, index) => expectGestureNeutral(copy, `Lessons view ${index}`));
  });

  it('the board does not tell the user to click or tap, in any of its modes', () => {
    const view = renderGoBoard();
    const seen = [copyOf(view.container)];

    // A first tap on a phone leaves a stone to confirm, with its one-time label.
    fireEvent.touchStart(view.board(), { touches: touchList(view.at(3, 3)), changedTouches: touchList(view.at(3, 3)) });
    fireEvent.touchEnd(view.board(), { touches: touchList(), changedTouches: touchList(view.at(3, 3)) });
    seen.push(copyOf(view.container));

    act(() => {
      useGameStore.getState().toggleEditMode();
      useGameStore.getState().setEditTool('region-count');
    });
    fireEvent.pointerDown(view.board(), { button: 0, pointerId: 1, pointerType: 'mouse', ...view.at(1, 1) });
    fireEvent.pointerUp(view.board(), { pointerId: 1, pointerType: 'mouse', ...view.at(4, 4) });
    seen.push(copyOf(view.container));
    act(() => useGameStore.getState().toggleEditMode());

    act(() => useGameStore.getState().startSelectRegionOfInterest());
    seen.push(copyOf(view.container));
    act(() => useGameStore.getState().cancelSelectRegionOfInterest());

    act(() => useGameStore.getState().passTurn());
    view.rerender({ scoringMode: true });
    seen.push(copyOf(view.container));

    seen.forEach((copy, index) => expectGestureNeutral(copy, `board view ${index}`));
  });

  it('the edit toolbar does not tell the user to click or tap, with any tool', () => {
    act(() => useGameStore.getState().toggleEditMode());
    const { container } = render(createElement(EditToolbar, { isMobile: false, analysisCommandBarVisible: false }));
    const tools = [...container.querySelectorAll<HTMLButtonElement>('button')];
    expect(tools.length).toBeGreaterThan(5);
    expectGestureNeutral(copyOf(container), 'edit toolbar');
    for (const tool of ['setup-black', 'marker-triangle', 'label-alpha', 'markup-arrow', 'draw-pen', 'region-count', 'region-score'] as const) {
      act(() => useGameStore.getState().setEditTool(tool));
      expectGestureNeutral(copyOf(container), `edit toolbar, ${tool}`);
    }
  });
});

describe("device-specific components use their own device's word", () => {
  it('the phone shell says tap; the desktop shell does not render that bar', async () => {
    act(() => useGameStore.getState().setRegionOfInterest({ xMin: 2, xMax: 6, yMin: 2, yMax: 6 }));

    // The top bar renders only inside the phone shell, so "Tap" is right there
    // and "click" was the outlier.
    setViewport(390, 844);
    const phone = await renderLayout();
    expect(phone.container.querySelector('[title="Region of interest active (tap to clear)"]')).not.toBe(null);
    expect(copyOf(phone.container)).not.toContain('(click to clear)');
    expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
    cleanup();

    setViewport(1280, 800);
    const desktop = await renderLayout();
    expect(desktop.container.querySelector('[data-board-snapshot="true"]')).not.toBe(null);
    expect(desktop.container.querySelector('[title="Region of interest active (tap to clear)"]')).toBe(null);
    expect(screen.queryByRole('button', { name: 'Menu' })).toBe(null);
  });

  it('the library empty state offers a control a phone actually has', async () => {
    // Dropping files in is desktop-only, so it cannot be the only route
    // offered. It used to point at the header's import button, which
    // `@container (max-width: 430px)` hides -- so the empty state now carries
    // its own, which no width can collapse.
    const { container } = await renderLibraryPanel([], { isMobile: true });
    expect(container.textContent).toContain('Library is empty');
    const importButton = container.querySelector<HTMLButtonElement>('[data-library-empty-import="true"]');
    expect(importButton?.title).toBe('Import SGF, ZIP, or board image files');
    expect(container.textContent).not.toContain('use the import button');

    // And it is the file picker, not a label.
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const pick = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    fireEvent.click(importButton!);
    expect(pick).toHaveBeenCalledTimes(1);
  });
});
