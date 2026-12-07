import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useGameStore } from '../store/gameStore';
import { suggestLibraryItemNameFromSgf } from '../utils/library';
import {
  MAX_RECENT_GAME_SGF_LENGTH,
  createRecentGameId,
  currentBoardGeneration,
  getRecentGamesSnapshot,
  hashGameContent,
  recordRecentGame,
  shouldRecordRecentGame,
  subscribeRecentGames,
  type RecentGame,
} from '../utils/recentGames';

/** The Recent list, newest first, kept current across tabs. */
export const useRecentGames = (): RecentGame[] =>
  useSyncExternalStore(subscribeRecentGames, getRecentGamesSnapshot, getRecentGamesSnapshot);

/** How often a game being played is written back to its Recent entry. */
const RECORD_INTERVAL_MS = 1500;

type RecorderOptions = {
  /** False until launch has settled what is on the board. */
  enabled: boolean;
  generateCurrentSgf: () => string;
  /** The game without analysis; see `contentOnly` in sgf.ts. */
  generateCurrentContentSgf: () => string;
  hasUnsavedChanges: () => boolean;
  loadedLibraryFileId: string | null;
  /** The Library record's or file's name, for a record that names nobody. */
  nameHint: string | null;
};

type RecorderSession = {
  generation: number;
  id: string;
  recordedHash: string | null;
  libraryFileId: string | null;
};

const newSession = (): RecorderSession => ({
  generation: currentBoardGeneration(),
  id: createRecentGameId(),
  recordedHash: null,
  libraryFileId: null,
});

const boardHasGame = (): boolean => {
  const root = useGameStore.getState().rootNode;
  return root.children.length > 0 || root.gameState.board.some((row) => row.some(Boolean));
};

/**
 * Keeps the game on the board in the Recent list: recorded as soon as it is
 * opened or its first move is played, and again as it changes, at most every
 * RECORD_INTERVAL_MS and when the page is left. See `shouldRecordRecentGame`
 * for what is not written.
 */
export function useRecentGameRecorder(options: RecorderOptions): void {
  const treeVersion = useGameStore((state) => state.treeVersion);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  const sessionRef = useRef<RecorderSession | null>(null);
  const lastRecordRef = useRef(0);
  const { enabled, loadedLibraryFileId } = options;

  useEffect(() => {
    if (!enabled) return;
    const record = () => {
      lastRecordRef.current = Date.now();
      if (!boardHasGame()) return;
      const { generateCurrentSgf, generateCurrentContentSgf, hasUnsavedChanges, nameHint } = optionsRef.current;
      const libraryFileId = optionsRef.current.loadedLibraryFileId;
      let session = sessionRef.current;
      if (!session || session.generation !== currentBoardGeneration()) {
        session = newSession();
        sessionRef.current = session;
      }
      const content = generateCurrentContentSgf();
      const contentHash = hashGameContent(content);
      if (!shouldRecordRecentGame({
        recordedHash: session.recordedHash,
        recordedLibraryFileId: session.libraryFileId,
        contentHash,
        libraryFileId,
        unsaved: !!libraryFileId && hasUnsavedChanges(),
      })) return;
      const full = generateCurrentSgf();
      const sgf = full.length <= MAX_RECENT_GAME_SGF_LENGTH ? full : content;
      const suggested = suggestLibraryItemNameFromSgf(content, nameHint || 'Untitled');
      const name = suggested === 'Untitled' && !nameHint ? '' : suggested;
      const recorded = session;
      recorded.recordedHash = contentHash;
      recorded.libraryFileId = libraryFileId;
      void recordRecentGame({ id: recorded.id, name, sgf, contentHash, libraryFileId }).catch(() => {
        // Try again on the next change.
        recorded.recordedHash = null;
      });
    };
    const session = sessionRef.current;
    const fresh = !session || session.generation !== currentBoardGeneration() || session.recordedHash === null;
    const wait = fresh ? 0 : Math.max(0, RECORD_INTERVAL_MS - (Date.now() - lastRecordRef.current));
    const timer = window.setTimeout(record, wait);
    window.addEventListener('pagehide', record);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', record);
    };
  }, [enabled, loadedLibraryFileId, treeVersion]);
}
