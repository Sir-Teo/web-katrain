// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AnalysisCacheClearConfirmModal } from '../src/components/AnalysisCacheClearConfirmModal';
import { KeyboardHelpModal } from '../src/components/KeyboardHelpModal';
import { PasteSgfModal } from '../src/components/PasteSgfModal';
import { ResignConfirmModal } from '../src/components/ResignConfirmModal';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

const noop = () => undefined;

beforeAll(async () => {
  await Promise.all((['zh', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

describe('dialogs in the reader’s language', () => {
  it('sets the keyboard help footer’s keys where Japanese puts them', () => {
    setStoredLocale('ja');
    const { container } = render(<KeyboardHelpModal onClose={noop} />);

    expect(screen.getByRole('dialog', { name: 'キーボードショートカット' })).toBeTruthy();
    const footer = container.querySelector('.mobile-shortcut-hint span')!;
    const keys = [...footer.querySelectorAll('kbd')].map((kbd) => kbd.textContent);
    expect(keys).toHaveLength(2);
    // The keys come first in Japanese, and the sentence reads around them.
    expect(footer.textContent).toBe(`${keys[0]} または ${keys[1]} で閉じます`);

    // The pointer rows are searched in the language they are shown in.
    fireEvent.change(screen.getByRole('searchbox', { name: 'ショートカットを検索' }), { target: { value: 'ピンチ' } });
    expect(screen.getByText('タッチ画面で盤を拡大縮小')).toBeTruthy();
  });

  it('keeps the English footer word order', () => {
    const { container } = render(<KeyboardHelpModal onClose={noop} />);
    const footer = container.querySelector('.mobile-shortcut-hint span')!;
    const keys = [...footer.querySelectorAll('kbd')].map((kbd) => kbd.textContent);
    expect(footer.textContent).toBe(`Press ${keys[0]} or ${keys[1]} to close`);
  });

  it('tells a Korean reader what a pasted OGS link will do', () => {
    setStoredLocale('ko');
    render(<PasteSgfModal onClose={noop} onSubmit={async () => 'failed'} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'SGF 텍스트 또는 OGS 대국 URL' }), {
      target: { value: 'https://online-go.com/game/12345' },
    });
    expect(screen.getByText('OGS 대국을 찾았습니다(번호: 12345). Online-Go에서 공개 SGF를 내려받습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '붙여넣은 SGF 또는 OGS URL 열기' })).toBeTruthy();
  });

  it('names the resigning side in Chinese', () => {
    setStoredLocale('zh');
    render(<ResignConfirmModal player="white" onCancel={noop} onConfirm={noop} />);

    expect(screen.getByRole('dialog', { name: '认输' })).toBeTruthy();
    expect(screen.getByText('白方认输。黑中盘胜。')).toBeTruthy();
    expect(screen.getByText('结果：B+R')).toBeTruthy();
    expect(screen.getByRole('button', { name: '以白方认输' })).toBeTruthy();
  });

  it('counts the cached analyses it will clear', () => {
    setStoredLocale('zh');
    render(<AnalysisCacheClearConfirmModal count={3} onCancel={noop} onConfirm={noop} />);
    expect(screen.getByRole('button', { name: '清除 3 条缓存的分析' })).toBeTruthy();

    cleanup();
    setStoredLocale('en');
    render(<AnalysisCacheClearConfirmModal count={1} onCancel={noop} onConfirm={noop} />);
    expect(screen.getByRole('button', { name: 'Clear 1 cached analysis' })).toBeTruthy();
  });
});
