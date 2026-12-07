import { createWarmableLazy } from '../../utils/warmableLazy';
import type { ChunkWarmer } from '../../utils/idleChunkWarming';

/*
 * The lazily loaded dialogs, and the list that warms them while the app is
 * idle. DialogHost renders them; Layout schedules the warming. Kept apart from
 * both so each takes only what it needs.
 */

const settingsModalChunk = createWarmableLazy(() => import('../SettingsModal'), (module) => module.SettingsModal);
export const SettingsModal = settingsModalChunk.Component;
const gameAnalysisModalChunk = createWarmableLazy(() => import('../GameAnalysisModal'), (module) => module.GameAnalysisModal);
export const GameAnalysisModal = gameAnalysisModalChunk.Component;
const tsumegoFrameModalChunk = createWarmableLazy(() => import('../TsumegoFrameModal'), (module) => module.TsumegoFrameModal);
export const TsumegoFrameModal = tsumegoFrameModalChunk.Component;
const gameReportModalChunk = createWarmableLazy(() => import('../GameReportModal'), (module) => module.GameReportModal);
export const GameReportModal = gameReportModalChunk.Component;
const commandPaletteModalChunk = createWarmableLazy(() => import('../CommandPaletteModal'), (module) => module.CommandPaletteModal);
export const CommandPaletteModal = commandPaletteModalChunk.Component;
const gameNotesSearchModalChunk = createWarmableLazy(() => import('../GameNotesSearchModal'), (module) => module.GameNotesSearchModal);
export const GameNotesSearchModal = gameNotesSearchModalChunk.Component;
const keyboardHelpModalChunk = createWarmableLazy(() => import('../KeyboardHelpModal'), (module) => module.KeyboardHelpModal);
export const KeyboardHelpModal = keyboardHelpModalChunk.Component;
const newGameModalChunk = createWarmableLazy(() => import('../NewGameModal'), (module) => module.NewGameModal);
export const NewGameModal = newGameModalChunk.Component;
const photoBoardModalChunk = createWarmableLazy(() => import('../PhotoBoardModal'), (module) => module.PhotoBoardModal);
export const PhotoBoardModal = photoBoardModalChunk.Component;
const pasteSgfModalChunk = createWarmableLazy(() => import('../PasteSgfModal'), (module) => module.PasteSgfModal);
export const PasteSgfModal = pasteSgfModalChunk.Component;
const saveToLibraryDialogChunk = createWarmableLazy(() => import('../SaveToLibraryDialog'), (module) => module.SaveToLibraryDialog);
export const SaveToLibraryDialog = saveToLibraryDialogChunk.Component;
const scoreQuizModalChunk = createWarmableLazy(() => import('../ScoreQuizModal'), (module) => module.ScoreQuizModal);
export const ScoreQuizModal = scoreQuizModalChunk.Component;
const tournamentModalChunk = createWarmableLazy(() => import('../TournamentModal'), (module) => module.TournamentModal);
export const TournamentModal = tournamentModalChunk.Component;
const proGamesModalChunk = createWarmableLazy(() => import('../ProGamesModal'), (module) => module.ProGamesModal);
export const ProGamesModal = proGamesModalChunk.Component;
const lessonsModalChunk = createWarmableLazy(() => import('../LessonsModal'), (module) => module.LessonsModal);
export const LessonsModal = lessonsModalChunk.Component;
const guessMoveModalChunk = createWarmableLazy(() => import('../GuessMoveModal'), (module) => module.GuessMoveModal);
export const GuessMoveModal = guessMoveModalChunk.Component;
const practiceModalChunk = createWarmableLazy(() => import('../PracticeModal'), (module) => module.PracticeModal);
export const PracticeModal = practiceModalChunk.Component;
const problemModalChunk = createWarmableLazy(() => import('../ProblemModal'), (module) => module.ProblemModal);
export const ProblemModal = problemModalChunk.Component;
const kifuPrintModalChunk = createWarmableLazy(() => import('../KifuPrintModal'), (module) => module.KifuPrintModal);
export const KifuPrintModal = kifuPrintModalChunk.Component;

/**
 * Every dialog, pulled in while nothing else is happening.
 *
 * A dialog that has to load when it is clicked does not cost what its size
 * suggests. Measured on the production preview, cold: Paste SGF is 4.8KB, its
 * chunk finished downloading 7ms after the click, no long task ran anywhere --
 * and the dialog appeared 319ms after the click. The main thread sat idle for
 * the other 312ms because React was holding a Suspense fallback. A dialog that
 * never suspends skips all of it: the four warmed before this list grew opened
 * in 14-23ms.
 *
 * So the size of a chunk is close to irrelevant to what it costs to open cold,
 * which is why this list is now all of them rather than a chosen few. The
 * whole set is about 106KB gzipped. The service worker already precaches 4.9MB
 * before anyone asks for anything -- the 3.7MB model and 1.1MB of WASM -- so
 * this is roughly 2% on top of what the app already commits to.
 *
 * Ordered cheapest first. Idle time is not guaranteed to last, and stopping
 * partway should leave the most dialogs ready, not the most bytes fetched. The
 * command palette leading is deliberate beyond that: it exists to be quicker
 * than hunting through menus, and a third of a second spent opening it is the
 * whole of what it was meant to save.
 *
 * Not here: LibraryPanel, which already opens in 14.6ms and carries its own
 * loading state, and DesktopDashboard, which the build preloads and which
 * mounts immediately on desktop anyway.
 */
export const WARMED_DIALOG_CHUNKS: readonly ChunkWarmer[] = [
  { name: 'TsumegoFrameModal', load: tsumegoFrameModalChunk.warm },
  { name: 'PasteSgfModal', load: pasteSgfModalChunk.warm },
  { name: 'KeyboardHelpModal', load: keyboardHelpModalChunk.warm },
  { name: 'GameAnalysisModal', load: gameAnalysisModalChunk.warm },
  { name: 'GuessMoveModal', load: guessMoveModalChunk.warm },
  { name: 'PracticeModal', load: practiceModalChunk.warm },
  { name: 'ProblemModal', load: problemModalChunk.warm },
  { name: 'KifuPrintModal', load: kifuPrintModalChunk.warm },
  { name: 'CommandPaletteModal', load: commandPaletteModalChunk.warm },
  { name: 'GameNotesSearchModal', load: gameNotesSearchModalChunk.warm },
  { name: 'TournamentModal', load: tournamentModalChunk.warm },
  { name: 'ScoreQuizModal', load: scoreQuizModalChunk.warm },
  { name: 'LessonsModal', load: lessonsModalChunk.warm },
  { name: 'ProGamesModal', load: proGamesModalChunk.warm },
  { name: 'SaveToLibraryDialog', load: saveToLibraryDialogChunk.warm },
  { name: 'NewGameModal', load: newGameModalChunk.warm },
  { name: 'PhotoBoardModal', load: photoBoardModalChunk.warm },
  { name: 'GameReportModal', load: gameReportModalChunk.warm },
  { name: 'SettingsModal', load: settingsModalChunk.warm },
];
