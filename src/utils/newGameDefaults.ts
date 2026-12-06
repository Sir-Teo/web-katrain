import type { GameSettings, Player } from '../types';

/**
 * What New Game is set to when it opens.
 *
 * Someone who skipped the welcome question and pressed New Game got a
 * Human-vs-Human 19x19 game on a 30-second byo-yomi clock: two people
 * sharing one screen, against the clock, which is the setup a newcomer is
 * least likely to want. A game against the AI is what the app is for, so
 * that is where New Game starts; a clock is something a player asks for.
 */
export type NewGameOpponent = 'none' | Player;

/** The AI keeps its colour from the game in progress, and takes White otherwise. */
export function defaultNewGameOpponent(state: { isAiPlaying: boolean; aiColor: Player | null }): NewGameOpponent {
  if (state.isAiPlaying && state.aiColor) return state.aiColor;
  return 'white';
}

export type NewGameTimerDefaults = {
  mode: 'none' | 'byo-yomi';
  mainTimeMinutes: number;
  byoLengthSeconds: number;
  byoPeriods: number;
};

type TimerSettings = Pick<GameSettings, 'timerMainTimeMinutes' | 'timerByoLengthSeconds' | 'timerByoPeriods'>;

/** Whether the saved settings describe a clock at all. */
export function settingsHaveClock(settings: TimerSettings): boolean {
  return settings.timerMainTimeMinutes > 0 || settings.timerByoPeriods > 0;
}

/**
 * The clock New Game proposes: the saved one if the player has set one, and
 * none for a guided first game, which is meant to be unhurried whatever the
 * settings say.
 */
export function defaultNewGameTimer(settings: TimerSettings, options: { firstGame?: boolean } = {}): NewGameTimerDefaults {
  const clock = settingsHaveClock(settings) && !options.firstGame;
  return {
    mode: clock ? 'byo-yomi' : 'none',
    mainTimeMinutes: Math.max(0, settings.timerMainTimeMinutes),
    // Picking byo-yomi from "No timer" fills in 30 s x 5 (see NewGameModal).
    byoLengthSeconds: settings.timerByoLengthSeconds > 0 ? settings.timerByoLengthSeconds : 30,
    byoPeriods: settings.timerByoPeriods > 0 ? settings.timerByoPeriods : 5,
  };
}
