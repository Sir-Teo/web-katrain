import { describe, expect, it } from 'vitest';
import { formatResults, resultsIssueUrl } from '../src/benchmark/results';

const device = { userAgent: 'Test/1', cores: 8, isolated: true, gpu: 'acme gen-1' };

describe('benchmark results as text', () => {
  it('writes a table GitHub renders, failures included', () => {
    const text = formatResults(device, [
      { runtime: 'builtin-cpu', network: 'Quick', batch: 4, perSecond: 133.4, startupMs: 310, outputs: 'reference' },
      { runtime: 'ort-webgpu', network: 'Strong', batch: 0, error: 'device lost |\nagain' },
    ], 'abc1234');
    expect(text).toContain('| Built-in KataGo, CPU | Quick | 4 | 133 | 0.3 s | reference |');
    expect(text).toContain('| ONNX Runtime, WebGPU | Strong | 0 | failed: device lost again |  |  |');
    expect(text).toContain('- GPU: acme gen-1');
  });

  it('puts them in a new issue for the person to submit', () => {
    const url = new URL(resultsIssueUrl('| a & b |'));
    expect(url.pathname).toBe('/Sir-Teo/web-katrain/issues/new');
    expect(url.searchParams.get('body')).toContain('| a & b |');
  });
});
