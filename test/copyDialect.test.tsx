// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';
import { useGameStore } from '../src/store/gameStore';
import { getKaTrainEvalColors } from '../src/utils/katrainTheme';

const collectSourceFiles = (dir: string): string[] => {
  const files: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectSourceFiles(path));
    else if (/\.tsx?$/.test(path) && !path.endsWith('.test.ts')) files.push(path);
  }

  return files;
};

/** Comments are prose for us, not for the reader, and may say what they like. */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const STRING_LITERAL = /'([^'\\\n]{4,})'|"([^"\\\n]{4,})"|`([^`\\\n]{4,})`/g;

// Only literals containing a space: a lone identifier is a key or a class name,
// never a sentence someone reads.
const prose = (source: string): { text: string; index: number }[] =>
  [...stripComments(source).matchAll(STRING_LITERAL)]
    .map((match) => ({ text: (match[1] ?? match[2] ?? match[3])!, index: match.index! }))
    .filter(({ text }) => text.includes(' '));

const BRITISH = [
  'analysed', 'analysing', 'colour', 'colours', 'coloured', 'grey', 'cancelled',
  'behaviour', 'centre', 'favourite', 'recognise', 'customise', 'organise',
  'licence', 'defence',
];

const sources = collectSourceFiles('src').map((path) => ({ path, source: readFileSync(path, 'utf8') }));

afterEach(cleanup);

describe('user-facing copy keeps one dialect', () => {
  it('code rule: no prose string literal in src/ uses a British spelling', () => {
    // Measured before the fix: "analyzed" appeared in 22 strings and
    // "analysed" in 4; "Import canceled." shipped alongside "OGS request
    // cancelled."; "Swap traced stone colors" alongside a lesson about "one
    // colour". Nothing was wrong with either spelling -- only with using both.
    const offenders = sources.flatMap(({ path, source }) =>
      prose(source).flatMap(({ text, index }) =>
        BRITISH.filter((word) => new RegExp(`\\b${word}\\b`, 'i').test(text)).map(
          (word) => `${path}:${stripComments(source).slice(0, index).split('\n').length} ${word} in "${text.slice(0, 60)}"`,
        ),
      ),
    );

    expect(offenders).toEqual([]);
  });

  it('code rule: no prose string literal in src/ writes a plural as (s)', () => {
    // One string in the app wrote "Moved 3 item(s); skipped 1 invalid move(s)."
    // while the line directly below it wrote "Moved 3 selected items." — the
    // same action, reported two ways, and the only "(s)" anywhere. It also used
    // "move" as a noun for a drag in an app where a move is a stone.
    const offenders = sources.flatMap(({ path, source }) =>
      prose(source)
        .filter(({ text }) => /\b[a-z]+\(s\)/i.test(text))
        .map(({ text, index }) =>
          `${path}:${stripComments(source).slice(0, index).split('\n').length} "${text.slice(0, 60)}"`),
    );

    expect(offenders, 'write the plural out: `${n} item${n === 1 ? \'\' : \'s\'}`').toEqual([]);
  });

  it('code rule: the sweep reads enough prose to be checking anything', () => {
    // Without this the assertion above passes on a literal matcher that broke.
    const total = sources.reduce((count, { source }) => count + prose(source).length, 0);

    expect(total).toBeGreaterThanOrEqual(500);
  });

  it('leaves the stored trainer theme value spelled as KaTrain stores it', () => {
    // This one is a persisted setting shared with KaTrain, not copy. Only the
    // option's visible text was Americanised; renaming the value would drop
    // the saved preference of anyone already using it.
    useGameStore.getState().updateSettings({ trainerTheme: 'theme:normal' });
    render(<SettingsModal onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('tab', { name: /analysis/i }));
    const select = document.querySelector<HTMLSelectElement>('#settings-analysis-evaluation-theme')!;
    const option = Array.from(select.options).find((item) => item.textContent === 'Red/Green colorblind');
    expect(option?.value).toBe('theme:red-green-colourblind');

    fireEvent.change(select, { target: { value: option!.value } });
    expect(useGameStore.getState().settings.trainerTheme).toBe('theme:red-green-colourblind');
    // And the board reads that stored value as its colour-blind palette.
    expect(getKaTrainEvalColors('theme:red-green-colourblind')).not.toEqual(getKaTrainEvalColors('theme:normal'));
  });
});
