// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResignConfirmModal } from '../src/components/ResignConfirmModal';

const noop = () => undefined;

afterEach(cleanup);

const renderModal = () => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<ResignConfirmModal player="black" onCancel={onCancel} onConfirm={onConfirm} />);
  return { onCancel, onConfirm, dialog: screen.getByRole('dialog') };
};

describe('ResignConfirmModal', () => {
  it('labels the destructive confirmation and focuses Cancel by default', () => {
    const html = renderToStaticMarkup(
      <ResignConfirmModal player="black" onCancel={noop} onConfirm={noop} />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="resign-confirm-title"');
    expect(html).toContain('aria-describedby="resign-confirm-description"');
    expect(html).toContain('Black resigns. White wins by resignation.');
    expect(html).toContain('Result: W+R');
    expect(html).toContain('Resign as Black');
    expect(html).toContain('autofocus=""');
  });

  it('keeps backdrop clicks as cancel while preserving dialog clicks', () => {
    const { onCancel, onConfirm, dialog } = renderModal();
    fireEvent.click(dialog);
    fireEvent.click(screen.getByText('Black resigns. White wins by resignation.'));
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(dialog.parentElement!);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('only intercepts Escape so focused buttons keep normal keyboard behavior', () => {
    const { onCancel } = renderModal();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    // Escape cancels, and is kept from the app's own Escape handlers.
    const appEscape = vi.fn();
    window.addEventListener('keydown', appEscape);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    cancel.dispatchEvent(escape);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(escape.defaultPrevented).toBe(true);
    expect(appEscape).not.toHaveBeenCalled();

    // Other keys reach the focused button and the page as usual.
    for (const key of ['Enter', ' ', 'ArrowRight']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      cancel.dispatchEvent(event);
      expect(event.defaultPrevented, key).toBe(false);
    }
    expect(appEscape).toHaveBeenCalledTimes(3);
    expect(onCancel).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', appEscape);
  });
});
