import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';
import type { AnalysisCoverageSummary } from './analysisCoverage';

type GameProgressButtonSummary = {
  buttonLabel?: string;
  title?: string;
  /** The running button's name; "Stop game analysis" when not given. */
  ariaLabel?: string;
} | null;

interface FastReviewButtonState {
  state: 'ready' | 'running' | 'complete';
  label: string;
  title: string;
  disabled: boolean;
  ariaLabel: string;
}

export function getFastReviewButtonState({
  isGameAnalysisRunning,
  gameProgress,
  analysisCoverage,
  readyLabel,
  readyTitle,
  locale = 'en',
}: {
  isGameAnalysisRunning: boolean;
  gameProgress: GameProgressButtonSummary;
  analysisCoverage: AnalysisCoverageSummary;
  readyLabel?: string;
  readyTitle?: string;
  locale?: AppLocaleId;
}): FastReviewButtonState {
  if (isGameAnalysisRunning) {
    const stopGameAnalysis = translate(locale, 'dashboard.stopGameAnalysis');
    return {
      state: 'running',
      label: gameProgress?.buttonLabel
        ? translate(locale, 'fastReview.stopWith', { progress: gameProgress.buttonLabel })
        : translate(locale, 'tools.stop'),
      title: gameProgress?.title ?? stopGameAnalysis,
      disabled: false,
      ariaLabel: gameProgress?.ariaLabel ?? stopGameAnalysis,
    };
  }

  if (analysisCoverage.total > 1 && analysisCoverage.tone === 'complete') {
    return {
      state: 'complete',
      label: translate(locale, 'fastReview.reviewed'),
      title: translate(locale, 'fastReview.reviewedTitle', { coverage: analysisCoverage.valueLabel }),
      disabled: true,
      ariaLabel: translate(locale, 'fastReview.reviewedLabel'),
    };
  }

  const title = readyTitle ?? translate(locale, 'fastReview.gameTitle');
  return {
    state: 'ready',
    label: readyLabel ?? translate(locale, 'tools.fastReview'),
    title,
    disabled: false,
    ariaLabel: title,
  };
}

type FastMctsPanelButtonState = Omit<FastReviewButtonState, 'state'> & {
  state: FastReviewButtonState['state'] | 'blocked';
};

const ANALYSIS_KIND_KEYS = {
  quick: 'report.kind.quick',
  fast: 'report.kind.fast',
  full: 'report.kind.full',
  review: 'report.kind.review',
} as const;

export function getFastMctsPanelButtonState({
  isGameAnalysisRunning,
  gameAnalysisType,
  gameAnalysisDone,
  gameAnalysisTotal,
  analysisCoverage,
  locale = 'en',
}: {
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  analysisCoverage: AnalysisCoverageSummary;
  locale?: AppLocaleId;
}): FastMctsPanelButtonState {
  const isFastReviewRunning = isGameAnalysisRunning && gameAnalysisType === 'fast';
  if (isGameAnalysisRunning && !isFastReviewRunning) {
    const kindKey = gameAnalysisType ? ANALYSIS_KIND_KEYS[gameAnalysisType as keyof typeof ANALYSIS_KIND_KEYS] : undefined;
    // An unknown kind is named as it is reported, the way it always was.
    const kind = kindKey ? translate(locale, kindKey) : gameAnalysisType;
    return {
      state: 'blocked',
      label: translate(locale, 'tools.fastReview'),
      title: kind
        ? translate(locale, 'fastReview.blockedTitle', { kind })
        : translate(locale, 'fastReview.blockedTitleCurrent'),
      disabled: true,
      ariaLabel: kind
        ? translate(locale, 'fastReview.blockedLabel', { kind })
        : translate(locale, 'fastReview.blockedLabelCurrent'),
    };
  }

  const stopFastReview = translate(locale, 'fastReview.stopFastReview');
  return getFastReviewButtonState({
    isGameAnalysisRunning: isFastReviewRunning,
    gameProgress: {
      buttonLabel: gameAnalysisTotal > 0
        ? translate(locale, 'fastReview.panelProgress', { done: gameAnalysisDone, total: gameAnalysisTotal })
        : translate(locale, 'fastReview.panelProgressShort'),
      title: stopFastReview,
      ariaLabel: stopFastReview,
    },
    analysisCoverage,
    readyTitle: translate(locale, 'fastReview.lineTitle'),
    locale,
  });
}
