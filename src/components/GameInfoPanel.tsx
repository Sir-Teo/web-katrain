import React from 'react';
import { shallow } from 'zustand/shallow';
import { FaCheck, FaEdit, FaExternalLinkAlt } from 'react-icons/fa';
import { useGameStore } from '../store/gameStore';
import { DEFAULT_BOARD_SIZE, type GameSettings } from '../types';
import { getMaxHandicap, normalizeBoardSize } from '../utils/boardSize';
import { RULES_OPTIONS, rulesOf } from '../utils/goRules';
import {
  formatGameInfoPlayer,
  formatGameInfoTitle,
  formatKomiLabel,
  getFirstGameInfoLink,
  formatRulesLabel,
  getVisibleGameInfoDetails,
  hasGameInfoMetadata,
  readRootInfoValue,
} from '../utils/gameInfoDisplay';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { parseDecimalDraft, parseIntegerDraft } from '../utils/numberDraft';
import { GAME_DRAFT_COMMITTED_EVENT } from '../utils/gameDrafts';
import { useGameDraftLifecycle } from '../hooks/useGameDraftLifecycle';
import { useT } from '../i18n/useT';
import type { PlainMessageKey } from '../i18n/translate';

type GameInfoField = {
  key: string;
  label: PlainMessageKey;
  placeholder: PlainMessageKey;
  className?: string;
};

const playerFields: GameInfoField[] = [
  { key: 'PB', label: 'common.black', placeholder: 'gameInfo.placeholder.black' },
  { key: 'BR', label: 'gameInfo.field.rank', placeholder: 'gameInfo.field.rank' },
  { key: 'PW', label: 'common.white', placeholder: 'gameInfo.placeholder.white' },
  { key: 'WR', label: 'gameInfo.field.rank', placeholder: 'gameInfo.field.rank' },
];

const detailFields: GameInfoField[] = [
  { key: 'GN', label: 'gameInfo.field.game', placeholder: 'gameInfo.placeholder.game', className: 'sm:col-span-2' },
  { key: 'EV', label: 'gameInfo.field.event', placeholder: 'gameInfo.field.event', className: 'sm:col-span-2' },
  { key: 'RO', label: 'gameInfo.field.round', placeholder: 'gameInfo.placeholder.round' },
  { key: 'DT', label: 'gameInfo.field.date', placeholder: 'gameInfo.placeholder.date' },
  { key: 'PC', label: 'gameInfo.field.place', placeholder: 'gameInfo.placeholder.place' },
  { key: 'RE', label: 'gameInfo.field.result', placeholder: 'gameInfo.placeholder.result' },
  { key: 'TM', label: 'gameInfo.field.time', placeholder: 'gameInfo.placeholder.time' },
  { key: 'OT', label: 'gameInfo.field.overtime', placeholder: 'gameInfo.placeholder.overtime' },
];

const inputClass =
  'min-h-11 w-full ui-input border rounded px-2 py-1.5 text-xs text-[var(--ui-text)] focus:border-[var(--ui-accent)] outline-none desktop-shell:min-h-0';

/**
 * One text field, held as typed and saved when the edit ends. Saving every
 * keystroke through the store's trim meant a space typed at the end of the
 * text was trimmed away before the next letter arrived -- "Lee Sedol" came
 * out "LeeSedol" -- and each keystroke was its own undo step.
 */
const GameInfoTextField: React.FC<{
  field: GameInfoField;
  value: string;
  gameRootId: string;
  onCommit: (key: string, value: string) => void;
}> = ({ field, value, gameRootId, onCommit }) => {
  const t = useT();
  const [draft, setDraft] = React.useState(value);
  const [editing, setEditing] = React.useState(false);
  const pending = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  const preservePending = React.useCallback(() => {
    const value = pending.current;
    pending.current = null;
    const before = useGameStore.getState();
    if (value === null || before.rootNode.id !== gameRootId) return false;
    onCommit(field.key, value);
    if (useGameStore.getState().treeVersion === before.treeVersion) return false;
    window.dispatchEvent(new Event(GAME_DRAFT_COMMITTED_EVENT));
    return true;
  }, [field.key, gameRootId, onCommit]);

  useGameDraftLifecycle(preservePending, () => setEditing(false));

  const commit = () => {
    preservePending();
    setEditing(false);
  };

  return (
    <label className={['min-w-0 space-y-1', field.className ?? ''].join(' ')}>
      <span className="block text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
        {t(field.label)}
      </span>
      <input
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          setEditing(true);
          pending.current = e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (isComposingKeyEvent(e.nativeEvent)) return;
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            pending.current = null;
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
        placeholder={t(field.placeholder)}
        className={inputClass}
        spellCheck={false}
      />
    </label>
  );
};

const GameInfoPanelContent: React.FC = () => {
  const t = useT();
  const rulesHelpId = React.useId();
  const { rootNode, komi, gameRules, setKomi, setHandicap, setRootProperty, updateSettings, treeVersion } = useGameStore(
    (state) => ({
      rootNode: state.rootNode,
      komi: state.komi,
      gameRules: state.settings.gameRules,
      setKomi: state.setKomi,
      setHandicap: state.setHandicap,
      setRootProperty: state.setRootProperty,
      updateSettings: state.updateSettings,
      treeVersion: state.treeVersion,
    }),
    shallow
  );
  void treeVersion;

  const rootProps = rootNode.properties ?? {};
  const gameRootId = rootNode.id;
  const valueFor = (key: string) => rootProps[key]?.[0] ?? '';
  const boardSize = normalizeBoardSize(rootNode.gameState.board.length, DEFAULT_BOARD_SIZE);
  const maxHandicap = getMaxHandicap(boardSize);
  const rawHandicap = Number.parseInt(rootProps.HA?.[0] ?? '0', 10);
  const handicap = Number.isFinite(rawHandicap) ? Math.max(0, Math.min(rawHandicap, maxHandicap)) : 0;
  const [komiInput, setKomiInput] = React.useState(() => String(komi));
  const [isEditingKomi, setIsEditingKomi] = React.useState(false);
  const [handicapInput, setHandicapInput] = React.useState(() => String(handicap));
  const [isEditingHandicap, setIsEditingHandicap] = React.useState(false);
  const pendingKomiRef = React.useRef<string | null>(null);
  const pendingHandicapRef = React.useRef<string | null>(null);
  const [isEditingInfo, setIsEditingInfo] = React.useState(false);
  const title = formatGameInfoTitle(rootProps, t.locale);
  const blackName = readRootInfoValue(rootProps, 'PB');
  const blackRank = readRootInfoValue(rootProps, 'BR');
  const whiteName = readRootInfoValue(rootProps, 'PW');
  const whiteRank = readRootInfoValue(rootProps, 'WR');
  const visibleDetails = getVisibleGameInfoDetails(rootProps, t.locale);
  const sourceLink = getFirstGameInfoLink(rootProps, t.locale);
  const hasMetadata = hasGameInfoMetadata(rootProps);
  const blackDisplay = formatGameInfoPlayer(blackName, blackRank, t('common.black'));
  const whiteDisplay = formatGameInfoPlayer(whiteName, whiteRank, t('common.white'));

  React.useEffect(() => {
    if (!isEditingKomi) setKomiInput(String(komi));
  }, [isEditingKomi, komi]);

  React.useEffect(() => {
    if (!isEditingHandicap) setHandicapInput(String(handicap));
  }, [handicap, isEditingHandicap]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    e.stopPropagation();
  };

  const preserveKomi = React.useCallback(() => {
    const draft = pendingKomiRef.current;
    pendingKomiRef.current = null;
    const before = useGameStore.getState();
    if (draft === null || before.rootNode.id !== gameRootId) return false;
    const parsed = parseDecimalDraft(draft);
    if (parsed === null) return false;
    setKomi(parsed);
    if (useGameStore.getState().treeVersion === before.treeVersion) return false;
    window.dispatchEvent(new Event(GAME_DRAFT_COMMITTED_EVENT));
    return true;
  }, [gameRootId, setKomi]);

  const preserveHandicap = React.useCallback(() => {
    const draft = pendingHandicapRef.current;
    pendingHandicapRef.current = null;
    const before = useGameStore.getState();
    if (draft === null || before.rootNode.id !== gameRootId) return false;
    const parsed = parseIntegerDraft(draft);
    if (parsed === null) return false;
    setHandicap(Math.max(0, Math.min(parsed, maxHandicap)));
    if (useGameStore.getState().treeVersion === before.treeVersion) return false;
    window.dispatchEvent(new Event(GAME_DRAFT_COMMITTED_EVENT));
    return true;
  }, [gameRootId, maxHandicap, setHandicap]);

  useGameDraftLifecycle(preserveKomi, () => setIsEditingKomi(false));
  useGameDraftLifecycle(preserveHandicap, () => setIsEditingHandicap(false));

  const commitKomi = () => {
    preserveKomi();
    setKomiInput(String(useGameStore.getState().komi));
    setIsEditingKomi(false);
  };

  const handleKomiKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    handleKeyDown(e);
    if (isComposingKeyEvent(e.nativeEvent)) return;
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      pendingKomiRef.current = null;
      setKomiInput(String(komi));
      setIsEditingKomi(false);
      e.currentTarget.blur();
    }
  };

  const commitHandicap = () => {
    preserveHandicap();
    setHandicapInput(useGameStore.getState().rootNode.properties?.HA?.[0] ?? '0');
    setIsEditingHandicap(false);
  };

  const handleHandicapKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    handleKeyDown(e);
    if (isComposingKeyEvent(e.nativeEvent)) return;
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      pendingHandicapRef.current = null;
      setHandicapInput(String(handicap));
      setIsEditingHandicap(false);
      e.currentTarget.blur();
    }
  };

  const renderPanelActions = (displayMode = false) => (
    <div
      className="ml-auto flex shrink-0 items-center gap-1"
      data-game-info-display-actions={displayMode ? 'true' : undefined}
    >
      {!isEditingInfo && sourceLink ? (
        <a
          className="panel-action-button inline-flex items-center gap-1"
          href={sourceLink.href}
          target="_blank"
          rel="noopener noreferrer"
          title={t('gameInfo.openSource', { source: sourceLink.sourceLabel })}
          aria-label={t('gameInfo.openSource', { source: sourceLink.sourceLabel })}
          data-game-info-source-link="true"
        >
          <FaExternalLinkAlt size={11} aria-hidden="true" />
          {t('gameInfo.source')}
        </a>
      ) : null}
      <button
        type="button"
        className="panel-action-button inline-flex items-center gap-1"
        onClick={() => {
          if (isEditingInfo) {
            commitKomi();
            commitHandicap();
          }
          setIsEditingInfo((current) => !current);
        }}
        aria-pressed={isEditingInfo}
        data-game-info-edit-toggle="true"
      >
        {isEditingInfo ? <FaCheck size={11} aria-hidden="true" /> : <FaEdit size={11} aria-hidden="true" />}
        {isEditingInfo ? t('gameInfo.done') : t('gameInfo.edit')}
      </button>
    </div>
  );

  const renderField = (field: GameInfoField) => (
    <GameInfoTextField key={field.key} field={field} value={valueFor(field.key)} gameRootId={rootNode.id} onCommit={setRootProperty} />
  );

  // The Edit button above is the single affordance for opening the editor; this
  // card is plain content. It used to be a role="button" too, which both doubled
  // the control and made screen readers announce the whole block as one button.
  const renderDisplayMode = () => (
    <div
      className="w-full text-left space-y-3 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3"
      data-game-info-display="true"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[var(--ui-text)]" title={title}>{title}</div>
          {/* Only worth a line when it explains an empty-looking card — otherwise
              the players and details are right below. */}
          {hasMetadata ? null : <div className="mt-1 text-[0.6875rem] ui-text-faint">{t('gameInfo.noMetadata')}</div>}
        </div>
        {renderPanelActions(true)}
      </div>

      <div className="grid grid-cols-1 gap-2">
        <div className="flex min-w-0 items-center gap-2 rounded border border-[var(--ui-border)] bg-[var(--ui-panel)] px-2 py-1.5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-neutral-900 ring-1 ring-white/20" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('common.black')}</div>
            <div className="truncate text-xs text-[var(--ui-text)]" title={blackDisplay}>{blackDisplay}</div>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2 rounded border border-[var(--ui-border)] bg-[var(--ui-panel)] px-2 py-1.5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-white ring-1 ring-black/30" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('common.white')}</div>
            <div className="truncate text-xs text-[var(--ui-text)]" title={whiteDisplay}>{whiteDisplay}</div>
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <dt className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('gameInfo.komi')}</dt>
          <dd className="truncate text-xs text-[var(--ui-text)]">{formatKomiLabel(komi)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('gameInfo.rules')}</dt>
          <dd className="truncate text-xs text-[var(--ui-text)]">{formatRulesLabel(gameRules, t.locale)}</dd>
        </div>
        {handicap > 0 ? (
          <div className="min-w-0">
            <dt className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('gameInfo.handicap')}</dt>
            <dd className="truncate text-xs text-[var(--ui-text)]">{handicap}</dd>
          </div>
        ) : null}
      </dl>

      {visibleDetails.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {visibleDetails.map((detail) => (
            <span
              key={detail.key}
              className="min-w-0 max-w-full rounded border border-[var(--ui-border)] bg-[var(--ui-panel)] px-2 py-1 text-[0.6875rem] text-[var(--ui-text-muted)]"
            >
              <span className="font-semibold text-[var(--ui-text)]">{detail.label}:</span>{' '}
              <span className="break-words">{detail.value}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );

  const renderEditMode = () => (
    <div className="space-y-3" data-game-info-edit-form="true">
      <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
        {playerFields.map(renderField)}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {detailFields.map(renderField)}
        <label className="min-w-0 space-y-1">
          <span className="block text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
            {t('gameInfo.komi')}
          </span>
          <input
            value={komiInput}
            onChange={(e) => { setIsEditingKomi(true); pendingKomiRef.current = e.target.value; setKomiInput(e.target.value); }}
            onFocus={() => setIsEditingKomi(true)}
            onBlur={commitKomi}
            onKeyDown={handleKomiKeyDown}
            placeholder="6.5"
            aria-invalid={isEditingKomi && komiInput.trim() !== '' && parseDecimalDraft(komiInput) === null ? true : undefined}
            className={inputClass}
            inputMode="decimal"
            spellCheck={false}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="block text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
            {t('gameInfo.handicap')}
          </span>
          <input
            value={handicapInput}
            onChange={(e) => { setIsEditingHandicap(true); pendingHandicapRef.current = e.target.value; setHandicapInput(e.target.value); }}
            onFocus={() => setIsEditingHandicap(true)}
            onBlur={commitHandicap}
            onKeyDown={handleHandicapKeyDown}
            placeholder="0"
            className={inputClass}
            inputMode="numeric"
            min={0}
            max={maxHandicap}
            spellCheck={false}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="block text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
            {t('gameInfo.rules')}
          </span>
          <select
            aria-label={t('gameInfo.rules')}
            aria-describedby={rulesHelpId}
            value={gameRules}
            onChange={(e) => updateSettings({ gameRules: e.target.value as GameSettings['gameRules'] })}
            onKeyDown={handleKeyDown}
            className={inputClass}
          >
            {RULES_OPTIONS.map((rule) => (
              <option key={rule.id} value={rule.id}>{t(`rules.label.${rule.id}`)}</option>
            ))}
          </select>
          <p id={rulesHelpId} className="text-xs ui-text-faint">{t(`rules.summary.${rulesOf(gameRules).id}`)}</p>
        </label>
      </div>
    </div>
  );

  return (
    <div className="space-y-3" data-game-info-panel="true">
      {isEditingInfo ? (
      <div className="game-info-edit-header flex items-center justify-between gap-2">
        {/* Display mode needs no heading: the enclosing section is already
            labelled and the game title is the next line. Edit mode keeps one
            because "Editing…" is state the reader has to see. */}
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[var(--ui-text)]">{t('gameInfo.editing')}</div>
          <div className="text-[0.625rem] ui-text-faint">{t('gameInfo.sgfRoot')}</div>
        </div>
        {renderPanelActions()}
      </div>
      ) : null}
      {isEditingInfo ? renderEditMode() : renderDisplayMode()}
    </div>
  );
};

const GameInfoPanelView: React.FC = () => {
  const gameRootId = useGameStore(state => state.rootNode.id);
  // Drafts and editor state belong to one game. A file opened while an input
  // is focused must not carry those drafts into the replacement game's fields.
  return <GameInfoPanelContent key={gameRootId} />;
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const GameInfoPanel = React.memo(GameInfoPanelView);
