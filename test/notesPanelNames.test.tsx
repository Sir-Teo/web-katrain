// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { parseSgf } from '../src/utils/sgf';

/**
 * The note panel's text size buttons and its empty note, named with the words
 * they show in every language, so a voice command reading the tooltip or the
 * printed words finds them.
 */

const s = () => useGameStore.getState();
const initialSettings = s().settings;

const setStoredLocale = (appLocale: AppLocaleId) =>
  act(() => useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } })));

const renderNotes = (sgf: string) => {
  act(() => s().loadGame(parseSgf(sgf)));
  act(() => s().navigateEnd());
  render(<NotesPanel showInfo={false} detailed={false} showNotes showShapeCoach={false} />);
};

beforeAll(async () => {
  await Promise.all((['ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

beforeEach(() => {
  localStorage.clear();
  act(() => {
    s().resetGame();
    useGameStore.setState({ settings: initialSettings });
  });
});

afterEach(() => {
  cleanup();
  act(() => useGameStore.setState({ settings: initialSettings }));
});

describe('the note panel names its controls with the words it shows', () => {
  it.each([
    ['en', 'Smaller note text', 'Larger note text', 'Add a note'],
    ['ja', 'メモの文字を小さく', 'メモの文字を大きく', 'メモを追加'],
    ['ko', '메모 글자 작게', '메모 글자 크게', '메모 추가'],
  ] as const)('in %s', (locale, smaller, larger, addNote) => {
    setStoredLocale(locale);
    renderNotes('(;GM[1]FF[4]SZ[9];B[ee]C[Corner first])');
    // An icon button is named with its tooltip.
    for (const tooltip of [smaller, larger]) {
      const button = screen.getByTitle(tooltip);
      expect(button.getAttribute('aria-label')).toBe(tooltip);
    }
    cleanup();

    renderNotes('(;GM[1]FF[4]SZ[9];B[ee])');
    const empty = document.querySelector<HTMLElement>('[data-note-preview="true"]')!;
    expect(empty.getAttribute('role')).toBe('button');
    const printed = empty.querySelector('span')!.textContent!;
    expect(printed).toBe(addNote);
    // The name starts with the printed words; the shortcut may follow.
    expect(empty.getAttribute('aria-label')!.startsWith(printed)).toBe(true);
  });
});
