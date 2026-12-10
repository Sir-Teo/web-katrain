// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { withFailureReason } from '../src/utils/importSummary';
import { parseSgf } from '../src/utils/sgf';
import { renderLayout } from './helpers/layoutDom';

/** What the parser actually throws for a file someone might really open. */
const reasonFor = (sgf: string): unknown => {
  try {
    parseSgf(sgf);
    return null;
  } catch (error) {
    return error;
  }
};

describe('withFailureReason', () => {
  it('says why, using the parser own words', () => {
    const error = reasonFor('(;GM[1]FF[4]SZ[19];B[zz])');

    expect(error, 'the sample should not parse').toBeTruthy();
    const message = withFailureReason('Could not open "game.sgf".', error);
    expect(message.startsWith('Could not open "game.sgf". ')).toBe(true);
    expect(message).toContain('Invalid SGF');
    expect(message.endsWith('.')).toBe(true);
  });

  it('does not double the full stop the reason already has', () => {
    expect(withFailureReason('Could not open it.', new Error('The file is empty.')))
      .toBe('Could not open it. The file is empty.');
  });

  it('says the plain thing when there is nothing to add', () => {
    expect(withFailureReason('Could not open it.', null)).toBe('Could not open it.');
    expect(withFailureReason('Could not open it.', new Error('   '))).toBe('Could not open it.');
    expect(withFailureReason('Could not open it.', 'a string, not an Error'))
      .toBe('Could not open it.');
  });
});

describe('a failure toast says why', () => {
  it('names the reason when a chosen game file will not open', async () => {
    // "Could not open" alone cannot tell a corrupt file from a broken app.
    const { container } = await renderLayout();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]:not([multiple])')!;
    const file = new File(['(;GM[1]FF[4]SZ[19];B[zz])'], 'game.sgf', { type: 'application/x-go-sgf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    fireEvent.change(input);

    await waitFor(() => expect(document.body.textContent).toContain('Could not open "game.sgf".'));
    expect(document.body.textContent).toMatch(/Could not open "game\.sgf"\. Invalid SGF/);
  }, 30_000);
});

describe('Layout never catches an error, toasts, and drops the reason', () => {
  it('code rule: Layout leaves no error caught, announced, and explained away', () => {
    // Every one of these threw the reason away and said only that something had
    // failed, which cannot tell a corrupt file from a broken app, or a full
    // disk from a bug. Each of the shell's failure toasts is a different path
    // (a share link, a library save, a dropped file, a photo import...); this
    // rule holds them all to the one above.
    const layout = readFileSync('src/components/Layout.tsx', 'utf8');
    const bare = [...layout.matchAll(/\} catch \{\s*\n\s*([^\n]*toast(?:Open)?\([^\n]*)/g)]
      .map((match) => match[1]!.trim())
      .filter((line) => !line.includes('withFailureReason') && !line.includes('error instanceof Error'));

    expect(bare, 'these catch an error and drop it').toEqual([]);
    expect((layout.match(/withFailureReason\(/g) ?? []).length).toBeGreaterThanOrEqual(12);
  });
});
