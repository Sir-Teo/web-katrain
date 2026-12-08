// @vitest-environment happy-dom
import { lazy } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyModalBoundary, LazyModalFallback } from '../src/components/LazyModalBoundary';

/*
 * Two of the lazy dialogs, held loading until a test says how their chunk
 * fails; the rest load as they do in the app.
 */
const { rejectLessons, rejectGuessMove, pending } = vi.hoisted(() => {
  const pending = (): { promise: Promise<never>; reject: (error: Error) => void } => {
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<never>((_, fail) => {
      reject = fail;
    });
    return { promise, reject };
  };
  const lessons = pending();
  const guessMove = pending();
  return { rejectLessons: lessons.reject, rejectGuessMove: guessMove.reject, pending: { lessons, guessMove } };
});

vi.mock('../src/components/layout/dialogChunks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/components/layout/dialogChunks')>()),
  LessonsModal: lazy(() => pending.lessons.promise),
  GuessMoveModal: lazy(() => pending.guessMove.promise),
}));

const { DialogHost } = await import('../src/components/layout/DialogHost');
type DialogHostActions = import('../src/components/layout/DialogHost').DialogHostActions;
const { openDialog, useDialogStore } = await import('../src/store/dialogStore');

describe('LazyModalBoundary', () => {
  it('goes quiet on failure instead of rethrowing to the app', () => {
    expect(LazyModalBoundary.getDerivedStateFromError()).toEqual({ failed: true });

    // Rendering nothing is what keeps the board and controls alive; before this
    // a missing chunk reached the app boundary and took the whole app with it.
    const boundary = new LazyModalBoundary({ onError: () => {}, children: 'modal' });
    boundary.state = { failed: true };
    expect(boundary.render()).toBeNull();
    boundary.state = { failed: false };
    expect(boundary.render()).toBe('modal');
  });

  it('reports the failure so the reader is not left with a dead control', () => {
    const onError = vi.fn();
    const boundary = new LazyModalBoundary({ onError, children: null });
    const error = new Error('Failed to fetch dynamically imported module: /assets/SettingsModal-x.js');

    boundary.componentDidCatch(error);

    expect(onError).toHaveBeenCalledWith(error);
  });

  describe('around the dialogs on the stack', () => {
    afterEach(() => {
      cleanup();
      act(() => useDialogStore.setState({ stack: [] }));
    });

    const renderHost = () => {
      const toast = vi.fn();
      const actions = { toast } as unknown as DialogHostActions;
      const view = render(<DialogHost actions={actions} />);
      return { ...view, toast };
    };
    const ids = () => useDialogStore.getState().stack.map((entry) => entry.id);

    it('shows the loading scrim, then takes a dialog whose chunk is gone off the stack', async () => {
      // A deploy is news, not a fault.
      act(() => openDialog('lessons'));
      const { container, toast } = renderHost();
      expect(container.querySelector('[data-lazy-modal-loading="true"]')).not.toBe(null);

      await act(async () => {
        rejectLessons(new Error('Failed to fetch dynamically imported module: /assets/LessonsModal-x.js'));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      // Off the stack, rather than staying open and invisible.
      expect(ids()).toEqual([]);
      expect(toast).toHaveBeenCalledWith('Web KaTrain has been updated. Reload to open this.', 'info');
      expect(container.querySelector('[data-lazy-modal-loading="true"]')).toBe(null);
    });

    it('calls any other load failure an error, and leaves the other dialogs open', async () => {
      act(() => {
        openDialog('about');
        openDialog('guessMove');
      });
      const { toast } = renderHost();
      await act(async () => {
        rejectGuessMove(new Error('NetworkError: the server went away'));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(ids()).toEqual(['about']);
      expect(toast).toHaveBeenCalledWith('That panel could not be opened. Reload to try again.', 'error');
      expect(screen.getByRole('dialog')).toBeTruthy();
    });
  });

  it('marks the click while the chunk is still coming', () => {
    // This Suspense used to pass fallback={null}, so the first click on a
    // dialog left the screen untouched for as long as the chunk took --
    // measured at 327ms for Settings on the production preview, of which only
    // 7ms was the network. A click with no visible answer reads as a missed
    // click.
    const markup = renderToStaticMarkup(<LazyModalFallback />);

    expect(markup).toContain('data-lazy-modal-loading="true"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('Opening');
    // The scrim is the point: it says a dialog is on its way, and it keeps the
    // next click off the board underneath.
    expect(markup).toContain('fixed inset-0');

    // Focus belongs to the dialog that is about to mount. Taking it here would
    // move it twice and leave a screen reader on a panel that no longer exists.
    expect(markup).not.toContain('autofocus');
    expect(markup).not.toContain('tabindex');
  });
});
