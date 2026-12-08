// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSgf } from '../src/utils/sgf';
import { useGameStore } from '../src/store/gameStore';
import { getProblemStarts, problemSideToMove, classifyProblemNode, findChildForMove } from '../src/utils/problemMode';
import { ShortcutSettingsPanel } from '../src/components/ShortcutSettingsPanel';
import { CameraCaptureModal } from '../src/components/CameraCaptureModal';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('side to move in a problem collection', () => {
  it('takes an unmarked problem\'s side from its first move', () => {
    const sgf = '(;GM[1]SZ[9]' +
      '(;AB[cc][dc]AW[cd][dd]C[Black to play];B[ec]GB[1])' +
      '(;AB[ee][fe]AW[ef][ff]C[White to play];W[ge]GW[1]))';
    useGameStore.getState().loadGame(parseSgf(sgf));
    const root = useGameStore.getState().rootNode;
    const starts = getProblemStarts(root);
    expect(starts.length).toBe(2);
    const p2 = starts[1]!;
    const side = problemSideToMove(p2);
    const child = findChildForMove(p2, 6, 4)!;
    expect(side).toBe('white');
    expect(classifyProblemNode(child, side)).toBe('correct');
  });
});

describe('shortcut recording', () => {
  // Left armed, a click into the search box and "undo" rebound a command to U.
  const startRecording = () => {
    const view = render(<ShortcutSettingsPanel />);
    const record = view.getByLabelText('Record shortcut for Previous move');
    fireEvent.click(record);
    const recording = view.getByLabelText('Press keys for Previous move');
    expect(recording.dataset.shortcutRecording).toBe('true');
    return view;
  };

  it('stops recording when the player clicks elsewhere', () => {
    const view = startRecording();
    fireEvent.pointerDown(view.getByLabelText('Search shortcuts'));
    expect(view.queryByLabelText('Press keys for Previous move')).toBeNull();
    expect(view.container.querySelector('[data-shortcut-recording="true"]')).toBeNull();
  });

  it('stops recording when focus moves elsewhere, so typing goes where it lands', () => {
    const view = startRecording();
    const search = view.getByLabelText('Search shortcuts') as HTMLInputElement;
    act(() => search.focus());
    expect(view.queryByLabelText('Press keys for Previous move')).toBeNull();

    fireEvent.keyDown(search, { key: 'u' });
    expect(localStorage.length).toBe(0);
  });

  it('keeps recording while the pointer is on the record button itself', () => {
    const view = startRecording();
    fireEvent.pointerDown(view.getByLabelText('Press keys for Previous move'));
    expect(view.getByLabelText('Press keys for Previous move').dataset.shortcutRecording).toBe('true');
  });
});

describe('camera capture', () => {
  it('still hands over a capture after StrictMode runs its effect twice', async () => {
    // StrictMode's second run left the closed flag set, so captures were dropped.
    // A real MediaStream for the video element, with tracks the modal can stop.
    const stream = Object.assign(new MediaStream(), { getTracks: () => [] });
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      mediaDevices: { getUserMedia: vi.fn(async () => stream) },
    }));
    // Only drawImage is used; the overloads of getContext make the cast loose.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as unknown as ReturnType<HTMLCanvasElement['getContext']> as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['jpeg'], { type: 'image/jpeg' })));
    const onCapture = vi.fn();

    const { container, getByLabelText } = render(
      <StrictMode>
        <CameraCaptureModal onCapture={onCapture} onClose={() => undefined} />
      </StrictMode>,
    );
    await act(async () => undefined);
    const video = container.ownerDocument.querySelector<HTMLVideoElement>('[data-camera-capture-video="true"]')!;
    Object.defineProperty(video, 'videoWidth', { value: 640 });
    Object.defineProperty(video, 'videoHeight', { value: 480 });
    fireEvent.loadedMetadata(video);
    fireEvent.click(getByLabelText('Capture board photo'));

    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture.mock.calls[0]![0]).toBeInstanceOf(File);
  });
});
