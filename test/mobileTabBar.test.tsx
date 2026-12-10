// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileTabBar } from '../src/components/layout/MobileTabBar';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { declaredValue } from './helpers/stylesheetRules';

describe('MobileTabBar', () => {
  afterEach(() => {
    cleanup();
    resetViewport();
  });

  it('marks a tab focused by a pointer, and only that, so its focus ring can stand down', () => {
    // A tapped tab keeps focus, and :focus-visible can still match it on some
    // browsers; the class lets the stylesheet drop the ring for a tap while a
    // keyboard user keeps it.
    const onTabChange = vi.fn();
    const { container } = render(<MobileTabBar activeTab="board" onTabChange={onTabChange} />);
    const tab = (label: string) => container.querySelector<HTMLButtonElement>(`[role="tab"][aria-label="${label}"]`)!;
    const origin = (label: string) => ({
      marked: tab(label).classList.contains('mobile-tab-pointer-focus'),
      origin: tab(label).dataset.mobileTabFocusOrigin,
    });

    expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    expect(tab('Board').getAttribute('aria-selected')).toBe('true');
    expect(origin('Tree')).toEqual({ marked: false, origin: 'keyboard' });

    fireEvent.pointerDown(tab('Tree'));
    expect(origin('Tree')).toEqual({ marked: true, origin: 'pointer' });
    fireEvent.click(tab('Tree'), { detail: 1 });
    expect(onTabChange).toHaveBeenLastCalledWith('tree');
    expect(origin('Tree')).toEqual({ marked: true, origin: 'pointer' });
    expect(origin('Board').marked).toBe(false);

    // A keyboard activation (a click with no pointer behind it) or a key press
    // hands the ring back.
    fireEvent.click(tab('Tree'), { detail: 0 });
    expect(origin('Tree')).toEqual({ marked: false, origin: 'keyboard' });
    fireEvent.pointerDown(tab('Review'));
    fireEvent.keyDown(tab('Review'), { key: 'Tab' });
    expect(origin('Review').marked).toBe(false);
    fireEvent.pointerDown(tab('Library'));
    fireEvent.pointerCancel(tab('Library'));
    expect(origin('Library').marked).toBe(false);
    fireEvent.pointerDown(tab('Library'));
    fireEvent.blur(tab('Library'));
    expect(origin('Library').marked).toBe(false);
  });

  it('stylesheet rule: a pointer-focused tab drops the focus ring other buttons keep', () => {
    // happy-dom does not match :focus-visible, so these are read as declared.
    expect(declaredValue('.mobile-tab-pointer-focus:focus-visible', 'outline')).toBe('none');
    expect(declaredValue('.mobile-tab-pointer-focus:focus', 'outline')).toBe('none');
    expect(declaredValue('button:focus-visible', 'outline')).toBe('2px solid var(--ui-accent)');
  });

  it('stacks the tab bar as its own layer, fixed above the panels it switches between', async () => {
    setViewport(390, 844);
    const removeStylesheets = applyAppStylesheets();
    try {
      const { container } = await renderLayout();
      const nav = container.querySelector<HTMLElement>('nav.mobile-tabbar')!;
      const style = getComputedStyle(nav);
      expect([style.position, style.isolation, style.zIndex]).toEqual(['relative', 'isolate', '1']);

      // The dock holding it is pinned to the bottom edge, over the Library and
      // tab panels (z-40) and under the dialogs (z-50).
      const dock = nav.closest('.fixed')!;
      expect(['bottom-0', 'left-0', 'right-0'].every((name) => dock.classList.contains(name))).toBe(true);
      const layer = (element: Element) => Number(/^z-\[?(\d+)\]?$/.exec([...element.classList].find((name) => /^z-\[?\d+\]?$/.test(name)) ?? '')?.[1]);
      await act(async () => {
        fireEvent.click(container.querySelector('[role="tab"][aria-label="Library"]')!);
      });
      const library = await waitFor(() => {
        const found = container.querySelector('.library-panel');
        if (!found) throw new Error('the library has not opened');
        return found;
      });
      expect(layer(dock)).toBeGreaterThan(layer(library));
      expect(layer(dock)).toBeLessThan(50);
      expect(library.contains(nav)).toBe(false);
    } finally {
      removeStylesheets();
    }
  }, 30_000);

  // The badge is the only place the app says a game carries notes. An
  // aria-label replaces the button's whole subtree, so while the label read
  // "Review" the count reached nobody who could not see the red circle.
  it('says how many notes the badge is counting', () => {
    const html = renderToStaticMarkup(
      <MobileTabBar activeTab="board" onTabChange={() => undefined} commentBadge={3} />,
    );

    expect(html).toContain('aria-label="Review, 3 notes"');
  });

  it('counts one note in the singular', () => {
    const html = renderToStaticMarkup(
      <MobileTabBar activeTab="board" onTabChange={() => undefined} commentBadge={1} />,
    );

    expect(html).toContain('aria-label="Review, 1 note"');
  });

  it('reads the real count past the "9+" the circle has room for', () => {
    const html = renderToStaticMarkup(
      <MobileTabBar activeTab="board" onTabChange={() => undefined} commentBadge={24} />,
    );

    expect(html).toContain('aria-label="Review, 24 notes"');
    expect(html).toContain('>9+<');
  });

  it('leaves the plain label alone with nothing to count', () => {
    for (const badge of [undefined, 0]) {
      const html = renderToStaticMarkup(
        <MobileTabBar activeTab="board" onTabChange={() => undefined} commentBadge={badge} />,
      );

      expect(html).toContain('aria-label="Review"');
      expect(html).not.toContain('bg-rose-500');
    }
  });
});
