import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- a plain script, typed by its own comments.
import { NIGHTLY_ISSUE_TITLE, reportNightly } from '../scripts/report-nightly.mjs';

type Issue = { number: number; title: string; body: string; pull_request?: object };

const run = async (results: Record<string, string>, open: Issue[] = []) => {
  const request = vi.fn<(method: string, path: string, body?: { body?: string; title?: string; state?: string }) => Promise<unknown>>(
    async (method) => (method === 'GET' ? open : {}),
  );
  const outcome = await reportNightly({ results, runUrl: 'https://example.test/run', sha: 'abc', request });
  return { outcome, writes: request.mock.calls.filter(([method]) => method !== 'GET') };
};
const failing = { engine: 'failure', 'native-comparison': 'success' };
const passing = { engine: 'success', 'native-comparison': 'success' };

describe('the nightly report', () => {
  it('opens one issue, then keeps updating it', async () => {
    const first = await run(failing, [{ number: 3, title: NIGHTLY_ISSUE_TITLE, body: 'written by a person' }]);
    expect(first.outcome).toBe('opened');
    const [method, path, issue] = first.writes[0]!;
    expect([method, path, issue!.title]).toEqual(['POST', '/issues', NIGHTLY_ISSUE_TITLE]);
    expect(issue!.body).toContain('`engine`');
    expect(issue!.body).not.toContain('`native-comparison`');

    const second = await run(failing, [{ number: 7, title: NIGHTLY_ISSUE_TITLE, body: issue!.body! }]);
    expect(second.outcome).toBe('updated');
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]!.slice(0, 2)).toEqual(['PATCH', '/issues/7']);
    expect(second.writes[0]![2]!.body).toContain('Failed nights in a row: 2');
  });

  it('closes the issue after a good night, and only its own', async () => {
    const { writes } = await run(failing);
    const own = { number: 7, title: NIGHTLY_ISSUE_TITLE, body: writes[0]![2]!.body! };
    const good = await run(passing, [own]);
    expect(good.outcome).toBe('closed');
    expect(good.writes.at(-1)).toEqual(['PATCH', '/issues/7', { state: 'closed', state_reason: 'completed' }]);
    expect((await run(passing, [{ ...own, body: 'x' }])).writes).toEqual([]);
  });

  it('says nothing about a night that was canceled', async () => {
    expect(await run({ engine: 'cancelled', 'native-comparison': 'success' })).toEqual({ outcome: 'unchanged', writes: [] });
  });
});
