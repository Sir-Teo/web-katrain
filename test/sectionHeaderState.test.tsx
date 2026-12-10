// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SectionHeader } from '../src/components/layout/ui';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

function MobileSection() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <SectionHeader title="Analysis" open={open} onToggle={() => setOpen((value) => !value)} />
      {open && <div>Body</div>}
    </>
  );
}

describe('collapsible section toggles', () => {
  beforeAll(preloadLayout, 60_000);
  afterEach(() => {
    cleanup();
    setViewport(1024, 768);
  });

  // The mobile shell's toggle said so only by rotating its chevron, which is
  // a CSS class. The desktop shell's identical toggle has always carried the
  // state; the two now agree.
  //
  // No aria-controls to go with it: both call sites render the body only
  // while open, so the id would name a node that is absent half the time —
  // which the viewport check fails as a dead ARIA reference.
  it('says whether the section is open in the mobile shell', () => {
    render(<MobileSection />);
    const toggle = screen.getByRole('button', { name: 'Analysis' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Body')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.hasAttribute('aria-controls')).toBe(false);
  });

  it('says whether the section is open in the desktop shell', async () => {
    setViewport(1280, 800);
    const app = await renderLayout();
    const toggles = await waitFor(() => {
      const found = [...app.container.querySelectorAll<HTMLButtonElement>('.section-head-toggle')];
      expect(found.length).toBeGreaterThan(0);
      return found;
    }, { timeout: 10_000 });
    for (const toggle of toggles) {
      const before = toggle.getAttribute('aria-expanded');
      expect(['true', 'false']).toContain(before);
      expect(toggle.hasAttribute('aria-controls')).toBe(false);
      act(() => {
        fireEvent.click(toggle);
      });
      expect(toggle.getAttribute('aria-expanded')).toBe(before === 'true' ? 'false' : 'true');
    }
  }, 30_000);
});
