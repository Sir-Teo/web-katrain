// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CameraCaptureModal } from '../src/components/CameraCaptureModal';
import { PhotoBoardModal } from '../src/components/PhotoBoardModal';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId, BoardState } from '../src/types';
import { summarizePhotoBoardDelta } from '../src/utils/photoBoard';

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

const emptyBoard = (size: number): BoardState =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => null));

describe('Board from photo in the reader’s language', () => {
  it('traces a stone and words the diff against the current board in Japanese', () => {
    setStoredLocale('ja');
    render(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        onAddSetupStones={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
        currentBoard={emptyBoard(9)}
      />
    );

    expect(screen.getByRole('dialog', { name: '写真から盤面' })).toBeTruthy();
    const importButton = screen.getByRole('button', { name: '局面を読み込む' });
    expect(importButton.getAttribute('title')).toBe('局面を読み込むには石を1つ以上トレースしてください');

    // The black tool is on by default; a click on A9 places a black stone.
    fireEvent.click(screen.getByRole('button', { name: 'A9 空点' }));

    expect(screen.getByRole('button', { name: 'A9 黒石' })).toBeTruthy();
    expect(importButton.getAttribute('title')).toBe('トレースした石を新しい局面として読み込む');
    expect(screen.getByText('1 か所の違い')).toBeTruthy();
    expect(screen.getByText('+黒：1')).toBeTruthy();
    expect(screen.getByTitle('A9 に黒を追加').textContent).toBe('+黒 A9');
  });

  it('keeps the English diff chips for an English reader', () => {
    expect(summarizePhotoBoardDelta([{ x: 0, y: 0, player: 'white', type: 'removed' }], 9).items[0]?.label).toBe('-W A9');
  });

  it('says in Korean that this browser cannot use the camera', async () => {
    setStoredLocale('ko');
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    render(<CameraCaptureModal onCapture={() => undefined} onClose={() => undefined} />);

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('이 브라우저에서는 카메라로 바로 촬영할 수 없습니다.')
    );
    expect(screen.getByRole('button', { name: '카메라 닫기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '바둑판 사진 찍기' })).toBeTruthy();
  });
});
