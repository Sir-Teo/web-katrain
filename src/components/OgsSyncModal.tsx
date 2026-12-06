import React from 'react';
import { FaCloudDownloadAlt, FaTimes } from 'react-icons/fa';
import { readLocalStorage, writeLocalStorage } from '../utils/storage';
import {
  OGS_SYNC_USERNAME_STORAGE_KEY,
  collectExistingOgsGameIds,
  downloadNewOgsGames,
  formatOgsSyncSummary,
  listOgsFinishedGames,
  resolveOgsPlayer,
  type OgsSyncOutcome,
  type OgsSyncProgress,
  type OgsSyncedGame,
} from '../utils/ogsSync';
import { getOgsBackoffRemainingMs } from '../utils/ogsQueue';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import type { LibraryItem } from '../utils/library';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { isComposingKeyEvent } from '../utils/keyboardComposition';

interface OgsSyncModalProps {
  items: LibraryItem[];
  onClose: () => void;
  onImport: (username: string, games: OgsSyncedGame[]) => void;
  /** Queues the games the last sync added for Batch review; the button shows only when given. */
  onReview?: () => void;
}

type SyncSummary = OgsSyncOutcome;

const LIMIT_OPTIONS = [10, 25, 50] as const;

export const OgsSyncModal: React.FC<OgsSyncModalProps> = ({ items, onClose, onImport, onReview }) => {
  const [username, setUsername] = React.useState(
    () => readLocalStorage(OGS_SYNC_USERNAME_STORAGE_KEY) ?? ''
  );
  const [limit, setLimit] = React.useState<number>(25);
  const [isRunning, setIsRunning] = React.useState(false);
  const [progress, setProgress] = React.useState<OgsSyncProgress | null>(null);

  /**
   * A throttled sync is parked behind the queue's shared backoff, which can run
   * to two minutes. Without this the counter simply stops moving and the sync
   * looks hung — which is the failure the queue was written to avoid, only
   * moved from the download log to the screen.
   */
  const [backoffSeconds, setBackoffSeconds] = React.useState(0);
  React.useEffect(() => {
    if (!isRunning) {
      setBackoffSeconds(0);
      return;
    }
    const tick = () => setBackoffSeconds(Math.ceil(getOgsBackoffRemainingMs() / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isRunning]);
  const [summary, setSummary] = React.useState<SyncSummary | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const syncControllerRef = React.useRef<AbortController | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const close = React.useCallback(() => {
    syncControllerRef.current?.abort();
    syncControllerRef.current = null;
    onClose();
  }, [onClose]);
  useEscapeToClose(close);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { initialFocusRef: inputRef });

  React.useEffect(() => {
    return () => {
      syncControllerRef.current?.abort();
      syncControllerRef.current = null;
    };
  }, []);

  const runSync = async () => {
    const trimmed = username.trim();
    if (!trimmed || syncControllerRef.current) return;
    const controller = new AbortController();
    syncControllerRef.current = controller;
    const isCurrent = () => syncControllerRef.current === controller && !controller.signal.aborted;
    const requestOptions = { signal: controller.signal };
    setIsRunning(true);
    setError(null);
    setSummary(null);
    setProgress(null);
    try {
      const player = await resolveOgsPlayer(trimmed, requestOptions);
      if (!isCurrent()) return;
      writeLocalStorage(OGS_SYNC_USERNAME_STORAGE_KEY, player.username);
      const games = await listOgsFinishedGames(player.id, limit, requestOptions);
      if (!isCurrent()) return;
      if (games.length === 0) {
        setError(`"${player.username}" has no finished games OGS will list.`);
        return;
      }
      const { synced, skipped, failed } = await downloadNewOgsGames(
        games,
        collectExistingOgsGameIds(items),
        progress => { if (isCurrent()) setProgress(progress); },
        requestOptions
      );
      if (!isCurrent()) return;
      if (synced.length > 0) onImport(player.username, synced);
      setSummary({
        added: synced.length,
        skipped,
        failed: failed.length,
        username: player.username,
      });
    } catch (cause) {
      if (isCurrent()) {
        setError(cause instanceof Error ? cause.message : 'OGS sync failed.');
      }
    } finally {
      if (syncControllerRef.current === controller) {
        syncControllerRef.current = null;
        setIsRunning(false);
        setProgress(null);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ogs-sync-title"
      >
        <div className="ogs-sync-header ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="ogs-sync-title" className="text-lg font-semibold text-[var(--ui-text)]">
            Sync OGS Games
          </h2>
          <button
            type="button"
            onClick={close}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label="Close OGS sync"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="ogs-sync-body min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="ogs-sync-intro text-sm text-[var(--ui-text-muted)]">
            Downloads your latest finished games from online-go.com into an{' '}
            <span className="font-semibold">OGS - username</span> library folder. Games already
            synced are skipped, so it is safe to run again after playing more.
          </div>
          <label className="block text-sm font-medium text-[var(--ui-text)]" htmlFor="ogs-sync-username">
            OGS username
          </label>
          <input
            id="ogs-sync-username"
            ref={inputRef}
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              setError(null);
              setSummary(null);
            }}
            onKeyDown={(event) => {
              if (isComposingKeyEvent(event.nativeEvent)) return;
              if (event.key === 'Enter') void runSync();
            }}
            disabled={isRunning}
            className="min-h-11 w-full rounded-lg border ui-input px-3 py-2 text-sm text-[var(--ui-text)] desktop-shell:min-h-0"
            placeholder="e.g. your OGS account name"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <label className="block text-sm font-medium text-[var(--ui-text)]" htmlFor="ogs-sync-limit">
            Fetch up to
          </label>
          <select
            id="ogs-sync-limit"
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
            disabled={isRunning}
            className="min-h-11 ui-input rounded border px-2 py-1 text-sm text-[var(--ui-text)] desktop-shell:min-h-0"
          >
            {LIMIT_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option} most recent games
              </option>
            ))}
          </select>

          {isRunning && (
            <div
              className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm text-[var(--ui-text-muted)]"
              role="status"
              aria-live="polite"
            >
              {backoffSeconds > 0
                ? `OGS is rate limiting us - resuming in ${backoffSeconds}s...`
                : progress && progress.total > 0
                  ? `Downloading ${Math.min(progress.downloaded + 1, progress.total)} of ${progress.total}${
                      progress.current ? ` - ${progress.current.black} vs ${progress.current.white}` : ''
                    }...`
                  : 'Looking up player and games...'}
            </div>
          )}
          {error && (
            <div className="ui-danger-soft rounded-lg border px-3 py-2 text-sm" role="alert">
              {error}
            </div>
          )}
          {summary && (
            <div
              className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 py-2 text-sm text-[var(--ui-accent)]"
              role="status"
            >
              {formatOgsSyncSummary(summary)}
            </div>
          )}
          {summary && summary.added > 0 && onReview && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--ui-text-muted)]">
              <span>Review them in the background and turn your mistakes into practice puzzles.</span>
              <button
                type="button"
                onClick={onReview}
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] desktop-shell:min-h-9"
                data-ogs-review="true"
              >
                Review {summary.added === 1 ? 'this game' : `these ${summary.added} games`}
              </button>
            </div>
          )}
        </div>

        <div className="ogs-sync-footer ui-bar flex items-center justify-end gap-2 border-t border-[var(--ui-border)] px-4 py-3">
          <button
            type="button"
            onClick={close}
            className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
          >
            {summary ? 'Done' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => void runSync()}
            disabled={!username.trim() || isRunning}
            className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-4 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="inline-flex items-center gap-2">
              <FaCloudDownloadAlt aria-hidden="true" />
              {isRunning ? 'Syncing...' : summary ? 'Sync Again' : 'Sync'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

OgsSyncModal.displayName = 'OgsSyncModal';
