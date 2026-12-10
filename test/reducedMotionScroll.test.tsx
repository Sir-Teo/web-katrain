// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { SettingsModal } from '../src/components/SettingsModal';
import { useGameStore } from '../src/store/gameStore';
import { preferredScrollBehavior } from '../src/utils/mediaQuery';

type HappyWindow = Window & { happyDOM: { settings: { device: { prefersReducedMotion: string } } } };
const setReducedMotion = (on: boolean) => {
  (window as unknown as HappyWindow).happyDOM.settings.device.prefersReducedMotion = on ? 'reduce' : 'no-preference';
};

/** The behaviours every scroll the app asks for was given. */
function recordScrolls() {
  const behaviours: Array<ScrollBehavior | undefined> = [];
  vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (options?: ScrollToOptions | number) {
    if (typeof options === 'object') behaviours.push(options.behavior);
  } as HTMLElement['scrollTo']);
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (options?: boolean | ScrollIntoViewOptions) {
    if (typeof options === 'object') behaviours.push(options.behavior);
  });
  return behaviours;
}

beforeEach(() => {
  useGameStore.getState().resetGame();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setReducedMotion(false);
});

/*
 * The stylesheet's reduced-motion block zeroes CSS transitions and
 * animations, which never reaches a JS-driven scrollTo. The move tree
 * re-centres on every navigation, so a reader who asked for no motion got a
 * smooth scroll on every arrow key.
 */
describe('programmatic scrolling honours reduced motion', () => {
  it('asks the media query: smooth by default, instant for a reader who asked for no motion', () => {
    expect(preferredScrollBehavior()).toBe('smooth');
    setReducedMotion(true);
    expect(preferredScrollBehavior()).toBe('auto');
  });

  it.each([
    { reduced: false, expected: 'smooth' },
    { reduced: true, expected: 'auto' },
  ])('the move tree centres the current move with $expected scrolling (reduced motion: $reduced)', async ({ reduced, expected }) => {
    setReducedMotion(reduced);
    const behaviours = recordScrolls();
    render(<MoveTree />);
    act(() => {
      useGameStore.getState().playMove(3, 3);
      useGameStore.getState().playMove(15, 15);
    });
    // A deliberate step, after the last centring has had time to finish
    // (steps arriving faster than that are always instant).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    behaviours.length = 0;
    act(() => {
      useGameStore.getState().navigateBack();
    });
    expect(behaviours).toEqual([expected]);

    // And the tree's own Center button.
    fireEvent.click(screen.getByRole('button', { name: /^Center current move/ }));
    expect(behaviours).toEqual([expected, expected]);
  });

  it.each([
    { reduced: false, expected: 'smooth' },
    { reduced: true, expected: 'auto' },
  ])('Settings scrolls a searched-for setting into view with $expected scrolling (reduced motion: $reduced)', ({ reduced, expected }) => {
    setReducedMotion(reduced);
    const behaviours = recordScrolls();
    render(<SettingsModal onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Search settings' }), { target: { value: 'sound' } });
    fireEvent.click(screen.getAllByRole('option')[0]!);

    expect(behaviours).toEqual([expected]);
  });
});
