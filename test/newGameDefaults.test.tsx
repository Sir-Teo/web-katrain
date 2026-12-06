import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnalysisModelNotice } from '../src/components/AnalysisModelNotice';
import { defaultSettings } from '../src/store/settingsPersistence';
import { defaultNewGameOpponent, defaultNewGameTimer, settingsHaveClock } from '../src/utils/newGameDefaults';
import {
  claimLightModelNotice,
  dismissLightModelNotice,
  LIGHT_MODEL_NOTICE_KEY,
  resetLightModelNoticeForTests,
} from '../src/utils/lightModelNotice';
import { getEngineActivityPresentation } from '../src/utils/engineStatusSummary';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
};

describe('New Game after the welcome question was skipped', () => {
  it('starts against the AI, which takes White', () => {
    expect(defaultNewGameOpponent({ isAiPlaying: false, aiColor: null })).toBe('white');
  });

  it('keeps the AI on the colour it has in the game in progress', () => {
    expect(defaultNewGameOpponent({ isAiPlaying: true, aiColor: 'black' })).toBe('black');
  });

  it('has no clock unless one was asked for', () => {
    expect(settingsHaveClock(defaultSettings)).toBe(false);
    expect(defaultNewGameTimer(defaultSettings).mode).toBe('none');
  });

  it('offers the saved clock again once a player has chosen one', () => {
    const timed = { timerMainTimeMinutes: 10, timerByoLengthSeconds: 20, timerByoPeriods: 3 };
    expect(defaultNewGameTimer(timed)).toEqual({ mode: 'byo-yomi', mainTimeMinutes: 10, byoLengthSeconds: 20, byoPeriods: 3 });
  });

  it('keeps the gentle first game off the clock whatever the settings say', () => {
    const timed = { timerMainTimeMinutes: 0, timerByoLengthSeconds: 30, timerByoPeriods: 5 };
    expect(defaultNewGameTimer(timed, { firstGame: true }).mode).toBe('none');
  });

  it('fills in a usable byo-yomi for when the player switches the clock on', () => {
    const timer = defaultNewGameTimer(defaultSettings);
    expect(timer.byoLengthSeconds).toBeGreaterThan(0);
    expect(timer.byoPeriods).toBeGreaterThan(0);
  });
});

describe('the light model is named plainly and mentioned once', () => {
  beforeEach(() => resetLightModelNoticeForTests());
  afterEach(() => resetLightModelNoticeForTests());

  it('says "light model", not "test model"', () => {
    const { label } = getEngineActivityPresentation({
      status: 'ready',
      isAiThinking: false,
      isGameAnalysisRunning: false,
      isContinuousAnalysis: false,
      isAnalysisMode: false,
      modelUrl: 'models/katago-small.bin.gz',
    });
    expect(label).toBe('Ready · light model');
    expect(label.toLowerCase()).not.toContain('test');
  });

  it('shows the Review card on the first visit only', () => {
    const storage = memoryStorage();
    expect(claimLightModelNotice(storage)).toBe(true);
    // Later renders in the same visit keep it up.
    expect(claimLightModelNotice(storage)).toBe(true);
    expect(storage.values.get(LIGHT_MODEL_NOTICE_KEY)).toBe('seen');

    resetLightModelNoticeForTests();
    expect(claimLightModelNotice(storage)).toBe(false);
  });

  it('goes for the rest of the visit when dismissed', () => {
    expect(claimLightModelNotice(memoryStorage())).toBe(true);
    dismissLightModelNotice();
    expect(claimLightModelNotice(memoryStorage())).toBe(false);
  });

  it('renders the card with a dismiss button on Review, and always in Settings', () => {
    dismissLightModelNotice();
    const review = renderToStaticMarkup(<AnalysisModelNotice modelUrl="models/katago-small.bin.gz" once />);
    expect(review).toBe('');

    const settings = renderToStaticMarkup(<AnalysisModelNotice modelUrl="models/katago-small.bin.gz" />);
    expect(settings).toContain('Using the light model');
    expect(settings).not.toContain('data-analysis-model-notice-dismiss');
    expect(settings.toLowerCase()).not.toContain('test model');

    resetLightModelNoticeForTests();
    const first = renderToStaticMarkup(<AnalysisModelNotice modelUrl="models/katago-small.bin.gz" once />);
    expect(first).toContain('data-analysis-model-notice-dismiss="true"');
  });

  it('says nothing about a full-strength model', () => {
    expect(renderToStaticMarkup(<AnalysisModelNotice modelUrl="models/kata1-b18.bin.gz" once />)).toBe('');
  });
});
