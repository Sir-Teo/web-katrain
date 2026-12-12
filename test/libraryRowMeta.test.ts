// @vitest-environment happy-dom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { libraryDisplayName, libraryNameRepeatsPlayers, type LibraryFile, type LibraryFolder } from '../src/utils/library';
import { tagsFromResult } from '../src/utils/narrativeTags';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { renderLibraryPanel } from './helpers/libraryDom';
import { resetViewport, setViewport } from './helpers/viewport';

const AT = Date.UTC(2026, 0, 1);
const game = (id: string, name: string, result?: string): LibraryFile => {
  const sgf = `(;GM[1]FF[4]SZ[9]${result ? `RE[${result}]` : ''};B[ee];W[cc])`;
  return {
    id, name, type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
    sgf, moveCount: 2, size: sgf.length, metadata: {},
  };
};
const folder = (id: string, name: string): LibraryFolder =>
  ({ id, name, type: 'folder', parentId: null, createdAt: AT, updatedAt: AT });
const metaOf = (container: HTMLElement, name: string) =>
  container.querySelector(`[data-library-row-name="${name}"] .library-tree-node-meta`)!.textContent ?? '';

let removeStyles: (() => void) | null = null;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  removeStyles?.();
  removeStyles = null;
  resetViewport();
});

describe('libraryNameRepeatsPlayers', () => {
  it('spots the pair an imported record leads with', () => {
    expect(
      libraryNameRepeatsPlayers('Gu Li vs Lee Sedol - 10th LG Cup, semi-final', 'Gu Li', 'Lee Sedol')
    ).toBe(true);
  });

  it('ignores case and surrounding whitespace on the names', () => {
    expect(libraryNameRepeatsPlayers('gu li VS lee sedol', '  Gu Li ', ' Lee Sedol ')).toBe(true);
  });

  it('keeps the meta line when the name says something else', () => {
    expect(libraryNameRepeatsPlayers('Tuesday review', 'Gu Li', 'Lee Sedol')).toBe(false);
    expect(libraryNameRepeatsPlayers('Lee Sedol vs Gu Li', 'Gu Li', 'Lee Sedol')).toBe(false);
  });

  it('keeps the meta line when either player is unknown', () => {
    expect(libraryNameRepeatsPlayers('Gu Li vs White', 'Gu Li', undefined)).toBe(false);
    expect(libraryNameRepeatsPlayers('Black vs Lee Sedol', '  ', 'Lee Sedol')).toBe(false);
  });
});

describe('library file row layout', () => {
  it('only hides an exact trailing date repeated in the metadata, preserving the original title', async () => {
    const title = 'Friday game (2025-12-12)';
    expect(libraryDisplayName(title)).toBe(title);
    expect(libraryDisplayName(title, '2025-12-13')).toBe(title);
    expect(libraryDisplayName('Friday (2025)', '2025')).toBe('Friday (2025)');
    const file = game('dated', title);
    file.sgf = file.sgf.replace('SZ[9]', 'SZ[9]DT[2025-12-12]');
    const { container } = await renderLibraryPanel([file]);
    const node = container.querySelector('.library-tree-node-name')!;
    expect(node.textContent).toBe('Friday game');
    expect(node.getAttribute('title')).toBe(title);
    expect(metaOf(container, title)).toContain('2025-12-12');
  });

  it('stacks the name above the meta line so the name is never squeezed out', async () => {
    // Side by side, the meta line refused to shrink (flex-shrink: 0) and the
    // name collapsed to between 0 and 29px in a 320px desktop panel, which is
    // the only part of the row that says which game it is.
    setViewport(1280, 800);
    removeStyles = applyAppStylesheets();
    const { container } = await renderLibraryPanel([game('a', 'Game A')], { loadedFileId: 'a', loadedFileDirty: true });
    const row = container.querySelector<HTMLElement>('[data-library-row-name="Game A"]')!;
    const style = (selector: string) => getComputedStyle(row.querySelector(selector)!);
    const place = (selector: string) => [style(selector).gridColumn, style(selector).gridRow];

    const rowStyle = getComputedStyle(row);
    expect(rowStyle.display).toBe('grid');
    expect(rowStyle.gridTemplateColumns).toBe('auto 16px minmax(0, 1fr) auto auto');
    expect(rowStyle.gridTemplateRows).toBe('auto auto');
    // The name spans to the row's end: sharing a column track with the hover
    // actions cut it to two letters on the row being pointed at.
    expect(place('.library-tree-node-name')).toEqual(['3 / -1', '1']);
    expect(place('.library-tree-node-meta')).toEqual(['3', '2']);
    expect(style('.library-tree-node-meta').textOverflow).toBe('ellipsis');
    // The hover actions and the unsaved badge take their own columns on the
    // meta line, which truncates to make room for them.
    expect(place('.library-dirty-indicator')).toEqual(['4', '2']);
    expect(place('.library-tree-node-actions')).toEqual(['5', '2']);
  });
});

describe('the result in a library row', () => {
  it('prints the result, which the row stored and never showed', async () => {
    // `extractLibraryMetadata` has always read RE into `metadata.result`, and
    // the row only ever fed it to `tagsFromResult`. Measured on a saved game:
    // "Game 8 - 2026-09-03 - 10 moves - 0.2 KB", with no sign of who won.
    const { container } = await renderLibraryPanel([game('a', 'Game A', 'W+7.5')]);
    expect(metaOf(container, 'Game A')).toContain('W+7.5');
    // The same line is the row's tooltip.
    const meta = container.querySelector('[data-library-row-name="Game A"] .library-tree-node-meta')!;
    expect(meta.getAttribute('title')).toContain('W+7.5');
  });

  it('drops only the tags that restate the result', async () => {
    // A plain margin produces no tag at all, which is why an ordinary game
    // showed nothing: the row depended entirely on the narrative chips.
    expect(tagsFromResult('W+7.0')).toEqual([]);
    // These three say what the result string already says.
    expect(tagsFromResult('W+R').map((tag) => tag.id)).toEqual(['resign']);
    expect(tagsFromResult('W+T').map((tag) => tag.id)).toEqual(['time']);
    expect(tagsFromResult('0').map((tag) => tag.id)).toEqual(['draw']);

    const { container } = await renderLibraryPanel([
      game('r', 'Resigned', 'W+R'), game('t', 'On time', 'W+T'), game('d', 'Drawn', '0'),
    ]);
    expect(metaOf(container, 'Resigned')).toContain('W+R');
    expect(metaOf(container, 'Resigned')).not.toContain('Resignation');
    expect(metaOf(container, 'On time')).not.toContain('Time');
    expect(metaOf(container, 'Drawn')).not.toContain('Draw');
  });

  it('keeps the tags that add something the result does not say', async () => {
    const wide = tagsFromResult('B+40.5').map((tag) => tag.id);
    expect(wide).toContain('blowout');
    // and the filter must not reach them
    for (const id of wide) expect(['resign', 'time', 'draw']).not.toContain(id);

    const { container } = await renderLibraryPanel([game('w', 'Rout', 'B+40.5')]);
    expect(metaOf(container, 'Rout')).toContain('B+40.5');
    expect(metaOf(container, 'Rout')).toContain('Blowout');
  });
});

describe('a truncated row name stays readable', () => {
  it('labels both kinds of row for a mouse, not only for a screen reader', async () => {
    // Measured in the browser at the panel's default width: the name box is
    // 191px and a tournament title lays out at 411-462px, so more than half of
    // it is off the end with no way to read the rest. The row's aria-label
    // always carried the full name; hovering it gave nothing.
    const long = 'Gu Li vs Lee Sedol - 10th LG Cup, semi-final, game three of three';
    const { container } = await renderLibraryPanel([folder('f', `${long} (folder)`), game('g', long)]);
    const names = [...container.querySelectorAll<HTMLElement>('.library-tree-node-name')];
    expect(names.map((name) => name.closest('[data-library-row]')!.getAttribute('data-library-row')).sort())
      .toEqual(['file', 'folder']);
    for (const name of names) expect(name.title).toBe(name.textContent);
  });
});
