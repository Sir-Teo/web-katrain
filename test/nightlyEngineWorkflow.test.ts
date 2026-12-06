import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The nightly workflow is the only place the search-driving suites run (CI
 * skips them; see runsEngineSuites). It names them by path filter, so a new
 * suite outside those filters would be skipped everywhere without anyone
 * noticing -- the state issue #60 started from.
 */
const root = path.resolve(__dirname, '..');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/nightly-engine.yml'), 'utf8');

/** The positional filters of the `npx vitest run` step. */
function vitestFilters(source: string): string[] {
  const run = /npx vitest run([\s\S]*?)(?:\n\s*\n|\n\s*- name:|$)/.exec(source)?.[1] ?? '';
  return run
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !word.startsWith('-'));
}

function testFilesCalling(name: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, 'test'), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.test.ts')) continue;
    const relative = `test/${entry.name}`;
    if (fs.readFileSync(path.join(root, relative), 'utf8').includes(`${name}(`)) files.push(relative);
  }
  return files;
}

describe('the nightly engine workflow', () => {
  it('runs on a schedule and on demand, with the engine suites switched on', () => {
    expect(workflow).toMatch(/schedule:\s*\n(?:\s*#.*\n)*\s*- cron: "[\d*/ ,-]+"/);
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toMatch(/ENGINE_TESTS: "1"/);
  });

  it('covers every suite that runs a real search', () => {
    const filters = vitestFilters(workflow);
    expect(filters.length).toBeGreaterThan(0);
    const suites = testFilesCalling('runsEngineSuites');
    expect(suites.length).toBeGreaterThan(10);
    const missed = suites.filter((file) => !filters.some((filter) => file.includes(filter)));
    expect(missed, `not run by the nightly workflow: ${missed.join(', ')}`).toEqual([]);
  });
});
