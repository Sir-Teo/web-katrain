import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDialog,
  dialogSetter,
  getDialogProps,
  openDialog,
  selectAnyDialogOpen,
  useDialogStore,
  type DialogId,
  type DialogPropsById,
} from '../src/store/dialogStore';
import type { AutoSavedGame } from '../src/utils/autoSave';

const ids = () => useDialogStore.getState().stack.map((entry) => entry.id);

/**
 * Every dialog, with props to open it with. A Record, so a dialog added to the
 * store without being added here fails `npm run test:typecheck`.
 */
const EVERY_DIALOG: { [K in DialogId]: DialogPropsById[K] } = {
  settings: {},
  about: {},
  feedback: {},
  keyboardHelp: {},
  gameNotesSearch: {},
  pasteSgf: {},
  photoBoard: {},
  saveToLibrary: { sgf: '(;)', initialName: 'Game', initialFolderId: null, folderOptions: [] },
  lessons: {},
  practice: {},
  newGame: {},
  firstRun: { reason: 'first-run' },
  autoSaveRecovery: { snapshot: { sgf: '(;)' } as AutoSavedGame },
  resign: { player: 'black' },
  unsavedChanges: {},
  clearAnalysisCache: {},
  gameAnalysis: {},
  tsumegoFrame: {},
  gameReport: {},
  commandPalette: {},
  scoreQuiz: {},
  tournament: {},
  proGames: {},
  guessMove: {},
  problem: {},
  kifuPrint: {},
};

afterEach(() => {
  useDialogStore.setState({ stack: [] });
});

describe('the dialog stack', () => {
  it('keeps open dialogs in the order they were opened', () => {
    openDialog('settings');
    openDialog('firstRun', { reason: 'reopened' });
    openDialog('about');

    expect(ids()).toEqual(['settings', 'firstRun', 'about']);
  });

  it('closes the innermost dialog when none is named, and the named one otherwise', () => {
    openDialog('settings');
    openDialog('commandPalette');
    openDialog('about');

    closeDialog();
    expect(ids()).toEqual(['settings', 'commandPalette']);

    closeDialog('settings');
    expect(ids()).toEqual(['commandPalette']);
  });

  it('moves a dialog opened again to the top with its new props, rather than stacking a copy', () => {
    openDialog('resign', { player: 'black' });
    openDialog('about');
    openDialog('resign', { player: 'white' });

    expect(ids()).toEqual(['about', 'resign']);
    expect(getDialogProps('resign')).toEqual({ player: 'white' });
  });

  it('gives the props a dialog was opened with, and null once it is closed', () => {
    const returnFocus = { focus: () => undefined } as unknown as HTMLElement;
    openDialog('photoBoard', { file: null, returnFocus });

    expect(getDialogProps('photoBoard')?.returnFocus).toBe(returnFocus);
    expect(getDialogProps('pasteSgf')).toBeNull();

    closeDialog('photoBoard');
    expect(getDialogProps('photoBoard')).toBeNull();
  });

  it('does not notify anyone when asked to close a dialog that is not open', () => {
    openDialog('settings');
    const before = useDialogStore.getState();
    let notified = 0;
    const unsubscribe = useDialogStore.subscribe(() => {
      notified += 1;
    });

    closeDialog('about');
    unsubscribe();

    expect(notified).toBe(0);
    expect(useDialogStore.getState()).toBe(before);
  });

  it('counts every dialog as open, so the gamepad stands down for any of them', () => {
    expect(selectAnyDialogOpen(useDialogStore.getState())).toBe(false);
    for (const [id, props] of Object.entries(EVERY_DIALOG) as [DialogId, never][]) {
      openDialog(id, props);
      expect(selectAnyDialogOpen(useDialogStore.getState()), id).toBe(true);
      closeDialog(id);
      expect(selectAnyDialogOpen(useDialogStore.getState()), id).toBe(false);
    }
  });
});

describe('dialogSetter', () => {
  it('is the same function every time, so a memoized bar that takes it does not re-render', () => {
    expect(dialogSetter('settings')).toBe(dialogSetter('settings'));
    expect(dialogSetter('settings')).not.toBe(dialogSetter('about'));
  });

  it('opens and closes its dialog like a useState setter', () => {
    const setOpen = dialogSetter('kifuPrint');

    setOpen(true);
    expect(ids()).toEqual(['kifuPrint']);

    setOpen(false);
    expect(ids()).toEqual([]);
  });

  it('passes an updater whether the dialog is open now', () => {
    const toggle = dialogSetter('commandPalette');
    const seen: boolean[] = [];

    toggle((open) => {
      seen.push(open);
      return !open;
    });
    toggle((open) => {
      seen.push(open);
      return !open;
    });

    expect(seen).toEqual([false, true]);
    expect(ids()).toEqual([]);
  });

  it('leaves a dialog that is already open where it is, with the props it has', () => {
    openDialog('settings', { focusModel: true });
    openDialog('about');

    dialogSetter('settings')(true);

    expect(ids()).toEqual(['settings', 'about']);
    expect(getDialogProps('settings')).toEqual({ focusModel: true });
  });
});
