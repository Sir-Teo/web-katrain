import React, { useEffect, useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { getBrowserKataGoEngineClient } from '../engine/katago/client';
import { KATAGO_HUMAN_MODEL_SIZE } from '../engine/katago/modelDefaults';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import type { Player } from '../types';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import { resolveModelUrlForFetch } from '../utils/modelUrl';
import { botProfileFor, describeRankEstimate, estimateRank, type RankCurve, type RankEstimate } from '../utils/rankEstimate';
import { measureRankCurves } from '../utils/rankEstimateRun';
import {
  combinedRankEstimate,
  loadRankHistory,
  rankHistoryId,
  removeRankHistoryEntry,
  saveRankHistoryEntry,
  type RankHistoryEntry,
} from '../utils/rankHistory';

const PLAYERS: Player[] = ['black', 'white'];

type PlayingLevelRunState =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'done'; curves: Record<Player, RankCurve> }
  | { kind: 'error'; message: string };

export interface PlayingLevelViewProps {
  playerNames: Record<Player, string>;
  state: PlayingLevelRunState;
  /** The human net has been loaded before, so starting downloads nothing. */
  humanNetReady: boolean;
  onGpu: boolean;
  savedIds: ReadonlySet<string>;
  idFor: (player: Player) => string;
  history: { estimate: RankEstimate | null; games: number };
  botProfile: string | null;
  onStart: () => void;
  onCancel: () => void;
  onToggleMine: (player: Player, estimate: RankEstimate | null) => void;
  onMatchBot: (estimate: RankEstimate) => void;
}

const buttonClass =
  'inline-flex min-h-8 items-center justify-center rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-sm text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:opacity-50';

/** The card, without the store: what each state shows. */
export const PlayingLevelView: React.FC<PlayingLevelViewProps> = ({
  playerNames,
  state,
  humanNetReady,
  onGpu,
  savedIds,
  idFor,
  history,
  botProfile,
  onStart,
  onCancel,
  onToggleMine,
  onMatchBot,
}) => {
  const t = useT();
  const estimates = state.kind === 'done' ? { black: estimateRank(state.curves.black), white: estimateRank(state.curves.white) } : null;
  return (
    <div data-playing-level="true">
      <p className="mt-2 text-sm text-[var(--ui-text-muted)]">{t('playingLevel.intro')}</p>

      {state.kind === 'idle' || state.kind === 'error' ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className={buttonClass} onClick={onStart} data-playing-level-start="true">
            {state.kind === 'error' ? t('playingLevel.tryAgain') : t('playingLevel.start')}
          </button>
          <span className="text-xs text-[var(--ui-text-faint)]">
            {t.sentences(
              !humanNetReady && t('playingLevel.download', { size: KATAGO_HUMAN_MODEL_SIZE }),
              onGpu ? t('playingLevel.speedGpu') : t('playingLevel.speedCpu')
            )}
          </span>
        </div>
      ) : null}
      {state.kind === 'error' ? (
        <p className="mt-2 text-sm text-[var(--ui-danger)]" role="alert">
          {state.message}
        </p>
      ) : null}

      {state.kind === 'running' ? (
        <div className="mt-3 flex flex-wrap items-center gap-3" role="status">
          <span className="text-sm text-[var(--ui-text)]">
            {t('playingLevel.scoring', { done: state.done, total: state.total })}
          </span>
          <button type="button" className={buttonClass} onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
      ) : null}

      {estimates ? (
        <ul className="mt-3 space-y-2">
          {PLAYERS.map((player) => {
            const estimate = estimates[player];
            const saved = savedIds.has(idFor(player));
            return (
              <li key={player} className="flex flex-wrap items-center justify-between gap-2" data-playing-level-player={player}>
                <span className="min-w-0 text-sm">
                  <span className="font-semibold text-[var(--ui-text)]">{playerNames[player]}</span>{' '}
                  <span className="text-[var(--ui-text-muted)]">
                    {estimate
                      ? t.plural('playingLevel.playsLike', estimate.moves, {
                          estimate: describeRankEstimate(estimate, t.locale),
                          count: estimate.moves,
                        })
                      : t('playingLevel.tooFewMoves')}
                  </span>
                </span>
                {estimate ? (
                  <button type="button" className={buttonClass} aria-pressed={saved} onClick={() => onToggleMine(player, estimate)}>
                    {saved ? t('playingLevel.keptAsMine') : t('playingLevel.thisWasMe')}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {history.games > 0 ? (
        <div className="mt-3 border-t border-[var(--ui-border)] pt-3 text-sm" data-playing-level-history="true">
          <p className="text-[var(--ui-text)]">
            {history.estimate
              ? t('playingLevel.history.reading', { count: history.games, estimate: describeRankEstimate(history.estimate, t.locale) })
              : t.plural('playingLevel.history.tooFew', history.games, { count: history.games })}
          </p>
          {history.estimate ? (
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className={buttonClass}
                disabled={botProfile === botProfileFor(history.estimate)}
                onClick={() => onMatchBot(history.estimate!)}
              >
                {botProfile === botProfileFor(history.estimate) ? t('playingLevel.botMatched') : t('playingLevel.matchBot')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

/** The playing-level reading for the game on the board, and the player's kept readings. */
export const PlayingLevelCard: React.FC<{ playerNames: Record<Player, string> }> = ({ playerNames }) => {
  const t = useT();
  const { rootNode, currentNode, activeBranchChildIds, settings, engineBackend, updateSettings } = useGameStore(
    (s) => ({
      rootNode: s.rootNode,
      currentNode: s.currentNode,
      activeBranchChildIds: s.activeBranchChildIds,
      settings: s.settings,
      engineBackend: s.engineBackend,
      updateSettings: s.updateSettings,
    }),
    shallow,
  );
  const line = useMemo(() => getCurrentLineNodes(currentNode, activeBranchChildIds), [currentNode, activeBranchChildIds]);
  // A reading belongs to one game: another game on the board shows none, and
  // leaving the game (or the report) stops a reading still running.
  const gameKey = useMemo(() => rankHistoryId(rootNode, line, 'black'), [rootNode, line]);
  const [run, setRun] = useState<{ key: string; state: PlayingLevelRunState }>({ key: gameKey, state: { kind: 'idle' } });
  const state: PlayingLevelRunState = run.key === gameKey ? run.state : { kind: 'idle' };
  const setState = (next: PlayingLevelRunState) => setRun({ key: gameKey, state: next });
  const [history, setHistory] = useState<RankHistoryEntry[]>(() => loadRankHistory());
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), [gameKey]);

  const start = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ kind: 'running', done: 0, total: 0 });
    try {
      const client = getBrowserKataGoEngineClient();
      const curves = await measureRankCurves({
        line,
        rules: settings.gameRules,
        signal: controller.signal,
        onProgress: (done, total) => {
          if (!controller.signal.aborted) setState({ kind: 'running', done, total });
        },
        score: ({ profiles, positions }) =>
          client.humanMoveLikelihoods({
            modelUrl: resolveModelUrlForFetch(settings.katagoModelUrl),
            backend: settings.katagoBackend,
            humanModelUrl: resolveModelUrlForFetch(settings.humanSlModelUrl),
            profiles,
            positions,
            rules: settings.gameRules,
            conservativePass: settings.katagoConservativePass,
          }),
      });
      if (!controller.signal.aborted) setState({ kind: 'done', curves });
    } catch (err) {
      if (controller.signal.aborted) return;
      setState({ kind: 'error', message: t('playingLevel.error', { reason: err instanceof Error ? err.message : String(err) }) });
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setState({ kind: 'idle' });
  };

  const idFor = (player: Player) => rankHistoryId(rootNode, line, player);
  const savedIds = useMemo(() => new Set(history.map((e) => e.id)), [history]);

  const toggleMine = (player: Player) => {
    if (state.kind !== 'done') return;
    const id = idFor(player);
    if (savedIds.has(id)) {
      setHistory(removeRankHistoryEntry(id));
      return;
    }
    setHistory(saveRankHistoryEntry({ id, savedAt: new Date().toISOString(), label: playerNames[player], side: player, curve: state.curves[player] }));
  };

  const matchBot = (estimate: RankEstimate) => {
    updateSettings({ aiStrategy: 'human', humanSlProfile: botProfileFor(estimate) });
  };

  return (
    <PlayingLevelView
      playerNames={playerNames}
      state={state}
      humanNetReady={settings.humanSlEnabled}
      onGpu={engineBackend === 'webgpu' || (engineBackend === null && settings.katagoBackend === 'webgpu')}
      savedIds={savedIds}
      idFor={idFor}
      history={combinedRankEstimate(history)}
      botProfile={settings.aiStrategy === 'human' ? settings.humanSlProfile : null}
      onStart={() => void start()}
      onCancel={cancel}
      onToggleMine={toggleMine}
      onMatchBot={matchBot}
    />
  );
};

