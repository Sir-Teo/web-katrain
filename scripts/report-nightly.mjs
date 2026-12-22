/**
 * Keeps one open issue for a failing nightly run.
 *
 *   node scripts/report-nightly.mjs engine=failure native-comparison=success
 *
 * The nightly suites failed nine nights in a row without anyone hearing of it:
 * a scheduled run belongs to no pull request, so nothing turns red where people
 * look. A failure now opens an issue, further failures update that issue
 * instead of adding to it, and the next good night closes it. A canceled night
 * says nothing about the engine and changes nothing.
 */
import { pathToFileURL } from 'node:url';

export const NIGHTLY_ISSUE_TITLE = 'Nightly engine tests are failing';
/** Marks the issue as this script's own; a person's issue of the same title is left alone. */
const MARKER = '<!-- nightly-engine-report -->';

const failuresSoFar = (body) => Number(/Failed nights in a row: (\d+)/.exec(body ?? '')?.[1] ?? 0);

const issueBody = ({ failed, nights, runUrl, sha }) => [
  MARKER,
  `The nightly engine workflow failed in: ${failed.map((job) => `\`${job}\``).join(', ')}.`,
  '',
  `- Failed nights in a row: ${nights}`,
  `- Latest run: ${runUrl}`,
  `- Commit: ${sha}`,
  '',
  'These suites do not run on pull requests. This issue is updated every failing night and closes itself after the next good one.',
].join('\n');

/** `request(method, path, body)` calls the repository's REST API and returns parsed JSON. */
export async function reportNightly({ results, runUrl, sha, request }) {
  const jobs = Object.entries(results);
  if (jobs.length === 0) throw new Error('No job results given.');
  const failed = jobs.filter(([, result]) => result === 'failure').map(([job]) => job);
  const passed = jobs.every(([, result]) => result === 'success');
  if (failed.length === 0 && !passed) return 'unchanged';

  const open = await request('GET', '/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100');
  const existing = open.find((issue) => !issue.pull_request && issue.body?.includes(MARKER));
  if (passed) {
    if (!existing) return 'unchanged';
    await request('POST', `/issues/${existing.number}/comments`, { body: `The nightly run passed: ${runUrl}` });
    await request('PATCH', `/issues/${existing.number}`, { state: 'closed', state_reason: 'completed' });
    return 'closed';
  }
  const body = issueBody({ failed, nights: failuresSoFar(existing?.body) + 1, runUrl, sha });
  if (existing) {
    await request('PATCH', `/issues/${existing.number}`, { body });
    return 'updated';
  }
  await request('POST', '/issues', { title: NIGHTLY_ISSUE_TITLE, body });
  return 'opened';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL, GITHUB_SHA, GITHUB_TOKEN } = process.env;
  const request = async (method, path, body) => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
      method,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${GITHUB_TOKEN}` },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${await response.text()}`);
    return response.json();
  };
  const outcome = await reportNightly({
    results: Object.fromEntries(process.argv.slice(2).map((pair) => pair.split('='))),
    runUrl: `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
    sha: GITHUB_SHA,
    request,
  });
  console.log(`Nightly issue: ${outcome}`);
}
