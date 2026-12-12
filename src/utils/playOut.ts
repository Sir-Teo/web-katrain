import type { CandidateMove, GameSettings } from '../types';
import type { KataGoAnalysisPayload } from '../engine/katago/types';
import { getKataGoEngineClient } from '../engine/katago/client';
import { analysisQueue } from './analysisQueue';
import { makeAnalysisPositionKey } from './analysisPositionKey';
import { persistedEvaluationKey, persistedEvaluationModelId } from './analysisPersistence';
import { playGuess, type EnginePosition } from './guessPosition';
import { parseGtpPoint, gtpLabel } from './momentExplanation';
import { DRILL_CLOSE_ENOUGH_LOSS, drillPointsLostFromSearch } from './mistakeDrill';
import type { PracticeCard } from './practiceCards';
import { clampAnalysisVisits } from './visitPresets';
import { resolveModelUrlForFetch } from './modelUrl';

export type Point = { x: number; y: number };
type Search = (position: EnginePosition) => Promise<KataGoAnalysisPayload>;
export type LessonSearch = ReturnType<typeof lessonSearch>;
export const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

// Don't put a custom model URL (possibly with a token) in an exported card.
export const lessonModel = (settings: GameSettings) => persistedEvaluationKey('lesson-v1', persistedEvaluationModelId(settings));

let sequence = 0;

/** Isolated searches. Each dialog owns its cancellation group. A wall clock
 * deadline includes time spent waiting for the worker or initializing it. */
export function lessonSearch(settings: GameSettings, background = false, backend?: string | null) {
  const group = 'play-out-' + ++sequence;
  const requested = Math.min(100, clampAnalysisVisits(settings.katagoVisits));
  const model = lessonModel(settings);
  const maxTimeMs = Math.min(settings.katagoMaxTimeMs, background ? 4500 : 2650);
  const batchSize = Math.max(1, Math.min(settings.katagoBatchSize, 64));
  const config = { maxTimeMs, batchSize, backend: backend ?? settings.katagoBackend };
  let closed = false;
  const cancel = () => {
    closed = true;
    analysisQueue.cancelGroup(group, 'Lesson closed');
  };
  const search: Search = async position => {
    if (closed) throw new Error('Lesson closed');
    const positionKey = makeAnalysisPositionKey(position);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const job = analysisQueue.enqueue<KataGoAnalysisPayload>({
        group, label: 'Play it out', priority: background ? 5 : 110, preempt: !background,
        run: ({ signal }) => getKataGoEngineClient().analyze({
          ...position, signal, positionKey, positionId: group + ':' + persistedEvaluationKey(model, positionKey),
          backend: settings.katagoBackend, modelUrl: resolveModelUrlForFetch(settings.katagoModelUrl),
          topK: 10, analysisPvLen: 8, visits: requested, maxTimeMs, reuseTree: false,
          batchSize,
          maxChildren: Math.max(4, Math.min(settings.katagoMaxChildren, position.board.length ** 2)),
          ownershipMode: 'none', analysisGroup: 'background',
          conservativePass: settings.katagoConservativePass, fillDameBeforePass: settings.katagoFillDameBeforePass,
        }),
      });
      const result = await Promise.race([job, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          cancel();
          reject(new Error('Lesson timed out'));
        }, background ? 6000 : 3000);
      })]);
      if (closed || !Number.isFinite(result.rootScoreLead) || !(result.rootVisits >= requested) ||
          !result.moves.length) throw new Error('Insufficient search');
      return result;
    } finally {
      clearTimeout(timer);
    }
  };
  return { search, cancel, requested, model, config };
}

const best = (analysis: KataGoAnalysisPayload) => analysis.moves.find(m => m.order === 0) ?? analysis.moves[0]!;
export function relativeLoss(move: CandidateMove, top: CandidateMove) {
  return samePoint(move, top) ? 0 : move.relativePointsLost ?? move.pointsLost - top.pointsLost;
}

function legalMoves(position: EnginePosition, analysis: KataGoAnalysisPayload) {
  const top = best(analysis);
  if (!top || !(top.visits > 0) || !playGuess(position, top).ok || !Number.isFinite(top.scoreLead)) return [];
  return [top, ...analysis.moves.filter(m => !samePoint(m, top) && m.visits > 0 &&
    Number.isFinite(relativeLoss(m, top)) && playGuess(position, m).ok)];
}

/** A reply is always selected from the actual continuation. On a later
 * attempt prefer another closely ranked, visited move, if one exists. */
export function selectReply(position: EnginePosition, result: KataGoAnalysisPayload, previous?: string) {
  const [top, ...rest] = legalMoves(position, result);
  if (!top) return null;
  if (previous === gtpLabel(top, position.board.length)) {
    return rest.find(m => m.visits >= 2 && relativeLoss(m, top) <= DRILL_CLOSE_ENOUGH_LOSS) ?? top;
  }
  return top;
}

/** Confirm the proposed answer and the recorded loss independently. A new
 * winning candidate is fine if the old answer is still close. */
export async function checkLesson(card: PracticeCard, pos: EnginePosition,
  engine: Pick<LessonSearch, 'search' | 'model' | 'requested'> & Partial<Pick<LessonSearch, 'config'>>, minLoss: number): Promise<PracticeCard | null> {
  const result = await engine.search(pos);
  if (!(result.rootVisits >= engine.requested)) throw new Error('Insufficient depth');
  const moves = legalMoves(pos, result);
  const top = moves[0];
  if (!top || moves.length < 2) throw new Error('Insufficient alternatives');
  const candidates = moves.map(m => ({ x: m.x, y: m.y, pointsLost: relativeLoss(m, top) }));
  const answers = candidates.filter(m => m.pointsLost <= DRILL_CLOSE_ENOUGH_LOSS);
  if (!card.answers.some(a => answers.some(b => samePoint(a, b)))) return null;
  let played = card.played;
  let after: number | null = null;
  let replyLine: string[] = [];
  if (played) {
    const point = played;
    if (answers.some(a => samePoint(a, point))) return null;
    const actual = playGuess(pos, point);
    if (!actual.ok) return null;
    const check = await engine.search(actual.position);
    after = check.rootVisits;
    const loss = drillPointsLostFromSearch({ mover: pos.currentPlayer, referenceScoreLead: top.scoreLead,
      scoreLeadAfterGuess: check.rootScoreLead });
    if (!(after >= engine.requested)) throw new Error('Insufficient depth');
    if (!Number.isFinite(loss) || loss < minLoss) return null;
    played = { ...point, pointsLost: loss };
    replyLine = (best(check).pv ?? []).slice(0, 8);
  } else if (card.tags.includes('only-move') &&
      (moves.length < 3 || candidates.slice(1).some(m => m.pointsLost < minLoss))) return null;
  return {
    ...card, suspended: undefined, answers, candidates, played, line: (top.pv ?? []).slice(0, 8),
    bestScoreLead: top.scoreLead,
    evidence: { version: 1, requested: engine.requested, model: engine.model, settings: engine.config,
      checkedAt: Date.now(), before: result.rootVisits, after, replyLine },
  };
}

/** Evaluate even a completely off-line move. Never assume a missing move loses. */
export async function evaluateDecision(position: EnginePosition, point: Point, moves: readonly (Point & { pointsLost: number })[],
  reference: number, search: Search) {
  const next = playGuess(position, point);
  if (!next.ok) return null;
  const found = moves.find(m => samePoint(m, point));
  const result = await search(next.position);
  const loss = found?.pointsLost ?? drillPointsLostFromSearch({
    mover: position.currentPlayer, referenceScoreLead: reference, scoreLeadAfterGuess: result.rootScoreLead,
  });
  return { position: next.position, result, loss, solved: loss <= DRILL_CLOSE_ENOUGH_LOSS };
}

export function followCandidates(position: EnginePosition, analysis: KataGoAnalysisPayload) {
  const moves = legalMoves(position, analysis);
  const top = moves[0];
  return top && moves.length > 1 ? {
    top, moves: moves.map(m => ({ x: m.x, y: m.y, pointsLost: relativeLoss(m, top) })),
  } : null;
}

/** Stop at the first pass, malformed or illegal move, including superko. */
export function replayLine(start: EnginePosition, line: readonly string[]) {
  const frames = [{ position: start, point: null as Point | null }];
  let position = start;
  for (const label of line) {
    const point = parseGtpPoint(label, position.board.length);
    if (!point) break;
    const next = playGuess(position, point);
    if (!next.ok) break;
    position = next.position;
    frames.push({ position, point });
  }
  return frames;
}
