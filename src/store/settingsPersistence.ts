/**
 * The app's settings: their defaults, and reading and writing them in
 * localStorage, which holds input the app did not write (see
 * normalizeStoredSettings).
 */
import { embeddedAvailable, parseEmbeddedOverrides } from '../engine/katago/embeddedConfig';
import { normalizeTuning } from '../engine/katago/tuning';
import { DEFAULT_BOARD_SIZE, type GameSettings, type BoardSize, type KataGoBackendPreference } from '../types';
import { DEFAULT_EVAL_THRESHOLDS } from '../utils/nodeAnalysis';
import { DEFAULT_STUDENT_LEVEL, isStudentLevel } from '../utils/studentLevel';
import { DEFAULT_LAYOUT_PRESET, isLayoutPreset } from '../utils/layoutPreset';
import { KATAGO_HUMAN_MODEL_URL, KATAGO_RECOMMENDED_MODEL_URL, KATAGO_SMALL_MODEL_PATH } from '../engine/katago/modelDefaults';
import { KATAGO_HUMAN_PROFILE_DEFAULT } from '../engine/katago/searchParams';
import { publicUrl } from '../utils/publicUrl';
import { isLegacyGameEncoding } from '../utils/gameRecordImport';
import { isBoardThemeId } from '../utils/boardThemes';
import { isAppLocaleId } from '../utils/locales';
import { getMaxHandicap, normalizeBoardSize } from '../utils/boardSize';
import { isGameRules } from '../utils/goRules';
import { readLocalStorage, writeLocalStorage } from '../utils/storage';

export const SETTINGS_STORAGE_KEY = 'web-katrain:settings:v3';
export const DEFAULT_KATAGO_VISITS = 5000;
/**
 * Stamped on every save, so that a value which was only the default of its day
 * can be told from the same value chosen since. Saves without it are older than
 * automatic threads for the built-in engine: every one holds a thread count,
 * and a 2 there is the default nobody picked. Before revision 3 the network
 * read each position from a random side by default, and two reviews of one game
 * disagreed; that `true` becomes today's default, and one chosen since is kept.
 */
const SETTINGS_REVISION_FIELD = 'settingsRevision';
const SETTINGS_REVISION = 3;

const normalizeModelUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(blob:|data:)/i.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('/models/')) return publicUrl(trimmed.slice(1));
    return trimmed;
  }
  if (trimmed.startsWith('models/')) return publicUrl(trimmed);
  return trimmed;
};

const normalizeKataGoBackend = (value: unknown): KataGoBackendPreference | null => {
  return value === 'wasm' || value === 'webgpu' || value === 'cpu' ? value : null;
};

/**
 * Make sense of whatever is in localStorage under the settings key.
 *
 * This reads input the app did not write: the key is editable by hand, it
 * survives across versions, and a value that was valid two releases ago may name
 * a board theme or a backend that no longer exists. Every field that could reach
 * arithmetic or a lookup is checked here, and anything that fails is dropped so
 * the default takes over — losing one preference is always better than failing
 * to start.
 *
 * Separated from the read so it can be tested and fuzzed, which is the only
 * reason it is exported.
 */
export function normalizeStoredSettings(parsed: unknown): Partial<GameSettings> | null {
  {
    // An array is an object as far as typeof is concerned, and spreading one
    // over the defaults would put numeric keys into the settings.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    // An uploaded human net lives in a blob: URL that dies with the page, so a
    // stored one would only produce a failing fetch on the next load.
    if ('humanSlModelUrl' in parsed) {
      const stored = (parsed as { humanSlModelUrl?: unknown }).humanSlModelUrl;
      if (typeof stored !== 'string' || /^blob:/i.test(stored.trim())) {
        delete (parsed as { humanSlModelUrl?: unknown }).humanSlModelUrl;
      }
    }
    if ('katagoModelUrl' in parsed) {
      const normalized = normalizeModelUrl((parsed as { katagoModelUrl?: unknown }).katagoModelUrl);
      if (normalized) {
        // katagotraining.org sends no CORS headers, so a stored link to its b18
        // could never load; the same network is now a tier this site serves.
        (parsed as { katagoModelUrl: string }).katagoModelUrl =
          normalized === KATAGO_RECOMMENDED_MODEL_URL ? publicUrl(KATAGO_SMALL_MODEL_PATH) : normalized;
      } else {
        delete (parsed as { katagoModelUrl?: unknown }).katagoModelUrl;
      }
    }
    if ('katagoBackend' in parsed) {
      const backend = normalizeKataGoBackend((parsed as { katagoBackend?: unknown }).katagoBackend);
      if (backend) {
        (parsed as { katagoBackend: KataGoBackendPreference }).katagoBackend = backend;
      } else {
        delete (parsed as { katagoBackend?: unknown }).katagoBackend;
      }
    }
    if ('boardTheme' in parsed) {
      if (!isBoardThemeId((parsed as { boardTheme?: unknown }).boardTheme)) {
        delete (parsed as { boardTheme?: unknown }).boardTheme;
      }
    }
    if ('appLocale' in parsed) {
      if (!isAppLocaleId((parsed as { appLocale?: unknown }).appLocale)) {
        delete (parsed as { appLocale?: unknown }).appLocale;
      }
    }
    if ('legacyGameEncoding' in parsed && !isLegacyGameEncoding((parsed as { legacyGameEncoding?: unknown }).legacyGameEncoding)) {
      delete (parsed as { legacyGameEncoding?: unknown }).legacyGameEncoding;
    }
    if ('analysisExperience' in parsed) {
      const experience = (parsed as { analysisExperience?: unknown }).analysisExperience;
      if (experience !== 'coach' && experience !== 'pro') {
        delete (parsed as { analysisExperience?: unknown }).analysisExperience;
      }
    }
    if ('defaultBoardSize' in parsed) {
      const sizeRaw = (parsed as { defaultBoardSize?: unknown }).defaultBoardSize;
      const sizeNum = typeof sizeRaw === 'number' ? sizeRaw : Number.parseInt(String(sizeRaw ?? ''), 10);
      (parsed as { defaultBoardSize: BoardSize }).defaultBoardSize = normalizeBoardSize(sizeNum, DEFAULT_BOARD_SIZE);
    }
    if ('defaultHandicap' in parsed) {
      const size = (parsed as { defaultBoardSize?: BoardSize }).defaultBoardSize ?? DEFAULT_BOARD_SIZE;
      const max = getMaxHandicap(size);
      const raw = (parsed as { defaultHandicap?: unknown }).defaultHandicap;
      const num = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
      (parsed as { defaultHandicap: number }).defaultHandicap = Number.isFinite(num)
        ? Math.max(0, Math.min(Math.floor(num), max))
        : 0;
    }

    /**
     * The fields above are each checked by hand because each needs a different
     * repair. The rest only need "is this still one of the shapes the UI can
     * read?", so they are listed rather than written out, and anything that
     * fails is dropped so the default takes over.
     *
     * These were missed, and `trainerEvalThresholds` was the one that mattered:
     * the readers all guard with `?.length`, which a *string* passes, so a
     * stored `"abc"` reached `computeGameReport` and threw on `thresholds.map`
     * — the Game Report died on settings the app had itself declared valid.
     * The others degrade quietly rather than throwing (`data-ui-theme="nope"`
     * matches no CSS; `trainerShowDots: 7` indexes to `undefined`), which is
     * worse to diagnose, not better.
     */
    const oneOf = <T extends string>(...allowed: T[]) => (value: unknown): boolean =>
      typeof value === 'string' && (allowed as string[]).includes(value);
    const arrayOf = (test: (item: unknown) => boolean) => (value: unknown): boolean =>
      Array.isArray(value) && value.length > 0 && value.every(test);
    const topMovesMetric = oneOf(
      'top_move_score', 'top_move_delta_score', 'top_move_winrate',
      'top_move_delta_winrate', 'top_move_visits', 'top_move_nothing',
    );
    /**
     * Every remaining numeric setting, which must be a real number.
     *
     * The readers clamp, but `Math.max(1, Math.min(value, 64))` is not a
     * clamp: given a string or NaN both comparisons are false and the result
     * is NaN, which then passes for a number all the way down. Measured with
     * the real engine: a batch size of NaN makes `jobs.length < batchSize`
     * false on the first try, so the batch comes back empty, the root never
     * gains a visit, and the search's own stuck-batch guard breaks out --
     * analysis returns nothing at all, immediately, with no error anywhere.
     *
     * `defaultBoardSize` and `defaultHandicap` are absent because they are
     * repaired above rather than dropped; each has a meaningful nearest value.
     */
    const numericSettings = [
      'noteFontScale', 'tsumegoFrameMargin', 'setupPositionMove', 'setupPositionAdvantage',
      'timerMainTimeMinutes', 'timerByoLengthSeconds', 'timerByoPeriods', 'timerMinimalUseSeconds',
      'showLastNMistakes', 'mistakeThreshold', 'animPvTimeSeconds', 'animPvMoves',
      'trainerLowVisits', 'katagoVisits', 'katagoFastVisits', 'katagoMaxTimeMs',
      'katagoBatchSize', 'katagoMaxChildren', 'katagoTopK', 'katagoWideRootNoise',
      'katagoRootPolicyTemperature', 'katagoAnalysisPvLen', 'aiThinkTimeMs',
    ] as const satisfies ReadonlyArray<keyof GameSettings>;
    const numericFields = parsed as Record<string, unknown>;
    for (const key of numericSettings) {
      if (!(key in numericFields)) continue;
      const value = numericFields[key];
      if (typeof value === 'number' && Number.isFinite(value)) continue;
      // A number written as text still says what the reader wanted, the way
      // `defaultBoardSize` above treats one. Anything else has no number in it.
      // `Number('')` and `Number('   ')` are both 0, which is a value nobody
      // wrote down; only text with something in it can name a number.
      const text = typeof value === 'string' ? value.trim() : '';
      const parsedNumber = text ? Number(text) : Number.NaN;
      if (Number.isFinite(parsedNumber)) numericFields[key] = parsedNumber;
      else delete numericFields[key];
    }

    const checks: Array<[keyof GameSettings, (value: unknown) => boolean]> = [
      // `labels` in computeGameReport names the second-to-last threshold, so a
      // single-entry list is not a usable ladder even though it is an array.
      ['trainerEvalThresholds', (value) =>
        Array.isArray(value) && value.length >= 2
        && value.every((item) => typeof item === 'number' && Number.isFinite(item))],
      ['trainerShowDots', arrayOf((item) => typeof item === 'boolean')],
      ['trainerSaveFeedback', arrayOf((item) => typeof item === 'boolean')],
      ['uiTheme', oneOf('system', 'noir', 'kaya', 'studio', 'light')],
      ['uiDensity', oneOf('compact', 'comfortable', 'large')],
      ['gameRules', isGameRules],
      ['trainerTheme', oneOf('theme:normal', 'theme:red-green-colourblind')],
      ['trainerTopMovesShow', topMovesMetric],
      ['trainerTopMovesShowSecondary', topMovesMetric],
      ['analysisPolicyMetric', oneOf('policy', 'delta_score', 'delta_winrate')],
      ['analysisSwingCompare', oneOf('previous', 'best')],
      ['katagoOwnershipMode', oneOf('root', 'tree')],
      ['engineSource', oneOf('browser', 'embedded', 'local')],
      ['embeddedMode', oneOf('reference', 'parallel')],
      ['embeddedThreads', (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 8],
      ['embeddedCleanup', (v) => typeof v === 'boolean'],
      ['embeddedGpu', (v) => typeof v === 'boolean'],
      ['embeddedPlay', (v) => typeof v === 'boolean'],
      ['embeddedOverrides', (v) => {
        if (typeof v !== 'string') return false;
        try { parseEmbeddedOverrides(v); return true; } catch { return false; }
      }],
      ['humanSlBotStyle', oneOf('imitate', 'search')],
      ['analysisPolicySource', oneOf('engine', 'human')],
      ['aiStrategy', oneOf(
        'default', 'human', 'handicap', 'antimirror', 'rank', 'scoreloss', 'policy', 'weighted',
        'pick', 'local', 'tenuki', 'territory', 'influence', 'jigo', 'simple', 'settle',
      )],
      ['studentLevel', isStudentLevel],
      ['layoutPreset', isLayoutPreset],
      ['teachNumUndoPrompts', (value) =>
        Array.isArray(value) && value.every((item) => typeof item === 'number' && Number.isFinite(item))],
    ];
    const fields = parsed as Record<string, unknown>;
    for (const [key, isValid] of checks) {
      if (key in fields && !isValid(fields[key])) delete fields[key];
    }

    // Whatever is left must at least have its default's type. A stored
    // `humanSlProfile: null` reached describeHumanProfile, whose
    // `profile.startsWith` threw while the desktop notes panel rendered -- the
    // whole UI failed to start on one corrupt field.
    const defaults = defaultSettings as unknown as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      if (!(key in defaults)) continue;
      const expected = defaults[key];
      const value = fields[key];
      if (Array.isArray(expected)) {
        if (!Array.isArray(value)) delete fields[key];
      } else if (typeof expected === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) delete fields[key];
      } else if (typeof expected === 'string' || typeof expected === 'boolean') {
        if (typeof value !== typeof expected) delete fields[key];
      }
    }

    if (!(SETTINGS_REVISION_FIELD in fields) && fields.embeddedThreads === 2) delete fields.embeddedThreads;
    const revision = Number(fields[SETTINGS_REVISION_FIELD]) || 1;
    if (revision < 3 && fields.katagoNnRandomize === true) delete fields.katagoNnRandomize;
    delete fields[SETTINGS_REVISION_FIELD];
    if ('katagoTuning' in fields) fields.katagoTuning = normalizeTuning(fields.katagoTuning);
    return parsed as Partial<GameSettings>;
  }
}

export const loadStoredSettings = (): Partial<GameSettings> | null => {
  try {
    const raw = readLocalStorage(SETTINGS_STORAGE_KEY);
    return raw ? normalizeStoredSettings(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
};

export const saveStoredSettings = (settings: GameSettings): void => {
  writeLocalStorage(SETTINGS_STORAGE_KEY, JSON.stringify({ ...settings, [SETTINGS_REVISION_FIELD]: SETTINGS_REVISION }));
};


export const defaultSettings: GameSettings = {
  appLocale: 'en',
  soundEnabled: true,
  showCoordinates: true,
  showMoveNumbers: false,
  showBoardControls: true,
  showAnalysisBar: true,
  noteFontScale: 1,
  fuzzyStonePlacement: true,
  showNextMovePreview: true,
  boardTheme: 'hikaru',
  // 'system' resolves to noir/light per the device's color-scheme preference.
  uiTheme: 'system',
  uiDensity: 'comfortable',
  analysisExperience: 'coach',
  // Pro is the layout the app has always had, so anyone whose settings predate
  // the preset -- and anyone who skips the first-run question -- keeps it.
  layoutPreset: DEFAULT_LAYOUT_PRESET,
  gamepadNavigation: true,
  hapticFeedback: true,
  defaultBoardSize: DEFAULT_BOARD_SIZE,
  defaultHandicap: 0,
  tsumegoFrameMargin: 4,
  tsumegoFrameKoAllowed: false,
  setupPositionMove: 100,
  setupPositionAdvantage: 20,
  timerSound: true,
  // No clock until a player asks for one in New Game or Settings: a 30 s x 5
  // byo-yomi used to be on from the start, so the gentle first 9x9 game ran
  // against it and every loaded pro game showed one.
  timerMainTimeMinutes: 0,
  timerByoLengthSeconds: 30,
  timerByoPeriods: 0,
  timerMinimalUseSeconds: 0,
  showLastNMistakes: 3,
  mistakeThreshold: 3.0,
  studentLevel: DEFAULT_STUDENT_LEVEL,
  legacyGameEncoding: 'auto',
  loadSgfRewind: true,
  loadSgfFastAnalysis: false,
  animPvTimeSeconds: 0.5,
  animPvMoves: 100,
  gameRules: 'japanese',
  trainerLowVisits: 25,
  trainerTheme: 'theme:normal',
  trainerEvalThresholds: [...DEFAULT_EVAL_THRESHOLDS],
  trainerShowDots: [true, true, true, true, true, true],
  trainerSaveFeedback: [true, true, true, true, false, false],
  trainerEvalShowAi: true,
  trainerTopMovesShow: 'top_move_delta_score',
  trainerTopMovesShowSecondary: 'top_move_visits',
  trainerExtraPrecision: false,
  trainerSaveAnalysis: true,
  trainerSaveMarks: false,
  trainerLockAi: false,
  analysisShowChildren: true,
  analysisShowEval: true,
  analysisShowHints: true,
  analysisShowPolicy: false,
  analysisPolicyMetric: 'policy',
  analysisShowOwnership: true,
  analysisShowSwing: false,
  analysisSwingCompare: 'previous',
  katagoModelUrl: publicUrl(KATAGO_SMALL_MODEL_PATH),
  katagoBackend: 'webgpu',
  katagoVisits: DEFAULT_KATAGO_VISITS,
  katagoFastVisits: 25,
  katagoMaxTimeMs: 8000,
  katagoBatchSize: 16,
  katagoMaxChildren: DEFAULT_BOARD_SIZE * DEFAULT_BOARD_SIZE,
  katagoTopK: 10,
  katagoReuseTree: true,
  katagoOwnershipMode: 'root',
  katagoWideRootNoise: 0.04,
  katagoRootPolicyTemperature: 1.0,
  katagoFillDameBeforePass: true,
  engineSource: embeddedAvailable() ? 'embedded' : 'browser',
  embeddedMode: 'parallel',
  embeddedThreads: 0,
  embeddedGpu: false,
  embeddedCleanup: false,
  embeddedOverrides: '',
  embeddedPlay: true,
  localEngineUrl: '',
  katagoAnalysisPvLen: 15,
  katagoNnRandomize: false,
  katagoConservativePass: true,
  humanSlEnabled: false,
  humanSlModelUrl: KATAGO_HUMAN_MODEL_URL,
  humanSlProfile: KATAGO_HUMAN_PROFILE_DEFAULT,
  humanSlBotStyle: 'imitate',
  humanSlAdaptive: false,
  analysisPolicySource: 'engine',
  teachNumUndoPrompts: [1, 1, 1, 0.5, 0, 0],

  aiStrategy: 'rank',
  aiThinkTimeMs: 0,
  aiHandicapAutomatic: true,
  aiHandicapPda: 0,
  aiRankKyu: 4.0,
  aiScoreLossStrength: 0.2,
  aiPolicyOpeningMoves: 22,
  aiWeightedPickOverride: 1.0,
  aiWeightedWeakenFac: 1.25,
  aiWeightedLowerBound: 0.001,

  aiPickPickOverride: 0.95,
  aiPickPickN: 5,
  aiPickPickFrac: 0.35,

  aiLocalPickOverride: 0.95,
  aiLocalStddev: 1.5,
  aiLocalPickN: 15,
  aiLocalPickFrac: 0.0,
  aiLocalEndgame: 0.5,

  aiTenukiPickOverride: 0.85,
  aiTenukiStddev: 7.5,
  aiTenukiPickN: 5,
  aiTenukiPickFrac: 0.4,
  aiTenukiEndgame: 0.45,

  aiInfluencePickOverride: 0.95,
  aiInfluencePickN: 5,
  aiInfluencePickFrac: 0.3,
  aiInfluenceThreshold: 3.5,
  aiInfluenceLineWeight: 10,
  aiInfluenceEndgame: 0.4,

  aiTerritoryPickOverride: 0.95,
  aiTerritoryPickN: 5,
  aiTerritoryPickFrac: 0.3,
  aiTerritoryThreshold: 3.5,
  aiTerritoryLineWeight: 2,
  aiTerritoryEndgame: 0.4,

  aiJigoTargetScore: 0.5,

  aiOwnershipMaxPointsLost: 1.75,
  aiOwnershipSettledWeight: 1.0,
  aiOwnershipOpponentFac: 0.5,
  aiOwnershipMinVisits: 3,
  aiOwnershipAttachPenalty: 1.0,
  aiOwnershipTenukiPenalty: 0.5,
};
