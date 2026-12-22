import { APP_REPOSITORY_URL } from '../utils/versionMetadata';

/** What the benchmark page measures, and how it is written down for sharing. */

export type BenchmarkRuntime = 'builtin-cpu' | 'builtin-gpu' | 'tfjs-webgpu' | 'ort-webgpu';

export interface BenchmarkRow {
  runtime: BenchmarkRuntime;
  network: string;
  /** Positions evaluated together; for the built-in engine, positions searched side by side. */
  batch: number;
  /** Network evaluations a second on 19x19. For the built-in engine these are visits of a real search. */
  perSecond?: number;
  /** Milliseconds from loading the network to its first answer, shader compilation included. */
  startupMs?: number;
  /** Whether the outputs match the CPU's (backendSelfCheck.ts). */
  outputs?: 'match' | string;
  error?: string;
}

export interface BenchmarkDevice {
  userAgent: string;
  cores: number;
  memoryGB?: number;
  isolated: boolean;
  gpu: string;
}

export const RUNTIME_LABEL: Record<BenchmarkRuntime, string> = {
  'builtin-cpu': 'Built-in KataGo, CPU',
  'builtin-gpu': 'Built-in KataGo, WebGPU',
  'tfjs-webgpu': 'TensorFlow.js, WebGPU',
  'ort-webgpu': 'ONNX Runtime, WebGPU',
};

const speed = (row: BenchmarkRow) => {
  if (row.error) return `failed: ${row.error.replace(/[|\s]+/g, ' ').slice(0, 160)}`;
  return row.perSecond === undefined ? '' : row.perSecond.toFixed(row.perSecond < 10 ? 1 : 0);
};

export const rowCells = (row: BenchmarkRow): string[] => [
  RUNTIME_LABEL[row.runtime],
  row.network,
  String(row.batch),
  speed(row),
  row.startupMs === undefined ? '' : `${(row.startupMs / 1000).toFixed(1)} s`,
  row.outputs ?? '',
];

export const RESULT_COLUMNS = ['Runtime', 'Network', 'Batch', 'Positions/s', 'Start', 'Outputs'];

export function formatResults(device: BenchmarkDevice, rows: readonly BenchmarkRow[], commit: string): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [
    `- Browser: ${device.userAgent}`,
    `- GPU: ${device.gpu}`,
    `- CPU threads: ${device.cores}${device.memoryGB ? `, memory: ${device.memoryGB} GB or more` : ''}${device.isolated ? '' : ', not cross-origin isolated'}`,
    `- App: ${commit}`,
    '',
    line(RESULT_COLUMNS),
    line(RESULT_COLUMNS.map(() => '---')),
    ...rows.map((row) => line(rowCells(row))),
  ].join('\n');
}

/** A new issue with the results filled in. Nothing is sent until the person submits it on GitHub. */
export const resultsIssueUrl = (text: string): string =>
  `${APP_REPOSITORY_URL}/issues/new?${new URLSearchParams({
    title: 'Benchmark results',
    body: `Device (model, year):\n\n${text}\n\nFor #66.`,
  })}`;
