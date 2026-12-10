// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditToolbar } from '../src/components/EditToolbar';
import { NotificationToast, type NotificationToastMessage } from '../src/components/layout/NotificationToast';
import { useGameStore } from '../src/store/gameStore';
import { copyTextToClipboard } from '../src/utils/clipboard';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { declaredValue } from './helpers/stylesheetRules';

vi.mock('../src/utils/clipboard', () => ({ copyTextToClipboard: vi.fn(async () => true) }));

let removeStylesheets: (() => void) | null = null;

afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
  vi.mocked(copyTextToClipboard).mockClear();
});

/** A toast at a viewport, with the app's stylesheets applied. */
function renderToast(
  width: number,
  height: number,
  props: { notification?: NotificationToastMessage; placement?: 'default' | 'desktop-dashboard' | 'desktop-header'; commandBarVisible?: boolean } = {},
) {
  cleanup();
  removeStylesheets?.();
  setViewport(width, height);
  removeStylesheets = applyAppStylesheets();
  render(
    <NotificationToast
      notification={props.notification ?? { message: 'Analysis error: backend unavailable', type: 'error' }}
      onClose={() => undefined}
      placement={props.placement}
      commandBarVisible={props.commandBarVisible}
    />,
  );
  const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
  return {
    region: () => style('[data-notification-region]'),
    toast: () => style('[data-notification]'),
    close: () => style('.notification-toast-close'),
    copy: () => style('.notification-toast-action'),
    icon: () => style('.notification-toast-icon'),
  };
}

const px = (value: string) => Number.parseFloat(value);

describe('NotificationToast', () => {
  it('offers compact copy affordance for error notifications', () => {
    const html = renderToStaticMarkup(
      <NotificationToast
        notification={{ message: 'Analysis error: backend unavailable', type: 'error' }}
        onClose={() => undefined}
      />
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('data-notification-copy="true"');
    expect(html).toContain('aria-label="Copy notification"');
  });

  it('supports detailed copy text without rendering it in the toast body', async () => {
    const details = {
      message: 'Sound disabled because browser audio is unavailable.',
      type: 'error' as const,
      copyText: 'Sound error: audio blocked\nBackend: web-audio',
    };
    const { rerender } = render(<NotificationToast notification={details} onClose={() => undefined} />);

    expect(screen.getByRole('alert').textContent).toContain('Sound disabled because browser audio is unavailable.');
    expect(screen.getByRole('alert').textContent).not.toContain('Backend: web-audio');

    // Copy takes the details, not the summary on screen.
    fireEvent.click(screen.getByRole('button', { name: 'Copy notification' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notification copied' })).toBeTruthy());
    expect(copyTextToClipboard).toHaveBeenLastCalledWith(details.copyText);

    // A new error is not reported as already copied, whichever part of it changed.
    rerender(<NotificationToast notification={{ ...details, copyText: 'Sound error: device lost' }} onClose={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Copy notification' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy notification' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notification copied' })).toBeTruthy());
    rerender(<NotificationToast notification={{ ...details, copyText: 'Sound error: device lost', message: 'Sound disabled again.' }} onClose={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Copy notification' })).toBeTruthy();

    rerender(<NotificationToast notification={{ message: 'Analysis error: backend unavailable', type: 'error' }} onClose={() => undefined} />);

    // Without details, the message itself is copied.
    fireEvent.click(screen.getByRole('button', { name: 'Copy notification' }));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith('Analysis error: backend unavailable'));
  });

  it('keeps success and info notifications lightweight', () => {
    const html = renderToStaticMarkup(
      <NotificationToast
        notification={{ message: 'Copied SGF to clipboard.', type: 'success' }}
        onClose={() => undefined}
      />
    );

    expect(html).toContain('role="status"');
    expect(html).not.toContain('data-notification-copy="true"');
  });

  it('supports a desktop dashboard placement below interactive header controls', () => {
    const dashboard = renderToast(1280, 800, { placement: 'desktop-dashboard' });
    expect(document.querySelector('[data-notification-region]')!.classList).toContain('notification-toast-region--desktop-dashboard');
    expect(dashboard.region().top).toBe('52px');
    expect(dashboard.toast().minHeight).toBe('44px');

    // Offset from the sidebar's own width, not a copy of it: the sidebar became
    // responsive and a hard-coded 360px left the toast sitting on top of it.
    document.documentElement.style.setProperty('--sidebar-w', '400px');
    try {
      const wide = renderToast(1280, 800, { placement: 'desktop-dashboard' });
      expect(wide.region().right).toBe('calc(400px + 16px)');
      // Tighter, and without its icon, where the board column is narrowest.
      const narrow = renderToast(1050, 800, { placement: 'desktop-dashboard' });
      expect(narrow.region().right).toBe('calc(400px + 8px)');
      expect(narrow.icon().display).toBe('none');
    } finally {
      document.documentElement.style.removeProperty('--sidebar-w');
    }
  });

  it('puts routine status in the header flex slot rather than over the controls', async () => {
    const header = renderToast(1280, 800, { placement: 'desktop-header', notification: { message: 'Continuous analysis on', type: 'info' } });
    expect(document.querySelector('[data-notification-region]')!.classList).toContain('notification-toast-region--desktop-header');
    // In flow inside .header-spacer, so the two header clusters squeeze it
    // instead of being covered by it — no offset can be measured wrong.
    expect(header.region().position).toBe('static');
    expect(header.region().minWidth).toBe('0');
    cleanup();

    // Only errors keep the overlay placement, so only they can reach the board.
    await renderLayout();
    act(() => useGameStore.setState({ notification: { message: 'Continuous analysis on', type: 'info' } }));
    await flushFrames();
    const spacer = document.querySelector<HTMLElement>('.wk-dashboard .header-spacer')!;
    expect(getComputedStyle(spacer).display).toBe('flex');
    expect(getComputedStyle(spacer).minWidth).toBe('8px');
    let region = document.querySelector('[data-notification-region]')!;
    expect(region.closest('.header-spacer')).toBe(spacer);
    expect(region.classList).toContain('notification-toast-region--desktop-header');

    act(() => useGameStore.setState({ notification: { message: 'Analysis error: backend unavailable', type: 'error' } }));
    await flushFrames();
    region = document.querySelector('[data-notification-region]')!;
    expect(region.closest('.header-spacer')).toBeNull();
    expect(region.classList).toContain('notification-toast-region--desktop-dashboard');
    expect(document.querySelectorAll('[data-notification-region]')).toHaveLength(1);
    act(() => useGameStore.setState({ notification: null }));
  }, 30_000);

  it('keeps mobile notification actions at touch target size', () => {
    const phone = renderToast(390, 844);
    expect(phone.close().width).toBe('45px');
    expect(phone.close().height).toBe('45px');
    expect(phone.copy().width).toBe('45px');
    expect(phone.toast().minWidth).toBe('min(100%, 224px)');
    expect(phone.toast().maxWidth).toBe('min(480px, calc(100% - 16px))');

    // A tablet in portrait, and a phone on its side, are still touch screens.
    for (const [width, height] of [[768, 1024], [844, 390]]) {
      const touch = renderToast(width, height);
      expect(px(touch.close().width), `${width}x${height}`).toBeGreaterThanOrEqual(44);
      expect(px(touch.close().height), `${width}x${height}`).toBeGreaterThanOrEqual(44);
    }

    // The desktop shell shrinks them for a pointer.
    const desktop = renderToast(1280, 800);
    expect(desktop.close().width).toBe('32px');
    expect(desktop.copy().height).toBe('32px');
    expect(desktop.toast().maxWidth).toBe('min(calc(1280px - 24px), 416px)');
  });

  it('sits above the mobile edit toolbar instead of behind it', async () => {
    // The two are absolutely positioned siblings in one parent at the same
    // z-index 40, both bottom-anchored, so DOM order decided and the toolbar
    // won. Measured on a 390x844 phone before the fix: toast 530-581, toolbar
    // 454-577, every edit-mode confirmation hidden behind the panel.
    expect(renderToast(390, 844).region().bottom).toBe('calc(8px + 0px)');
    document.documentElement.style.setProperty('--mobile-edit-toolbar-inset', '123px');
    try {
      const raised = renderToast(390, 844);
      expect(raised.region().top).toBe('auto');
      expect(raised.region().bottom).toBe('calc(8px + 123px)');
    } finally {
      document.documentElement.style.removeProperty('--mobile-edit-toolbar-inset');
    }
    cleanup();

    // The toolbar publishes the extent from the parent's bottom, not the
    // panel's height: the toast has to clear where the panel sits, not merely
    // how tall it is.
    const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.hasAttribute('data-edit-toolbar')
        ? { top: 454, bottom: 577, left: 0, right: 390, width: 390, height: 123 }
        : { top: 0, bottom: 581, left: 0, right: 390, width: 390, height: 581 }) as DOMRect;
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => document.body });
    try {
      act(() => useGameStore.getState().toggleEditMode());
      render(<EditToolbar isMobile hideIdleLauncher />);
      await waitFor(() =>
        expect(document.documentElement.style.getPropertyValue('--mobile-edit-toolbar-inset')).toBe('127px'),
      );

      act(() => useGameStore.getState().toggleEditMode());
      expect(document.documentElement.style.getPropertyValue('--mobile-edit-toolbar-inset')).toBe('');
    } finally {
      rect.mockRestore();
      if (offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
      if (useGameStore.getState().isEditMode) act(() => useGameStore.getState().toggleEditMode());
    }
  });

  it('stylesheet rule: the mobile toast sits 8px in from the top and sides', () => {
    // happy-dom does not expand `inset`, so the mobile corner is read from the rule.
    expect(declaredValue('.notification-toast-region', 'inset', '(max-width: 1023px)')).toBe('0.5rem 0.5rem auto');
  });

  it('overlays mobile notifications without resizing the board', () => {
    // Out of flow on every touch layout, so a toast never pushes the board.
    for (const [width, height] of [[390, 844], [768, 1024], [844, 390]]) {
      expect(renderToast(width, height).region().position, `${width}x${height}`).toBe('absolute');
    }

    // Clear of the analysis command bar when it shows.
    const tablet = renderToast(768, 1024, { commandBarVisible: true });
    expect(tablet.region().top).toBe('64px');
    expect(tablet.region().justifyContent).toBe('center');

    // A tall phone puts it at the bottom, out from under the thumb-free top.
    const phone = renderToast(390, 844, { commandBarVisible: true });
    expect(phone.region().top).toBe('auto');
    expect(phone.region().bottom).toBe('calc(8px + 0px)');

    // A phone on its side moves it to the side margin, beside the height-bound board.
    const landscape = renderToast(844, 390);
    expect(landscape.region().justifyContent).toBe('flex-end');
    expect(landscape.toast().maxWidth).toBe('min(288px, calc(100% - 16px))');
  });
});
