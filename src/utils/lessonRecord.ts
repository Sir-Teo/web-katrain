/** Evidence belongs to an answer key, attempts belong to the learner. */
export interface LessonEvidence {
  version: 1;
  model: string;
  requested: number;
  before: number;
  after: number | null;
  checkedAt: number;
  settings?: { backend: string; maxTimeMs: number; batchSize: number };
  replyLine: string[];
}

export interface LessonHistory {
  first: number;
  firstSolved: number;
  follow: number;
  followSolved: number;
  changed: number;
  changedSolved: number;
  lastReply: string;
  lastFirstMove?: string;
  lastAt: number;
}

export interface LessonAttempt {
  first: boolean;
  follow: boolean;
  reply: string;
  firstMove?: string;
}

export function recordLesson(previous: LessonHistory | undefined, attempt: LessonAttempt, now: number): LessonHistory {
  const changed = !!previous && !!attempt.firstMove && previous.lastFirstMove === attempt.firstMove && previous.lastReply !== attempt.reply;
  return {
    first: (previous?.first ?? 0) + 1,
    firstSolved: (previous?.firstSolved ?? 0) + Number(attempt.first),
    follow: (previous?.follow ?? 0) + 1,
    followSolved: (previous?.followSolved ?? 0) + Number(attempt.follow),
    changed: (previous?.changed ?? 0) + Number(changed),
    changedSolved: (previous?.changedSolved ?? 0) + Number(changed && attempt.follow),
    lastReply: attempt.reply,
    lastFirstMove: attempt.firstMove,
    lastAt: now,
  };
}

const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function lessonFields(input: Record<string, unknown>) {
  const result: { evidence?: LessonEvidence; history?: LessonHistory; suspended?: 'side' | 'disputed' } = {};
  const e = input.evidence as Partial<LessonEvidence> | undefined;
  if (e?.version === 1 && typeof e.model === 'string' && e.model.length <= 128 &&
    count(e.requested) && e.requested >= 16 && count(e.before) && e.before >= e.requested &&
    (e.after === null || (count(e.after) && e.after >= e.requested)) && count(e.checkedAt) &&
    Array.isArray(e.replyLine) && e.replyLine.length <= 12 && e.replyLine.every(m => typeof m === 'string' && m.length <= 8)) {
    result.evidence = { version: 1, model: e.model, requested: e.requested, before: e.before,
      after: e.after, checkedAt: e.checkedAt, replyLine: e.replyLine };
    const config = e.settings;
    if (config && typeof config.backend === 'string' && config.backend.length <= 32 &&
        count(config.maxTimeMs) && count(config.batchSize)) {
      result.evidence.settings = { backend: config.backend, maxTimeMs: config.maxTimeMs, batchSize: config.batchSize };
    }
  }
  const h = input.history as Partial<LessonHistory> | undefined;
  if (h && count(h.first) && count(h.firstSolved) && h.firstSolved <= h.first &&
      count(h.follow) && count(h.followSolved) && h.followSolved <= h.follow &&
      count(h.changed) && count(h.changedSolved) && h.changedSolved <= h.changed && h.changed <= h.follow &&
      count(h.lastAt) && typeof h.lastReply === 'string' && h.lastReply.length <= 8) {
    result.history = { first: h.first, firstSolved: h.firstSolved, follow: h.follow, followSolved: h.followSolved,
      changed: h.changed, changedSolved: h.changedSolved, lastAt: h.lastAt, lastReply: h.lastReply };
    if (typeof h.lastFirstMove === 'string' && h.lastFirstMove.length <= 8) result.history.lastFirstMove = h.lastFirstMove;
  }
  if (input.suspended === 'side' || input.suspended === 'disputed') result.suspended = input.suspended;
  return result;
}
