import React from 'react';
import type { BoardSize, GameRules, GameSettings, Player } from '../types';
import { BOARD_SIZES, getMaxHandicap } from '../utils/boardSize';
import {
  clampSetupPositionAdvantage,
  clampSetupPositionMove,
  setupPositionSummary,
} from '../utils/setupPosition';
import { RULES_OPTIONS, rulesOf } from '../utils/goRules';
import { parseKomiInput } from '../utils/komiInput';
import { AI_STRATEGY_IDS, describeAiStrength, estimateAiRank } from '../utils/aiStrength';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { DraftNumberInput } from './DraftNumberInput';
import { BotPersonaPicker } from './BotPersonaPicker';
import { BOT_PERSONAS, botPersonaAiPatch, type BotPersona } from '../data/botPersonas';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { KATAGO_HUMAN_PROFILES } from '../engine/katago/searchParams';
import { describeHumanProfile, humanProfileOptions } from '../utils/humanProfileLabel';
import { useT } from '../i18n/useT';

export type GameInfoValues = {
  blackName: string;
  whiteName: string;
  blackRank: string;
  whiteRank: string;
  event: string;
  date: string;
  place: string;
  gameName: string;
};

type AiOpponent = 'none' | Player;

export type AiConfigValues = {
  opponent: AiOpponent;
} & Pick<
  GameSettings,
  | 'aiStrategy'
  | 'humanSlProfile'
  | 'aiRankKyu'
  | 'aiScoreLossStrength'
  | 'aiPolicyOpeningMoves'
  | 'aiWeightedPickOverride'
  | 'aiWeightedWeakenFac'
  | 'aiWeightedLowerBound'
  | 'aiPickPickOverride'
  | 'aiPickPickN'
  | 'aiPickPickFrac'
  | 'aiLocalPickOverride'
  | 'aiLocalStddev'
  | 'aiLocalPickN'
  | 'aiLocalPickFrac'
  | 'aiLocalEndgame'
  | 'aiTenukiPickOverride'
  | 'aiTenukiStddev'
  | 'aiTenukiPickN'
  | 'aiTenukiPickFrac'
  | 'aiTenukiEndgame'
  | 'aiInfluencePickOverride'
  | 'aiInfluencePickN'
  | 'aiInfluencePickFrac'
  | 'aiInfluenceThreshold'
  | 'aiInfluenceLineWeight'
  | 'aiInfluenceEndgame'
  | 'aiTerritoryPickOverride'
  | 'aiTerritoryPickN'
  | 'aiTerritoryPickFrac'
  | 'aiTerritoryThreshold'
  | 'aiTerritoryLineWeight'
  | 'aiTerritoryEndgame'
  | 'aiJigoTargetScore'
  | 'aiOwnershipMaxPointsLost'
  | 'aiOwnershipSettledWeight'
  | 'aiOwnershipOpponentFac'
  | 'aiOwnershipMinVisits'
  | 'aiOwnershipAttachPenalty'
  | 'aiOwnershipTenukiPenalty'
>;

export type SetupPositionValues = {
  enabled: boolean;
  untilMove: number;
  targetAdvantage: number;
};

export type TimerConfigValues = {
  mode: 'none' | 'byo-yomi';
  mainTimeMinutes: number;
  byoLengthSeconds: number;
  byoPeriods: number;
};

interface NewGameModalProps {
  onClose: () => void;
  onStart: (opts: {
    komi: number;
    rules: GameRules;
    boardSize: BoardSize;
    handicap: number;
    info: GameInfoValues;
    aiConfig: AiConfigValues;
    timerConfig: TimerConfigValues;
    setupPosition: SetupPositionValues;
    /** Start the game with KaTrain's teaching undo armed. */
    teachMode: boolean;
  }) => void;
  /** Whether teach mode is already on, so the box reflects the live state. */
  teachModeOn: boolean;
  defaultKomi: number;
  defaultRules: GameRules;
  defaultBoardSize: BoardSize;
  defaultHandicap: number;
  defaultInfo: GameInfoValues;
  defaultAiConfig: AiConfigValues;
  defaultTimerConfig: TimerConfigValues;
  defaultSetupPosition: SetupPositionValues;
  /** A bot already picked, when New Game opens with a game set up for someone. */
  defaultPersonaId?: string | null;
}

const AI_DEFAULT_NAME = 'KataGo';
/** Names this dialog fills in itself, as opposed to one the player typed. */
const AI_FILLED_NAMES = new Set([AI_DEFAULT_NAME, ...BOT_PERSONAS.map((persona) => persona.name)]);

const BOARD_PRESETS: BoardSize[] = [9, 13, 19];

export const NewGameModal: React.FC<NewGameModalProps> = ({
  onClose,
  onStart,
  defaultKomi,
  defaultRules,
  defaultBoardSize,
  defaultHandicap,
  defaultInfo,
  defaultAiConfig,
  defaultTimerConfig,
  defaultSetupPosition,
  teachModeOn,
  defaultPersonaId = null,
}) => {
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  // Held as typed: a number state turned a cleared field into 0, which is a
  // legal komi, so the game quietly started at 0 instead of the value the
  // player was about to type.
  const [komiText, setKomiText] = React.useState(() => String(defaultKomi));
  const komi = parseKomiInput(komiText);
  const [rules, setRules] = React.useState<GameRules>(() => defaultRules);
  const [boardSize, setBoardSize] = React.useState<BoardSize>(() => defaultBoardSize);
  const [handicap, setHandicap] = React.useState(() => defaultHandicap);
  const [gameInfo, setGameInfo] = React.useState<GameInfoValues>(() => defaultInfo);
  const [aiConfig, setAiConfig] = React.useState<AiConfigValues>(() => defaultAiConfig);
  const [teachMode, setTeachMode] = React.useState(teachModeOn);
  const [timerConfig, setTimerConfig] = React.useState<TimerConfigValues>(() => defaultTimerConfig);
  const [setupPosition, setSetupPosition] = React.useState<SetupPositionValues>(() => defaultSetupPosition);
  const maxHandicap = React.useMemo(() => getMaxHandicap(boardSize), [boardSize]);

  const showAiOptions = aiConfig.opponent !== 'none';
  // The AI panel only edits the ai* fields; a handful of table lookups is far
  // cheaper than memoising it.
  const aiStrength = estimateAiRank(aiConfig.aiStrategy, aiConfig as unknown as GameSettings);
  const [personaId, setPersonaId] = React.useState<string | null>(() => defaultPersonaId);
  const selectedBot = showAiOptions && BOT_PERSONAS.find(p => p.id === personaId);
  const aiName = selectedBot ? selectedBot.name : AI_DEFAULT_NAME;
  const [showAdvancedAi, setShowAdvancedAi] = React.useState(false);
  const t = useT();
  const colorName = (player: Player) => t(player === 'black' ? 'common.black' : 'common.white');
  const updateAiConfig = (patch: Partial<AiConfigValues>) =>
    setAiConfig((prev) => ({ ...prev, ...patch }));
  const selectPersona = (persona: BotPersona) => {
    setPersonaId(persona.id);
    updateAiConfig(botPersonaAiPatch(persona) as Partial<AiConfigValues>);
  };
  const updateTimerConfig = (patch: Partial<TimerConfigValues>) =>
    setTimerConfig((prev) => ({ ...prev, ...patch }));
  const aiColor = aiConfig.opponent === 'none' ? null : aiConfig.opponent;
  const humanColor = aiColor === 'black' ? 'white' : aiColor === 'white' ? 'black' : null;
  const timerSummary = timerConfig.mode === 'none'
    ? t('newGame.noTimer')
    : t(timerConfig.mainTimeMinutes > 0 ? 'newGame.timer.withMain' : 'newGame.timer.byoOnly', {
      minutes: timerConfig.mainTimeMinutes,
      periods: timerConfig.byoPeriods,
      seconds: timerConfig.byoLengthSeconds,
    });

  React.useEffect(() => {
    setHandicap((prev) => Math.max(0, Math.min(prev, maxHandicap)));
  }, [maxHandicap]);

  // The AI's side is named for the bot picked, or the engine, and the name goes when the AI changes
  // sides. Left behind, AI as White then AI as Black -- or Human (local) --
  // started a game with both players called KataGo.
  React.useEffect(() => {
    setGameInfo((prev) => {
      const aiNameKey = aiColor === 'black' ? 'blackName' : aiColor === 'white' ? 'whiteName' : null;
      const next = { ...prev };
      for (const key of ['blackName', 'whiteName'] as const) {
        if (key !== aiNameKey && AI_FILLED_NAMES.has(prev[key])) next[key] = '';
      }
      if (aiNameKey && (!prev[aiNameKey].trim() || AI_FILLED_NAMES.has(prev[aiNameKey]))) next[aiNameKey] = aiName;
      return next.blackName === prev.blackName && next.whiteName === prev.whiteName ? prev : next;
    });
  }, [aiColor, aiName]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div
        className="new-game-modal ui-panel rounded-lg shadow-xl w-full max-w-2xl max-h-[90dvh] overflow-hidden border flex flex-col"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-game-title"
      >
        <div className="new-game-modal-header flex items-center justify-between px-4 py-3 border-b border-[var(--ui-border)] ui-bar">
          <h2 id="new-game-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('home.action.newGame')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('newGame.close')}
          >
            ✕
          </button>
        </div>
        <div className="new-game-modal-body p-4 space-y-4 overflow-y-auto flex-1 min-h-0">
          <details
            className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3"
            data-new-game-info-details="true"
          >
            <summary className="min-h-11 cursor-pointer select-none py-3 text-sm font-semibold text-[var(--ui-text)]">
              {t('newGame.info')}
              <span className="float-right text-xs font-normal ui-text-faint">{t('newGame.optional')}</span>
            </summary>
            <div className="space-y-3 pb-3 pt-1">
            {showAiOptions && humanColor ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="new-game-human-name" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.yourName', { color: colorName(humanColor) })}</label>
                    <input
                      id="new-game-human-name"
                      value={humanColor === 'black' ? gameInfo.blackName : gameInfo.whiteName}
                      onChange={(e) =>
                        setGameInfo((prev) => ({
                          ...prev,
                          [humanColor === 'black' ? 'blackName' : 'whiteName']: e.target.value,
                        }))
                      }
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      placeholder={t('newGame.yourNamePlaceholder')}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="new-game-ai-name" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.aiName', { color: colorName(aiColor ?? 'white') })}</label>
                    <input
                      id="new-game-ai-name"
                      value={aiColor === 'black' ? gameInfo.blackName : gameInfo.whiteName}
                      onChange={(e) =>
                        setGameInfo((prev) => ({
                          ...prev,
                          [aiColor === 'black' ? 'blackName' : 'whiteName']: e.target.value,
                        }))
                      }
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      placeholder={aiName}
                    />
                  </div>
                  <div className="space-y-1 col-span-2">
                    <label htmlFor="new-game-human-rank" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.yourRank')}</label>
                    <input
                      id="new-game-human-rank"
                      value={humanColor === 'black' ? gameInfo.blackRank : gameInfo.whiteRank}
                      onChange={(e) =>
                        setGameInfo((prev) => ({
                          ...prev,
                          [humanColor === 'black' ? 'blackRank' : 'whiteRank']: e.target.value,
                        }))
                      }
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      placeholder={t('newGame.rankPlaceholder')}
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="new-game-black-name" className="text-[var(--ui-text-muted)] text-sm">{t('common.black')}</label>
                  <input
                    id="new-game-black-name"
                    value={gameInfo.blackName}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, blackName: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder={t('newGame.blackPlaceholder')}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-white-name" className="text-[var(--ui-text-muted)] text-sm">{t('common.white')}</label>
                  <input
                    id="new-game-white-name"
                    value={gameInfo.whiteName}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, whiteName: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder={t('newGame.whitePlaceholder')}
                  />
                </div>
                <div className="space-y-1">
                  {/* "Rank" alone reads fine under the Black/White column heads (and
                      matches GameInfoPanel's edit form); aria-label keeps the two
                      fields distinguishable out of visual context. */}
                  <label htmlFor="new-game-black-rank" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.rank')}</label>
                  <input
                    id="new-game-black-rank"
                    aria-label={t('newGame.blackRank')}
                    value={gameInfo.blackRank}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, blackRank: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder={t('newGame.rankPlaceholder')}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-white-rank" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.rank')}</label>
                  <input
                    id="new-game-white-rank"
                    aria-label={t('newGame.whiteRank')}
                    value={gameInfo.whiteRank}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, whiteRank: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder={t('newGame.rankPlaceholder')}
                  />
                </div>
              </div>
            )}
            <details className="rounded-lg border border-[var(--ui-border)] ui-panel px-3 py-2">
              <summary className="text-sm text-[var(--ui-text)] cursor-pointer select-none">
                {t('newGame.eventDetails')}
              </summary>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="new-game-event" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.event')}</label>
                  <input
                    id="new-game-event"
                    value={gameInfo.event}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, event: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-date" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.date')}</label>
                  <input
                    id="new-game-date"
                    value={gameInfo.date}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, date: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder="YYYY-MM-DD"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-place" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.place')}</label>
                  <input
                    id="new-game-place"
                    value={gameInfo.place}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, place: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    placeholder={t('newGame.placePlaceholder')}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-name" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.gameName')}</label>
                  <input
                    id="new-game-name"
                    value={gameInfo.gameName}
                    onChange={(e) => setGameInfo((prev) => ({ ...prev, gameName: e.target.value }))}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  />
                </div>
              </div>
            </details>
            </div>
          </details>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="new-game-board-size" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.boardSize')}</label>
              <div className="board-size-options" role="group" aria-label={t('newGame.boardSize')}>
                {BOARD_PRESETS.map(size => (
                  <button
                    type="button"
                    key={size}
                    aria-pressed={boardSize === size}
                    onClick={() => setBoardSize(size)}
                  >
                    {size}×{size}
                  </button>
                ))}
                <div className="relative min-w-0">
                  <select
                    id="new-game-board-size"
                    value={boardSize}
                    onChange={(e) => setBoardSize(Number(e.target.value) as BoardSize)}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  >
                    {BOARD_SIZES.map((size) => (
                      <option key={size} value={size}>{size}×{size}</option>
                    ))}
                  </select>
                  {BOARD_PRESETS.includes(boardSize) && (
                    <span aria-hidden="true" className="board-size-more">{t('newGame.moreSizes')}</span>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="new-game-rules" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.rules')}</label>
              <select
                id="new-game-rules"
                value={rules}
                onChange={(e) => setRules(e.target.value as GameRules)}
                className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
              >
                {RULES_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {t(`rules.label.${option.id}`)}
                  </option>
                ))}
              </select>
              <p className="text-xs ui-text-faint">{t(`rules.summary.${rulesOf(rules).id}`)}</p>
            </div>
          </div>
          {/* Both hold 1–3 characters, so they pair up even on a phone — matching
              the name and rank rows above instead of taking a full row each. */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="new-game-komi" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.komi')}</label>
              <input
                id="new-game-komi"
                type="number"
                step="0.5"
                value={komiText}
                onChange={(e) => setKomiText(e.target.value)}
                aria-invalid={komi === null}
                aria-describedby={komi === null ? 'new-game-komi-error' : undefined}
                className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
              />
              {komi === null && (
                <div id="new-game-komi-error" className="text-[0.6875rem] text-[var(--ui-danger)]">
                  {t('newGame.komiError')}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <label htmlFor="new-game-handicap" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.handicap')}</label>
              <DraftNumberInput
                id="new-game-handicap"
                min={0}
                max={maxHandicap}
                step={1}
                value={handicap}
                onChange={(e) => {
                  const next = Number.parseInt(e.target.value || '0', 10);
                  setHandicap(Math.max(0, Math.min(Number.isFinite(next) ? next : 0, maxHandicap)));
                }}
                className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
              />
              <div className="text-[0.6875rem] ui-text-faint">
                {handicap > 0 ? t('newGame.handicapNote') : t('newGame.evenNote')}
              </div>
            </div>
          </div>
          <div className="space-y-3">
            <div className="text-xs uppercase tracking-wide ui-text-faint">{t('newGame.opponent')}</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1 col-span-2">
                <label htmlFor="new-game-opponent" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.playAgainst')}</label>
                <select
                  id="new-game-opponent"
                  value={aiConfig.opponent}
                  onChange={(e) => updateAiConfig({ opponent: e.target.value as AiOpponent })}
                  className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                >
                  <option value="none">{t('newGame.opponent.none')}</option>
                  <option value="black">{t('newGame.opponent.black')}</option>
                  <option value="white">{t('newGame.opponent.white')}</option>
                </select>
              </div>
            </div>
            {showAiOptions && (
              <>
                <div className="text-xs ui-text-faint">
                  {t(humanColor === 'black' ? 'newGame.youPlay.black' : 'newGame.youPlay.white')}
                </div>
                <div className="space-y-2">
                  <div className="text-[var(--ui-text-muted)] text-sm">{t('newGame.chooseBot')}</div>
                  <BotPersonaPicker selectedId={personaId} onSelect={selectPersona} />
                </div>
                {/* Offered here because this is the moment it is wanted: the
                    chip on the board is only findable by someone who already
                    knows the feature exists. */}
                <label className="flex items-start gap-2 text-sm text-[var(--ui-text)]">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={teachMode}
                    onChange={(e) => setTeachMode(e.target.checked)}
                    data-new-game-teach-mode="true"
                  />
                  <span>
                    {t('newGame.teach')}
                    <span className="block text-xs ui-text-faint">
                      {t('newGame.teachHint')}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowAdvancedAi((prev) => !prev)}
                  className="text-xs font-semibold text-[var(--ui-accent)] hover:underline"
                  aria-expanded={showAdvancedAi}
                >
                  {showAdvancedAi ? t('newGame.advancedHide') : t('newGame.advancedShow')}
                </button>
                <div className={showAdvancedAi ? 'space-y-1' : 'hidden'}>
                  <label htmlFor="new-game-ai-strategy" className="text-[var(--ui-text-muted)] text-sm">{t('ai.strategy')}</label>
                  <select
                    id="new-game-ai-strategy"
                    value={aiConfig.aiStrategy}
                    onChange={(e) => {
                      setPersonaId(null);
                      updateAiConfig({ aiStrategy: e.target.value as GameSettings['aiStrategy'] });
                    }}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  >
                    {AI_STRATEGY_IDS.map((strategy) => (
                      <option key={strategy} value={strategy}>{t(`ai.strategy.${strategy}`)}</option>
                    ))}
                  </select>
                  <p className="text-xs ui-text-faint" data-new-game-ai-strength={aiStrength.label ?? 'none'}>
                    {describeAiStrength(aiStrength, t.locale)}
                  </p>
                </div>
                {aiConfig.aiStrategy === 'human' && (
                  <div className="space-y-1">
                    <label htmlFor="new-game-human-profile" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.playsLike')}</label>
                    <select
                      id="new-game-human-profile"
                      value={aiConfig.humanSlProfile}
                      onChange={(e) => updateAiConfig({ humanSlProfile: e.target.value })}
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    >
                      {humanProfileOptions(KATAGO_HUMAN_PROFILES, aiConfig.humanSlProfile).map((profile) => (
                        <option key={profile} value={profile}>
                          {describeHumanProfile(profile, t.locale)}
                        </option>
                      ))}
                    </select>
                    <div className="text-xs ui-text-faint">{t('newGame.humanNetNote')}</div>
                  </div>
                )}
                {aiConfig.aiStrategy === 'rank' && (
                  <div className="space-y-1">
                    <label htmlFor="new-game-ai-rank-target" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.rankTarget')}</label>
                    <DraftNumberInput
                      id="new-game-ai-rank-target"
                      min={-5}
                      max={20}
                      step={0.5}
                      value={aiConfig.aiRankKyu}
                      onChange={(e) => {
                        const raw = parseFloat(e.target.value || '0');
                        const clamped = Number.isNaN(raw) ? 0 : Math.min(20, Math.max(-5, raw));
                        updateAiConfig({ aiRankKyu: clamped });
                      }}
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    />
                    <div className="text-xs ui-text-faint">{t('newGame.rankTargetHint')}</div>
                  </div>
                )}
                {aiConfig.aiStrategy === 'scoreloss' && (
                  <div className="space-y-1">
                    <label htmlFor="new-game-ai-scoreloss-strength" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.scoreLossStrength')}</label>
                    <DraftNumberInput
                      id="new-game-ai-scoreloss-strength"
                      min={0}
                      step={0.05}
                      value={aiConfig.aiScoreLossStrength}
                      onChange={(e) => updateAiConfig({ aiScoreLossStrength: Math.max(0, parseFloat(e.target.value || '0')) })}
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    />
                    <div className="text-xs ui-text-faint">{t('newGame.scoreLossHint')}</div>
                  </div>
                )}
                {aiConfig.aiStrategy === 'jigo' && (
                  <div className="space-y-1">
                    <label htmlFor="new-game-ai-target-score" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.targetScore')}</label>
                    <DraftNumberInput
                      id="new-game-ai-target-score"
                      step={0.1}
                      value={aiConfig.aiJigoTargetScore}
                      onChange={(e) => updateAiConfig({ aiJigoTargetScore: parseFloat(e.target.value || '0') })}
                      className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                    />
                    <div className="text-xs ui-text-faint">{t('newGame.jigoHint')}</div>
                  </div>
                )}
                {aiConfig.aiStrategy === 'default' && (
                  <div className="text-xs ui-text-faint">{t('newGame.strengthFixed')}</div>
                )}
                {(aiConfig.aiStrategy === 'policy' ||
                  aiConfig.aiStrategy === 'weighted' ||
                  aiConfig.aiStrategy === 'pick' ||
                  aiConfig.aiStrategy === 'local' ||
                  aiConfig.aiStrategy === 'tenuki' ||
                  aiConfig.aiStrategy === 'territory' ||
                  aiConfig.aiStrategy === 'influence' ||
                  aiConfig.aiStrategy === 'simple' ||
                  aiConfig.aiStrategy === 'settle') && (
                  <div className="text-xs ui-text-faint">{t('newGame.strengthDepends')}</div>
                )}
                {(aiConfig.aiStrategy === 'simple' ||
                  aiConfig.aiStrategy === 'settle' ||
                  aiConfig.aiStrategy === 'policy' ||
                  aiConfig.aiStrategy === 'weighted' ||
                  aiConfig.aiStrategy === 'pick' ||
                  aiConfig.aiStrategy === 'local' ||
                  aiConfig.aiStrategy === 'tenuki' ||
                  aiConfig.aiStrategy === 'territory' ||
                  aiConfig.aiStrategy === 'influence') && (
                  <details className="rounded-lg border border-[var(--ui-border)] ui-panel px-3 py-2">
                    <summary className="text-sm text-[var(--ui-text)] cursor-pointer select-none">
                      {t('newGame.advancedAi')}
                    </summary>
                    <div className="mt-3 space-y-3">
                      {(aiConfig.aiStrategy === 'simple' || aiConfig.aiStrategy === 'settle') && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-max-points-lost" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.maxPointsLost')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-max-points-lost"
                              min={0}
                              step={0.25}
                              value={aiConfig.aiOwnershipMaxPointsLost}
                              onChange={(e) => updateAiConfig({ aiOwnershipMaxPointsLost: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-settled-weight" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.settledWeight')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-settled-weight"
                              min={0}
                              step={0.25}
                              value={aiConfig.aiOwnershipSettledWeight}
                              onChange={(e) => updateAiConfig({ aiOwnershipSettledWeight: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-opponent-factor" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.opponentFactor')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-opponent-factor"
                              min={0}
                              step={0.1}
                              value={aiConfig.aiOwnershipOpponentFac}
                              onChange={(e) => updateAiConfig({ aiOwnershipOpponentFac: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-min-visits" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.minVisits')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-min-visits"
                              min={0}
                              step={1}
                              value={aiConfig.aiOwnershipMinVisits}
                              onChange={(e) => updateAiConfig({ aiOwnershipMinVisits: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-attach-penalty" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.attachPenalty')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-attach-penalty"
                              min={0}
                              step={0.25}
                              value={aiConfig.aiOwnershipAttachPenalty}
                              onChange={(e) => updateAiConfig({ aiOwnershipAttachPenalty: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-ownership-tenuki-penalty" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.tenukiPenalty')}</label>
                            <DraftNumberInput
                              id="new-game-ai-ownership-tenuki-penalty"
                              min={0}
                              step={0.25}
                              value={aiConfig.aiOwnershipTenukiPenalty}
                              onChange={(e) => updateAiConfig({ aiOwnershipTenukiPenalty: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                      {aiConfig.aiStrategy === 'policy' && (
                        <div className="space-y-1">
                          <label htmlFor="new-game-ai-policy-opening-moves" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.openingMoves')}</label>
                          <DraftNumberInput
                            id="new-game-ai-policy-opening-moves"
                            min={0}
                            step={1}
                            value={aiConfig.aiPolicyOpeningMoves}
                            onChange={(e) => updateAiConfig({ aiPolicyOpeningMoves: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                            className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                          />
                        </div>
                      )}
                      {aiConfig.aiStrategy === 'weighted' && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-weighted-override" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.override')}</label>
                            <DraftNumberInput
                              id="new-game-ai-weighted-override"
                              min={0}
                              max={1}
                              step={0.01}
                              value={aiConfig.aiWeightedPickOverride}
                              onChange={(e) => updateAiConfig({ aiWeightedPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-weighted-weaken" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.weaken')}</label>
                            <DraftNumberInput
                              id="new-game-ai-weighted-weaken"
                              min={0.01}
                              step={0.05}
                              value={aiConfig.aiWeightedWeakenFac}
                              onChange={(e) => updateAiConfig({ aiWeightedWeakenFac: Math.max(0.01, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-weighted-lower" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.lower')}</label>
                            <DraftNumberInput
                              id="new-game-ai-weighted-lower"
                              min={0}
                              step={0.001}
                              value={aiConfig.aiWeightedLowerBound}
                              onChange={(e) => updateAiConfig({ aiWeightedLowerBound: Math.max(0, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                      {aiConfig.aiStrategy === 'pick' && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-pick-override" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.override')}</label>
                            <DraftNumberInput
                              id="new-game-ai-pick-override"
                              min={0}
                              max={1}
                              step={0.01}
                              value={aiConfig.aiPickPickOverride}
                              onChange={(e) => updateAiConfig({ aiPickPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-pick-n" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickN')}</label>
                            <DraftNumberInput
                              id="new-game-ai-pick-n"
                              min={0}
                              step={1}
                              value={aiConfig.aiPickPickN}
                              onChange={(e) => updateAiConfig({ aiPickPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-pick-frac" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickFrac')}</label>
                            <DraftNumberInput
                              id="new-game-ai-pick-frac"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiPickPickFrac}
                              onChange={(e) => updateAiConfig({ aiPickPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                      {aiConfig.aiStrategy === 'local' && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-local-override" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.override')}</label>
                            <DraftNumberInput
                              id="new-game-ai-local-override"
                              min={0}
                              max={1}
                              step={0.01}
                              value={aiConfig.aiLocalPickOverride}
                              onChange={(e) => updateAiConfig({ aiLocalPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-local-stddev" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.stddev')}</label>
                            <DraftNumberInput
                              id="new-game-ai-local-stddev"
                              min={0.1}
                              step={0.5}
                              value={aiConfig.aiLocalStddev}
                              onChange={(e) => updateAiConfig({ aiLocalStddev: Math.max(0.1, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-local-endgame" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.endgame')}</label>
                            <DraftNumberInput
                              id="new-game-ai-local-endgame"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiLocalEndgame}
                              onChange={(e) => updateAiConfig({ aiLocalEndgame: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-local-pick-n" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickN')}</label>
                            <DraftNumberInput
                              id="new-game-ai-local-pick-n"
                              min={0}
                              step={1}
                              value={aiConfig.aiLocalPickN}
                              onChange={(e) => updateAiConfig({ aiLocalPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-local-pick-frac" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickFrac')}</label>
                            <DraftNumberInput
                              id="new-game-ai-local-pick-frac"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiLocalPickFrac}
                              onChange={(e) => updateAiConfig({ aiLocalPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                      {aiConfig.aiStrategy === 'tenuki' && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-tenuki-override" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.override')}</label>
                            <DraftNumberInput
                              id="new-game-ai-tenuki-override"
                              min={0}
                              max={1}
                              step={0.01}
                              value={aiConfig.aiTenukiPickOverride}
                              onChange={(e) => updateAiConfig({ aiTenukiPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-tenuki-stddev" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.stddev')}</label>
                            <DraftNumberInput
                              id="new-game-ai-tenuki-stddev"
                              min={0.1}
                              step={0.5}
                              value={aiConfig.aiTenukiStddev}
                              onChange={(e) => updateAiConfig({ aiTenukiStddev: Math.max(0.1, parseFloat(e.target.value || '0')) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-tenuki-endgame" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.endgame')}</label>
                            <DraftNumberInput
                              id="new-game-ai-tenuki-endgame"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiTenukiEndgame}
                              onChange={(e) => updateAiConfig({ aiTenukiEndgame: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-tenuki-pick-n" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickN')}</label>
                            <DraftNumberInput
                              id="new-game-ai-tenuki-pick-n"
                              min={0}
                              step={1}
                              value={aiConfig.aiTenukiPickN}
                              onChange={(e) => updateAiConfig({ aiTenukiPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-tenuki-pick-frac" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickFrac')}</label>
                            <DraftNumberInput
                              id="new-game-ai-tenuki-pick-frac"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiTenukiPickFrac}
                              onChange={(e) => updateAiConfig({ aiTenukiPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                      {(aiConfig.aiStrategy === 'territory' || aiConfig.aiStrategy === 'influence') && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-override" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.override')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-override"
                              min={0}
                              max={1}
                              step={0.01}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluencePickOverride : aiConfig.aiTerritoryPickOverride}
                              onChange={(e) => {
                                const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluencePickOverride: v }
                                    : { aiTerritoryPickOverride: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-threshold" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.threshold')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-threshold"
                              min={0}
                              step={0.5}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluenceThreshold : aiConfig.aiTerritoryThreshold}
                              onChange={(e) => {
                                const v = Math.max(0, parseFloat(e.target.value || '0'));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluenceThreshold: v }
                                    : { aiTerritoryThreshold: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-line-weight" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.lineWeight')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-line-weight"
                              min={0}
                              step={1}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluenceLineWeight : aiConfig.aiTerritoryLineWeight}
                              onChange={(e) => {
                                const v = Math.max(0, parseInt(e.target.value || '0', 10));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluenceLineWeight: v }
                                    : { aiTerritoryLineWeight: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-pick-n" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickN')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-pick-n"
                              min={0}
                              step={1}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluencePickN : aiConfig.aiTerritoryPickN}
                              onChange={(e) => {
                                const v = Math.max(0, parseInt(e.target.value || '0', 10));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluencePickN: v }
                                    : { aiTerritoryPickN: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-pick-frac" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.pickFrac')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-pick-frac"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluencePickFrac : aiConfig.aiTerritoryPickFrac}
                              onChange={(e) => {
                                const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluencePickFrac: v }
                                    : { aiTerritoryPickFrac: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="new-game-ai-edge-endgame" className="text-[var(--ui-text-muted)] text-sm">{t('ai.param.endgame')}</label>
                            <DraftNumberInput
                              id="new-game-ai-edge-endgame"
                              min={0}
                              max={1}
                              step={0.05}
                              value={aiConfig.aiStrategy === 'influence' ? aiConfig.aiInfluenceEndgame : aiConfig.aiTerritoryEndgame}
                              onChange={(e) => {
                                const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                updateAiConfig(
                                  aiConfig.aiStrategy === 'influence'
                                    ? { aiInfluenceEndgame: v }
                                    : { aiTerritoryEndgame: v }
                                );
                              }}
                              className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </details>
                )}
              </>
            )}
          </div>
          <details
            className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3"
            data-new-game-clock-details="true"
          >
            <summary className="min-h-11 cursor-pointer select-none py-3 text-sm font-semibold text-[var(--ui-text)]">
              {t('newGame.clock')}
              <span className="float-right text-xs font-normal ui-text-faint">{timerSummary}</span>
            </summary>
            <div className="space-y-3 pb-3 pt-1">
              <div className="space-y-1">
                <label htmlFor="new-game-time-system" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.timeSystem')}</label>
                <select
                  id="new-game-time-system"
                  value={timerConfig.mode}
                  onChange={(e) => {
                    const mode = e.target.value as TimerConfigValues['mode'];
                    setTimerConfig((prev) => {
                      if (mode !== 'byo-yomi') return { ...prev, mode };
                      return {
                        ...prev,
                        mode,
                        mainTimeMinutes: Math.max(0, prev.mainTimeMinutes),
                        byoLengthSeconds: prev.byoLengthSeconds > 0 ? prev.byoLengthSeconds : 30,
                        byoPeriods: prev.byoPeriods > 0 ? prev.byoPeriods : 5,
                      };
                    });
                  }}
                  className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                >
                  <option value="none">{t('newGame.noTimer')}</option>
                  <option value="byo-yomi">{t('newGame.byoYomiOption')}</option>
                </select>
              </div>
              {timerConfig.mode === 'byo-yomi' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="new-game-main-time" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.mainTime')}</label>
                      <DraftNumberInput
                        id="new-game-main-time"
                        min={0}
                        step={1}
                        value={timerConfig.mainTimeMinutes}
                        onChange={(e) =>
                          updateTimerConfig({
                            mainTimeMinutes: Math.max(0, parseFloat(e.target.value || '0')),
                          })
                        }
                        className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-game-byo-yomi" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.byoYomi')}</label>
                      <DraftNumberInput
                        id="new-game-byo-yomi"
                        min={1}
                        step={1}
                        value={timerConfig.byoLengthSeconds}
                        onChange={(e) =>
                          updateTimerConfig({
                            byoLengthSeconds: Math.max(1, parseInt(e.target.value || '1', 10)),
                          })
                        }
                        className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-game-byo-periods" className="text-[var(--ui-text-muted)] text-sm">{t('newGame.periods')}</label>
                      <DraftNumberInput
                        id="new-game-byo-periods"
                        min={1}
                        step={1}
                        value={timerConfig.byoPeriods}
                        onChange={(e) =>
                          updateTimerConfig({
                            byoPeriods: Math.max(1, parseInt(e.target.value || '1', 10)),
                          })
                        }
                        className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                      />
                    </div>
                  </div>
                  <div className="text-xs ui-text-faint">
                    {t('newGame.timerHint', { periods: timerConfig.byoPeriods, seconds: timerConfig.byoLengthSeconds })}
                  </div>
                </>
              )}
            </div>
          </details>
          <div className="new-game-setup-position space-y-3 border-t border-[var(--ui-border)] pt-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="new-game-setup-position" className="text-sm font-semibold text-[var(--ui-text)]">
                {t('newGame.setup')}
              </label>
              <input
                id="new-game-setup-position"
                type="checkbox"
                checked={setupPosition.enabled}
                onChange={(e) => setSetupPosition((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="toggle"
              />
            </div>
            <p className="text-xs ui-text-faint">
              {t('newGame.setupHint')}
            </p>
            {setupPosition.enabled && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="new-game-setup-until" className="text-[var(--ui-text-muted)] text-sm">
                    {t('newGame.setupUntil')}
                  </label>
                  <DraftNumberInput
                    id="new-game-setup-until"
                    min={2}
                    max={400}
                    step={1}
                    value={setupPosition.untilMove}
                    onChange={(e) =>
                      setSetupPosition((prev) => ({
                        ...prev,
                        untilMove: clampSetupPositionMove(parseInt(e.target.value || '2', 10)),
                      }))
                    }
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-game-setup-advantage" className="text-[var(--ui-text-muted)] text-sm">
                    {t('newGame.setupTarget')}
                  </label>
                  <DraftNumberInput
                    id="new-game-setup-advantage"
                    min={-100}
                    max={100}
                    step={0.5}
                    value={setupPosition.targetAdvantage}
                    onChange={(e) => {
                      setSetupPosition((prev) => ({
                        ...prev,
                        targetAdvantage: clampSetupPositionAdvantage(parseFloat(e.target.value || '0')),
                      }));
                    }}
                    className="w-full ui-input text-[var(--ui-text)] rounded px-2 py-2 text-sm border"
                  />
                </div>
                <div className="text-xs ui-text-faint sm:col-span-2">
                  {setupPositionSummary(setupPosition, t.locale)}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="new-game-modal-footer px-4 py-3 border-t border-[var(--ui-border)] flex items-center justify-end gap-2 ui-bar">
          <span className="mr-auto min-w-0 truncate text-sm font-semibold tabular-nums" aria-hidden="true">
            {boardSize}×{boardSize}{selectedBot && ` · ${selectedBot.name}`}
          </span>
          <button type="button"
            className="px-3 py-2 rounded bg-[var(--ui-surface-2)] text-[var(--ui-text)] hover:brightness-110"
            onClick={onClose}
          >
            {t('common.cancel')}
          </button>
          <button type="button"
            className="px-3 py-2 rounded ui-accent-bg not-disabled:hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={komi === null}
            title={komi === null ? t('newGame.komiFirst') : undefined}
            onClick={() =>
              komi !== null &&
              onStart({
                komi,
                rules,
                boardSize,
                handicap,
                info: gameInfo,
                aiConfig,
                teachMode: aiConfig.opponent === 'none' ? teachModeOn : teachMode,
                timerConfig,
                setupPosition,
              })
            }
          >
            {setupPosition.enabled ? t('newGame.generate') : t('newGame.start')}
          </button>
        </div>
      </div>
    </div>
  );
};
