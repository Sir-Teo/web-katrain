// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KifuPrintModal } from '../src/components/KifuPrintModal';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { setMediaType } from './helpers/viewport';

describe('KifuPrintModal actions', () => {
  it('explains why printing is unavailable before the game has moves', () => {
    useGameStore.getState().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });

    render(<KifuPrintModal onClose={() => undefined} />);
    const html = document.body.innerHTML;
    cleanup();

    expect(html).toContain('No moves to print yet.');
    expect(html).toContain('aria-label="No moves to print"');
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain('disabled:cursor-not-allowed');
  });

  describe('on paper', () => {
    beforeEach(() => {
      act(() => {
        // Six moves, the last retaking the corner Black 1 was captured from.
        useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9];B[aa];W[ba];B[ii];W[ab];B[hh];W[aa])'));
        useGameStore.getState().navigateEnd();
      });
    });
    afterEach(() => {
      cleanup();
      setMediaType('screen');
      document.querySelectorAll('[data-app-root]').forEach((el) => el.remove());
    });

    /** The modal over an app root, laid out for print. */
    const renderForPrint = () => {
      const app = document.createElement('div');
      app.dataset.appRoot = 'true';
      document.body.prepend(app);
      render(<KifuPrintModal onClose={() => undefined} />);
      setMediaType('print');
      return { app, style: (selector: string) => getComputedStyle(document.querySelector(selector)!) };
    };

    it('gives the printed figure the whole page instead of half of it', () => {
      // The preview sets two diagrams to a row so it stays scannable, and that
      // column count followed them onto paper: each figure printed at ~350px in
      // the left half of an A4 page, beside `break-after: page`, which was
      // already asking for one diagram per page. Print takes a single column.
      const { style } = renderForPrint();
      expect(document.querySelector('.kifu-diagram-grid')!.className).toContain('sm:grid-cols-2');
      expect(style('.kifu-diagram-grid').gridTemplateColumns).toBe('1fr');

      // maxPx is a cap on a `width: 100%` board, so the ~350px preview column
      // still governs there; it is the printed page's column this frees.
      const board = document.querySelector<SVGElement>('svg[aria-label^="Kifu diagram"]')!;
      expect(board.style.maxWidth).toBe('720px');
    });

    it('prints every diagram rather than the first screenful of the dialog', () => {
      // Hidden with `visibility`, the app still held the dialog inside its fixed
      // overlay and 92dvh scroller: a three-diagram game printed one page.
      const { app, style } = renderForPrint();
      const overlay = document.querySelector('.kifu-print-overlay')!;
      expect(overlay.parentElement).toBe(document.body);
      expect(getComputedStyle(app).display).toBe('none');
      expect(getComputedStyle(app).visibility).not.toBe('hidden');
      expect(style('.kifu-print-overlay').position).toBe('static');
      expect(style('.kifu-scroll').maxHeight).toBe('none');
      expect(style('.kifu-scroll').overflow).toBe('visible');
    });
  });
});
