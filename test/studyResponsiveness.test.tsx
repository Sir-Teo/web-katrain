// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NativeRecordReader } from '../src/components/NativeRecordReader';
import { NativeConsole } from '../src/components/NativeConsole';
import { useGameStore } from '../src/store/gameStore';
import { createEmbeddedClient, startNativeWorker } from '../src/engine/katago/embeddedEngine';
import type { KataGoAnalysisPayload } from '../src/engine/katago/types';

vi.mock('../src/engine/katago/embeddedEngine', () => ({
  createEmbeddedClient: vi.fn(), startNativeWorker: vi.fn(),
}));

const initial = useGameStore.getState().settings;
afterEach(() => {
  cleanup();
  useGameStore.setState({ settings: initial });
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('reuses only idle study clients and ignores a canceled response', async () => {
  vi.useFakeTimers();
  useGameStore.setState({ settings: { ...initial, engineSource: 'embedded' } });
  const result = { rootVisits: 512, rootWinRate: .5, rootScoreLead: 0, moves: [] } as unknown as KataGoAnalysisPayload;
  const dispose = vi.fn();
  let finish!: (value: KataGoAnalysisPayload) => void;
  const analyze = vi.fn().mockResolvedValueOnce(result).mockImplementationOnce(({ onProgress }) => {
    onProgress({ rootVisits: 17 });
    return new Promise(resolve => { finish = resolve; });
  }).mockResolvedValue(result);
  vi.mocked(createEmbeddedClient).mockReturnValue({ analyze, dispose } as unknown as ReturnType<typeof createEmbeddedClient>);
  const { container } = render(<NativeRecordReader />);
  const click = (selector: string) => fireEvent.click(container.querySelector(selector)!);
  const run = () => click('[data-native-analyze]');
  await act(async () => { run(); });
  expect(container.querySelector('.study-results')).toBeTruthy();
  click('[data-native-pass]');
  run();
  expect(container.querySelector('[role=status]')?.textContent).toContain('17');
  expect(createEmbeddedClient).toHaveBeenCalledTimes(1);
  click('[data-native-pass]');
  expect(dispose).toHaveBeenCalledTimes(1);
  await act(async () => { finish(result); });
  expect(container.querySelector('.study-results')).toBeNull();
  await act(async () => { run(); });
  expect(createEmbeddedClient).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(30_000));
  expect(dispose).toHaveBeenCalledTimes(2);
  await act(async () => { run(); });
  const details = container.querySelector('details')!;
  fireEvent(details, new Event('toggle'));
  expect(dispose).toHaveBeenCalledTimes(3);
});

it('batches console output, keeps its order and discards late replies after reset', () => {
  vi.useFakeTimers();
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  vi.mocked(startNativeWorker).mockReturnValue(worker);
  const { container } = render(<NativeConsole />);
  fireEvent.click(container.querySelector('[data-console-run]')!);
  const receive = vi.mocked(startNativeWorker).mock.calls[0]![2];
  const output = () => container.querySelector<HTMLTextAreaElement>('textarea[readonly]')?.value;
  for (let i = 0; i < 100; i++) receive('line ' + i);
  expect(output()).toBeUndefined();
  act(() => vi.advanceTimersByTime(40));
  expect(output()).toEqual(Array.from({length:100}, (_,i) => 'line ' + i + '\n').join(''));
  receive('pending');
  fireEvent.click(container.querySelector('[data-console-run] + button')!);
  receive('late');
  act(() => vi.advanceTimersByTime(40));
  expect(output()).toBeUndefined();
  expect(worker.terminate).toHaveBeenCalledOnce();
});
