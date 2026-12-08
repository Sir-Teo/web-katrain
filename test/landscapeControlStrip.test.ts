// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BottomControlBar } from '../src/components/layout/BottomControlBar';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/viewport';

const sweep = readFileSync('scripts/check-viewports.mjs', 'utf8');

const noop = () => undefined;
const barProps = {
  isMobile: true,
  passTurn: noop,
  navigateBack: noop,
  navigateForward: noop,
  navigateToMove: noop,
  navigateStart: noop,
  navigateEnd: noop,
  branchInfo: { hasBranches: false, currentIndex: 0, totalBranches: 1, depthFromBranchRoot: 0, isAtFork: false },
  switchBranch: noop,
  switchToBranchIndex: noop,
  findMistake: noop,
  rotateBoard: noop,
  currentPlayer: 'black' as const,
  currentMoveNumber: 12,
  totalMovesInCurrentLine: 40,
  boardSize: 19,
  handicap: 0,
  isInsertMode: false,
  passPolicyColor: null,
  passPv: null,
  jumpBack: noop,
  jumpForward: noop,
  onToggleEdit: noop,
  onToggleScore: noop,
};

let removeStylesheets: () => void;
beforeAll(() => {
  removeStylesheets = applyAppStylesheets();
});
afterAll(() => removeStylesheets());
afterEach(() => {
  cleanup();
  resetViewport();
});

/** The phone strip at a viewport, with its More sheet open, and the computed style of its parts. */
const stripAt = (width: number, height: number) => {
  setViewport(width, height);
  const view = render(createElement(BottomControlBar, barProps));
  fireEvent.click(screen.getByRole('button', { name: /More controls/ }));
  const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
  return { view, style };
};

/**
 * In the short shell the bottom tab bar shares the control row, so the strip
 * gets about 304px less than the viewport. Every rule that sheds a control to
 * make room was keyed on width alone -- 430px, 380px, 340px -- which is the
 * right measure only in portrait, where the tab bar has its own row. A 568x320
 * landscape phone is far above all three and still left the navigation group
 * 42px to hold Back, the move counter and Forward. The group is flex-1
 * min-w-0, so it shrank and its three 44px targets did not: they overlapped
 * each other by up to 24px, and the move counter was pushed off the strip.
 */
describe('the bottom controls in the short shell', () => {
  it('sheds the mode actions into the sheet that already holds them', () => {
    const { style } = stripAt(568, 320);
    expect(style('.mobile-bottom-mode-actions').display).toBe('none');
    // Hiding them without the sheet would take Edit and Score off the phone.
    expect(style('.mobile-bottom-overflow-mode-actions').display).toBe('grid');
  });

  it('keeps the mode actions on the strip, not in the sheet, where there is room', () => {
    const { style } = stripAt(390, 844);
    expect(style('.mobile-bottom-mode-actions').display).not.toBe('none');
    expect(style('.mobile-bottom-overflow-mode-actions').display).toBe('none');
  });

  it('tightens the same gaps the narrow-portrait rules tighten', () => {
    // The shed alone left 140px where the group wants about 154.
    const { style } = stripAt(568, 320);
    expect(style('.mobile-bottom-navigation').gap).toBe('2px');
    expect(style('.mobile-bottom-controls').gap).toBe('2px');
  });

  it('never shrinks a control below the touch floor to buy the room', () => {
    const { view } = stripAt(568, 320);
    const buttons = [...view.container.querySelectorAll('.mobile-bottom-controls button')];
    expect(buttons.length).toBeGreaterThan(3);
    for (const button of buttons) {
      expect(parseFloat(getComputedStyle(button).minWidth), button.outerHTML.slice(0, 80)).toBeGreaterThanOrEqual(44);
      expect(parseFloat(getComputedStyle(button).minHeight), button.outerHTML.slice(0, 80)).toBeGreaterThanOrEqual(44);
    }
  });

  it('leaves the wide short shell alone', () => {
    // 1280x460 is in the sweep and has room for everything; the width cap is
    // what keeps this rule off it (the phone strip is what such a window
    // shows when the desktop shell's height floor is not met).
    const { style } = stripAt(1280, 460);
    expect(style('.mobile-bottom-mode-actions').display).not.toBe('none');
  });
});

describe('the sweep covers a landscape phone', () => {
  it('sweeps 568x320', () => {
    // Every viewport in the list was either portrait or at least 844 wide, so
    // the shortest landscape shell the app supports had never been measured.
    expect(sweep).toContain('{ width: 568, height: 320, mobile: true },');
  });

  it('checks the strip for overlapping controls', () => {
    expect(sweep).toContain('overlapping mobile bottom-control pair(s)');
    expect(sweep).toContain('post-move mobile control overlap(s)');
  });
});
