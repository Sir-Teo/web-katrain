// @vitest-environment happy-dom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AnalysisCacheClearConfirmModal } from '../src/components/AnalysisCacheClearConfirmModal';
import { AutoSaveRecoveryModal } from '../src/components/AutoSaveRecoveryModal';
import { ResignConfirmModal } from '../src/components/ResignConfirmModal';
import { UnsavedChangesModal } from '../src/components/UnsavedChangesModal';

// The confirm dialogs are the highest-stakes modals in the app — discard the
// game, resign, clear the analysis cache. They all carried role="dialog" and
// aria-modal, which tells assistive tech the rest of the page is inert but does
// nothing about Tab: focus walked straight out onto controls behind the scrim.
const noop = () => undefined;
const CONFIRM_DIALOGS: { name: string; element: ReactElement; safeAction: string }[] = [
  { name: 'ResignConfirmModal', element: <ResignConfirmModal player="black" onCancel={noop} onConfirm={noop} />, safeAction: 'Cancel' },
  { name: 'AnalysisCacheClearConfirmModal', element: <AnalysisCacheClearConfirmModal count={3} onCancel={noop} onConfirm={noop} />, safeAction: 'Cancel' },
  { name: 'UnsavedChangesModal', element: <UnsavedChangesModal onChoice={noop} />, safeAction: 'Cancel' },
  {
    name: 'AutoSaveRecoveryModal',
    element: <AutoSaveRecoveryModal snapshot={{ version: 1, savedAt: Date.UTC(2026, 5, 4, 12), sgf: '(;GM[1]SZ[19])' }} onRestore={noop} onDiscard={noop} />,
    safeAction: 'Restore Game',
  },
];

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

// happy-dom does no layout, and the Tab wrap skips controls that are not laid
// out. Give every element a parent to be laid out in and a size.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) { return this.parentElement; },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 44, 44));
});
afterAll(() => {
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
  vi.restoreAllMocks();
});
afterEach(cleanup);

/** Opens the dialog from a button on the page, as the app does. */
const openFromButton = async (element: ReactElement) => {
  const opener = document.createElement('button');
  opener.textContent = 'Open';
  document.body.append(opener);
  opener.focus();
  const view = render(element);
  await nextFrame();
  const dialog = screen.getByRole('dialog');
  const buttons = Array.from(dialog.querySelectorAll('button'));
  return { opener, dialog, buttons, ...view };
};

describe('confirm dialogs', () => {
  it.each(CONFIRM_DIALOGS)('keeps Tab inside $name', async ({ element }) => {
    const { opener, dialog, buttons, unmount } = await openFromButton(element);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    const first = buttons[0]!;
    const last = buttons.at(-1)!;

    // Tab off the last control comes back to the first, not to the page.
    last.focus();
    const forward = fireEvent.keyDown(last, { key: 'Tab' });
    expect(forward).toBe(false);
    expect(document.activeElement).toBe(first);

    // And Shift+Tab off the first goes round to the last.
    const backward = fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(backward).toBe(false);
    expect(document.activeElement).toBe(last);

    // Closing hands focus back to what opened it rather than to <body>.
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it.each(CONFIRM_DIALOGS)('lets the explicitly safe action receive focus in $name', async ({ element, safeAction }) => {
    const menuTrigger = document.createElement('button');
    document.body.append(menuTrigger);
    render(element);
    const safe = screen.getByRole('button', { name: safeAction });

    // Focus goes to the action that changes nothing, not to the dialog box
    // and not to the destructive one beside it.
    expect(document.activeElement).toBe(safe);
    expect(screen.getByRole('dialog').contains(safe)).toBe(true);

    // It wins even when a menu closing behind the dialog hands focus back to
    // its own trigger just after the dialog mounts.
    menuTrigger.focus();
    await nextFrame();
    expect(document.activeElement).toBe(safe);
    menuTrigger.remove();
  });
});
