// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AboutDialog } from '../src/components/AboutDialog';
import { appStylesheet, DESKTOP, lengthPx, PHONE_LANDSCAPE } from './helpers/appStylesheet';

const sheet = await appStylesheet();

afterEach(cleanup);

describe('AboutDialog', () => {
  it('keeps external links touch-sized inside a scrollable short dialog', () => {
    render(<AboutDialog onClose={() => undefined} />);
    const panel = document.querySelector('.about-dialog-panel')!;
    const header = document.querySelector('.about-dialog-header')!;
    const body = document.querySelector('.about-dialog-body')!;
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);

    for (const media of [DESKTOP, PHONE_LANDSCAPE]) {
      // The panel is capped to the screen and stacks header over body; the
      // body takes what is left and scrolls, so nothing is cut off.
      expect(sheet.value(panel, 'max-height', media)).toBe('92dvh');
      expect(sheet.value(panel, 'display', media)).toBe('flex');
      expect(sheet.value(panel, 'flex-direction', media)).toBe('column');
      expect(sheet.value(body, 'flex', media)).toBe('1');
      expect(lengthPx(sheet, body, 'min-height', media)).toBe(0);
      expect(sheet.value(body, 'overflow-y', media)).toBe('auto');

      for (const link of links) {
        expect(lengthPx(sheet, link, 'min-height', media), link.textContent!).toBeGreaterThanOrEqual(44);
      }
    }

    // On a phone on its side the header and body give back their padding.
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(sheet.cascaded(header, `padding-${side}`, PHONE_LANDSCAPE)).toEqual({ value: '8px', important: true });
      expect(sheet.cascaded(body, `padding-${side}`, PHONE_LANDSCAPE)).toEqual({ value: '8px', important: true });
    }
    expect(lengthPx(sheet, header, 'padding-top', DESKTOP)).toBe(16);
  });
});
