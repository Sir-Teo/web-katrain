import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildCommandPaletteCommands } from '../src/components/layout/commandPaletteCommands';
import { createTranslator, loadLocaleCatalog, type TranslatedLocaleId } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import { scoreCommandMatch } from '../src/utils/commandPalette';

type PaletteContext = Parameters<typeof buildCommandPaletteCommands>[0];

beforeAll(async () => {
  await Promise.all((['zh', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

/**
 * The context Layout hands the palette, with every handler a spy: building
 * the list runs none of them, and a test that runs a command can read what it
 * did from `toast`.
 */
const buildFor = (locale: TranslatedLocaleId, overrides: Partial<PaletteContext> = {}) => {
  const toast = vi.fn();
  const state = useGameStore.getState();
  const known: Partial<PaletteContext> = {
    t: createTranslator(locale),
    toast,
    settings: state.settings,
    currentNode: state.currentNode,
    historyNavigation: { back: false, forward: false },
    branchInfo: { hasBranches: false } as PaletteContext['branchInfo'],
    mistakeNavigation: { previous: false, next: false },
    pinnedVariations: [],
    practiceDue: { dueCount: 0, cardCount: 0 },
    saveControlLabel: 'Save SGF',
    guidedReview: null,
    readFirst: null,
    mistakeDrill: null,
    aiColor: null,
    ...overrides,
  };
  const context = new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key as keyof PaletteContext] : false),
  }) as PaletteContext;
  // Handlers the list calls while it is built would be found here as `false`;
  // none are, so any handler a command runs is a spy from `overrides`.
  return { commands: buildCommandPaletteCommands(context), toast };
};

const byId = (commands: ReturnType<typeof buildFor>['commands'], id: string) => {
  const command = commands.find((candidate) => candidate.id === id);
  if (!command) throw new Error(`no command ${id}`);
  return command;
};

describe('the command palette in another language', () => {
  it('names commands and their categories in the reader’s language', () => {
    const { commands } = buildFor('zh');
    expect(byId(commands, 'rotate-board')).toMatchObject({ label: '旋转棋盘', category: '对局' });
    expect(byId(commands, 'copy-sgf')).toMatchObject({ label: '复制 SGF', category: '文件' });
    expect(byId(commands, 'nav-back').disabledReason).toBe('没有上一手');
  });

  it('still finds a command by its English name', () => {
    const { commands } = buildFor('zh');
    const rotate = byId(commands, 'rotate-board');
    expect(rotate.keywords).toEqual(expect.arrayContaining(['Rotate board', 'Game']));
    expect(scoreCommandMatch(rotate, 'rotate board')).not.toBeNull();
    expect(scoreCommandMatch(rotate, '旋转')).not.toBeNull();
    // A label hit in the reader's language ranks above the English keyword.
    expect(scoreCommandMatch(rotate, '旋转棋盘')!).toBeLessThan(scoreCommandMatch(rotate, 'rotate board')!);
  });

  it('adds nothing to the English list', () => {
    const english = buildFor('en').commands;
    const rotate = byId(english, 'rotate-board');
    expect(rotate).toMatchObject({ label: 'Rotate board', category: 'Game' });
    expect(rotate.keywords).not.toContain('Rotate board');
  });

  it('counts due practice cards with the reader’s plural rules', () => {
    expect(byId(buildFor('en', { practiceDue: { dueCount: 1, cardCount: 3 } }).commands, 'practice-cards').label)
      .toBe('Practice: Daily 5 (1 due)');
    expect(byId(buildFor('ko', { practiceDue: { dueCount: 2, cardCount: 3 } }).commands, 'practice-cards').label)
      .toBe('연습: 오늘의 5문제(복습 2개)');
  });

  it('reports what a command did in the reader’s language', () => {
    const unpinVariation = vi.fn();
    const { commands, toast } = buildFor('zh', {
      pinnedVariations: [{ id: 'p1', label: '变化 A' } as PaletteContext['pinnedVariations'][number]],
      unpinVariation,
      setViewMenuOpen: vi.fn(),
      setMenuOpen: vi.fn(),
    });
    byId(commands, 'unpin-variation-p1').run();
    expect(unpinVariation).toHaveBeenCalledWith('p1');
    expect(toast).toHaveBeenCalledWith('已取消固定“变化 A”。', 'success');
  });
});
