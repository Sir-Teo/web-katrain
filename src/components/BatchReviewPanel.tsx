import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaPause, FaPlay, FaTimes } from 'react-icons/fa';
import { installBatchReview, useBatchReviewStore } from '../store/batchReviewStore';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import {
  batchJobFraction,
  describeBatchJob,
  describeBatchQueue,
  describeBatchQueued,
  type BatchReviewJob,
} from '../utils/batchReviewQueue';
import { GAME_RECORD_ACCEPT, readGameRecordFile } from '../utils/gameRecordImport';

const buttonBase = 'min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold text-[var(--ui-text)] disabled:opacity-60 desktop-shell:min-h-9';
const secondaryButton = `${buttonBase} border-[var(--ui-border)] bg-[var(--ui-surface)] not-disabled:hover:bg-[var(--ui-surface-2)]`;
const rowButton = 'min-h-8 min-w-8 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]';

const JobRow: React.FC<{
  job: BatchReviewJob;
  onCancel: () => void;
  onRetry: () => void;
  onOpen: () => void;
  onDrill: () => void;
}> = ({ job, onCancel, onRetry, onOpen, onDrill }) => {
  const fraction = batchJobFraction(job);
  const status = describeBatchJob(job);
  const active = job.status === 'queued' || job.status === 'running';
  return (
    <li className="space-y-1 border-b border-[var(--ui-border)] px-4 py-2" data-batch-job={job.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[var(--ui-text)]" title={job.title}>{job.title}</div>
          <div className="text-xs text-[var(--ui-text-muted)]">{status}</div>
        </div>
        <div className="flex flex-wrap gap-1">
          {job.status === 'done' && (
            <>
              <button type="button" className={rowButton} onClick={onOpen} aria-label={`Open ${job.title}`}>Open</button>
              {job.puzzles > 0 && (
                <button type="button" className={rowButton} onClick={onDrill} aria-label={`Drill this game: ${job.title}`} data-batch-drill="true">
                  Drill this game
                </button>
              )}
            </>
          )}
          {(job.status === 'failed' || job.status === 'canceled') && (
            <button type="button" className={rowButton} onClick={onRetry} aria-label={`Review ${job.title} again`}>Retry</button>
          )}
          {active && (
            <button type="button" className={rowButton} onClick={onCancel} aria-label={`Cancel ${job.title}`}>Cancel</button>
          )}
        </div>
      </div>
      {job.status === 'running' && (
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ui-surface-2)]"
          role="progressbar"
          aria-label={`${job.title}: ${status}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(fraction * 100)}
        >
          <div className="h-full rounded-full bg-[var(--ui-accent)]" style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
      )}
    </li>
  );
};

/**
 * Batch review: the games waiting to be reviewed in the background, the one
 * under way and the ones done, with pause, cancel and the time left. Games
 * come in from the Library ("Review selected", "Review folder"), OGS sync, or
 * SGF files added here.
 */
export const BatchReviewPanel: React.FC<{ onClose: () => void; onOpenGame: (sgf: string) => void }> = ({ onClose, onOpenGame }) => {
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const jobs = useBatchReviewStore((state) => state.jobs);
  const loaded = useBatchReviewStore((state) => state.loaded);
  const paused = useBatchReviewStore((state) => state.paused);
  const hold = useBatchReviewStore((state) => state.hold);
  const waitingForEngine = useBatchReviewStore((state) => state.waitingForEngine);
  const otherTab = useBatchReviewStore((state) => state.otherTab);
  const error = useBatchReviewStore((state) => state.error);
  const persistent = useBatchReviewStore((state) => state.persistent);
  const rates = useBatchReviewStore((state) => state.rates);

  // Started with the app; safe to ask again.
  useEffect(() => {
    installBatchReview();
  }, []);

  const summary = describeBatchQueue({ jobs, paused, hold, waitingForEngine, otherTab, error, rates });
  const active = useMemo(() => jobs.filter((job) => job.status === 'queued' || job.status === 'running'), [jobs]);
  const finished = jobs.length - active.length;
  const store = useBatchReviewStore.getState;

  const handleFiles = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (list.length === 0) return;
    const items: Array<{ sgf: string; title: string }> = [];
    let unreadable = 0;
    for (const file of list) {
      try {
        items.push({ sgf: await readGameRecordFile(file), title: file.name.replace(/\.[^.]+$/, '') });
      } catch {
        unreadable++;
      }
    }
    const result = await store().addSgfs(items);
    setMessage(describeBatchQueued({ ...result, invalid: result.invalid + unreadable }).message);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-review-title"
        data-batch-review="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="batch-review-title" className="text-lg font-semibold text-[var(--ui-text)]">Batch review</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label="Close batch review"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <p className="border-b border-[var(--ui-border)] px-4 py-2 text-sm text-[var(--ui-text)]" role="status" aria-live="polite" data-batch-status="true">
            {loaded ? summary : 'Reading the queue…'}
          </p>
          {!persistent && (
            <p className="border-b border-[var(--ui-border)] px-4 py-2 text-xs text-[var(--ui-warning,#d69e2e)]" role="note">
              This browser is not letting the app store the queue, so it will be gone after a reload.
            </p>
          )}
          {loaded && jobs.length === 0 ? (
            <div className="space-y-2 p-6 text-center text-sm text-[var(--ui-text-muted)]" data-batch-empty="true">
              <p>
                Review several games while you do something else. Each one gets the same review as “Review game”, and
                its puzzles join Practice.
              </p>
              <p>In the Library, select games and choose Review, or open a folder’s menu and choose Review folder.</p>
            </div>
          ) : (
            <ul className="m-0 list-none p-0" aria-label="Games in the queue">
              {jobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  onCancel={() => void store().cancelJob(job.id)}
                  onRetry={() => void store().retryJob(job.id)}
                  onOpen={() => onOpenGame(job.sgf)}
                  onDrill={() => useStudyDialogs.getState().requestPractice({ gameId: job.gameKey, tag: null })}
                />
              ))}
            </ul>
          )}
          {message && <p className="px-4 py-2 text-xs text-[var(--ui-text-muted)]" role="status">{message}</p>}
        </div>
        <div className="ui-bar flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={() => fileInputRef.current?.click()}>
              Add SGF files
            </button>
            {finished > 0 && (
              <button type="button" className={secondaryButton} onClick={() => void store().clearFinished()}>
                Clear finished
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {active.length > 0 && (
              <button type="button" className={secondaryButton} onClick={() => void store().cancelAll()}>
                Cancel all
              </button>
            )}
            {paused || error ? (
              <button type="button" className={secondaryButton} onClick={() => store().resume()} data-batch-resume="true">
                <span className="inline-flex items-center gap-2"><FaPlay aria-hidden="true" /> Resume</span>
              </button>
            ) : (
              <button type="button" className={secondaryButton} onClick={() => store().pause()} disabled={active.length === 0} data-batch-pause="true">
                <span className="inline-flex items-center gap-2"><FaPause aria-hidden="true" /> Pause</span>
              </button>
            )}
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={GAME_RECORD_ACCEPT}
          onChange={(event) => void handleFiles(event.target.files)}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>
    </div>
  );
};

BatchReviewPanel.displayName = 'BatchReviewPanel';
