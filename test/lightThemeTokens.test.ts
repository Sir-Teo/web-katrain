// @vitest-environment happy-dom
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GameAnalysisModal } from '../src/components/GameAnalysisModal';
import { GameReportModal } from '../src/components/GameReportModal';
import { useGameStore } from '../src/store/gameStore';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

/*
 * The scans below are code rules: a fixed palette class in a sheet or modal
 * that is shut is on no screen a browser check can read, so the source is the
 * only place to catch it.
 */

const themedShellFiles = [
  'src/components/AboutDialog.tsx',
  'src/components/AutoSaveRecoveryModal.tsx',
  'src/components/CommandPaletteModal.tsx',
  'src/components/GameAnalysisModal.tsx',
  'src/components/GameReportModal.tsx',
  'src/components/KeyboardHelpModal.tsx',
  'src/components/LibraryPanel.tsx',
  'src/components/NewGameModal.tsx',
  'src/components/SaveToLibraryDialog.tsx',
  'src/components/Timer.tsx',
  'src/components/layout/BottomControlBar.tsx',
  'src/components/layout/MenuDrawer.tsx',
  'src/components/layout/MobileTabBar.tsx',
  'src/components/layout/RightPanel.tsx',
  'src/components/layout/TopControlBar.tsx',
  'src/components/layout/ui.tsx',
] as const;

/**
 * Files whose text is on screen in the app itself, so its contrast is whatever
 * the active theme makes it. GameReportModal is deliberately absent: its PDF
 * section draws on paper, where a fixed palette colour is the right answer and
 * a theme token would be the wrong one.
 */
const onScreenShellFiles = [
  'src/components/LibraryPanel.tsx',
  'src/components/PhotoBoardModal.tsx',
  'src/components/SettingsModal.tsx',
  'src/components/layout/BottomControlBar.tsx',
  'src/components/layout/MenuDrawer.tsx',
  'src/components/layout/MobileTabBar.tsx',
  'src/components/layout/RightPanel.tsx',
  'src/components/layout/TopControlBar.tsx',
  'src/components/layout/ui.tsx',
] as const;

const TAILWIND_TEXT_COLOUR = /\btext-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;

let removeStyles: (() => void) | null = null;
afterEach(() => {
  cleanup();
  removeStyles?.();
  removeStyles = null;
  delete document.documentElement.dataset.uiTheme;
});

describe('on-screen text takes its colour from the theme', () => {
  it('code rule: the shell names no fixed palette colour for text', () => {
    /**
     * Every one of these was picked while looking at the dark theme, and each
     * was unreadable on the light one. Measured against the light theme's own
     * surfaces: teal-400 on the More Controls sheet at 1.78:1, rose-400 on the
     * Settings errors at 2.57:1, rose-500 on Resign at 3.51:1 -- against 4.5:1
     * for body text. The tokens they moved to measure 5.7 and 6.0, because the
     * light palette was tuned for exactly this.
     *
     * The audit in the viewport sweep never saw them: it reads visible text,
     * and a sheet or a modal that is shut has none.
     */
    const offenders: string[] = [];
    for (const file of onScreenShellFiles) {
      for (const match of readFileSync(file, 'utf8').matchAll(TAILWIND_TEXT_COLOUR)) {
        offenders.push(`${file}: ${match[0]}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('still has the tokens those colours moved to, in every theme', () => {
    removeStyles = applyAppStylesheets();
    const tokens = ['--ui-accent', '--ui-danger', '--ui-danger-soft', '--ui-warning'];
    const valuesIn = (theme: string) => {
      document.documentElement.dataset.uiTheme = theme;
      const style = getComputedStyle(document.documentElement);
      return tokens.map((token) => style.getPropertyValue(token).trim());
    };
    const byTheme = Object.fromEntries(['noir', 'kaya', 'studio', 'light'].map((theme) => [theme, valuesIn(theme)]));
    for (const [theme, values] of Object.entries(byTheme)) {
      values.forEach((value, index) => expect(value, `${tokens[index]} in ${theme}`).not.toBe(''));
    }
    // The light palette is its own, tuned for light surfaces.
    expect(byTheme.light![0]).not.toBe(byTheme.noir![0]);
    expect(byTheme.light![1]).not.toBe(byTheme.noir![1]);
  });
});

describe('light theme shell tokens', () => {
  it('code rule: the stylesheets fetch no fonts from the network', () => {
    const css = [
      readFileSync('src/index.css', 'utf8'),
      readFileSync('src/components/dashboard/dashboard.css', 'utf8'),
    ].join('\n');

    expect(css).not.toContain('fonts.googleapis.com');
    expect(css).not.toContain('fonts.gstatic.com');
  });

  it('keeps app fonts local and offline-safe', () => {
    removeStyles = applyAppStylesheets();
    const root = getComputedStyle(document.documentElement);
    const sans = root.getPropertyValue('--ui-font').trim();
    expect(sans).toMatch(/^Inter, ui-sans-serif,/);
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toContain("url('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')");
    expect(css).toContain('font-display: swap');
    expect(root.getPropertyValue('--ui-font-mono').trim()).toMatch(/^ui-monospace,/);
    // The dashboard aliases its font tokens onto the shared --ui-* stacks so
    // there is a single, offline-safe definition.
    const dashboard = document.body.appendChild(document.createElement('div'));
    dashboard.className = 'wk-dashboard';
    const style = getComputedStyle(dashboard);
    expect(style.getPropertyValue('--sans').trim()).toBe(sans);
    expect(style.getPropertyValue('--mono').trim()).toBe(root.getPropertyValue('--ui-font-mono').trim());
    dashboard.remove();
  });

  it('code rule: shared shell hover text uses theme tokens instead of hard white', () => {
    for (const file of themedShellFiles) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('hover:text-white');
    }
  });

  it('code rule: timer surfaces use theme tokens instead of hard dark slate', () => {
    const timer = readFileSync('src/components/Timer.tsx', 'utf8');

    expect(timer).not.toContain('bg-slate-900');
    expect(timer).not.toContain('bg-slate-800');
    expect(timer).not.toContain('border-slate-700');
    expect(timer).not.toContain('text-slate-100');
    expect(timer).not.toContain('text-slate-200');
  });

  it('code rule: navigation metadata uses theme tokens', () => {
    const navigationFiles = [
      'src/components/layout/BottomControlBar.tsx',
      'src/components/layout/RightPanel.tsx',
    ];

    for (const file of navigationFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toContain('text-slate-500');
      expect(source, file).not.toContain('text-slate-600');
      expect(source, file).not.toContain('bg-slate-950');
      expect(source, file).not.toContain('text-slate-900');
      expect(source, file).not.toContain('font-semibold text-white');
    }
  });

  it('code rule: board analysis overlays use theme tokens', () => {
    const board = readFileSync('src/components/GoBoard.tsx', 'utf8');

    expect(board).not.toContain('bg-slate-900 text-white');
    expect(board).not.toContain('border-slate-700/50');
  });

  it('keeps the game analysis dialog\'s secondary action on theme text', () => {
    render(createElement(GameAnalysisModal, { onClose: () => undefined }));
    const cancel = [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Cancel')!;
    expect(cancel.classList.contains('text-[var(--ui-text)]')).toBe(true);
    expect(cancel.classList.contains('border-[var(--ui-border)]')).toBe(true);
    for (const button of document.querySelectorAll('[role="dialog"] button')) {
      expect(button.classList.contains('text-white'), button.textContent ?? '').toBe(false);
    }
  });

  /** The report as rendered over a reviewed game, split into its two documents. */
  const renderReport = () => {
    loadReviewedGameIntoStore();
    act(() => useGameStore.getState().navigateEnd());
    render(createElement(GameReportModal, { onClose: () => undefined, setReportHoverMove: () => undefined }));
    const printDoc = document.querySelector<HTMLElement>('[data-report-print="true"]')!;
    const classesOf = (elements: Iterable<Element>) =>
      new Set([...elements].flatMap((element) => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)));
    const interactive = [...document.querySelectorAll('[class]')].filter((element) => !printDoc.contains(element));
    return { printDoc, interactiveClasses: classesOf(interactive) };
  };

  it('keeps the interactive game report chrome on theme tokens', () => {
    // The paper copy (the print document) keeps a fixed palette on purpose.
    const { interactiveClasses } = renderReport();
    const hardDark = [...interactiveClasses].filter((name) =>
      /^(hover:)?(bg|border|text)-(slate|gray)-\d{2,3}(\/\d+)?$/.test(name) || name === 'text-white');
    expect(hardDark).toEqual([]);
    expect(interactiveClasses.has('game-report-player-swatch--black')).toBe(true);
    expect(interactiveClasses.has('game-report-histogram-bar--black')).toBe(true);
  });

  it('keeps the game report PV tree on theme tokens', () => {
    const { printDoc } = renderReport();
    const nodes = [...printDoc.querySelectorAll('.pdf-tree-node')];
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.classList.contains('text-[var(--ui-text-muted)]')).toBe(true);
      expect(node.getAttribute('class')).not.toMatch(/slate/);
    }
  });
});
