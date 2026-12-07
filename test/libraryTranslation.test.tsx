// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { describeLibraryImport } from '../src/utils/libraryImportSummary';
import { describeLibraryReplacement } from '../src/utils/libraryPrompts';
import { formatOgsSyncSummary, OgsPlayerNotFoundError } from '../src/utils/ogsSync';
import { tagsFromResult } from '../src/utils/narrativeTags';

// The sync dialog asks OGS for the player first; answering "no such player"
// here keeps the test to what the dialog says about it.
vi.mock('../src/utils/ogsSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/ogsSync')>('../src/utils/ogsSync');
  return {
    ...actual,
    resolveOgsPlayer: vi.fn(async (username: string) => {
      throw new actual.OgsPlayerNotFoundError(username.trim());
    }),
  };
});

const { OgsSyncModal } = await import('../src/components/OgsSyncModal');
const { SaveToLibraryDialog } = await import('../src/components/SaveToLibraryDialog');

const setStoredLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['zh', 'ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setStoredLocale('en');
});

const noImport = {
  importedEntries: 0,
  importedFiles: 0,
  openedPhotoBoard: false,
  skippedUnsupportedPhotoImages: 0,
  skippedOversizedSgfFiles: 0,
  skippedInvalidSgfFiles: 0,
  unreadableFiles: 0,
};

describe('Library messages in the reader’s language', () => {
  it('reports an import as whole sentences, joined the way the language joins them', () => {
    const counts = { ...noImport, importedEntries: 3, importedFiles: 3, skippedInvalidSgfFiles: 2 };

    expect(describeLibraryImport(counts).message).toBe('Imported 3 files. Skipped 2 invalid game files.');
    // Chinese puts no space between sentences.
    expect(describeLibraryImport(counts, 'zh').message).toBe('已导入 3 个文件。跳过了 2 个无效的棋谱文件。');
    expect(describeLibraryImport(counts, 'ko').message).toBe(
      '파일 3개를 가져왔습니다. 잘못된 기보 파일 2개를 건너뛰었습니다.'
    );
  });

  it('counts both sides of a backup restore in one question', () => {
    expect(describeLibraryReplacement(4, 2, 'ko')).toBe(
      '라이브러리 항목 4개 전체를 이 백업의 항목 2개로 바꿀까요? 되돌릴 수 없습니다.'
    );
  });

  it('summarizes an OGS sync and names the folder it wrote to', () => {
    expect(formatOgsSyncSummary({ added: 2, skipped: 1, failed: 0, username: 'alice' }, 'ja')).toBe(
      '2 局を「OGS - alice」に追加しました。1 局はすでにライブラリにあります。'
    );
  });

  it('labels a game’s result tags', () => {
    const [tag] = tagsFromResult('W+R', 'zh');
    expect(tag).toMatchObject({ label: '中盘胜', title: '本局以认输结束。' });
  });
});

describe('Library dialogs in the reader’s language', () => {
  it('says in Chinese that OGS has no such player', async () => {
    setStoredLocale('zh');
    render(<OgsSyncModal items={[]} onClose={() => undefined} onImport={() => undefined} />);

    expect(screen.getByRole('dialog', { name: '同步 OGS 对局' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '最近 25 局' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('OGS 用户名'), { target: { value: ' nobody ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '同步' }));
    });

    expect(screen.getByRole('alert').textContent).toBe('找不到名为“nobody”的 OGS 棋手。');
  });

  it('keeps the OGS error in English for an English reader', async () => {
    render(<OgsSyncModal items={[]} onClose={() => undefined} onImport={() => undefined} />);
    fireEvent.change(screen.getByLabelText('OGS username'), { target: { value: 'nobody' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync' }));
    });

    expect(screen.getByRole('alert').textContent).toBe(new OgsPlayerNotFoundError('nobody').message);
  });

  it('offers the save-a-copy choices in Korean', () => {
    setStoredLocale('ko');
    render(
      <SaveToLibraryDialog
        open
        initialName="Game 1"
        initialFolderId={null}
        folderOptions={[{ id: 'study', name: 'Study', depth: 0 }]}
        onClose={() => undefined}
        onSave={() => true}
      />
    );

    expect(screen.getByRole('dialog', { name: '라이브러리에 사본 저장' })).toBeTruthy();
    const folder = screen.getByLabelText('저장할 폴더') as HTMLSelectElement;
    expect(folder.options[0]!.textContent).toBe('최상위');
    expect(screen.getByRole('button', { name: '사본 저장' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '취소' })).toBeTruthy();
  });
});
