// @vitest-environment happy-dom
import { cleanup, fireEvent, render as renderDom, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotificationToast, type NotificationToastMessage } from '../src/components/layout/NotificationToast';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/layoutDom';
import { declaredValue } from './helpers/stylesheetRules';

const noop = () => undefined;

let removeStylesheets: (() => void) | null = null;

afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
});

/** The toast at a viewport with the app's stylesheets applied. */
function renderStyled(width: number, height: number, notification: NotificationToastMessage, placement?: 'desktop-header') {
  cleanup();
  removeStylesheets?.();
  setViewport(width, height);
  removeStylesheets = applyAppStylesheets();
  renderDom(<NotificationToast notification={notification} onClose={noop} placement={placement} />);
}

const render = (notification: NotificationToastMessage, onUndo?: () => void) =>
  renderToStaticMarkup(<NotificationToast notification={notification} onClose={noop} onUndo={onUndo} />);

describe('NotificationToast undo action', () => {
  it('offers Undo on a toast reporting an undoable edit', () => {
    const html = render({ message: 'Removed setup stone.', type: 'info', undoable: true }, noop);

    expect(html).toContain('data-notification-undo="true"');
    expect(html).toContain('>Undo<');
  });

  it('says Undo in words rather than leaving it to an icon', () => {
    const html = render({ message: 'Cleared markers, labels and drawings on this node.', type: 'info', undoable: true }, noop);

    expect(html).toContain('>Undo<');
  });

  it('does not offer Undo for a toast that reports no edit', () => {
    const html = render({ message: 'Continuous analysis on', type: 'info' }, noop);

    expect(html).not.toContain('data-notification-undo="true"');
  });

  it('does not offer Undo when nothing was wired up to perform it', () => {
    const html = render({ message: 'Removed setup stone.', type: 'info', undoable: true });

    expect(html).not.toContain('data-notification-undo="true"');
  });

  it('still offers Copy details on an error, alongside no Undo', () => {
    const html = render({ message: 'Analysis error: out of memory', type: 'error', copyText: 'stack' }, noop);

    expect(html).toContain('data-notification-copy="true"');
    expect(html).not.toContain('data-notification-undo="true"');
  });

  it('takes the edit back when Undo is pressed', () => {
    const onUndo = vi.fn();
    renderDom(<NotificationToast notification={{ message: 'Removed setup stone.', type: 'info', undoable: true }} onClose={noop} onUndo={onUndo} />);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('keeps routine confirmations compact without discarding their full message', () => {
    const message = 'Loaded "A representative game title that is intentionally long".';
    const html = render({ message, type: 'success' });
    expect(html).toContain(`title="${message.replaceAll('"', '&quot;')}"`);

    // One line in the desktop header...
    renderStyled(1280, 800, { message, type: 'success' }, 'desktop-header');
    const line = getComputedStyle(document.querySelector('.notification-toast-message')!);
    expect(line.textOverflow).toBe('ellipsis');
    expect(line.whiteSpace).toBe('nowrap');
    expect(line.overflow).toBe('hidden');
  });

  it('stylesheet rule: phones clamp routine confirmations to two lines', () => {
    // A long game name would otherwise make a board-covering card. happy-dom
    // does not apply -webkit-box, so the rule is read rather than computed.
    for (const type of ['success', 'info']) {
      const selector = `.notification-toast-${type} .notification-toast-message`;
      expect(declaredValue(selector, '-webkit-line-clamp', '(max-width: 1023px)'), type).toBe('2');
      expect(declaredValue(selector, 'display', '(max-width: 1023px)'), type).toBe('-webkit-box');
      expect(declaredValue(selector, 'overflow', '(max-width: 1023px)'), type).toBe('hidden');
    }
    // An error keeps every line.
    expect(declaredValue('.notification-toast-error .notification-toast-message', '-webkit-line-clamp')).toBeUndefined();
  });

  it('keeps modal tasks visually above global notifications', () => {
    // Modal overlays begin at z-index 50.
    renderStyled(1280, 800, { message: 'Saved.', type: 'success' });
    expect(getComputedStyle(document.querySelector('[data-notification-region]')!).zIndex).toBe('44');
    renderStyled(390, 844, { message: 'Saved.', type: 'success' });
    expect(Number(getComputedStyle(document.querySelector('[data-notification-region]')!).zIndex)).toBeLessThan(50);
  });
});
