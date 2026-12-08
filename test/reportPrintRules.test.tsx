// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameReportModal } from '../src/components/GameReportModal';
import { useGameStore } from '../src/store/gameStore';
import type { GameNode } from '../src/types';
import { parseSgf } from '../src/utils/sgf';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

type HappyWindow = Window & { happyDOM: { settings: { device: { mediaType: string } } } };
const setMediaType = (mediaType: 'print' | 'screen') => {
  (window as unknown as HappyWindow).happyDOM.settings.device.mediaType = mediaType;
};

const s = () => useGameStore.getState();
const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/** The shared twelve-move game, analysed: two critical swings and a recovery. */
function openReviewedGame() {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`)
    .join('');
  act(() => {
    s().loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]${moves})`));
  });
  const line: GameNode[] = [s().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = node.analysis;
  });
  act(() => {
    s().jumpToNode(line[line.length - 1]!);
  });
}

/** Every font-family the report's print stylesheet declares, read from the parsed sheet. */
function printFontFamilies(): string[] {
  const families: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of [...rules]) {
      if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
      const family = (rule as CSSStyleRule).style?.getPropertyValue('font-family');
      if (family) families.push(family);
    }
  };
  for (const sheet of [...document.styleSheets]) walk(sheet.cssRules);
  return families;
}

beforeEach(() => {
  act(() => {
    s().resetGame();
  });
  openReviewedGame();
  setMediaType('print');
});

afterEach(() => {
  cleanup();
  setMediaType('screen');
});

const renderReport = () => render(<GameReportModal onClose={() => undefined} setReportHoverMove={() => undefined} />);

describe('the report print stylesheet reaches what it describes', () => {
  it('keeps each critical swing and recovery row together across a page break', () => {
    // The rule had one occurrence in the file -- its own definition -- so a
    // page boundary could fall through a critical swing or a recovery,
    // splitting a move number from its numbers.
    renderReport();
    const printed = document.querySelector<HTMLElement>('[data-report-print="true"]')!;
    const rows = ['Critical Swings', 'Best Recoveries'].flatMap((title) => {
      const heading = [...printed.querySelectorAll('.pdf-section-title')].find((node) => node.textContent === title)!;
      return [...heading.nextElementSibling!.children] as HTMLElement[];
    });
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.textContent).toMatch(/^Move \d+/);
      expect(getComputedStyle(row).getPropertyValue('break-inside')).toBe('avoid');
    }
  });

  it('names a font that will actually render', () => {
    // This app ships no web font and loads none; a name that cannot resolve
    // described a fallback as though it were a choice.
    renderReport();
    expect(screen.getAllByText('Critical Swings').length).toBeGreaterThan(0);
    const families = printFontFamilies();
    expect(families.length).toBeGreaterThan(0);
    for (const family of families) {
      expect(family, family).toMatch(/Times New Roman|serif|sans-serif|monospace|var\(--/);
      expect(family, family).not.toMatch(/Source Serif/);
    }
  });

  it('code rule: no web font is fetched, by the stylesheets or the report', () => {
    // The reason the name above could never resolve, held where the print
    // rule can see it.
    renderReport();
    const reportSheet = [...document.head.querySelectorAll('style')].map((style) => style.textContent ?? '').join('\n');
    expect(reportSheet).toContain('@media print');
    for (const sheet of [readFileSync('src/index.css', 'utf8'), readFileSync('src/components/dashboard/dashboard.css', 'utf8'), reportSheet]) {
      expect(sheet).not.toContain('fonts.googleapis.com');
      expect(sheet).not.toContain('fonts.gstatic.com');
      expect(sheet).not.toContain('@font-face');
    }
  });
});
