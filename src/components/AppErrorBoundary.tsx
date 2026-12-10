import React from 'react';
import { FaCheck, FaCopy, FaExclamationTriangle, FaRedo, FaTimes } from 'react-icons/fa';
import { en } from '../i18n/messages/en';
import { subscribeToCatalogs, type PlainMessageKey } from '../i18n/translate';
import { currentTranslator } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  clearStoredErrorReport,
  createAppErrorReport,
  formatAppErrorReport,
  isStaleBuildError,
  readStoredErrorReport,
  storeErrorReport,
  type AppErrorReport,
} from '../utils/errorReporting';

type AppErrorBoundaryProps = {
  children: React.ReactNode;
};

type CopyState = 'idle' | 'copied' | 'failed';

type AppErrorBoundaryState = {
  report: AppErrorReport | null;
  previousReport: AppErrorReport | null;
  fallbackCopyState: CopyState;
  noticeCopyState: CopyState;
};

const startupErrorReport = readStoredErrorReport();
if (startupErrorReport) clearStoredErrorReport();

/** There is only ever one boundary, so the heading can hold a fixed id. */
const FALLBACK_TITLE_ID = 'app-error-boundary-title';

/**
 * The boundary's own words, in the reader's language when that can be had.
 * This is what shows once the app has failed, and the failure may be in the
 * store or the catalogs themselves, so translating must never be the next
 * error: whatever the translator throws, the words fall back to English.
 */
function say(key: PlainMessageKey): string {
  try {
    return currentTranslator()(key);
  } catch {
    return en[key];
  }
}

export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    report: null,
    previousReport: startupErrorReport,
    fallbackCopyState: 'idle',
    noticeCopyState: 'idle',
  };

  private fallbackRef = React.createRef<HTMLElement>();
  private stopFollowingLanguage: (() => void) | null = null;

  componentDidMount(): void {
    // The note about a previous crash is up from the first frame, before the
    // reader's catalog has arrived; redraw it when the catalog or the chosen
    // language changes. The app below keeps its own subscriptions, and an
    // unchanged children element is not re-rendered by this.
    const redraw = () => {
      if (this.state.report || this.state.previousReport) this.forceUpdate();
    };
    try {
      const stopCatalogs = subscribeToCatalogs(redraw);
      const stopStore = useGameStore.subscribe((state, previous) => {
        if (state.settings.appLocale !== previous.settings.appLocale) redraw();
      });
      this.stopFollowingLanguage = () => {
        stopCatalogs();
        stopStore();
      };
    } catch {
      // English it is.
    }
  }

  componentWillUnmount(): void {
    this.stopFollowingLanguage?.();
    this.stopFollowingLanguage = null;
  }

  componentDidUpdate(_prevProps: AppErrorBoundaryProps, prevState: AppErrorBoundaryState): void {
    // Showing the fallback unmounts the entire app, so whatever had focus goes
    // with it and focus falls to <body>. A screen reader is told nothing --
    // the page it was reading is simply gone -- and the next Tab starts from
    // the top of a page that has changed completely. Move focus onto the
    // fallback, which names itself through its heading.
    if (this.state.report && !prevState.report) this.fallbackRef.current?.focus();
  }

  static getDerivedStateFromError(error: unknown): Partial<AppErrorBoundaryState> {
    return {
      report: createAppErrorReport('react-render', error, {
        url: typeof window === 'undefined' ? undefined : window.location.href,
        userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
      }),
      fallbackCopyState: 'idle',
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    const report = createAppErrorReport('react-render', error, {
      componentStack: info.componentStack ?? undefined,
      url: typeof window === 'undefined' ? undefined : window.location.href,
      userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
    });
    storeErrorReport(report);
    this.setState({ report });
  }

  copyReport = async (report: AppErrorReport, target: 'fallback' | 'notice') => {
    const ok = await copyTextToClipboard(formatAppErrorReport(report));
    const key = target === 'fallback' ? 'fallbackCopyState' : 'noticeCopyState';
    this.setState({ [key]: ok ? 'copied' : 'failed' } as Pick<AppErrorBoundaryState, typeof key>);
  };

  reload = () => {
    if (typeof window !== 'undefined') window.location.reload();
  };

  dismissPreviousReport = () => {
    this.setState({ previousReport: null, noticeCopyState: 'idle' });
  };

  renderPreviousReportNotice(report: AppErrorReport) {
    const copyState = this.state.noticeCopyState;
    return (
      <div
        role="status"
        data-app-error-notice="true"
        className="fixed bottom-3 left-3 z-50 w-[min(25rem,calc(100vw-1.5rem))] rounded-md border border-[var(--ui-warning)] bg-[var(--ui-panel)] p-3 text-[var(--ui-text)] shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <FaExclamationTriangle className="mt-0.5 shrink-0 text-[var(--ui-warning)]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{say('crash.recovered')}</div>
            <div className="mt-1 line-clamp-2 text-xs text-[var(--ui-text-muted)]">{report.message}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="panel-action-button inline-flex items-center gap-1"
                onClick={() => void this.copyReport(report, 'notice')}
              >
                {copyState === 'copied' ? <FaCheck aria-hidden="true" /> : <FaCopy aria-hidden="true" />}
                {copyState === 'copied'
                  ? say('toast.copiedShort')
                  : copyState === 'failed'
                    ? say('toast.copyFailedShort')
                    : say('crash.copyDetails')}
              </button>
              <button
                type="button"
                className="panel-action-button inline-flex items-center gap-1"
                onClick={this.dismissPreviousReport}
              >
                <FaTimes aria-hidden="true" />
                {say('start.dismiss')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  renderFallback(report: AppErrorReport) {
    const copyState = this.state.fallbackCopyState;
    const staleBuild = isStaleBuildError(report.message);
    return (
      <main
        ref={this.fallbackRef}
        tabIndex={-1}
        aria-labelledby={FALLBACK_TITLE_ID}
        data-app-error-boundary="true"
        className="flex min-h-screen items-center justify-center bg-[var(--ui-bg)] px-4 py-8 text-[var(--ui-text)]"
      >
        <section className="w-full max-w-xl rounded-md border border-[var(--ui-border)] bg-[var(--ui-panel)] p-5 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]">
              <FaExclamationTriangle aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              {/* A tab open across a deploy asks for chunk names that no longer
                  exist. It arrives here as a render error, but calling that an
                  unexpected error misreads it: nothing is broken and reloading
                  fixes it. */}
              <h1 id={FALLBACK_TITLE_ID} className="text-lg font-semibold">
                {staleBuild ? say('crash.updatedTitle') : say('crash.errorTitle')}
              </h1>
              <p className="mt-2 text-sm text-[var(--ui-text-muted)]">
                {staleBuild ? say('crash.updatedBody') : say('crash.errorBody')}
              </p>
            </div>
          </div>

          <pre className="mt-4 max-h-44 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--ui-border)] bg-[var(--ui-input)] p-3 text-xs text-[var(--ui-text-muted)]">
            {report.message}
          </pre>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="panel-action-button inline-flex items-center gap-1"
              onClick={this.reload}
            >
              <FaRedo aria-hidden="true" />
              {say('crash.reload')}
            </button>
            <button
              type="button"
              className="panel-action-button inline-flex items-center gap-1"
              onClick={() => void this.copyReport(report, 'fallback')}
            >
              {copyState === 'copied' ? <FaCheck aria-hidden="true" /> : <FaCopy aria-hidden="true" />}
              {copyState === 'copied'
                ? say('toast.copiedShort')
                : copyState === 'failed'
                  ? say('toast.copyFailedShort')
                  : say('crash.copyDiagnostics')}
            </button>
          </div>
        </section>
      </main>
    );
  }

  render() {
    const { report, previousReport } = this.state;
    if (report) return this.renderFallback(report);
    return (
      <>
        {this.props.children}
        {previousReport ? this.renderPreviousReportNotice(previousReport) : null}
      </>
    );
  }
}
