// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNumberInputWheelGuard } from '../src/utils/numberInputWheel';

/** The two document pieces the guard touches. */
function fakeDoc(active: { tagName: string; type?: string; blur: () => void } | null) {
  const listeners: Array<{ type: string; fn: (e: unknown) => void; options: unknown }> = [];
  const removed: unknown[] = [];
  const doc = {
    activeElement: active,
    addEventListener: (type: string, fn: (e: unknown) => void, options: unknown) =>
      listeners.push({ type, fn, options }),
    removeEventListener: (_type: string, fn: unknown, options: unknown) =>
      removed.push({ fn, options }),
  };
  const stop = installNumberInputWheelGuard(doc as unknown as Document);
  return { doc, listeners, removed, stop, fire: (target: unknown) => listeners[0].fn({ target }) };
}

const numberInput = () => {
  let blurred = 0;
  return { el: { tagName: 'INPUT', type: 'number', blur: () => { blurred += 1; } }, blurs: () => blurred };
};

describe('the wheel does not edit a focused number input', () => {
  it('listens for the wheel where the step cannot outrun it', () => {
    // Capture, so the blur lands before the default step; passive, because the
    // scroll the person actually wanted must still happen.
    const { listeners } = fakeDoc(null);
    expect(listeners).toHaveLength(1);
    expect(listeners[0].type).toBe('wheel');
    expect(listeners[0].options).toEqual({ passive: true, capture: true });
  });

  it('blurs the focused number input under the pointer', () => {
    const input = numberInput();
    const { fire } = fakeDoc(input.el);
    fire(input.el);
    expect(input.blurs()).toBe(1);
  });

  it('leaves a field the wheel is only passing over alone', () => {
    // Focused elsewhere: blurring here would steal focus for nothing.
    const input = numberInput();
    const { fire } = fakeDoc(input.el);
    fire({ tagName: 'DIV' });
    expect(input.blurs()).toBe(0);
  });

  it('leaves other inputs and an empty focus alone', () => {
    let blurred = 0;
    const text = { tagName: 'INPUT', type: 'text', blur: () => { blurred += 1; } };
    const { fire } = fakeDoc(text);
    fire(text);
    expect(blurred).toBe(0);
    expect(() => fakeDoc(null).fire({ tagName: 'INPUT' })).not.toThrow();
  });

  it('removes the listener it added', () => {
    const { stop, listeners, removed } = fakeDoc(null);
    stop();
    expect(removed).toEqual([{ fn: listeners[0].fn, options: { capture: true } }]);
  });
});

describe('the guard is installed once, for the whole app', () => {
  afterEach(() => {
    vi.doUnmock('react-dom/client');
    vi.doUnmock('../src/App');
    vi.doUnmock('../src/utils/pwa');
    vi.doUnmock('../src/store/studyServices');
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('sits with the other global handlers at start-up', async () => {
    // Number inputs are spread across Settings, New game, the analysis dialogs
    // and the desktop rail; one document listener beats a prop on each.
    // Start-up runs for real, short of mounting the app and its service worker.
    vi.doMock('react-dom/client', () => ({ createRoot: () => ({ render: () => undefined }) }));
    vi.doMock('../src/App', () => ({ default: () => null }));
    vi.doMock('../src/utils/pwa', () => ({ registerServiceWorker: () => undefined, scheduleVersionMetadataUpdateChecks: () => undefined }));
    vi.doMock('../src/store/studyServices', () => ({ installStudyServices: () => undefined }));
    const listen = vi.spyOn(document, 'addEventListener');

    await import('../src/main');

    expect(listen.mock.calls.filter(([type]) => type === 'wheel')).toEqual([
      ['wheel', expect.any(Function), { passive: true, capture: true }],
    ]);
    const input = document.createElement('input');
    input.type = 'number';
    document.body.append(input);
    input.focus();
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }));
    expect(document.activeElement).not.toBe(input);
    input.remove();
  });
});
