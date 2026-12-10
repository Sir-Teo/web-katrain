// @vitest-environment happy-dom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';
import { APP_NAME, buildDocumentTitle, gameSubject } from '../src/utils/documentTitle';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

describe('the tab says which game it holds', () => {
  it('falls back to the app name on an untouched board', () => {
    expect(buildDocumentTitle({})).toBe(APP_NAME);
    // "Black vs White" is what every empty board would read as, and says less
    // than the app's own name does.
    expect(buildDocumentTitle({ blackName: '', whiteName: '  ' })).toBe(APP_NAME);
  });

  it('names a loaded game by its players, not its file name', () => {
    // Database files are named for the database: this is how Gu Li against
    // Lee Sedol arrives from Go4Go.
    expect(buildDocumentTitle({
      fileName: '__go4go_20051019_Gu-Li_Lee-Sedol.sgf',
      blackName: 'Gu Li',
      whiteName: 'Lee Sedol',
    })).toBe('Gu Li vs Lee Sedol — Web KaTrain');
    expect(gameSubject({ fileName: 'Teaching Game', blackName: 'Shusaku' })).toBe('Shusaku vs White');
  });

  it('falls back to the file when nobody is named', () => {
    expect(buildDocumentTitle({ fileName: 'Teaching Game', blackName: ' ', whiteName: '' }))
      .toBe('Teaching Game — Web KaTrain');
    expect(gameSubject({ fileName: 'Teaching Game' })).toBe('Teaching Game');
    expect(gameSubject({})).toBe('');
  });

  it('names a game by its players when no file is open', () => {
    expect(buildDocumentTitle({ blackName: 'Shusaku', whiteName: 'Gennan' }))
      .toBe('Shusaku vs Gennan — Web KaTrain');
  });

  it('fills in the missing side rather than dropping it', () => {
    expect(buildDocumentTitle({ blackName: 'Shusaku' })).toBe('Shusaku vs White — Web KaTrain');
    expect(buildDocumentTitle({ whiteName: 'Gennan' })).toBe('Black vs Gennan — Web KaTrain');
  });

  it('marks unsaved work the way an editor does', () => {
    expect(buildDocumentTitle({ fileName: 'Teaching Game', dirty: true }))
      .toBe('• Teaching Game — Web KaTrain');
    // Nothing to be dirty about when there is nothing to name.
    expect(buildDocumentTitle({ dirty: true })).toBe(APP_NAME);
  });

  it('flattens what an SGF can put in a name field', () => {
    expect(buildDocumentTitle({ fileName: '  Two\n\tLines  ' })).toBe('Two Lines — Web KaTrain');
  });

  it('elides a name long enough to push the app name out of the title', () => {
    const title = buildDocumentTitle({ fileName: 'x'.repeat(200) });
    expect(title.endsWith(`… — ${APP_NAME}`)).toBe(true);
    expect(title.length).toBeLessThan(80);
  });
});

describe('the app keeps the tab in step', () => {
  // A game one test leaves behind would be restored into the next.
  beforeEach(freshTab);
  afterEach(cleanup);

  it('retitles on the players, the file and the dirty flag', async () => {
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9]PB[Shusaku]PW[Gennan])')));
    await renderApp();
    expect(document.title).toBe('Shusaku vs Gennan — Web KaTrain');

    // An edit makes the game unsaved, which the tab shows the way an editor does.
    act(() => useGameStore.getState().playMove(2, 2));
    await waitFor(() => expect(document.title).toBe('• Shusaku vs Gennan — Web KaTrain'));

    // A player renamed in the game info follows into the tab.
    act(() => useGameStore.getState().setRootProperty('PW', 'Inoue Gennan'));
    await waitFor(() => expect(document.title).toBe('• Shusaku vs Inoue Gennan — Web KaTrain'));
  });

  it('goes back to the app name for an untouched board', async () => {
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9])')));
    await renderApp();
    expect(document.title).toBe(APP_NAME);
  });
});
