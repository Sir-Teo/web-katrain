// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();
// The browser sweep is a script, not app source; what it checks is read here.
const sweep = readFileSync('scripts/check-viewports.mjs', 'utf8');
/** The smallest desktop shell, where the board is height-bound. */
const SMALLEST_DESKTOP = { ...DESKTOP, width: 1024, height: 500, containers: { boardcol: 1024 } };

const px = (value: string | undefined) => Number(/^(\d+(?:\.\d+)?)px$/.exec(value ?? '')?.[1] ?? Number.NaN);

/**
 * The game-info handle is pinned to the board stage's top edge; the board
 * starts one --stage-pad below it. While the board is width-bound it never
 * reaches the top and the two never meet, which is why this held everywhere
 * the sweep looked. At 1024x500 -- the smallest desktop shell that exists,
 * since below either number the app switches to the mobile shell -- the board
 * is height-bound and its top row ran under the handle: four intersections
 * returned the button from elementFromPoint, so a click there placed no stone.
 */
describe('the board stage keeps its top handle off the board', () => {
  let stage: Element;
  let handle: Element;

  beforeAll(async () => {
    await freshTab();
    await renderApp({ width: 1024, height: 500 });
    stage = document.querySelector('.wk-dashboard .board-stage')!;
    handle = document.querySelector('.wk-dashboard .edge-toggle.top')!;
    expect(stage).not.toBeNull();
    expect(handle).not.toBeNull();
  });
  afterAll(cleanup);

  it('reserves the handle its own height, and only that', () => {
    // max() rather than an added reserve: the stage keeps its ordinary
    // padding and only grows to the handle's height, so a board limited by
    // width is unchanged. The padding shorthand on the same rule resets every
    // side, so the reserve has to be what the top side ends up with.
    expect(sheet.value(stage, 'padding-top', SMALLEST_DESKTOP)).toBe('max(var(--stage-pad), var(--edge-toggle-reserve))');
    expect(sheet.value(stage, 'padding-left', SMALLEST_DESKTOP)).toBe('var(--stage-pad)');
  });

  it('reserves as much as the handle actually takes', () => {
    // Read the height off the handle rather than trusting the two numbers to
    // be changed together: a taller handle with the old reserve is this bug again.
    const reserve = px(sheet.value(stage, '--edge-toggle-reserve', SMALLEST_DESKTOP));
    const height = px(sheet.value(handle, 'height', SMALLEST_DESKTOP));
    expect(height).toBeGreaterThan(0);
    expect(reserve).toBeGreaterThanOrEqual(height);
  });
});

describe('the sweep covers the smallest desktop shell', () => {
  it('sweeps 1024x500', () => {
    expect(sweep).toContain('{ width: 1024, height: 500, mobile: false },');
  });

  it('reads the shell boundary from the app rather than repeating it', () => {
    // 1024x500 is only the corner case while these are the thresholds.
    expect(sweep).toContain('DESKTOP_LAYOUT_MIN_WIDTH\\s*=\\s*(\\d+)');
    expect(sweep).toContain('DESKTOP_LAYOUT_MIN_HEIGHT\\s*=\\s*(\\d+)');
  });

  it('checks for controls sitting on playable intersections', () => {
    expect(sweep).toContain('board intersection(s) covered by');
  });
});
