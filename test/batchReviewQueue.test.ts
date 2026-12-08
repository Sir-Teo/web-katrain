import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BATCH_KEY_SEARCHES_PER_GAME,
  BATCH_PUZZLE_SEARCHES_PER_GAME,
  batchJobFraction,
  describeBatchJob,
  describeBatchQueue,
  describeBatchQueued,
  estimateBatchRemainingMs,
  formatBatchEta,
  nextBatchJob,
  normalizeBatchJob,
  planBatchJobs,
  resumeBatchJobs,
  sortBatchJobs,
  type BatchReviewGameInput,
  type BatchReviewJob,
} from '../src/utils/batchReviewQueue';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';
import { loadLocaleCatalog } from '../src/i18n/translate';

const NOW = Date.UTC(2026, 11, 6, 12);

const game = (key: string, positions = 50): BatchReviewGameInput => ({
  gameKey: key,
  positions,
  sgf: `(;GM[1]SZ[9]GN[${key}];B[ee])`,
  title: `Game ${key}`,
  libraryItemId: `item-${key}`,
});

const job = (key: string, extra: Partial<BatchReviewJob> = {}): BatchReviewJob => ({
  ...planBatchJobs([], [game(key)], NOW).jobs[0]!,
  id: `job-${key}`,
  ...extra,
});

describe('batch review queue', () => {
  it('queues each game once, after what is already there', () => {
    const existing = [job('a', { order: 3 }), job('b', { order: 4, status: 'done' })];
    const { jobs, skipped } = planBatchJobs(existing, [game('a'), game('b'), game('c'), game('c'), game('d')], NOW);
    expect(jobs.map((j) => j.gameKey)).toEqual(['c', 'd']);
    expect(jobs.map((j) => j.order)).toEqual([5, 6]);
    expect(skipped).toBe(3);
    expect(jobs[0]).toMatchObject({ status: 'queued', phase: null, done: 0, total: 0, addedAt: NOW, libraryItemId: 'item-c', positions: 50 });
  });

  it('queues a reviewed game again only when asked, and never one still waiting', () => {
    const existing = [job('a', { status: 'done' }), job('b', { status: 'running' }), job('c', { status: 'failed' }), job('d', { status: 'canceled' })];
    expect(planBatchJobs(existing, [game('a'), game('b'), game('c'), game('d')], NOW).jobs.map((j) => j.gameKey)).toEqual(['c', 'd']);
    expect(planBatchJobs(existing, [game('a'), game('b')], NOW, { again: true }).jobs.map((j) => j.gameKey)).toEqual(['a']);
  });

  it('runs the earliest queued job next', () => {
    const jobs = [job('a', { order: 2 }), job('b', { order: 1, status: 'done' }), job('c', { order: 3 })];
    expect(nextBatchJob(jobs)?.gameKey).toBe('a');
    expect(nextBatchJob([job('x', { status: 'failed' })])).toBeNull();
    expect(sortBatchJobs([jobs[2]!, jobs[0]!, jobs[1]!]).map((j) => j.gameKey)).toEqual(['b', 'a', 'c']);
  });

  it('puts a job a closed page left running back in the queue, ahead as it was', () => {
    const jobs = [
      job('a', { order: 1, status: 'running', phase: 'keyMoves', done: 7, total: 24, startedAt: NOW }),
      job('b', { order: 2 }),
      job('c', { order: 0, status: 'done', phase: 'puzzles', done: 6, total: 6 }),
    ];
    const resumed = resumeBatchJobs(jobs);
    expect(resumed[0]).toMatchObject({ status: 'queued', phase: null, done: 0, total: 0, startedAt: NOW });
    expect(resumed[2]).toEqual(jobs[2]);
    expect(nextBatchJob(resumed)?.gameKey).toBe('a');
  });

  it("estimates what is left from each job's phase", () => {
    const rates = { passMs: 100, keyMs: 1000 };
    const deep = (BATCH_KEY_SEARCHES_PER_GAME + BATCH_PUZZLE_SEARCHES_PER_GAME) * 1000;
    expect(estimateBatchRemainingMs([job('a', { positions: 50 })], rates)).toBe(50 * 100 + deep);
    expect(estimateBatchRemainingMs([job('a', { status: 'running', phase: 'pass', done: 20, total: 50 })], rates)).toBe(30 * 100 + deep);
    expect(estimateBatchRemainingMs([job('a', { status: 'running', phase: 'keyMoves', done: 4, total: 24 })], rates))
      .toBe((20 + BATCH_PUZZLE_SEARCHES_PER_GAME) * 1000);
    expect(estimateBatchRemainingMs([job('a', { status: 'running', phase: 'puzzles', done: 1, total: 3 })], rates)).toBe(2000);
    expect(estimateBatchRemainingMs([job('a', { status: 'done' }), job('b', { status: 'failed' })], rates)).toBe(0);
  });

  it('words the estimate for the panel', () => {
    expect(formatBatchEta(0)).toBe('nearly done');
    expect(formatBatchEta(20_000)).toBe('under a minute');
    expect(formatBatchEta(60_000)).toBe('about 1 minute');
    expect(formatBatchEta(25 * 60_000)).toBe('about 25 minutes');
    expect(formatBatchEta(90 * 60_000)).toBe('about 1.5 hours');
    expect(formatBatchEta(60 * 60_000)).toBe('about 1 hour');
  });

  it('reads back only jobs that hold together', () => {
    const good = job('a');
    expect(normalizeBatchJob(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(normalizeBatchJob({ ...good, sgf: '' })).toBeNull();
    expect(normalizeBatchJob({ ...good, status: 'paused' })).toBeNull();
    expect(normalizeBatchJob({ ...good, order: 'first' })).toBeNull();
    expect(normalizeBatchJob({ ...good, phase: 'deep', done: -3, title: '' })).toMatchObject({ phase: null, done: 0, title: 'Untitled game' });
    expect(normalizeBatchJob(null)).toBeNull();
  });
});

describe('batch review wording', () => {
  const rates = { passMs: 100, keyMs: 1000 };
  const view = (jobs: BatchReviewJob[], extra: Partial<Parameters<typeof describeBatchQueue>[0]> = {}) =>
    describeBatchQueue({ jobs, paused: false, hold: null, waitingForEngine: false, otherTab: false, error: null, rates, ...extra });

  it('says what was queued and why the rest was not', () => {
    expect(describeBatchQueued({ added: 2, skipped: 0 })).toEqual({ message: 'Queued 2 games for Batch review.', type: 'success' });
    expect(describeBatchQueued({ added: 1, skipped: 1, invalid: 2 })).toEqual({
      message: 'Queued 1 game for Batch review. 1 game already queued or reviewed. 2 games could not be read.',
      type: 'success',
    });
    expect(describeBatchQueued({ added: 0, skipped: 3 })).toEqual({ message: 'Nothing new to review: 3 games already queued or reviewed.', type: 'info' });
    expect(describeBatchQueued({ added: 0, skipped: 0 }).type).toBe('info');
  });

  it("names the queue's state, holds before the engine wait", () => {
    expect(view([])).toBe('Nothing queued yet.');
    expect(view([job('a', { status: 'done' })])).toBe('Every game in the queue is done.');
    const queued = [job('a', { positions: 10 })];
    expect(view(queued)).toMatch(/^Reviewing in the background\. 1 game left, about \d+ minutes?\.$/);
    expect(view(queued, { paused: true })).toMatch(/^Paused\. 1 game left/);
    expect(view(queued, { hold: 'hidden', waitingForEngine: true })).toMatch(/^Paused while this tab is in the background\. 1 game left/);
    expect(view(queued, { waitingForEngine: true })).toMatch(/^Waiting while the engine works on your own analysis\./);
    expect(view(queued, { otherTab: true })).toMatch(/^Running in another tab or window\./);
    expect(view(queued, { error: 'The engine stopped.', paused: true })).toBe('The engine stopped.');
  });

  it("describes a job's row and how far it has got", () => {
    expect(describeBatchJob(job('a'))).toBe('Waiting');
    const pass = job('a', { status: 'running', phase: 'pass', done: 25, total: 50 });
    expect(describeBatchJob(pass)).toBe('First pass: 25 of 50 positions');
    expect(batchJobFraction(pass)).toBeCloseTo(0.3);
    const keys = job('a', { status: 'running', phase: 'keyMoves', done: 12, total: 24 });
    expect(describeBatchJob(keys)).toBe('Key moves: 12 of 24 positions');
    expect(batchJobFraction(keys)).toBeCloseTo(0.75);
    const puzzles = job('a', { status: 'running', phase: 'puzzles', done: 0, total: 0 });
    expect(describeBatchJob(puzzles)).toBe('Puzzle positions: 0 of 0');
    expect(batchJobFraction(puzzles)).toBe(1);
    expect(describeBatchJob(job('a', { status: 'done', puzzles: 1 }))).toBe('Reviewed, 1 new puzzle');
    expect(describeBatchJob(job('a', { status: 'done', puzzles: 0 }))).toBe('Reviewed');
    expect(batchJobFraction(job('a', { status: 'done' }))).toBe(1);
    expect(describeBatchJob(job('a', { status: 'failed', error: 'Engine error' }))).toBe('Failed: Engine error');
    expect(batchJobFraction(job('a', { status: 'failed' }))).toBe(0);
    expect(describeBatchJob(job('a', { status: 'canceled' }))).toBe('Canceled');
  });

  it('words the status line and the rows in the reader’s language', async () => {
    await Promise.all([loadLocaleCatalog('zh'), loadLocaleCatalog('ko')]);
    const queued = [job('a', { positions: 10 })];
    const line = (locale: 'zh' | 'ko', extra: Partial<Parameters<typeof describeBatchQueue>[0]> = {}) =>
      describeBatchQueue({ jobs: queued, paused: false, hold: null, waitingForEngine: false, otherTab: false, error: null, rates, ...extra }, locale);

    // Chinese runs its sentences together; Korean keeps the space.
    expect(line('zh', { paused: true })).toMatch(/^已暂停。还剩 1 局，约 \d+ 分钟。$/);
    expect(line('ko', { hold: 'battery' })).toMatch(/^배터리가 부족하고 충전 중이 아닌 동안 일시 중지합니다\. 1판 남음, 약 \d+분\.$/);
    expect(formatBatchEta(0, 'zh')).toBe('即将完成');
    expect(formatBatchEta(90 * 60_000, 'ko')).toBe('약 1.5시간');
    expect(describeBatchJob(job('a', { status: 'running', phase: 'pass', done: 25, total: 50 }), 'zh')).toBe('第一轮：25/50 个局面');
    expect(describeBatchJob(job('a', { status: 'done', puzzles: 3 }), 'ko')).toBe('복기 완료, 새 문제 3개');
  });
});

describe('batch review queue storage', () => {
  let idb: ReturnType<typeof createFakeIdb>;

  beforeEach(() => {
    vi.resetModules();
    idb = createFakeIdb();
    vi.stubGlobal('indexedDB', idb.factory);
    vi.stubGlobal('localStorage', mapStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  const storage = () => import('../src/utils/batchReviewQueue');

  it('keeps the queue across a reload and resumes the job that was running', async () => {
    const { writeBatchJobs, loadBatchJobs, batchQueueIsPersistent } = await storage();
    expect(batchQueueIsPersistent()).toBe(true);
    const a = job('a', { order: 1, status: 'running', phase: 'pass', done: 12, total: 50 });
    const b = job('b', { order: 2 });
    expect(await writeBatchJobs({ put: [a, b] })).toBe(true);

    vi.resetModules();
    const reloaded = await storage();
    const jobs = reloaded.resumeBatchJobs(await reloaded.loadBatchJobs());
    expect(reloaded.sortBatchJobs(jobs).map((j) => [j.gameKey, j.status])).toEqual([['a', 'queued'], ['b', 'queued']]);
    expect(reloaded.nextBatchJob(jobs)?.id).toBe(a.id);

    expect(await writeBatchJobs({ put: [{ ...b, status: 'done' }], remove: [a.id] })).toBe(true);
    expect((await loadBatchJobs()).map((j) => [j.gameKey, j.status])).toEqual([['b', 'done']]);
  });

  it('says so when a write does not land, and reads an unreadable queue as empty', async () => {
    const { writeBatchJobs, loadBatchJobs } = await storage();
    idb.failWrites = true;
    expect(await writeBatchJobs({ put: [job('a')] })).toBe(false);
    idb.failWrites = false;
    expect(await writeBatchJobs({ put: [job('a')] })).toBe(true);
    idb.failReads = true;
    expect(await loadBatchJobs()).toEqual([]);
  });

  it('works without IndexedDB, as a queue for this page only', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { writeBatchJobs, loadBatchJobs, batchQueueIsPersistent } = await storage();
    expect(batchQueueIsPersistent()).toBe(false);
    expect(await writeBatchJobs({ put: [job('a')] })).toBe(false);
    expect(await loadBatchJobs()).toEqual([]);
  });
});
