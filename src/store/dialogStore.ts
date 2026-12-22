import type { Dispatch, SetStateAction } from 'react';
import { createWithEqualityFn as create } from 'zustand/traditional';
import type { Player } from '../types';
import type { AutoSavedGame } from '../utils/autoSave';
import type { LibraryFolderOption } from '../utils/library';
import type { FIRST_GAME_SETUP } from '../utils/firstRun';

/**
 * The app's dialogs: which are open, in the order they were opened, and what
 * each was opened with.
 *
 * Each used to be its own `useState` flag in Layout -- twenty-odd of them, plus
 * side states for what a dialog needed (the file a photo import started from,
 * whether Lessons should return to the phone home, the snapshot a recovery
 * prompt offers) -- so "is anything open" was a hand-kept list that drifted,
 * and opening any dialog re-rendered the whole shell. This is one source of
 * truth: `openDialog(id, props)` and `closeDialog(id)`, and `DialogHost`
 * renders what is here in stack order.
 *
 * Dismissal stays with each dialog. Escape and the back gesture go through
 * `useEscapeToClose` / `useBackGestureToClose` (and `overlayBackStack` under
 * them) inside the dialogs themselves, which call their `onClose` -- here, a
 * `closeDialog` for their own id. Opening a dialog that is already open moves
 * it to the top with the new props, rather than stacking a second copy.
 */
export interface DialogPropsById {
  settings: { focusModel?: boolean };
  about: { returnFocus?: HTMLElement | null };
  feedback: { returnFocus?: HTMLElement | null };
  keyboardHelp: { returnFocus?: HTMLElement | null };
  gameNotesSearch: { returnFocus?: HTMLElement | null };
  pasteSgf: { returnFocus?: HTMLElement | null };
  photoBoard: { file?: File | null; returnFocus?: HTMLElement | null };
  saveToLibrary: {
    sgf: string;
    initialName: string;
    initialFolderId: string | null;
    folderOptions: LibraryFolderOption[];
    returnFocus?: HTMLElement | null;
  };
  /** Whether closing goes back to the phone home it was opened from. */
  lessons: { returnHome?: boolean };
  practice: { returnHome?: boolean };
  newGame: { preset?: typeof FIRST_GAME_SETUP | null };
  /** 'first-run' is the visit that asks; 'reopened' is someone asking again. */
  firstRun: { reason: 'first-run' | 'reopened' };
  autoSaveRecovery: { snapshot: AutoSavedGame };
  resign: { player: Player };
  unsavedChanges: Record<string, never>;
  clearAnalysisCache: Record<string, never>;
  gameAnalysis: Record<string, never>;
  tsumegoFrame: Record<string, never>;
  gameReport: Record<string, never>;
  commandPalette: Record<string, never>;
  scoreQuiz: Record<string, never>;
  tournament: Record<string, never>;
  proGames: Record<string, never>;
  guessMove: Record<string, never>;
  problem: Record<string, never>;
  kifuPrint: Record<string, never>;
}

export type DialogId = keyof DialogPropsById;

export type DialogEntry = { [K in DialogId]: { id: K; props: DialogPropsById[K] } }[DialogId];

/** Dialogs whose props are all optional can be opened without any. */
type OpenArgs<K extends DialogId> = Record<string, never> extends DialogPropsById[K]
  ? [props?: DialogPropsById[K]]
  : Partial<DialogPropsById[K]> extends DialogPropsById[K]
    ? [props?: DialogPropsById[K]]
    : [props: DialogPropsById[K]];

interface DialogStore {
  /** Open dialogs, innermost last. */
  stack: DialogEntry[];
  openDialog: <K extends DialogId>(id: K, ...args: OpenArgs<K>) => void;
  /** Closes the given dialog, or the innermost one. */
  closeDialog: (id?: DialogId) => void;
}

export const useDialogStore = create<DialogStore>((set) => ({
  stack: [],
  openDialog: (id, ...args) => {
    const props = (args[0] ?? {}) as DialogPropsById[typeof id];
    set((state) => ({
      stack: [...state.stack.filter((entry) => entry.id !== id), { id, props } as DialogEntry],
    }));
  },
  closeDialog: (id) => {
    set((state) => {
      if (state.stack.length === 0) return state;
      const index = id === undefined ? state.stack.length - 1 : state.stack.findIndex((entry) => entry.id === id);
      if (index < 0) return state;
      return { stack: state.stack.filter((_, i) => i !== index) };
    });
  },
}));

export const openDialog: DialogStore['openDialog'] = (id, ...args) => useDialogStore.getState().openDialog(id, ...args);
export const closeDialog: DialogStore['closeDialog'] = (id) => useDialogStore.getState().closeDialog(id);

/** The props a dialog was opened with, or null while it is closed. */
export function getDialogProps<K extends DialogId>(id: K): DialogPropsById[K] | null {
  const entry = useDialogStore.getState().stack.find((candidate) => candidate.id === id);
  return entry ? (entry.props as DialogPropsById[K]) : null;
}

/** Whether a dialog is open, re-rendering only when that flips. */
export const useDialogOpen = (id: DialogId): boolean =>
  useDialogStore((state) => state.stack.some((entry) => entry.id === id));

/** Whether any dialog at all is open: the shell stands its board controls down. */
export const selectAnyDialogOpen = (state: Pick<DialogStore, 'stack'>): boolean => state.stack.length > 0;

export const useAnyDialogOpen = (): boolean => useDialogStore(selectAnyDialogOpen);

const isOpenNow = (id: DialogId): boolean => useDialogStore.getState().stack.some((entry) => entry.id === id);

const setters = new Map<DialogId, Dispatch<SetStateAction<boolean>>>();

/**
 * A `setOpen` for one dialog, the same function on every call, for the
 * components and hooks that take a `useState`-shaped setter (the top bar, the
 * keyboard shortcuts, the command list). A function argument gets whether the
 * dialog is open now, as `setState` would pass the current value.
 */
export function dialogSetter(id: DialogId): Dispatch<SetStateAction<boolean>> {
  let setter = setters.get(id);
  if (!setter) {
    setter = (value) => {
      const open = typeof value === 'function' ? value(isOpenNow(id)) : value;
      if (open) {
        if (!isOpenNow(id)) useDialogStore.getState().openDialog(id as never);
      } else {
        useDialogStore.getState().closeDialog(id);
      }
    };
    setters.set(id, setter);
  }
  return setter;
}
