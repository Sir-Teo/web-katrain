// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NotificationToast } from '../src/components/layout/NotificationToast';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { currentTranslator } from '../src/i18n/useT';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['zh', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

describe('toasts in the reader’s language', () => {
  it('labels the toast’s own buttons and its kind in Korean', () => {
    setStoredLocale('ko');
    const onUndo = vi.fn();
    const onClose = vi.fn();
    render(
      <NotificationToast
        notification={{ message: '편집했습니다.', type: 'error', undoable: true }}
        onClose={onClose}
        onUndo={onUndo}
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('오류: 편집했습니다.');
    fireEvent.click(screen.getByRole('button', { name: '실행 취소' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '알림 복사' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '알림 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the English labels', () => {
    render(<NotificationToast notification={{ message: 'Saved.', type: 'success' }} onClose={() => undefined} />);

    expect(screen.getByRole('status').textContent).toContain('Success: Saved.');
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeTruthy();
  });

  it('words a message raised outside a render in the language chosen at that moment', () => {
    // A store's or an event handler's toast reads the locale when it is raised.
    const announce = (games: number, puzzles: number) => {
      const t = currentTranslator();
      return t.sentences(
        t.plural('toast.batchFinished', games, { count: games }),
        puzzles > 0 && t.plural('toast.batchPuzzles', puzzles, { count: puzzles })
      );
    };

    expect(announce(1, 0)).toBe('Batch review finished 1 game.');
    expect(announce(3, 2)).toBe('Batch review finished 3 games. 2 new puzzles added to Practice.');

    setStoredLocale('zh');
    // Chinese sentences run on without a space between them.
    expect(announce(3, 2)).toBe('批量复盘已完成 3 局。已将 2 道新题加入练习。');

    setStoredLocale('ko');
    expect(announce(3, 0)).toBe('일괄 복기를 3판 마쳤습니다.');
  });

  it('falls back to English for a language whose words have not arrived', () => {
    setStoredLocale('ja');
    // The Japanese catalog was never loaded in this file.
    expect(currentTranslator()('toast.copiedSgf')).toBe('Copied SGF to clipboard.');
  });
});
