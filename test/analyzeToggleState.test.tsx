// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { PHONE_VIEWPORT, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

afterEach(async () => {
  cleanup();
  if (useGameStore.getState().isAnalysisMode) useGameStore.getState().toggleAnalysisMode();
  await freshTab();
});

/** The phone's top bar: the row holding the Menu button. */
const topBar = () => screen.getByRole('button', { name: 'Menu' }).closest<HTMLElement>('.ui-bar')!;
const analyzeToggles = () => screen.queryAllByRole('button', { name: /^Analyze/ }).filter((button) => topBar().contains(button));

/** The mobile shell runs on phones and on wide-but-short windows alike. */
const MOBILE_SHELLS = [PHONE_VIEWPORT, { width: 844, height: 390 }];

describe('mobile analyze toggle', () => {
  it('reports whether analysis is on', async () => {
    // It is the only analysis switch on a phone, and its state lived purely in
    // an accent colour and an underline. The dot inside it is engine status.
    await freshTab();
    await renderApp(PHONE_VIEWPORT);
    const [toggle] = analyzeToggles();
    expect(toggle!.title).toMatch(/^Toggle analysis mode/);
    expect(toggle!.getAttribute('aria-pressed')).toBe(String(useGameStore.getState().isAnalysisMode));

    const before = useGameStore.getState().isAnalysisMode;
    await act(async () => {
      fireEvent.click(toggle!);
    });
    expect(useGameStore.getState().isAnalysisMode).toBe(!before);
    expect(analyzeToggles()[0]!.getAttribute('aria-pressed')).toBe(String(!before));
  }, 20_000);

  it.each(MOBILE_SHELLS)('has one analyze toggle and nothing desktop-only in the top bar at %o', async (viewport) => {
    // TopControlBar renders only in the mobile shell. A duplicate Analyze
    // button, the language switcher and an Open side panel button all sat
    // behind a `!isMobile` there, which is true in that shell on a
    // wide-but-short window.
    await freshTab();
    await renderApp(viewport);

    expect(analyzeToggles()).toHaveLength(1);
    expect(topBar().querySelector('[data-language-switcher]')).toBeNull();
    expect(screen.queryByRole('button', { name: /language:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /side panel/i })).toBeNull();
  }, 20_000);

  it('code rule: TopControlBar has no !isMobile branches, since it only renders in the mobile shell', () => {
    // isMobile is true in both mobile shells (above), so such a branch is dead
    // code no render can show: the duplicate Analyze button, the language
    // switcher and the Open side panel button lay there unnoticed.
    const source = readFileSync('src/components/layout/TopControlBar.tsx', 'utf8');
    expect(source).not.toContain('{!isMobile && (');
    expect(source).not.toContain('LanguageSwitcher');
    expect(source).not.toContain('onOpenSidePanel');
  });

  it('keeps language switching where a phone can reach it', async () => {
    // The drawer carries it, so removing the dead switcher loses nothing.
    await freshTab();
    await renderApp(PHONE_VIEWPORT);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    });

    const language = screen.getByRole('combobox', { name: /Language/ });
    expect(language.id).toBe('menu-app-locale');
    expect(Array.from((language as HTMLSelectElement).options).map((option) => option.value)).toContain('en');
  }, 20_000);
});
