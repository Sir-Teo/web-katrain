import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOT_PERSONAS } from '../src/data/botPersonas';
import {
  decideFirstRun,
  describeFirstRunSettings,
  firstRunAnswerToRecord,
  FIRST_GAME_SETUP,
  FIRST_RUN_CHOICES,
  FIRST_RUN_PENDING,
  FIRST_RUN_OPTIONS,
  FIRST_RUN_STORAGE_KEY,
  getFirstRunOption,
  getFirstRunOptionText,
  hasStoredSettings,
  isFirstRunChoice,
  readFirstRunAnswer,
  readFirstRunDecision,
  STORED_SETTINGS_KEYS,
  writeFirstRunAnswer,
} from '../src/utils/firstRun';
import { isLayoutPreset } from '../src/utils/layoutPreset';
import { isStudentLevel } from '../src/utils/studentLevel';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  });
  return values;
}

const base = {
  answer: null,
  hasStoredSettings: false,
  storageAvailable: true,
  openedWithContent: false,
  embedded: false,
};

describe('first-run presets', () => {
  it('maps each answer to the student level, analysis mode, layout and landing it promises', () => {
    const mapping = Object.fromEntries(
      FIRST_RUN_OPTIONS.map((option) => [option.choice, { ...option.settings, landing: option.landing }])
    );

    expect(mapping).toEqual({
      new: { studentLevel: '20k', analysisExperience: 'coach', layoutPreset: 'simple', landing: 'lessons' },
      rules: { studentLevel: '18k', analysisExperience: 'coach', layoutPreset: 'simple', landing: 'first-game' },
      kyu: { studentLevel: '10k', analysisExperience: 'coach', layoutPreset: 'simple', landing: 'board' },
      dan: { studentLevel: '1d', analysisExperience: 'pro', layoutPreset: 'pro', landing: 'board' },
    });
  });

  it('offers every choice once, in order, with values the settings accept', () => {
    expect(FIRST_RUN_OPTIONS.map((option) => option.choice)).toEqual([...FIRST_RUN_CHOICES]);
    for (const option of FIRST_RUN_OPTIONS) {
      // A preset the settings validator would drop on the next load would
      // undo the answer silently.
      expect(isStudentLevel(option.settings.studentLevel)).toBe(true);
      expect(isLayoutPreset(option.settings.layoutPreset)).toBe(true);
      expect(['coach', 'pro']).toContain(option.settings.analysisExperience);
      // The text lives in the English catalog now, keyed by the choice.
      const text = getFirstRunOptionText(option.choice);
      expect(text.title.length).toBeGreaterThan(0);
      expect(text.detail).toMatch(/[.!?]$/);
      expect(getFirstRunOption(option.choice)).toBe(option);
    }
  });

  it('recognises only the four choices', () => {
    for (const choice of FIRST_RUN_CHOICES) expect(isFirstRunChoice(choice)).toBe(true);
    for (const value of ['skipped', 'returning', '', 'pro', null, 3]) expect(isFirstRunChoice(value)).toBe(false);
  });

  it('confirms an answer in a sentence that says where to change it', () => {
    expect(describeFirstRunSettings(getFirstRunOption('new').settings)).toBe(
      'Simple layout, Coach analysis, and moves judged for 20 kyu. Change any of these in Settings.'
    );
    expect(describeFirstRunSettings(getFirstRunOption('dan').settings)).toBe(
      'Pro layout, Pro analysis, and moves judged for 1 dan. Change any of these in Settings.'
    );
    for (const option of FIRST_RUN_OPTIONS) {
      expect(describeFirstRunSettings(option.settings)).toMatch(/[.!?]$/);
    }
  });

  it('starts the first game on 9x9, even, against the weakest bot, with the player moving first', () => {
    const persona = BOT_PERSONAS.find((candidate) => candidate.id === FIRST_GAME_SETUP.personaId);
    expect(persona, 'the first-game persona is not on the roster').toBeDefined();
    expect(persona!.rankKyu).toBe(Math.max(...BOT_PERSONAS.map((candidate) => candidate.rankKyu)));
    expect(FIRST_GAME_SETUP).toMatchObject({ boardSize: 9, handicap: 0, aiColor: 'white' });
  });
});

describe('decideFirstRun', () => {
  it('asks on a fresh visit with storage', () => {
    expect(decideFirstRun(base)).toBe('show');
  });

  it('never asks again once anything has been stored as the answer', () => {
    for (const answer of ['new', 'dan', 'skipped', 'returning', 'some-future-value']) {
      expect(decideFirstRun({ ...base, answer })).toBe('answered');
      expect(decideFirstRun({ ...base, answer, hasStoredSettings: true })).toBe('answered');
    }
  });

  it('treats saved settings without an answer as a returning player', () => {
    expect(decideFirstRun({ ...base, hasStoredSettings: true })).toBe('returning');
    // Even when opened on a shared link: the player is known, so record it.
    expect(decideFirstRun({ ...base, hasStoredSettings: true, openedWithContent: true })).toBe('returning');
  });

  it('defers when the visit is not the player’s own or cannot be remembered', () => {
    expect(decideFirstRun({ ...base, storageAvailable: false })).toBe('deferred');
    expect(decideFirstRun({ ...base, openedWithContent: true })).toBe('deferred');
    expect(decideFirstRun({ ...base, embedded: true })).toBe('deferred');
  });

  it('reads an empty stored answer as no answer', () => {
    expect(decideFirstRun({ ...base, answer: '' })).toBe('show');
  });

  it('asks a newcomer again who left without answering, though settings were saved meanwhile', () => {
    // The app saves its settings moments after a first load, so on the next
    // visit only the pending note tells this person from a returning player.
    expect(decideFirstRun({ ...base, answer: FIRST_RUN_PENDING, hasStoredSettings: true })).toBe('show');
    expect(decideFirstRun({ ...base, answer: FIRST_RUN_PENDING, hasStoredSettings: true, openedWithContent: true })).toBe('deferred');
    expect(decideFirstRun({ ...base, answer: FIRST_RUN_PENDING, embedded: true })).toBe('deferred');
  });
});

describe('firstRunAnswerToRecord', () => {
  it('notes a newcomer as pending, once, whether asked now or later', () => {
    expect(firstRunAnswerToRecord('show', null)).toBe(FIRST_RUN_PENDING);
    expect(firstRunAnswerToRecord('deferred', null)).toBe(FIRST_RUN_PENDING);
    expect(firstRunAnswerToRecord('show', FIRST_RUN_PENDING)).toBeNull();
    expect(firstRunAnswerToRecord('deferred', FIRST_RUN_PENDING)).toBeNull();
  });

  it('remembers a returning player, and leaves an answer alone', () => {
    expect(firstRunAnswerToRecord('returning', null)).toBe('returning');
    expect(firstRunAnswerToRecord('answered', 'dan')).toBeNull();
    expect(firstRunAnswerToRecord('answered', 'skipped')).toBeNull();
  });

  it('carries a newcomer through a reload that saved settings in between', () => {
    const answer = firstRunAnswerToRecord(decideFirstRun(base), null);
    const nextVisit = decideFirstRun({ ...base, answer, hasStoredSettings: true });
    expect(nextVisit).toBe('show');
  });
});

describe('first-run storage', () => {
  it('stores and reads the answer under its own key', () => {
    const values = stubStorage();

    expect(readFirstRunAnswer()).toBeNull();
    writeFirstRunAnswer('kyu');
    expect(values.get(FIRST_RUN_STORAGE_KEY)).toBe('kyu');
    expect(readFirstRunAnswer()).toBe('kyu');
  });

  it('counts settings under any of the stored keys as a previous visit', () => {
    stubStorage();
    expect(hasStoredSettings()).toBe(false);

    for (const key of STORED_SETTINGS_KEYS) {
      stubStorage({ [key]: '{}' });
      expect(hasStoredSettings(), key).toBe(true);
    }
    // The same key the store saves to, so seeded test fixtures count.
    expect(STORED_SETTINGS_KEYS[0]).toBe('web-katrain:settings:v3');
  });

  it('decides from what the browser holds', () => {
    stubStorage();
    expect(readFirstRunDecision({ openedWithContent: false, embedded: false })).toBe('show');

    stubStorage({ 'web-katrain:settings:v3': '{"soundEnabled":false}' });
    expect(readFirstRunDecision({ openedWithContent: false, embedded: false })).toBe('returning');

    stubStorage({ [FIRST_RUN_STORAGE_KEY]: 'skipped' });
    expect(readFirstRunDecision({ openedWithContent: false, embedded: false })).toBe('answered');

    stubStorage({ [FIRST_RUN_STORAGE_KEY]: FIRST_RUN_PENDING, 'web-katrain:settings:v3': '{}' });
    expect(readFirstRunDecision({ openedWithContent: false, embedded: false })).toBe('show');
  });

  it('does not ask when the browser has no storage to remember the answer in', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readFirstRunDecision({ openedWithContent: false, embedded: false })).toBe('deferred');
    // And writing is harmless.
    expect(() => writeFirstRunAnswer('skipped')).not.toThrow();
  });
});
