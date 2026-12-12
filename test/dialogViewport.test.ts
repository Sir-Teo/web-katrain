// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackDialogViewport } from '../src/utils/dialogViewport';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('fixed dialog viewport', () => {
  it('fits a panned keyboard, ignores pinch zoom, and releases its listeners', () => {
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
    const vv = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('visualViewport', vv);
    document.body.innerHTML = '<div class="fixed inset-0"><div role="dialog"><input></div></div>';
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!;
    const host = dialog.parentElement!;
    const stop = trackDialogViewport(dialog);
    expect(host.hasAttribute('data-dialog-keyboard')).toBe(false);

    vv.height = 420;
    vv.dispatchEvent(new Event('resize'));
    vv.offsetTop = 63;
    vv.dispatchEvent(new Event('scroll'));
    frame!(0);
    expect(host.style.getPropertyValue('--dialog-height')).toBe('420px');
    expect(host.style.getPropertyValue('--dialog-top')).toBe('63px');
    vv.scale = 2;
    vv.dispatchEvent(new Event('resize'));
    frame!(1);
    expect(host.hasAttribute('data-dialog-keyboard')).toBe(false);

    vv.scale = 1;
    vv.dispatchEvent(new Event('resize'));
    frame!(2);
    expect(host.hasAttribute('data-dialog-keyboard')).toBe(true);
    vv.dispatchEvent(new Event('scroll'));
    stop!();
    vv.dispatchEvent(new Event('resize'));
    expect(frame).toBeUndefined();
    expect(host.style.getPropertyValue('--dialog-height')).toBe('');
  });
});
