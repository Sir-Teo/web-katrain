/**
 * Study on the board: the mistake drill and the guess checks behind it (the
 * practice cards use them too), the guided review of a line's key moments,
 * read-first, the punish quiz, and the offer to review a game just loaded.
 */
import type { StateCreator, StoreApi } from 'zustand';
import { reviewRole } from '../../utils/reviewRole';
import type { GameNode } from '../../types';
import { getKataGoEngineClient } from '../../engine/katago/client';
import type { KataGoAnalysisPayload } from '../../engine/katago/types';
import { clampAnalysisVisits } from '../../utils/visitPresets';
import { computeNodePointsLost } from '../../utils/nodeAnalysis';
import { getEffectiveEvalThresholds, getEffectiveMistakeThreshold, isStudentLevel } from '../../utils/studentLevel';
import { makeAnalysisPositionKey } from '../../utils/analysisPositionKey';
import {
  collectDrillMistakes,
  DRILL_CLOSE_ENOUGH_LOSS,
  drillGuessNeedsEvaluation,
  drillPointsLostFromSearch,
  drillReferenceScoreLead,
  drillSummaryText,
  findNodeOnLine,
  gradeDrillGuess,
  isDrillSolved,
  type DrillGuessEvaluation,
  type DrillMistake,
  type DrillSide,
  type MistakeDrillSession,
} from '../../utils/mistakeDrill';
import { enginePositionForNode, illegalGuessText, playGuess, type EnginePosition } from '../../utils/guessPosition';
import { buildPracticeCard } from '../../utils/practiceCards';
import { usePracticeStore } from '../practiceStore';
import { concealReadFirstNode, revealReadFirstNode, type ReadFirstState } from '../../utils/readFirst';
import {
  createGuidedReviewSession,
  currentGuidedReviewMoment,
  goToGuidedReviewMoment,
  guidedReviewLevelCandidates,
  isGuidedReviewAnswered,
  recordGuidedReviewAnswer,
  retryGuidedReviewMoment,
  selectGuidedReviewMoments,
  stepGuidedReviewLine,
  type GuidedReviewSession,
} from '../../utils/guidedReview';
import { DEFAULT_KEY_MOMENT_COUNT, type KeyMomentPlayerFilter } from '../../utils/keyMoments';
import { analysisQueue } from '../../utils/analysisQueue';
import { getActiveChild } from '../../utils/branchNavigation';
import { resolveModelUrlForFetch } from '../../utils/modelUrl';
import { getBoardSizeFromBoard } from '../gameTree';
import { currentTranslator } from '../../i18n/useT';
import { ANALYSIS_QUEUE_PRIORITY, analysisCacheKey, isAnalysisCanceled } from './shared/analysisJobs';
import { gameReviewHasWork } from './shared/gameReview';
import { askLevelChances } from './shared/reviewLevel';
import { guidedReviewTeardown } from './shared/guidedReviewTeardown';
import type { GameStoreGet, GameStore } from './types';

/**
 * Bumped per drill guess sent for a search, and whenever the drill moves on.
 * A result is applied only while its token is still the latest: the search can
 * land after the player revealed the answer, skipped ahead or ended the drill.
 */
let drillGuessToken = 0;

/** Bumped per question to the human network about a review; only the latest answer counts. */
let levelRankingToken = 0;

/**
 * What a guess check spends. A guess is graded by the position after it, and
 * at this depth that is a quick reading -- a couple of seconds on the browser
 * model, which is the wait a player who has just committed to a move will sit
 * through. The verdict says it came from a quick search. Never more than the
 * player's own live-analysis depth, which on a slow device is set low on
 * purpose.
 */
const GUESS_CHECK_VISITS = 48;

const GUESS_CHECK_MAX_TIME_MS = 6000;

/**
 * Keeps a drill position the player did not solve as a practice card, so the
 * miss comes back on a schedule instead of being forgotten with the drill.
 * A position that already has a card counts the miss against it. True when a
 * card was made; the store persists it without holding the drill up.
 */
const saveDrillMistakeForPractice = (get: GameStoreGet, parent: GameNode, mistake: DrillMistake, revealed = false): boolean => {
  const state = get();
  const card = buildPracticeCard({
    node: parent,
    rootNode: state.rootNode,
    rules: state.settings.gameRules,
    origin: 'drill',
    played: { x: mistake.played.x, y: mistake.played.y, pointsLost: mistake.pointsLost },
    now: Date.now(),
  });
  if (!card) return false;
  void usePracticeStore.getState().addCard(card, { onExisting: revealed ? 'keep' : 'lapse' });
  return true;
};

/** Who asked for a guess to be searched; each can cancel only its own. */
export type GuessEvaluationOwner = 'drill' | 'practice' | 'guided';

export type GuessEvaluationRequest = {
  owner: GuessEvaluationOwner;
  /** Stable name for the position (a node or card id), for the worker's position id. */
  positionId: string;
  /** The position the guess is played in. */
  position: EnginePosition;
  guess: { x: number; y: number };
  /**
   * The score the guess is measured against, Black's perspective: the best
   * candidate's lead in the position's own analysis (`drillReferenceScoreLead`).
   */
  referenceScoreLead: number;
};

export interface StudySlice {
  /**
   * A run through the mistakes on the line being reviewed, one position at a
   * time, with the engine's answer hidden until the player commits to a move.
   * Null when no drill is running.
   */
  mistakeDrill: MistakeDrillSession | null;
  /**
   * The node whose punish-quiz guess is armed, or null. The quiz lives in the
   * board, but its answer is the node's own candidate list, which the panels
   * showed while the board hid it.
   */
  punishQuizArmedNodeId: string | null;
  setPunishQuizArmedNodeId: (nodeId: string | null) => void;
  /**
   * Read-first: engine hints stay hidden on each position until a move has
   * been played from it. Null when off. Session-only; see `utils/readFirst.ts`.
   */
  readFirst: ReadFirstState | null;
  setReadFirst: (on: boolean) => void;
  /**
   * A guided review of the line's key moments, or null when none is running.
   * See `utils/guidedReview.ts` for the flow.
   */
  guidedReview: GuidedReviewSession | null;
  /**
   * The root id of a game just loaded from an SGF that the board offers to
   * review; the offer shows only while that game is open. See `loadGame`.
   */
  reviewOffer: string | null;
  dismissReviewOffer: () => void;
  /** Open the guided review, running a fast review first when the line lacks analysis. */
  startGuidedReview: (opts?: { player?: KeyMomentPlayerFilter; count?: number }) => void;
  /** Called when the fast review the guided review started has stopped. */
  finishGuidedReviewAnalysis: () => void;
  /**
   * Put the mistakes worth learning from at the student's level first, by
   * asking KataGo's human network about them. Runs by itself when the browser
   * engine already uses that network; the card offers it otherwise.
   */
  rankGuidedReviewForLevel: () => void;
  /** Re-pick the moments for another side or count, back on the summary. */
  setGuidedReviewOptions: (opts: { player?: KeyMomentPlayerFilter; count?: number }) => void;
  /** Go to a key moment by index; past the last one is the finish screen. */
  goToGuidedReviewMoment: (index: number) => void;
  /** Grade a board point as the answer to the moment on screen. */
  answerGuidedReview: (x: number, y: number) => void;
  /** Show the answer without guessing. */
  revealGuidedReview: () => void;
  /** Ask the moment on screen again. */
  retryGuidedReview: () => void;
  /** Put the board back on the moment being reviewed. */
  resumeGuidedReview: () => void;
  /** Step through the engine's line on the board; null hides it. */
  stepGuidedReviewLine: (delta: number | null) => void;
  stopGuidedReview: () => void;
  /** Begin drilling the mistakes on the current line; see `mistakeDrill`. */
  startMistakeDrill: (side?: DrillSide) => void;
  /** Grade a board point as the answer to the position being drilled. */
  answerMistakeDrill: (x: number, y: number) => void;
  /**
   * Search the position after a guess and say what the guess gave up, for a
   * guess the position's own analysis never listed. Shared by the mistake drill
   * and the practice cards; rejects with a queue or engine cancellation when a
   * newer check, Stop, or `cancelGuessEvaluation` supersedes it.
   */
  evaluateGuess: (request: GuessEvaluationRequest) => Promise<DrillGuessEvaluation>;
  cancelGuessEvaluation: (owner: GuessEvaluationOwner) => void;
  /** Give up on the current position and show what the engine wanted. */
  revealMistakeDrill: () => void;
  /**
   * Keep the position on the board as a practice card, graded against its
   * analysis. The move played from here on this line, when it gave up more
   * than the close-enough margin, is kept as the move to avoid.
   */
  rememberPosition: () => void;
  /** Move on to the next position, or finish. */
  advanceMistakeDrill: () => void;
  /** Put the board back on the position the drill is asking about. */
  resumeMistakeDrill: () => void;
  stopMistakeDrill: () => void;
}

export const createStudySlice: StateCreator<GameStore, [], [], StudySlice> = (set, get) => ({
  mistakeDrill: null,
  punishQuizArmedNodeId: null,
  readFirst: null,
  guidedReview: null,
  reviewOffer: null,

  dismissReviewOffer: () => {
    if (get().reviewOffer !== null) set({ reviewOffer: null });
  },

  setPunishQuizArmedNodeId: (nodeId) => {
    if (get().punishQuizArmedNodeId !== nodeId) set({ punishQuizArmedNodeId: nodeId });
  },

  /**
   * Not routed through `runAnalysis`, for the reason `analyzeTenuki` gives: the
   * position after a guess was never played, and its search must not land on a
   * node, in exported SGF, or over the analysis the board is drawing.
   */
  evaluateGuess: (request: GuessEvaluationRequest) => {
    const state = get();
    const after = playGuess(request.position, request.guess);
    if (!after.ok) return Promise.reject(new Error(illegalGuessText(after.reason, currentTranslator().locale)));
    const { position } = after;
    const rules = position.rules;
    const boardSize = getBoardSizeFromBoard(position.board);
    const modelUrl = resolveModelUrlForFetch(state.settings.katagoModelUrl);
    const visits = Math.min(GUESS_CHECK_VISITS, clampAnalysisVisits(state.settings.katagoVisits));
    const maxTimeMs = Math.max(25, Math.min(state.settings.katagoMaxTimeMs, GUESS_CHECK_MAX_TIME_MS));
    const positionKey = makeAnalysisPositionKey({
      board: position.board,
      currentPlayer: position.currentPlayer,
      moveHistory: position.moveHistory,
      territoryBalance: position.territoryBalance,
      repetitionHistory: position.repetitionHistory,
      komi: position.komi,
      rules,
    });
    const { x, y } = request.guess;
    const mover = request.position.currentPlayer;
    const group = `guess-check:${request.owner}`;
    return analysisQueue
      .enqueue<KataGoAnalysisPayload>({
        id: `guess-check:${request.positionId}:${x},${y}`,
        label: 'Guess check',
        group,
        priority: ANALYSIS_QUEUE_PRIORITY.guessCheck,
        // A newer guess from the same owner supersedes this one.
        staleKey: group,
        cacheKey: analysisCacheKey('guess-check', positionKey, modelUrl, state.settings.katagoBackend, visits, maxTimeMs),
        preempt: true,
        run: (ctx) =>
          getKataGoEngineClient().analyze({
            signal: ctx.signal,
            // Its own position id with `reuseTree` off, as for play-elsewhere:
            // re-rooting the live tree onto a position nobody entered would
            // slow or skew the next interactive pass.
            positionId: `${request.positionId}:guess:${x},${y}`,
            positionKey,
            modelUrl,
            backend: state.settings.katagoBackend,
            board: position.board,
            previousBoard: position.previousBoard,
            previousPreviousBoard: position.previousPreviousBoard,
            currentPlayer: position.currentPlayer,
            moveHistory: position.moveHistory,
            setup: position.setup,
            territoryBalance: position.territoryBalance,
            repetitionHistory: position.repetitionHistory,
            komi: position.komi,
            rules,
            topK: 1,
            analysisPvLen: 1,
            visits,
            maxTimeMs,
            batchSize: Math.max(1, Math.min(state.settings.katagoBatchSize, 64)),
            maxChildren: Math.max(4, Math.min(state.settings.katagoMaxChildren, boardSize * boardSize)),
            reuseTree: false,
            ownershipMode: 'none',
            analysisGroup: 'background',
            conservativePass: state.settings.katagoConservativePass,
            fillDameBeforePass: state.settings.katagoFillDameBeforePass,
          }),
      })
      .then((payload) => {
        if (!(payload.rootVisits > 0) || !Number.isFinite(payload.rootScoreLead)) throw new Error(currentTranslator()('store.guess.noScore'));
        return {
          x,
          y,
          pointsLost: drillPointsLostFromSearch({
            mover,
            referenceScoreLead: request.referenceScoreLead,
            scoreLeadAfterGuess: payload.rootScoreLead,
          }),
        };
      });
  },

  cancelGuessEvaluation: (owner: GuessEvaluationOwner) => {
    if (owner === 'guided') {
      const active = get().guidedReview;
      if (active?.pendingGuess) set({ guidedReview: { ...active, pendingGuess: null } });
    }
    if (owner === 'drill') {
      drillGuessToken++;
      // Settled here rather than by the rejection, which arrives a tick later:
      // the drill must stop saying "Evaluating" the moment it stops evaluating.
      const drill = get().mistakeDrill;
      if (drill?.pendingGuess) set({ mistakeDrill: { ...drill, pendingGuess: null } });
    }
    analysisQueue.cancelGroup(`guess-check:${owner}`, 'Guess check canceled');
  },

  startMistakeDrill: (side: DrillSide = 'both') => {
    if (get().mistakeDrill?.pendingGuess) get().cancelGuessEvaluation('drill');
    const state = get();
    const mistakes = collectDrillMistakes({
      rootNode: state.rootNode,
      activeBranchChildIds: state.activeBranchChildIds,
      threshold: getEffectiveMistakeThreshold(state.settings),
      side,
    });
    if (mistakes.length === 0) {
      // Two different nothings, and the difference is the whole of what to do
      // next: review the game, or pick a game with mistakes in it.
      const analysed = collectDrillMistakes({
        rootNode: state.rootNode,
        activeBranchChildIds: state.activeBranchChildIds,
        threshold: 0,
        side,
      }).length;
      set({
        notification: {
          message: analysed === 0
            ? currentTranslator()('store.drill.needsReview')
            : currentTranslator()('store.drill.noMistakes', {
                points: Number(getEffectiveMistakeThreshold(state.settings).toFixed(1)),
              }),
          type: 'info',
        },
      });
      return;
    }
    const first = mistakes[0]!;
    set({
      mistakeDrill: {
        mistakes,
        index: 0,
        phase: 'asking',
        verdict: null,
        revealed: false,
        solvedIds: [],
        side,
      },
      // The drill asked for last wins the board, as the review does over a
      // drill (and "Drill all mistakes" on the review's finish screen is how
      // one hands over to the other).
      ...(state.guidedReview ? guidedReviewTeardown(state) : {}),
    });
    const target = findNodeOnLine(state.rootNode, state.activeBranchChildIds, first.parentNodeId);
    if (target) get().jumpToNode(target);
  },

  answerMistakeDrill: (x: number, y: number) => {
    const state = get();
    const drill = state.mistakeDrill;
    if (!drill || drill.phase !== 'asking') return;
    // One answer at a time: a second tap while the first is being searched is
    // far more often a slip than a change of mind, and "Show me" is there for
    // a player who does not want to wait.
    if (drill.pendingGuess) return;
    const mistake = drill.mistakes[drill.index];
    if (!mistake) return;
    const parent = findNodeOnLine(state.rootNode, state.activeBranchChildIds, mistake.parentNodeId);
    if (!parent) {
      set({ mistakeDrill: null });
      return;
    }
    const guess = { x, y };
    const token = ++drillGuessToken;
    // Grades against the session the answer was given in. Everything that
    // moves the drill on bumps the token, so a late search finds it stale.
    const finish = (evaluation: DrillGuessEvaluation | null) => {
      if (token !== drillGuessToken) return;
      const current = get().mistakeDrill;
      if (!current || current.phase !== 'asking' || current.mistakes[current.index] !== mistake) return;
      const verdict = gradeDrillGuess(parent, guess, mistake.pointsLost, mistake.played, evaluation);
      if (!verdict) {
        set({ mistakeDrill: { ...current, pendingGuess: null } });
        return;
      }
      const solved = isDrillSolved(verdict.kind);
      const solvedIds = solved && !current.solvedIds.includes(mistake.nodeId)
        ? [...current.solvedIds, mistake.nodeId]
        : current.solvedIds;
      const savedForPractice = !solved && saveDrillMistakeForPractice(get, parent, mistake);
      set({ mistakeDrill: { ...current, phase: 'answered', verdict, revealed: false, solvedIds, pendingGuess: null, savedForPractice } });
    };

    const analysis = parent.analysis;
    const referenceScoreLead = analysis ? drillReferenceScoreLead(analysis) : null;
    if (!analysis || referenceScoreLead === null) return;
    const position = enginePositionForNode(parent, state.rootNode.gameState.board, state.settings.gameRules);
    const legal = playGuess(position, guess);
    if (!legal.ok) {
      // Not graded and not counted: an illegal point is a slip of the finger,
      // and the position is still being asked.
      set({ notification: { message: illegalGuessText(legal.reason, currentTranslator().locale), type: 'info' } });
      return;
    }
    if (!drillGuessNeedsEvaluation(analysis.moves, guess, mistake.played)) {
      finish(null);
      return;
    }
    set({ mistakeDrill: { ...drill, pendingGuess: guess } });
    get()
      .evaluateGuess({ owner: 'drill', positionId: parent.id, position, guess, referenceScoreLead })
      .then(finish)
      .catch((err: unknown) => {
        if (token !== drillGuessToken) return;
        if (isAnalysisCanceled(err)) {
          // Stopped, not failed: back to asking, with the guess still the
          // player's to make.
          const current = get().mistakeDrill;
          if (current?.pendingGuess) set({ mistakeDrill: { ...current, pendingGuess: null } });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        set({ notification: { message: currentTranslator()('store.guess.failed', { reason: message }), type: 'error' } });
        get().cancelGuessEvaluation('drill');
      });
  },

  revealMistakeDrill: () => {
    const drill = get().mistakeDrill;
    if (!drill || drill.phase !== 'asking') return;
    get().cancelGuessEvaluation('drill');
    // A reveal saves the position without recording a lapse on an existing card.
    const state = get();
    const mistake = drill.mistakes[drill.index];
    const parent = mistake ? findNodeOnLine(state.rootNode, state.activeBranchChildIds, mistake.parentNodeId) : null;
    const savedForPractice = !!(mistake && parent && saveDrillMistakeForPractice(get, parent, mistake, true));
    set((latest) => (latest.mistakeDrill
      ? { mistakeDrill: { ...latest.mistakeDrill, phase: 'answered', verdict: null, revealed: true, pendingGuess: null, savedForPractice } }
      : {}));
  },

  rememberPosition: () => {
    const state = get();
    const node = state.currentNode;
    // The move played here on this line is the one to avoid, if it was a real
    // loss; a good move played is not a mistake to be warned off.
    const child = getActiveChild(node, state.activeBranchChildIds);
    const childLoss = child?.move && child.move.x >= 0 ? computeNodePointsLost(child) : null;
    const played = child?.move && typeof childLoss === 'number' && Number.isFinite(childLoss) && childLoss > DRILL_CLOSE_ENOUGH_LOSS
      ? { x: child.move.x, y: child.move.y, pointsLost: childLoss }
      : null;
    const card = buildPracticeCard({
      node,
      rootNode: state.rootNode,
      rules: state.settings.gameRules,
      origin: 'remembered',
      played,
      now: Date.now(),
    });
    if (!card) {
      set({
        notification: {
          message: currentTranslator()('store.practice.needsAnalysis'),
          type: 'info',
        },
      });
      return;
    }
    void usePracticeStore.getState().addCard(card, { onExisting: 'keep' }).then((result) => {
      set({
        notification: result === 'exists'
          ? { message: currentTranslator()('store.practice.exists'), type: 'info' }
          : { message: currentTranslator()('store.practice.saved'), type: 'success' },
      });
    });
  },

  advanceMistakeDrill: () => {
    const state = get();
    const drill = state.mistakeDrill;
    if (!drill || drill.phase === 'done') return;
    if (drill.pendingGuess) get().cancelGuessEvaluation('drill');
    const nextIndex = drill.index + 1;
    // Per-answer state goes with the answer.
    const cleared = { verdict: null, revealed: false, pendingGuess: null, savedForPractice: false };
    if (nextIndex >= drill.mistakes.length) {
      set({ mistakeDrill: { ...drill, ...cleared, phase: 'done' } });
      return;
    }
    const next = drill.mistakes[nextIndex]!;
    set({ mistakeDrill: { ...drill, ...cleared, index: nextIndex, phase: 'asking' } });
    const target = findNodeOnLine(state.rootNode, state.activeBranchChildIds, next.parentNodeId);
    if (target) get().jumpToNode(target);
  },

  resumeMistakeDrill: () => {
    const state = get();
    const drill = state.mistakeDrill;
    const mistake = drill && drill.phase !== 'done' ? drill.mistakes[drill.index] : null;
    if (!mistake) return;
    const target = findNodeOnLine(state.rootNode, state.activeBranchChildIds, mistake.parentNodeId);
    if (!target) {
      // The drilled line is not the line the reviewer is on any more, which is
      // a thing they did on purpose; say so rather than jumping them somewhere.
      set({
        notification: {
          message: currentTranslator()('store.drill.offLine'),
          type: 'info',
        },
      });
      return;
    }
    get().jumpToNode(target);
  },

  stopMistakeDrill: () => {
    if (get().mistakeDrill?.pendingGuess) get().cancelGuessEvaluation('drill');
    else drillGuessToken++;
    set((state) => {
      const drill = state.mistakeDrill;
      if (!drill) return {};
      // Say how it went on the way out, so a drill abandoned halfway still leaves
      // the player with the one number they were working towards.
      const attempted = drill.phase === 'done' ? drill.mistakes.length : drill.index + (drill.phase === 'answered' ? 1 : 0);
      return {
        mistakeDrill: null,
        notification: attempted > 0
          ? { message: drillSummaryText(drill.solvedIds.length, attempted, state.settings.appLocale), type: 'info' as const }
          : state.notification,
      };
    });
  },

  setReadFirst: (on: boolean) => set((state) => {
    if (on === !!state.readFirst) return {};
    return { readFirst: on ? { revealedNodeIds: [] } : null };
  }),

  startGuidedReview: (opts) => {
    if (get().reviewOffer !== null) set({ reviewOffer: null });
    const state = get();
    // Two quizzes cannot both own the board's next click; the review is the
    // one just asked for. Quietly: the drill's closing tally would read as a
    // result of the review.
    if (state.mistakeDrill) set({ mistakeDrill: null });
    const previous = state.guidedReview;
    const readFirstBefore = previous ? previous.readFirstBefore : !!state.readFirst;
    const role = reviewRole(state.rootNode);
    const player = opts?.player ?? previous?.player ?? (role === 'study' ? 'all' : role);
    const count = opts?.count ?? previous?.count ?? DEFAULT_KEY_MOMENT_COUNT;
    if (gameReviewHasWork(state)) {
      // A review needs every move graded and its key moves searched deeper:
      // run "Review game" (utils/progressiveReview), and pick the moments when
      // it stops (see the subscriber below the store).
      set({ guidedReview: createGuidedReviewSession({ phase: 'analyzing', player, count, readFirstBefore }) });
      if (!(state.isGameAnalysisRunning && state.gameAnalysisType === 'review')) get().startGameReview();
      if (!get().isGameAnalysisRunning) get().finishGuidedReviewAnalysis();
      return;
    }
    set({ guidedReview: createGuidedReviewSession({ phase: 'summary', player, count, readFirstBefore }) });
    get().finishGuidedReviewAnalysis();
  },

  finishGuidedReviewAnalysis: () => {
    const state = get();
    const session = state.guidedReview;
    if (!session || (session.phase !== 'analyzing' && session.phase !== 'summary')) return;
    const chances = session.levelChances?.level === state.settings.studentLevel ? session.levelChances : undefined;
    const moments = selectGuidedReviewMoments({
      rootNode: state.rootNode,
      activeBranchChildIds: state.activeBranchChildIds,
      thresholds: getEffectiveEvalThresholds(state.settings),
      player: session.player,
      count: session.count,
      levelChances: chances?.byNode,
    });
    const first = moments[0];
    // The summary is read with the board already on the first key moment, so
    // starting the questions is one step, not a walk from move 0; read-first
    // keeps that position's answer off the board meanwhile.
    let readFirst: ReadFirstState | null = state.readFirst ?? { revealedNodeIds: [] };
    if (first) readFirst = concealReadFirstNode(readFirst, first.parentNodeId);
    set({
      guidedReview: { ...session, phase: 'summary', moments, index: 0, answers: {}, solvedNodeIds: [], attemptedNodeIds: [], lineStep: null },
      readFirst,
    });
    const target = first ? findNodeOnLine(state.rootNode, state.activeBranchChildIds, first.parentNodeId) : null;
    if (target) get().jumpToNode(target);
    const auto = state.settings.engineSource === 'browser' || session.levelRanking !== undefined;
    if (state.settings.humanSlEnabled && auto) get().rankGuidedReviewForLevel();
  },

  rankGuidedReviewForLevel: () => {
    const state = get();
    const session = state.guidedReview;
    const level = state.settings.studentLevel;
    if (!session || session.phase !== 'summary' || !isStudentLevel(level)) return;
    const token = ++levelRankingToken;
    const { rootNode, activeBranchChildIds, settings } = state;
    const known = session.levelChances?.level === level ? session.levelChances.byNode : {};
    const nodes = guidedReviewLevelCandidates({
      rootNode,
      activeBranchChildIds,
      thresholds: getEffectiveEvalThresholds(settings),
      player: session.player,
    })
      .filter((id) => !(id in known))
      .map((id) => findNodeOnLine(rootNode, activeBranchChildIds, id))
      .filter((node): node is GameNode => node !== null);
    const update = (change: Partial<GuidedReviewSession>) => {
      const active = get().guidedReview;
      if (active) set({ guidedReview: { ...active, ...change } });
    };
    if (nodes.length === 0) {
      update({ levelRanking: 'done' });
      return;
    }
    const isCurrent = () => token === levelRankingToken && !!get().guidedReview && get().rootNode.id === rootNode.id
      && get().settings.studentLevel === level;
    update({ levelRanking: 'running' });
    askLevelChances({ settings, rootNode, nodes, level, isCurrent })
      .then((asked) => {
        const active = get().guidedReview;
        if (!asked || !active || !isCurrent()) return;
        const byNode = { ...known, ...asked };
        const next: GuidedReviewSession = { ...active, levelChances: { level, byNode }, levelRanking: 'done' };
        if (active.phase !== 'summary') {
          // The questions have begun: keep their order, and only say what the
          // network found about each.
          const moments = active.moments.map((moment) => ({ ...moment, levelChance: byNode[moment.nodeId] ?? moment.levelChance }));
          set({ guidedReview: { ...next, moments } });
          return;
        }
        const before = active.moments[0]?.parentNodeId;
        const moments = selectGuidedReviewMoments({
          rootNode,
          activeBranchChildIds: get().activeBranchChildIds,
          thresholds: getEffectiveEvalThresholds(settings),
          player: active.player,
          count: active.count,
          levelChances: byNode,
        });
        const first = moments[0];
        const readFirst = first ? concealReadFirstNode(get().readFirst ?? { revealedNodeIds: [] }, first.parentNodeId) : get().readFirst;
        const follow = first && first.parentNodeId !== before && get().currentNode.id === before;
        set({ guidedReview: { ...next, moments }, readFirst });
        const target = follow ? findNodeOnLine(rootNode, get().activeBranchChildIds, first.parentNodeId) : null;
        if (target) get().jumpToNode(target);
      })
      .catch(() => {
        if (isCurrent()) update({ levelRanking: 'failed' });
      });
  },

  setGuidedReviewOptions: (opts) => {
    const session = get().guidedReview;
    if (!session || session.phase === 'analyzing') return;
    set({
      guidedReview: {
        ...session,
        phase: 'summary',
        player: opts.player ?? session.player,
        count: opts.count ?? session.count,
      },
    });
    get().finishGuidedReviewAnalysis();
  },

  goToGuidedReviewMoment: (index: number) => {
    if (get().guidedReview?.pendingGuess) get().cancelGuessEvaluation('guided');
    const state = get();
    const session = state.guidedReview;
    if (!session || session.phase === 'analyzing') return;
    const next = goToGuidedReviewMoment(session, index);
    const moment = currentGuidedReviewMoment(next);
    // A moment already answered keeps its reveal; one still to answer is a
    // question again, whatever was looked at on the way.
    const readFirst = moment && !isGuidedReviewAnswered(next, moment)
      ? concealReadFirstNode(state.readFirst ?? { revealedNodeIds: [] }, moment.parentNodeId)
      : state.readFirst;
    set({ guidedReview: next, readFirst });
    const target = moment ? findNodeOnLine(state.rootNode, state.activeBranchChildIds, moment.parentNodeId) : null;
    if (target) get().jumpToNode(target);
  },

  answerGuidedReview: (x: number, y: number) => {
    const state = get();
    const session = state.guidedReview;
    const moment = currentGuidedReviewMoment(session);
    if (!session || !moment || isGuidedReviewAnswered(session, moment)) return;
    if (state.currentNode.id !== moment.parentNodeId) return;
    if (session.pendingGuess) return;
    const guess = { x, y };
    const position = enginePositionForNode(state.currentNode, state.rootNode.gameState.board, state.settings.gameRules);
    const legal = playGuess(position, guess);
    if (!legal.ok) {
      set({ notification: { message: illegalGuessText(legal.reason, currentTranslator().locale), type: 'info' } });
      return;
    }
    const finish = (evaluation?: DrillGuessEvaluation) => {
      const current = get();
      const active = current.guidedReview;
      if (!active || (active !== session && active.pendingGuess !== guess)) return;
      if (current.currentNode !== state.currentNode) {
        if (active.pendingGuess === guess) set({ guidedReview: { ...active, pendingGuess: null } });
        return;
      }
      const verdict = gradeDrillGuess(state.currentNode, guess, moment.pointsLost, moment.played, evaluation);
      set({
        guidedReview: recordGuidedReviewAnswer({ ...active, pendingGuess: null }, { verdict, guess }),
        readFirst: revealReadFirstNode(current.readFirst, moment.parentNodeId),
      });
    };
    const analysis = state.currentNode.analysis;
    if (!analysis) return;
    if (!drillGuessNeedsEvaluation(analysis.moves, guess, moment.played)) return finish();
    const referenceScoreLead = drillReferenceScoreLead(analysis);
    if (referenceScoreLead === null) return;
    set({ guidedReview: { ...session, pendingGuess: guess } });
    void get().evaluateGuess({ owner: 'guided', positionId: state.currentNode.id, position, guess, referenceScoreLead })
      .then(finish).catch((error: unknown) => {
        const active = get().guidedReview;
        if (active?.pendingGuess !== guess) return;
        set({ guidedReview: { ...active, pendingGuess: null } });
        if (!isAnalysisCanceled(error)) set({ notification: { message: currentTranslator()('playOut.uncertain'), type: 'info' } });
      });
  },

  revealGuidedReview: () => {
    if (get().guidedReview?.pendingGuess) get().cancelGuessEvaluation('guided');
    const state = get();
    const session = state.guidedReview;
    const moment = currentGuidedReviewMoment(session);
    if (!session || !moment || isGuidedReviewAnswered(session, moment)) return;
    set({
      guidedReview: recordGuidedReviewAnswer(session, { verdict: null, guess: null }),
      readFirst: revealReadFirstNode(state.readFirst, moment.parentNodeId),
    });
  },

  retryGuidedReview: () => {
    const state = get();
    const session = state.guidedReview;
    const moment = currentGuidedReviewMoment(session);
    if (!session || !moment) return;
    set({
      guidedReview: retryGuidedReviewMoment(session),
      readFirst: concealReadFirstNode(state.readFirst, moment.parentNodeId),
    });
    if (state.currentNode.id !== moment.parentNodeId) get().resumeGuidedReview();
  },

  resumeGuidedReview: () => {
    const state = get();
    const moment = currentGuidedReviewMoment(state.guidedReview)
      ?? (state.guidedReview?.phase === 'summary' ? state.guidedReview.moments[0] ?? null : null);
    if (!moment) return;
    const target = findNodeOnLine(state.rootNode, state.activeBranchChildIds, moment.parentNodeId);
    if (!target) {
      set({
        notification: {
          message: currentTranslator()('store.review.offLine'),
          type: 'info',
        },
      });
      return;
    }
    get().jumpToNode(target);
  },

  stepGuidedReviewLine: (delta: number | null) => set((state) => {
    const session = state.guidedReview;
    const moment = currentGuidedReviewMoment(session);
    if (!session || !moment || !isGuidedReviewAnswered(session, moment)) return {};
    if (delta === null) return session.lineStep === null ? {} : { guidedReview: { ...session, lineStep: null } };
    const next = stepGuidedReviewLine(session, delta);
    return next === session ? {} : { guidedReview: next };
  }),

  stopGuidedReview: () => {
    if (get().guidedReview?.pendingGuess) get().cancelGuessEvaluation('guided');
    set((state) => (state.guidedReview ? guidedReviewTeardown(state) : {}));
  },
});

/**
 * The guided review's analysis step: it starts the ordinary fast review and
 * waits for it here, so the moments are picked when the pass stops whichever
 * panel (if any) is on screen -- finished, or stopped early by the student, in
 * which case the summary says how much of the game it covers.
 *
 * Installed once, on the composed store.
 */
export const finishGuidedReviewAfterAnalysis = (store: StoreApi<GameStore>): void => {
  store.subscribe((state, previousState) => {
    if (!previousState.isGameAnalysisRunning || state.isGameAnalysisRunning) return;
    if (state.guidedReview?.phase !== 'analyzing') return;
    state.finishGuidedReviewAnalysis();
  });
};
