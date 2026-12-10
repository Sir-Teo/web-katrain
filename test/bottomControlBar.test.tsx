// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BottomControlBar } from '../src/components/layout/BottomControlBar';
import type { BranchInfo } from '../src/utils/branchNavigation';
import { appStylesheet, lengthPx, PHONE, PHONE_LANDSCAPE, type Media } from './helpers/appStylesheet';

const sheet = await appStylesheet();
const noop = () => undefined;
const branchInfo: BranchInfo = {
  hasBranches: true,
  currentIndex: 2,
  totalBranches: 3,
  depthFromBranchRoot: 1,
  isAtFork: false,
};

const baseProps = {
  passTurn: noop,
  navigateBack: noop,
  navigateForward: noop,
  navigateToMove: noop,
  navigateStart: noop,
  navigateEnd: noop,
  branchInfo,
  switchBranch: noop,
  switchToBranchIndex: noop,
  findMistake: noop,
  rotateBoard: noop,
  currentPlayer: 'black' as const,
  currentMoveNumber: 1,
  totalMovesInCurrentLine: 12,
  boardSize: 19,
  handicap: 0,
  isInsertMode: false,
  passPolicyColor: null,
  passPv: null,
  jumpBack: noop,
  jumpForward: noop,
};

type BarProps = Partial<React.ComponentProps<typeof BottomControlBar>>;

/** A phone with its width set; the rest of a 390x844 phone. */
const phoneAt = (width: number, height = PHONE.height): Media => ({ ...PHONE, width, height });

const renderBar = (props: BarProps = {}) => render(<BottomControlBar {...baseProps} isMobile {...props} />);

/** Open the More Controls sheet and let it settle on its close button. */
const openSheet = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'More controls' }));
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  return screen.getByRole('dialog', { name: 'More Controls' });
};

/** The move counter: "Set move number" on desktop, "Move N of M" on a phone. */
const moveCounter = () =>
  screen.queryByTitle('Set move number') ?? screen.getByRole('button', { name: /^Move 1 of 12/ });

/** Wait out the trigger's focus hand-back, which runs on a timer. */
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BottomControlBar', () => {
  it('offers play-on-from-here in the mobile sheet, labelled by the engine colour', async () => {
    const onPlayFromHere = vi.fn();
    renderBar({ onPlayFromHere, engineOpponent: 'white' });
    let dialog = await openSheet();

    // Labelled by the colour the engine holds, not by the side to move: while
    // it is thinking those are the same and the label would lie.
    const stop = within(dialog).getByTitle('Stop the engine playing White');
    expect(stop.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(stop);
    expect(onPlayFromHere).toHaveBeenCalledTimes(1);
    cleanup();

    renderBar({ onPlayFromHere, engineOpponent: null });
    dialog = await openSheet();
    const start = within(dialog).getByTitle('Play on from here against the engine');
    expect(start.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps the sheet label short enough not to wrap its row', async () => {
    /**
     * This grid is two 169px columns at 360px wide, and the row is `min-h-12`,
     * so a label that wraps to a second line grows its own row *and its row
     * partner* from 48px to 60px -- which is what the viewport check calls a
     * ragged sheet. Both states have to stay inside one line; the sentence
     * belongs in the title, which is asserted above.
     */
    for (const engineOpponent of ['black', null] as const) {
      renderBar({ onPlayFromHere: noop, engineOpponent });
      const dialog = await openSheet();
      const entry = within(dialog).getByTitle(/engine/);
      const label = entry.textContent!.trim();
      expect(label.length, `"${label}" is long enough to wrap the row`).toBeLessThanOrEqual(18);
      expect(entry.getAttribute('title')!.length).toBeGreaterThan(label.length);
      cleanup();
    }
  });

  it('leaves the sheet entry out when the host does not supply the action', async () => {
    // Guarded like its neighbours, so a host that does not pass the action -- a
    // problem or tsumego shell -- does not get a dead row.
    renderBar({ engineOpponent: null });
    const dialog = await openSheet();

    expect(dialog.textContent).not.toContain('Play from here');
    expect(within(dialog).queryByTitle(/engine/)).toBeNull();
  });

  it('shows Kaya-style branch navigation beside the desktop move counter', () => {
    const html = renderToStaticMarkup(<BottomControlBar {...baseProps} isMobile={false} />);

    expect(html).toContain('data-bottom-branch-control="true"');
    expect(html).toContain('Previous branch');
    expect(html).toContain('Next branch');
    expect(html).toContain('Branch');
    expect(html).toContain('2/3');
    expect(html).toContain('+1');
  });

  it('uses strict integer draft parsing for editable move and branch numbers', () => {
    for (const isMobile of [false, true]) {
      const navigateToMove = vi.fn();
      renderBar({ isMobile, navigateToMove });

      // "7.5" is not a move number: nothing happens and the counter stays.
      fireEvent.click(moveCounter());
      let field = screen.getByRole('spinbutton', { name: 'Move number' }) as HTMLInputElement;
      expect(field.type).toBe('number');
      fireEvent.change(field, { target: { value: '7.5' } });
      fireEvent.blur(field);
      expect(navigateToMove).not.toHaveBeenCalled();

      fireEvent.click(moveCounter());
      field = screen.getByRole('spinbutton', { name: 'Move number' }) as HTMLInputElement;
      fireEvent.change(field, { target: { value: '7' } });
      fireEvent.blur(field);
      expect(navigateToMove).toHaveBeenCalledWith(7);
      cleanup();
    }

    const switchToBranchIndex = vi.fn();
    renderBar({ isMobile: false, switchToBranchIndex });
    fireEvent.click(screen.getByRole('button', { name: /^Branch 2 of 3/ }));
    let branch = screen.getByRole('spinbutton', { name: 'Branch number' }) as HTMLInputElement;
    expect(branch.type).toBe('number');
    fireEvent.change(branch, { target: { value: '2.5' } });
    fireEvent.blur(branch);
    expect(switchToBranchIndex).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Branch 2 of 3/ }));
    branch = screen.getByRole('spinbutton', { name: 'Branch number' }) as HTMLInputElement;
    fireEvent.change(branch, { target: { value: '3' } });
    fireEvent.blur(branch);
    expect(switchToBranchIndex).toHaveBeenCalledWith(3);
  });

  it('keeps a compact branch chip reachable on mobile', () => {
    const html = renderToStaticMarkup(<BottomControlBar {...baseProps} isMobile={true} />);

    expect(html).toContain('data-bottom-branch-chip="true"');
    expect(html).toContain('aria-label="More controls"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    // Closed, so the more-controls sheet is not in the DOM: no dangling IDREF.
    expect(html).not.toMatch(/aria-controls=/);
    expect(html).toContain('Br');
    expect(html).toContain('2/3');
    expect(html).toContain('+1');
  });

  it('prioritizes the move jump target when the mobile control bar gets narrow', async () => {
    const { container } = render(
      <div className="mobile-bottom-dock">
        <BottomControlBar
          {...baseProps}
          isMobile
          unsavedChanges
          autoSaveStatus={{ state: 'saved', savedAt: Date.UTC(2026, 0, 1, 12, 30) }}
          onToggleEdit={noop}
          onToggleScore={noop}
          modeActionsInline
        />
      </div>,
    );
    const find = (selector: string) => container.querySelector(selector)!;
    const moveButton = screen.getByRole('button', { name: 'Move 1 of 12. Tap to jump to a move.' });
    expect(moveButton.classList.contains('mobile-bottom-move-button')).toBe(true);
    const shown = (element: Element, media: Media) => sheet.value(element, 'display', media) !== 'none';

    // At 430px the board size goes, and with it the branch chip -- branches
    // stay reachable from More Controls -- but not the turn chip or the move.
    expect(shown(find('.mobile-bottom-board-size'), phoneAt(431))).toBe(true);
    expect(shown(find('.mobile-bottom-board-size'), phoneAt(430))).toBe(false);
    expect(shown(find("[data-bottom-branch-chip='true']"), phoneAt(430))).toBe(false);
    // At 380px the save badge goes too, and still not the turn chip.
    const saveStatus = find("[data-mobile-save-status='true']");
    expect(shown(saveStatus, phoneAt(390))).toBe(true);
    expect(shown(saveStatus, phoneAt(380))).toBe(false);
    for (const width of [430, 380, 320]) {
      expect(shown(find("[data-mobile-turn-chip='true']"), phoneAt(width)), `${width}px`).toBe(true);
      expect(shown(moveButton, phoneAt(width)), `${width}px`).toBe(true);
    }
    // Docked beside the tab bar on a short landscape phone, the player name
    // goes while the turn stone stays.
    expect(shown(find('.mobile-bottom-current-player'), PHONE_LANDSCAPE)).toBe(false);
    expect(shown(find('.mobile-bottom-stone'), PHONE_LANDSCAPE)).toBe(true);

    // At 320px the two mode buttons leave the bar for the More sheet.
    const inlineModes = find('.mobile-bottom-mode-actions');
    expect(shown(inlineModes, phoneAt(390))).toBe(true);
    expect(sheet.cascaded(inlineModes, 'display', phoneAt(340))).toEqual({ value: 'none', important: true });
    const dialog = await openSheet();
    const overflowModes = dialog.querySelector('.mobile-bottom-overflow-mode-actions')!;
    expect(within(overflowModes as HTMLElement).getByText('Score position')).toBeTruthy();
    expect(shown(overflowModes, phoneAt(390))).toBe(false);
    expect(sheet.value(overflowModes, 'display', phoneAt(340))).toBe('grid');
  });

  it('keeps the number editor on one line wide enough to type in', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Move 1 of 12/ }));
    const editor = screen.getByRole('spinbutton', { name: 'Move number' }).closest('.mobile-bottom-move-editor')!;

    expect(lengthPx(sheet, editor, 'min-width', phoneAt(320))).toBe(72);
    expect(sheet.value(editor, 'white-space', phoneAt(320))).toBe('nowrap');
  });

  it('keeps the compact turn stone large and outlined enough to read on dark bars', () => {
    const { container } = renderBar();
    const stone = container.querySelector('.mobile-bottom-stone')!;
    expect(stone.classList.contains('mobile-bottom-stone-black')).toBe(true);

    expect(lengthPx(sheet, stone, 'width', PHONE)).toBe(13);
    expect(lengthPx(sheet, stone, 'height', PHONE)).toBe(13);
    expect(sheet.value(stone, 'border-top-width', PHONE) ?? sheet.value(stone, 'border', PHONE)).toMatch(/1px/);
    expect(sheet.value(stone, 'border-color', PHONE) ?? sheet.value(stone, 'border-top-color', PHONE))
      .toBe('color-mix(in srgb, var(--ui-text-muted) 72%, transparent)');
  });

  it('keeps keyboard focus and a full-size close target inside the mobile More Controls sheet', async () => {
    // happy-dom lays nothing out; give every control a box so the Tab wrap
    // counts it as reachable.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 44, 44)] as unknown as DOMRectList);
    renderBar({ onUndo: noop, onAiMove: noop, onPlayFromHere: noop, onResign: noop, onToggleEdit: noop, onToggleScore: noop });
    const trigger = screen.getByRole('button', { name: 'More controls' });
    const dialog = await openSheet();
    const close = within(dialog).getByRole('button', { name: 'Close more controls' });

    // Opens on its close button, which is a full touch target.
    expect(document.activeElement).toBe(close);
    expect(lengthPx(sheet, close, 'min-height', PHONE)).toBeGreaterThanOrEqual(44);
    expect(lengthPx(sheet, close, 'min-width', PHONE)).toBeGreaterThanOrEqual(44);

    // Tab and Shift+Tab go round inside the sheet.
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const last = buttons.at(-1)!;
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(buttons[0]);
    expect(fireEvent.keyDown(buttons[0]!, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);

    // Closed from the keyboard (a click with no detail), focus comes back to
    // the trigger with its focus ring.
    fireEvent.click(close, { detail: 0 });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.closest('[data-bottom-more]')!.getAttribute('data-bottom-more-focus-origin')).toBe('keyboard');

    // Closed by a tap, it comes back without one.
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Close more controls' }), { detail: 1 });
    await settle();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.closest('[data-bottom-more]')!.getAttribute('data-bottom-more-focus-origin')).toBe('pointer');
    expect(sheet.value(trigger, 'outline-style', { ...PHONE, states: [':focus-visible'] }) ?? sheet.value(trigger, 'outline', { ...PHONE, states: [':focus-visible'] }))
      .toBe('none');
  });

  it('closes the sheet from every action in it', async () => {
    renderBar({ onUndo: noop, onAiMove: noop, onPlayFromHere: noop, onResign: noop, onToggleEdit: noop, onToggleScore: noop, modeActionsInline: false });
    const dialog = await openSheet();
    // Every button but the branch number, which opens its editor in place.
    const actions = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-bottom-more-grid] button'))
      .filter((button) => !button.disabled && !button.getAttribute('aria-label')?.startsWith('Branch '))
      .map((button) => button.textContent!.trim());
    expect(actions.length).toBeGreaterThanOrEqual(12);

    for (const label of actions) {
      const reopened = screen.queryByRole('dialog') ?? (await openSheet());
      const action = Array.from(reopened.querySelectorAll<HTMLButtonElement>('[data-bottom-more-grid] button'))
        .find((button) => button.textContent!.trim() === label)!;
      fireEvent.click(action, { detail: 1 });
      await settle();
      expect(screen.queryByRole('dialog'), `"${label}" left the sheet open`).toBeNull();
    }
  });

  it('keeps the mobile More Controls sheet compact without shrinking touch targets', async () => {
    renderBar({ onUndo: noop, onAiMove: noop });
    const dialog = await openSheet();
    const grid = dialog.querySelector('[data-bottom-more-grid]')!;
    const buttons = Array.from(grid.querySelectorAll<HTMLButtonElement>(':scope > button'));
    const divider = grid.querySelector(':scope > .h-px')!;

    // Two columns of 48px rows on a phone held upright...
    expect(sheet.value(grid, 'grid-template-columns', PHONE)).toBe('repeat(2, minmax(0, 1fr))');
    for (const button of buttons) {
      expect(lengthPx(sheet, button, 'min-height', PHONE), button.textContent!).toBeGreaterThanOrEqual(48);
    }
    expect(sheet.value(divider, 'grid-column', PHONE)).toBe('span 2 / span 2');
    expect(within(dialog).getByText('Rotate board')).toBeTruthy();

    // ...and four on a short landscape phone, with the final pair sharing the
    // row rather than bunching into its left half.
    expect(sheet.cascaded(grid, 'grid-template-columns', PHONE_LANDSCAPE)).toEqual({ value: 'repeat(4, minmax(0, 1fr))', important: true });
    for (const button of buttons.slice(-2)) {
      expect(sheet.value(button, 'grid-column', PHONE_LANDSCAPE), button.textContent!).toBe('span 2');
    }
    for (const button of buttons.slice(0, -2)) {
      expect(lengthPx(sheet, button, 'min-height', PHONE_LANDSCAPE), button.textContent!).toBeGreaterThanOrEqual(48);
    }
  });

  it('disables mistake navigation when the current line has no target', () => {
    const html = renderToStaticMarkup(
      <BottomControlBar
        {...baseProps}
        isMobile={false}
        canFindPreviousMistake={false}
        canFindNextMistake={false}
      />,
    );

    expect(html).toContain('aria-label="No previous analyzed mistake"');
    expect(html).toContain('aria-label="No next analyzed mistake"');
    expect(html.match(/disabled=""/g) ?? []).toHaveLength(2);
  });

  it('disables history controls at the current-line boundaries', async () => {
    const html = renderToStaticMarkup(
      <BottomControlBar
        {...baseProps}
        isMobile={false}
        canNavigateBack={false}
        canNavigateForward={false}
      />,
    );

    for (const label of ['Start', 'Back 10', 'Back', 'Forward', 'Forward 10', 'End']) {
      expect(html).toContain(`aria-label="${label}" disabled=""`);
    }

    // The phone's undo in the More sheet stands down with them.
    const onUndo = vi.fn();
    renderBar({ onUndo, canNavigateBack: false });
    const dialog = await openSheet();
    const undo = within(dialog).getByTitle('No move to undo') as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
  });

  it('uses compact recovery save status on mobile', () => {
    const html = renderToStaticMarkup(
      <BottomControlBar
        {...baseProps}
        isMobile={true}
        unsavedChanges={true}
        autoSaveStatus={{ state: 'saved', savedAt: Date.UTC(2026, 0, 1, 12, 30) }}
      />,
    );

    expect(html).toContain('data-mobile-save-status="true"');
    expect(html).toContain('data-mobile-save-state="saved"');
    expect(html).toContain('Recovery copy saved at');
    expect(html).toContain('still unsaved until you save to Library or download SGF');
  });


  it('puts the mobile control bar in a named landmark', () => {
    const html = renderToStaticMarkup(<BottomControlBar {...baseProps} isMobile={true} />);

    // The bar is fixed outside <main>, so without this it was the only cluster
    // of controls on mobile sitting in no landmark at all — 7 of 25 controls
    // unreachable by landmark navigation, where desktop had 0 of 51.
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Board controls"');
  });

  it('edits the branch number only in the full-size control, so the chip cannot steal and drop focus', async () => {
    // Both call sites once swapped in an autofocused field; on phones the
    // chip's hidden one took focus first and its blur closed the sheet's.
    const { container } = renderBar();
    // On a phone the chip opens More Controls rather than an editor of its own.
    fireEvent.click(container.querySelector("[data-bottom-branch-chip='true']")!);
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
    const dialog = screen.getByRole('dialog', { name: 'More Controls' });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Branch 2 of 3/ }));
    await settle();

    const fields = screen.getAllByRole('spinbutton', { name: 'Branch number' });
    expect(fields).toHaveLength(1);
    expect(dialog.contains(fields[0]!)).toBe(true);
    expect(document.activeElement).toBe(fields[0]);
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('hands focus back to the counter after Enter or Escape in a number field', async () => {
    for (const key of ['Enter', 'Escape']) {
      renderBar({ isMobile: false });
      fireEvent.click(moveCounter());
      const field = screen.getByRole('spinbutton', { name: 'Move number' });
      field.focus();
      fireEvent.keyDown(field, { key });
      await settle();
      expect(document.activeElement, key).toBe(moveCounter());

      const branch = screen.getByRole('button', { name: /^Branch 2 of 3/ });
      fireEvent.click(branch);
      const branchField = screen.getByRole('spinbutton', { name: 'Branch number' });
      branchField.focus();
      fireEvent.keyDown(branchField, { key });
      await settle();
      expect(document.activeElement, key).toBe(screen.getByRole('button', { name: /^Branch 2 of 3/ }));
      cleanup();
    }
  });

  it('keeps the turn stone in view when the move strip overflows', () => {
    const { container } = render(
      <div className="mobile-bottom-dock">
        <BottomControlBar {...baseProps} isMobile unsavedChanges autoSaveStatus={{ state: 'saved', savedAt: Date.UTC(2026, 0, 1, 12, 30) }} />
      </div>,
    );
    const meta = container.querySelector('.mobile-bottom-meta')!;

    // Plain centring spilled the overflow off both ends, clipping the turn
    // stone first; `safe` keeps the start edge in view.
    expect(sheet.value(meta, 'justify-content', phoneAt(430))).toBe('safe center');
    expect(sheet.value(meta, 'justify-content', PHONE_LANDSCAPE)).toBe('safe center');

    // In the docked strip of a small landscape phone the save badge and the
    // move total go, leaving the current move alone.
    const smallLandscape: Media = { ...PHONE_LANDSCAPE, width: 667, height: 375 };
    expect(sheet.cascaded(container.querySelector("[data-mobile-save-status='true']")!, 'display', smallLandscape))
      .toEqual({ value: 'none', important: true });
    const total = container.querySelector('.mobile-bottom-move-button-total')!;
    expect(total.textContent).toBe('/12');
    expect(sheet.value(total, 'display', smallLandscape)).toBe('none');
    expect(sheet.value(container.querySelector('.mobile-bottom-move-hash')!, 'display', smallLandscape)).toBe('none');
    expect(sheet.value(total, 'display', PHONE)).not.toBe('none');
  });
});
