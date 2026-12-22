import { APP_BUILD_LABEL, APP_REPOSITORY_URL } from './appInfo';

/**
 * Feedback as text the person carries away: the app sends nothing itself.
 * What goes along beside their words is on screen, and theirs to leave out.
 */
export interface FeedbackAnswers {
  doing: string;
  problem: string;
}

/** GitHub refuses a prefilled issue whose address is much longer than this. */
const MAX_ISSUE_TEXT = 4000;

export function feedbackDetails(network: string | null, userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  return [`App: ${APP_BUILD_LABEL}`, network && `Network: ${network}`, userAgent && `Browser: ${userAgent}`].filter(Boolean).join('\n');
}

/** English headings: they are for whoever reads the report, in any language it is written in. */
export function formatFeedback({ doing, problem }: FeedbackAnswers, details: string | null): string {
  return [
    ['What I was doing', doing.trim()],
    ['What got in the way', problem.trim()],
    ['Details', details ?? ''],
  ].filter(([, text]) => text).map(([heading, text]) => `${heading}:\n${text}`).join('\n\n');
}

export const feedbackIssueUrl = (text: string): string =>
  `${APP_REPOSITORY_URL}/issues/new?${new URLSearchParams({ title: 'Feedback', body: text.slice(0, MAX_ISSUE_TEXT) })}`;
