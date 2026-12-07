import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * How DialogHost wires each dialog: which props reach it from its stack entry,
 * and what its buttons do to the stack and the shell. The dialogs themselves
 * are stand-ins that record their props, so a callback can be called the way
 * the dialog would call it.
 */
const { captured, stub } = vi.hoisted(() => {
  const captured = new Map<string, Record<string, unknown>>();
  const stub = (name: string) => (props: Record<string, unknown>) => {
    captured.set(name, props);
    return null;
  };
  return { captured, stub };
});

vi.mock('../src/components/layout/dialogChunks', () => ({
  SettingsModal: stub('SettingsModal'),
  GameAnalysisModal: stub('GameAnalysisModal'),
  TsumegoFrameModal: stub('TsumegoFrameModal'),
  GameReportModal: stub('GameReportModal'),
  CommandPaletteModal: stub('CommandPaletteModal'),
  GameNotesSearchModal: stub('GameNotesSearchModal'),
  KeyboardHelpModal: stub('KeyboardHelpModal'),
  NewGameModal: stub('NewGameModal'),
  PhotoBoardModal: stub('PhotoBoardModal'),
  PasteSgfModal: stub('PasteSgfModal'),
  SaveToLibraryDialog: stub('SaveToLibraryDialog'),
  ScoreQuizModal: stub('ScoreQuizModal'),
  TournamentModal: stub('TournamentModal'),
  ProGamesModal: stub('ProGamesModal'),
  LessonsModal: stub('LessonsModal'),
  GuessMoveModal: stub('GuessMoveModal'),
  PracticeModal: stub('PracticeModal'),
  ProblemModal: stub('ProblemModal'),
  KifuPrintModal: stub('KifuPrintModal'),
}));
vi.mock('../src/components/AboutDialog', () => ({ AboutDialog: stub('AboutDialog') }));
vi.mock('../src/components/FirstRunChooser', () => ({ FirstRunChooser: stub('FirstRunChooser') }));
vi.mock('../src/components/ResignConfirmModal', () => ({ ResignConfirmModal: stub('ResignConfirmModal') }));

import { DialogView, type DialogHostActions } from '../src/components/layout/DialogHost';
import { getDialogProps, openDialog, useDialogStore, type DialogEntry } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { FIRST_GAME_SETUP } from '../src/utils/firstRun';

const ids = () => useDialogStore.getState().stack.map((entry) => entry.id);

const makeActions = (): DialogHostActions => ({
  toast: vi.fn(),
  returnHome: vi.fn(),
  openSgfFile: vi.fn(),
  openShortcutSettings: vi.fn(),
  setReportHoverMove: vi.fn(),
  getCommandPaletteCommands: vi.fn(() => []),
  restoreAutoSave: vi.fn(),
  discardAutoSave: vi.fn(),
  unsavedSaveTarget: 'download',
  chooseUnsavedChanges: vi.fn(),
  playTournamentGame: vi.fn(),
  playGauntletGame: vi.fn(),
  loadProGame: vi.fn(),
  importPhotoSgf: vi.fn(),
  addPhotoSetupStones: vi.fn(),
  playPhotoMove: vi.fn(),
  submitPastedSgf: vi.fn(async () => 'loaded' as const),
  saveToLibrary: vi.fn(async () => true),
  newGameDefaults: vi.fn(() => ({ info: {}, aiConfig: {}, timerConfig: {} }) as unknown as ReturnType<DialogHostActions['newGameDefaults']>),
  startNewGame: vi.fn(),
  chooseFirstRunLevel: vi.fn(),
  skipFirstRun: vi.fn(),
  confirmResign: vi.fn(),
  confirmClearAnalysisCache: vi.fn(),
});

/** Opens the dialog on the stack and draws it, returning the props it was drawn with. */
function show<E extends DialogEntry>(entry: E, actions: DialogHostActions): Record<string, unknown> {
  (openDialog as (id: string, props: unknown) => void)(entry.id, entry.props);
  captured.clear();
  renderToStaticMarkup(<DialogView entry={entry} actions={actions} />);
  const [props] = [...captured.values()];
  expect(props, `${entry.id} drew nothing`).toBeDefined();
  return props!;
}

const element = (): HTMLElement => ({ focus: () => undefined }) as unknown as HTMLElement;

afterEach(() => {
  useDialogStore.setState({ stack: [] });
  useGameStore.setState({ isInsertMode: false });
});

describe('DialogHost', () => {
  it('sends Guess the Move on to the pro games, or to the file picker', () => {
    const actions = makeActions();
    const browse = show({ id: 'guessMove', props: {} }, actions);
    (browse.onBrowseProGames as () => void)();
    expect(ids()).toEqual(['proGames']);

    useDialogStore.setState({ stack: [] });
    const open = show({ id: 'guessMove', props: {} }, actions);
    (open.onOpenSgf as () => void)();
    expect(ids()).toEqual([]);
    expect(actions.openSgfFile).toHaveBeenCalledTimes(1);
  });

  it('hands Paste SGF the shell’s quiet loader, and its photo route the same return focus', () => {
    const actions = makeActions();
    const trigger = element();
    const props = show({ id: 'pasteSgf', props: { returnFocus: trigger } }, actions);

    // The dialog shows its own failures inline, so the loader it gets must not
    // toast them as well; Layout builds that one with notifyFailure: false.
    expect(props.onSubmit).toBe(actions.submitPastedSgf);
    expect(props.returnFocus).toBe(trigger);

    (props.onOpenPhotoBoard as () => void)();
    expect(ids()).toEqual(['photoBoard']);
    expect(getDialogProps('photoBoard')).toEqual({ file: null, returnFocus: trigger });
  });

  it('returns help and file dialogs to the control that opened them', () => {
    const actions = makeActions();
    for (const id of ['keyboardHelp', 'about', 'gameNotesSearch', 'pasteSgf'] as const) {
      const trigger = element();
      expect(show({ id, props: { returnFocus: trigger } }, actions).returnFocus, id).toBe(trigger);
    }
    const trigger = element();
    const file = { name: 'board.jpg' } as File;
    const photo = show({ id: 'photoBoard', props: { file, returnFocus: trigger } }, actions);
    expect(photo.returnFocus).toBe(trigger);
    expect(photo.initialPhotoFile).toBe(file);
    const save = show({
      id: 'saveToLibrary',
      props: { sgf: '(;)', initialName: 'Game', initialFolderId: 'f1', folderOptions: [], returnFocus: trigger },
    }, actions);
    expect(save.returnFocus).toBe(trigger);
    expect(save.initialFolderId).toBe('f1');
    expect(save.onSave).toBe(actions.saveToLibrary);
  });

  it('opens Settings on the model when asked, and its level button reopens the chooser over it', () => {
    const actions = makeActions();
    const props = show({ id: 'settings', props: { focusModel: true } }, actions);
    expect(props.focusModel).toBe(true);

    (props.onChooseLevel as () => void)();
    expect(ids()).toEqual(['firstRun']);
    expect(getDialogProps('firstRun')).toEqual({ reason: 'reopened' });

    const chooser = show({ id: 'firstRun', props: { reason: 'reopened' } }, actions);
    expect(chooser.reopened).toBe(true);
    expect(chooser.onSkip).toBe(actions.skipFirstRun);
  });

  it('goes back to the phone home only for Lessons and Practice opened from it', () => {
    for (const [id, name] of [['lessons', 'LessonsModal'], ['practice', 'PracticeModal']] as const) {
      const fromHome = makeActions();
      const home = show({ id, props: { returnHome: true } }, fromHome);
      expect(captured.has(name)).toBe(true);
      (home.onClose as () => void)();
      expect(ids()).toEqual([]);
      expect(fromHome.returnHome).toHaveBeenCalledTimes(1);

      const elsewhere = makeActions();
      const other = show({ id, props: { returnHome: false } }, elsewhere);
      (other.onClose as () => void)();
      expect(ids()).toEqual([]);
      expect(elsewhere.returnHome).not.toHaveBeenCalled();
    }
  });

  it('resigns for the player it was opened for, and cancelling resigns no one', () => {
    const actions = makeActions();
    const props = show({ id: 'resign', props: { player: 'white' } }, actions);
    expect(props.player).toBe('white');

    (props.onConfirm as () => void)();
    expect(actions.confirmResign).toHaveBeenCalledWith('white');

    (props.onCancel as () => void)();
    expect(ids()).toEqual([]);
    expect(actions.confirmResign).toHaveBeenCalledTimes(1);
  });

  it('starts the game New Game was filled in for, and closes', () => {
    const actions = makeActions();
    const props = show({ id: 'newGame', props: { preset: FIRST_GAME_SETUP } }, actions);

    expect(actions.newGameDefaults).toHaveBeenCalledWith(FIRST_GAME_SETUP);
    expect(props.defaultBoardSize).toBe(FIRST_GAME_SETUP.boardSize);
    expect(props.teachModeOn).toBe(useGameStore.getInitialState().isTeachMode);

    const start = { komi: 6.5 } as never;
    (props.onStart as (start: never) => void)(start);
    expect(actions.startNewGame).toHaveBeenCalledWith(start);
    expect(ids()).toEqual([]);
  });

  it('keeps a notes search result from moving the board in the middle of an insert', () => {
    const actions = makeActions();
    const props = show({ id: 'gameNotesSearch', props: {} }, actions);
    useGameStore.setState({ isInsertMode: true });

    (props.onSelectNode as (node: unknown) => void)(useGameStore.getState().rootNode);

    expect(actions.toast).toHaveBeenCalledWith('Finish inserting before navigating.', 'error');
    expect(ids()).toEqual(['gameNotesSearch']);
  });

  it('clears the game report’s board hover when the report closes', () => {
    const actions = makeActions();
    const props = show({ id: 'gameReport', props: {} }, actions);

    (props.onClose as () => void)();

    expect(actions.setReportHoverMove).toHaveBeenCalledWith(null);
    expect(ids()).toEqual([]);
  });
});
