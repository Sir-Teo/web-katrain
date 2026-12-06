import type { AppLocaleId, BoardSize, GameSettings, Player } from '../types';
import { translate } from '../i18n/translate';
import { formatStudentLevel } from './studentLevel';
import { getLocalStorage, readLocalStorage, writeLocalStorage } from './storage';

/**
 * The first-run question: how well does this person know Go?
 *
 * The app is built for someone who already reads engine output, and nothing on
 * a first visit told a beginner from a dan player. One question, asked once,
 * sets the three things that already scale with the player -- the student
 * level that grades their moves, how much engine detail the analysis shows, and
 * how much of the layout is out -- and then takes them somewhere that suits
 * them. It is skippable, and skipping changes nothing.
 */

/** Present once the question has been answered, skipped, or ruled out. */
export const FIRST_RUN_STORAGE_KEY = 'web-katrain:first-run:v1';

/**
 * Every key the settings have been saved under (gameStore reads the same
 * three). Any of them in storage, with nothing at all stored for the question,
 * means this browser used the app before the question existed, and a
 * returning player is not asked who they are. The browser checks and test
 * fixtures seed settings through the first of these, which is what keeps the
 * question out of their way.
 */
export const STORED_SETTINGS_KEYS = [
  'web-katrain:settings:v3',
  'web-katrain:settings:v2',
  'web-katrain:settings:v1',
] as const;

export const FIRST_RUN_CHOICES = ['new', 'rules', 'kyu', 'dan'] as const;

export type FirstRunChoice = (typeof FIRST_RUN_CHOICES)[number];

/**
 * Stored for a first visit that has not answered yet.
 *
 * The app saves its settings within moments of a first load, so by the next
 * visit "has settings, no answer" would describe a newcomer who closed the
 * tab as well as a player from before the question existed. This tells the
 * two apart: a pending visitor is asked again, a returning one never is.
 */
export const FIRST_RUN_PENDING = 'pending';

/**
 * What gets stored: a choice, an explicit skip, a returning player, or a
 * first visit still waiting to be asked or to answer.
 */
export type FirstRunAnswer = FirstRunChoice | 'skipped' | 'returning' | typeof FIRST_RUN_PENDING;

/**
 * Where an answer takes the player afterwards.
 *
 * - `lessons`: the interactive lessons, the only teaching content the app has.
 * - `first-game`: New Game, already set to a 9x9 board against the weakest bot,
 *   so they can look it over and press Start.
 * - `board`: wherever they already were -- the board, the library, or the
 *   phone's home screen.
 */
export type FirstRunLanding = 'lessons' | 'first-game' | 'board';

export type FirstRunSettings = Pick<GameSettings, 'studentLevel' | 'analysisExperience' | 'layoutPreset'>;

export interface FirstRunOption {
  choice: FirstRunChoice;
  settings: FirstRunSettings;
  landing: FirstRunLanding;
}

/**
 * Student levels are the two ends of the ladder and two points between them.
 * The ladder's floor is 20k, which is where "never played" belongs. Knowing
 * the rules without games behind them is about where the weakest bot plays,
 * 18k. A kyu player could be anywhere from 15k to 1k, so they start mid-ladder
 * at 10k and can say exactly on the guided review's summary card or in
 * Settings. Dan is the reference level, which leaves the trainer ladder exactly
 * as configured -- KaTrain's defaults were written for that player.
 *
 * Only the dan player starts in Pro on both counts. A kyu player is someone
 * who might want the full table, but the review is what helps them most, and
 * Pro is one switch away from anything Simple tucks away.
 */
export const FIRST_RUN_OPTIONS: readonly FirstRunOption[] = [
  {
    choice: 'new',
    settings: { studentLevel: '20k', analysisExperience: 'coach', layoutPreset: 'simple' },
    landing: 'lessons',
  },
  {
    choice: 'rules',
    settings: { studentLevel: '18k', analysisExperience: 'coach', layoutPreset: 'simple' },
    landing: 'first-game',
  },
  {
    choice: 'kyu',
    settings: { studentLevel: '10k', analysisExperience: 'coach', layoutPreset: 'simple' },
    landing: 'board',
  },
  {
    choice: 'dan',
    settings: { studentLevel: '1d', analysisExperience: 'pro', layoutPreset: 'pro' },
    landing: 'board',
  },
];

/**
 * What an answer changed, for the notice that confirms it. Says where to undo
 * it, because three settings changing at once from one click should not be a
 * mystery afterwards.
 */
export function describeFirstRunSettings(settings: FirstRunSettings, locale: AppLocaleId = 'en'): string {
  return translate(locale, 'firstRun.applied', {
    layout: translate(locale, settings.layoutPreset === 'simple' ? 'firstRun.layout.simple' : 'firstRun.layout.pro'),
    analysis: translate(locale, settings.analysisExperience === 'coach' ? 'firstRun.analysis.coach' : 'firstRun.analysis.pro'),
    level: formatStudentLevel(settings.studentLevel, locale),
  });
}

/** An answer's title and one-line description, as the chooser prints them. */
export function getFirstRunOptionText(choice: FirstRunChoice, locale: AppLocaleId = 'en'): { title: string; detail: string } {
  return {
    title: translate(locale, `firstRun.option.${choice}.title`),
    detail: translate(locale, `firstRun.option.${choice}.detail`),
  };
}

export function isFirstRunChoice(value: unknown): value is FirstRunChoice {
  return typeof value === 'string' && (FIRST_RUN_CHOICES as readonly string[]).includes(value);
}

export function getFirstRunOption(choice: FirstRunChoice): FirstRunOption {
  return FIRST_RUN_OPTIONS.find((option) => option.choice === choice) ?? FIRST_RUN_OPTIONS[0]!;
}

/**
 * The first game offered to someone who knows the rules: 9x9 so it ends before
 * their attention does, no handicap, the human taking Black so they move first,
 * against Sprout, the weakest calibrated bot.
 */
export const FIRST_GAME_SETUP: {
  boardSize: BoardSize;
  handicap: number;
  aiColor: Player;
  personaId: string;
} = {
  boardSize: 9,
  handicap: 0,
  aiColor: 'white',
  personaId: 'sprout',
};

export type FirstRunDecision = 'show' | 'answered' | 'returning' | 'deferred';

/**
 * Whether to ask, from what this browser remembers.
 *
 * - Answered before (any stored value but `pending`, even one this version
 *   does not know): never ask again.
 * - Stored settings and nothing stored for the question: someone who used the
 *   app before this question existed, so do not ask, and remember that
 *   (`returning`).
 * - No storage to remember the answer in: asking would mean asking on every
 *   visit, so do not.
 * - Opened to show something -- a shared game link, or embedded in another
 *   page: that content comes first, and the question waits for a visit that
 *   is the player's own.
 * - Otherwise ask: a first visit, or a `pending` one that left without
 *   answering.
 */
export function decideFirstRun(input: {
  answer: string | null;
  hasStoredSettings: boolean;
  storageAvailable: boolean;
  openedWithContent: boolean;
  embedded: boolean;
}): FirstRunDecision {
  const nothingStored = input.answer === null || input.answer === '';
  if (!nothingStored && input.answer !== FIRST_RUN_PENDING) return 'answered';
  if (nothingStored && input.hasStoredSettings) return 'returning';
  if (!input.storageAvailable || input.openedWithContent || input.embedded) return 'deferred';
  return 'show';
}

/**
 * What to store once this load's decision is made, so the next load decides
 * the same way: `returning` for a player from before the question, `pending`
 * for a newcomer who has not answered (unless an earlier visit already says
 * so), and nothing once it has been answered.
 */
export function firstRunAnswerToRecord(decision: FirstRunDecision, answer: string | null): FirstRunAnswer | null {
  if (decision === 'returning') return 'returning';
  if ((decision === 'show' || decision === 'deferred') && answer !== FIRST_RUN_PENDING) return FIRST_RUN_PENDING;
  return null;
}

export function readFirstRunAnswer(): string | null {
  return readLocalStorage(FIRST_RUN_STORAGE_KEY);
}

export function hasStoredSettings(): boolean {
  return STORED_SETTINGS_KEYS.some((key) => readLocalStorage(key) !== null);
}

export function writeFirstRunAnswer(answer: FirstRunAnswer): void {
  writeLocalStorage(FIRST_RUN_STORAGE_KEY, answer);
}

/**
 * The decision for this page load, read from the browser.
 *
 * Read before anything has had a chance to save settings: the store writes
 * them on the first change, and a first visit that has already changed a
 * setting would otherwise look like a returning player's.
 */
export function readFirstRunDecision(options: { openedWithContent: boolean; embedded: boolean }): FirstRunDecision {
  return decideFirstRun({
    answer: readFirstRunAnswer(),
    hasStoredSettings: hasStoredSettings(),
    storageAvailable: getLocalStorage() !== null,
    ...options,
  });
}
