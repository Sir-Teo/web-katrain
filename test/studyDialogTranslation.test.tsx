// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LessonsModal } from '../src/components/LessonsModal';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

const noop = () => undefined;

beforeAll(async () => {
  await Promise.all((['zh', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

describe('study dialogs in the reader’s language', () => {
  it('searches the pro game library and says when nothing matches, in Korean', () => {
    setStoredLocale('ko');
    render(<ProGamesModal onClose={noop} onLoadGame={noop} />);

    expect(screen.getByRole('heading', { name: '프로 기보 라이브러리' })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '프로 기보 검색' }), { target: { value: 'zzzz-no-such-player' } });
    expect(screen.getByText('‘zzzz-no-such-player’와(과) 일치하는 대국이 없습니다.')).toBeTruthy();
    expect(screen.getByText('대국을 고르세요')).toBeTruthy();
  });

  it('walks a lesson’s steps with Chinese controls', () => {
    setStoredLocale('zh');
    render(<LessonsModal onClose={noop} />);

    expect(screen.getByRole('button', { name: '关闭课程' })).toBeTruthy();
    // Open the first lesson; the step counter and the way back are Chinese.
    const firstLesson = screen.getAllByRole('button').find((button) => button.closest('li'));
    fireEvent.click(firstLesson!);
    expect(screen.getByText(/^第 1 步，共 \d+ 步$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '课程' })).toBeTruthy();
  });
});
