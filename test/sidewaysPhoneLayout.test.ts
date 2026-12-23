// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { shouldShowMobileMatchStrip } from '../src/utils/responsiveLayout';
import { appStylesheet } from './helpers/appStylesheet';

const sheet = await appStylesheet();
const SIDEWAYS = { width: 844, height: 390, containers: {} };
const UPRIGHT = { width: 390, height: 844, containers: {} };

afterEach(() => { document.body.innerHTML = ''; });

/** The phone shell's parts, as Layout nests them. */
const shell = ({ dock = true, panelOpen = false } = {}) => {
  document.body.innerHTML = `
    <main class="mobile-safe-bottom" ${panelOpen ? 'inert' : ''}>
      <div class="mobile-board-header"></div>
      <div class="mobile-board-shell"><div class="mobile-board-canvas"></div></div>
    </main>
    <div class="ui-panel mobile-safe-bottom mobile-safe-inset"></div>
    ${dock ? '<div class="dock-frame"><div class="mobile-bottom-dock"><nav class="mobile-tabbar"></nav></div></div>' : ''}`;
  return (selector: string, property: string, media = SIDEWAYS) =>
    sheet.value(document.querySelector(selector)!, property, media as never);
};

describe('a phone on its side', () => {
  it('puts the header and the controls in a column beside the board', () => {
    const value = shell();
    expect(value('main', 'padding-bottom')).toMatch(/^0(px)?$/);
    expect(value('.mobile-board-header', 'position')).toBe('absolute');
    expect(value('.mobile-board-header', 'width')).toBe('var(--mobile-rail)');
    expect(value('.dock-frame', 'width')).toBe('var(--mobile-rail)');
  });

  it('gives an open panel the width, and keeps the tabs in a strip', () => {
    const value = shell({ panelOpen: true });
    expect(value('.dock-frame', 'width')).toContain('3.5rem');
    expect(value('.ui-panel', 'padding-right')).toContain('3.5rem');
  });

  it('hands the column back to the board in focus mode, which has no dock', () => {
    const value = shell({ dock: false });
    expect(value('.mobile-board-shell', 'grid-template-columns')).not.toContain('--mobile-rail');
  });

  it('leaves an upright phone as it was', () => {
    const value = shell();
    expect(value('.mobile-board-header', 'position', UPRIGHT)).not.toBe('absolute');
    expect(value('.dock-frame', 'width', UPRIGHT)).toBeUndefined();
  });

  it('shows the players in the column where there is height for them', () => {
    expect(shouldShowMobileMatchStrip(844, 390)).toBe(true);
    expect(shouldShowMobileMatchStrip(1280, 460)).toBe(true);
    expect(shouldShowMobileMatchStrip(568, 320)).toBe(false);
    expect(shouldShowMobileMatchStrip(900, 700)).toBe(false);
  });
});
