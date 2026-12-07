import { practiceActionLabel, practiceDueBadgeText } from '../../hooks/usePracticeDue';
import { translate } from '../../i18n/translate';
import type { AppLocaleId } from '../../types';
import type { IconName } from './icons';

export type StudyMenuItem = {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
  title?: string;
  ariaLabel?: string;
  badge?: string | null;
};

// The catalog keys of each item's label and tooltip; an item not listed here
// keeps the English it is declared with.
const STUDY_ITEM_KEYS = {
  lessons: ['home.action.learnGo', 'study.lessons.title'],
  'score-quiz': ['study.scoreQuiz', 'study.scoreQuiz.title'],
  'drill-mistakes': ['study.drill', 'study.drill.title'],
  practice: ['home.action.practice', 'study.practice.title'],
  'batch-review': ['study.batchReview', 'study.batchReview.title'],
  progress: ['study.progress', 'study.progress.title'],
  'guess-move': ['study.guessMove', 'study.guessMove.title'],
  problems: ['study.problems', 'study.problems.title'],
  'rank-ladder': ['study.rankLadder', 'study.rankLadder.title'],
  'pro-games': ['study.proGames', 'study.proGames.title'],
} as const;

function localizeStudyItem(item: StudyMenuItem, locale: AppLocaleId, dueCount: number): StudyMenuItem {
  const keys = STUDY_ITEM_KEYS[item.id as keyof typeof STUDY_ITEM_KEYS];
  if (!keys) return item;
  const label = translate(locale, keys[0]);
  return {
    ...item,
    label,
    title: translate(locale, keys[1]),
    ...(item.id === 'practice'
      ? { ariaLabel: practiceActionLabel(label, dueCount, locale), badge: practiceDueBadgeText(dueCount, locale) }
      : {}),
  };
}

/**
 * The desktop Study menu, in the order the phone drawer's "Study & practice"
 * section lists the same things. Only what Layout wires up is offered.
 */
export function buildStudyMenuItems(args: {
  onLessons?: () => void;
  onPractice?: () => void;
  practiceDueCount?: number;
  onDrillMistakes?: () => void;
  onGuessMove?: () => void;
  onProblem?: () => void;
  onScoreQuiz?: () => void;
  onRankLadder?: () => void;
  onProGames?: () => void;
  onBatchReview?: () => void;
  onProgress?: () => void;
}, locale: AppLocaleId = 'en'): StudyMenuItem[] {
  const items: Array<StudyMenuItem | null> = [
    args.onLessons ? { id: 'lessons', label: 'Learn Go', icon: 'book', run: args.onLessons, title: 'Interactive lessons on captures, life and openings' } : null,
    args.onScoreQuiz ? { id: 'score-quiz', label: 'Score quiz', icon: 'gauge', run: args.onScoreQuiz, title: 'Estimate who is ahead, then check against the engine' } : null,
    args.onDrillMistakes ? { id: 'drill-mistakes', label: 'Drill mistakes', icon: 'redo', run: args.onDrillMistakes, title: 'Replay your mistakes with the answer hidden and find a better move' } : null,
    args.onPractice ? {
      id: 'practice',
      label: 'Practice',
      icon: 'layers',
      run: args.onPractice,
      title: 'Positions you missed or saved, back on a schedule',
      ariaLabel: practiceActionLabel('Practice', args.practiceDueCount ?? 0),
      badge: practiceDueBadgeText(args.practiceDueCount ?? 0),
    } : null,
    args.onBatchReview ? { id: 'batch-review', label: 'Batch review', icon: 'list', run: args.onBatchReview, title: 'Review several games in the background and keep their puzzles' } : null,
    args.onProgress ? { id: 'progress', label: 'Progress', icon: 'chart', run: args.onProgress, title: 'Accuracy, mistakes and level across your reviewed games' } : null,
    args.onGuessMove ? { id: 'guess-move', label: 'Guess the move', icon: 'target', run: args.onGuessMove, title: 'Predict the next move of a pro or your own game' } : null,
    args.onProblem ? { id: 'problems', label: 'Problem practice', icon: 'grid', run: args.onProblem, title: 'Life-and-death problems (tsumego)' } : null,
    args.onRankLadder ? { id: 'rank-ladder', label: 'Rank ladder', icon: 'levelUp', run: args.onRankLadder, title: 'Climb a ladder of bots, one rank at a time' } : null,
    args.onProGames ? { id: 'pro-games', label: 'Pro game library', icon: 'star', run: args.onProGames, title: 'Browse and open professional games' } : null,
  ];
  return items
    .filter((item): item is StudyMenuItem => item !== null)
    .map((item) => localizeStudyItem(item, locale, args.practiceDueCount ?? 0));
}
