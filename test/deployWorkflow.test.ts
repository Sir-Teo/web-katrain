import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = (name: string) => fs.readFileSync(path.resolve(__dirname, '../.github/workflows', name), 'utf8');
const job = (source: string, name: string) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`).exec(source)?.[1] ?? '';

/** Five commits once went live while their browser checks failed: the deploy did not wait for them. */
describe('the deploy', () => {
  const deploy = workflow('deploy-pages.yml');
  const ci = workflow('ci.yml');

  it('publishes only after every check a pull request passes', () => {
    expect(job(deploy, 'checks')).toContain('uses: ./.github/workflows/ci.yml');
    expect(ci).toMatch(/\n {2}workflow_call:/);
    expect(job(deploy, 'deploy')).toMatch(/needs: \[checks, build\]/);
    // `if: always()` or a tolerated failure would publish regardless.
    expect(deploy).not.toMatch(/continue-on-error|always\(\)|!cancelled\(\)/);
  });

  it('has the browser checks among them', () => {
    for (const command of ['npm run audit', 'npm run verify', 'npm run test:embedded', 'npm run test:benchmark', 'npm run test:viewport']) {
      expect(ci).toContain(`run: ${command}\n`);
    }
    expect(ci).not.toContain('continue-on-error');
  });
});
