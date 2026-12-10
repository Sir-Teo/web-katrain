// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraCaptureModal } from '../src/components/CameraCaptureModal';

/** A camera stream whose one track records being stopped. */
const fakeStream = () => {
  const track = { stop: vi.fn() };
  const stream = new MediaStream();
  stream.getTracks = () => [track as unknown as MediaStreamTrack];
  return { stream, track };
};

let getUserMedia: ReturnType<typeof vi.fn>;
let camera: ReturnType<typeof fakeStream>;

const setMediaDevices = (value: unknown) =>
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true });

/** Gives the preview a frame size and says it can play, as a real camera would. */
const startPreview = () => {
  const video = document.querySelector<HTMLVideoElement>('[data-camera-capture-video]')!;
  Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: 480, configurable: true });
  fireEvent.loadedMetadata(video);
  return video;
};

/** Canvas encoding held until the test releases it, as toBlob is asynchronous. */
const holdEncoding = () => {
  const drawImage = vi.fn();
  // getContext is overloaded per context kind; the stub only answers '2d'.
  (vi.spyOn(HTMLCanvasElement.prototype, 'getContext') as unknown as { mockReturnValue: (value: unknown) => void })
    .mockReturnValue({ drawImage });
  let release: (blob: Blob | null) => void = () => undefined;
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((callback) => { release = callback; });
  return { drawImage, toBlob, finish: (blob: Blob | null) => act(() => release(blob)) };
};

beforeEach(() => {
  camera = fakeStream();
  getUserMedia = vi.fn().mockResolvedValue(camera.stream);
  setMediaDevices({ getUserMedia });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = async (onCapture = vi.fn(), onClose = vi.fn()) => {
  render(<CameraCaptureModal onCapture={onCapture} onClose={onClose} />);
  await act(async () => undefined);
  return { onCapture, onClose };
};

describe('CameraCaptureModal', () => {
  it('renders a live camera capture dialog with accessible controls', async () => {
    await open();

    screen.getByRole('dialog', { name: 'Camera' });
    expect(document.querySelector('[data-camera-capture-video]')).not.toBeNull();
    screen.getByRole('button', { name: 'Close camera' });
    screen.getByRole('button', { name: 'Cancel' });
    const shutter = screen.getByRole('button', { name: 'Capture board photo' });
    expect(shutter.textContent).toBe('Capture');
    // Asks for the camera facing away from the user, and no microphone.
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false });

    // Nothing to capture until the preview is playing.
    expect((shutter as HTMLButtonElement).disabled).toBe(true);
    const video = startPreview();
    expect(video.srcObject).toBe(camera.stream);
    expect((shutter as HTMLButtonElement).disabled).toBe(false);
  });

  it('captures a JPEG frame and stops the camera stream', async () => {
    const { onCapture } = await open();
    const video = startPreview();
    const encoding = holdEncoding();

    fireEvent.click(screen.getByRole('button', { name: 'Capture board photo' }));
    expect(encoding.drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 480);
    expect(encoding.toBlob.mock.calls[0]![1]).toBe('image/jpeg');
    expect(screen.getByRole('button', { name: 'Capture board photo' }).textContent).toBe('Capturing...');
    expect(onCapture).not.toHaveBeenCalled();

    await encoding.finish(new Blob(['jpeg'], { type: 'image/jpeg' }));
    expect(onCapture).toHaveBeenCalledTimes(1);
    const file = onCapture.mock.calls[0]![0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toMatch(/^board-photo-\d+\.jpg$/);
    expect(camera.track.stop).toHaveBeenCalled();
  });

  it('drops a frame that finishes encoding after the dialog was closed', async () => {
    const { onCapture, onClose } = await open();
    startPreview();
    const encoding = holdEncoding();

    fireEvent.click(screen.getByRole('button', { name: 'Capture board photo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(camera.track.stop).toHaveBeenCalled();

    await encoding.finish(new Blob(['jpeg'], { type: 'image/jpeg' }));
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('closes on Escape and lets go of the camera', async () => {
    const { onClose } = await open();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(camera.track.stop).toHaveBeenCalled();
  });

  it('stops a stream that arrives after the dialog has gone', async () => {
    let grant: (stream: MediaStream) => void = () => undefined;
    getUserMedia.mockReturnValue(new Promise((resolve) => { grant = resolve; }));
    const { unmount } = render(<CameraCaptureModal onCapture={vi.fn()} onClose={vi.fn()} />);
    unmount();

    await act(async () => grant(camera.stream));
    expect(camera.track.stop).toHaveBeenCalled();
  });

  it('says so when the browser has no camera API', async () => {
    setMediaDevices(undefined);
    await open();

    expect(screen.getByRole('alert').textContent).toBe('Live camera capture is unavailable in this browser.');
    expect((screen.getByRole('button', { name: 'Capture board photo' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
