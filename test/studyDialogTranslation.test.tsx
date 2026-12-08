// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GuessMoveModal } from '../src/components/GuessMoveModal';
import { LessonsModal } from '../src/components/LessonsModal';
import { ProGamesModal } from '../src/components/ProGamesModal';
import { ScoreQuizModal } from '../src/components/ScoreQuizModal';
import { guessVerdict } from '../src/utils/guessMove';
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

  it('asks the score quiz’s questions in Chinese and lets the reader pick a side', () => {
    setStoredLocale('zh');
    render(<ScoreQuizModal onClose={noop} />);

    expect(screen.getByRole('heading', { name: '形势判断测验' })).toBeTruthy();
    const leader = screen.getByRole('group', { name: '预测的领先方' });
    const white = [...leader.querySelectorAll('button')].find((button) => button.textContent === '白方')!;
    fireEvent.click(white);
    expect(white.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('领先多少目？')).toBeTruthy();
  });

  it('offers a way in when there is nothing to guess, and grades a guess, in Korean', () => {
    setStoredLocale('ko');
    render(<GuessMoveModal onClose={noop} onBrowseProGames={noop} onOpenSgf={noop} />);

    expect(screen.getByRole('heading', { name: '맞힐 수가 없습니다' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '프로 대국 둘러보기' })).toBeTruthy();
    expect(guessVerdict({ correct: false, distance: 2 }, 'ko').label).toBe('아주 가깝습니다');
    expect(guessVerdict({ correct: true, distance: 0 }).label).toBe('Exact match!');
  });
});
