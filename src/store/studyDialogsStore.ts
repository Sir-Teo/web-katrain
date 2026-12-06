import { create } from 'zustand';
import type { PracticeSetFilter } from '../utils/practiceDailySet';

/**
 * Which study dialog is open, for the surfaces that open them without going
 * through Layout: the Library's "Review selected", OGS sync, the Study menus.
 * Layout mounts one host (components/StudyDialogsHost) that draws whichever
 * this names.
 *
 * Practice stays Layout's own dialog. A study surface that wants it opened on
 * a particular set ("Drill this game") leaves the set here and bumps
 * `practiceRequest`; the host asks Layout to open Practice, and Practice takes
 * the set when it starts.
 */
export type StudyDialog = 'batch-review' | 'progress';

interface StudyDialogsState {
  open: StudyDialog | null;
  /** A set Practice should start with, until it takes it. */
  practiceSet: Partial<PracticeSetFilter> | null;
  /** Bumped for every request to open Practice. */
  practiceRequest: number;
  openDialog: (dialog: StudyDialog) => void;
  close: () => void;
  /** Closes the study dialog and asks for Practice, on `set` when given. */
  requestPractice: (set?: Partial<PracticeSetFilter>) => void;
  /** The requested set, once: Practice calls this when it starts. */
  takePracticeSet: () => Partial<PracticeSetFilter> | null;
}

export const useStudyDialogs = create<StudyDialogsState>((set, get) => ({
  open: null,
  practiceSet: null,
  practiceRequest: 0,
  openDialog: (dialog) => set({ open: dialog }),
  close: () => set({ open: null }),
  requestPractice: (practiceSet) =>
    set((state) => ({ open: null, practiceSet: practiceSet ?? null, practiceRequest: state.practiceRequest + 1 })),
  takePracticeSet: () => {
    const taken = get().practiceSet;
    if (taken) set({ practiceSet: null });
    return taken;
  },
}));
