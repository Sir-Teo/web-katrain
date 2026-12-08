// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';

/** Split a CSS list at its top-level commas. */
const layers = (value: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  return [...parts, current.trim()].filter(Boolean);
};

const swatches = () => {
  const picker = document.querySelector('[data-board-theme-picker="true"]');
  if (!picker) throw new Error('the board theme picker is not showing');
  return Array.from(picker.querySelectorAll<HTMLElement>('[data-board-theme-choice]')).map((choice) => ({
    theme: choice.dataset.boardThemeChoice!,
    style: choice.querySelector<HTMLElement>('span[aria-hidden="true"]')!.style,
  }));
};

describe('board theme previews', () => {
  afterEach(cleanup);

  it('draw the lines over a texture that covers the swatch', () => {
    // Stretched to 100% 100%, Hikaru's square SVG board sat as a pale square in
    // the middle of the preview, and Bamboo's texture hid its lines.
    render(<SettingsModal onClose={() => undefined} />);
    if (!document.querySelector('[data-board-theme-picker="true"]')) {
      fireEvent.click(screen.getByRole('tab', { name: /appearance|board/i }));
    }
    const all = swatches();
    expect(all.length).toBeGreaterThan(3);

    let textured = 0;
    for (const { theme, style } of all) {
      const images = layers(style.backgroundImage);
      const sizes = layers(style.backgroundSize);
      expect(sizes, theme).toHaveLength(images.length);
      // The two line grids first, so they draw over whatever comes after.
      expect(images.slice(0, 2).every((image) => image.startsWith('linear-gradient')), theme).toBe(true);
      expect(sizes.slice(0, 2), theme).toEqual(['20% 20%', '20% 20%']);
      if (images.length === 3) {
        textured += 1;
        expect(images[2], theme).toMatch(/^url\(/);
        expect(sizes[2], theme).toBe('cover');
      }
    }
    expect(textured, 'no textured theme to check').toBeGreaterThan(0);
  });
});
