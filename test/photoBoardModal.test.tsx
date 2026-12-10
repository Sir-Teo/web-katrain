// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardState } from '../src/types';
import { PHOTO_BOARD_IMAGE_ACCEPT, PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE } from '../src/utils/photoBoard';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';

const recognition = vi.hoisted(() => ({ recognize: vi.fn() }));
vi.mock('../src/utils/photoBoardRecognition', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/photoBoardRecognition')>();
  return { ...actual, recognizePhotoBoardFromImageUrl: recognition.recognize };
});

const { PhotoBoardModal } = await import('../src/components/PhotoBoardModal');
const { getPhotoBoardRecognitionOptionsForSensitivity } = await import('../src/utils/photoBoardRecognition');

function boardWithStone(size: number, x: number, y: number, stone: 'black' | 'white'): BoardState {
  const board: BoardState = Array.from({ length: size }, () => Array.from({ length: size }, () => null));
  board[y]![x] = stone;
  return board;
}

/** The browser's camera, as the dialog sees it: devices it can list, and whether it can stream. */
const setCamera = ({ devices, liveStream }: { devices: MediaDeviceKind[] | null; liveStream: boolean }) => {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
    mediaDevices: {
      ...(devices ? { enumerateDevices: async () => devices.map((kind) => ({ kind })) } : {}),
      ...(liveStream ? { getUserMedia: () => new Promise(() => undefined) } : {}),
    },
  }));
};

let objectUrls = 0;
beforeEach(() => {
  objectUrls = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:photo-${(objectUrls += 1)}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  setCamera({ devices: ['videoinput'], liveStream: false });
  recognition.recognize.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const renderModal = (props: Partial<React.ComponentProps<typeof PhotoBoardModal>> = {}) =>
  render(
    <PhotoBoardModal onClose={() => undefined} onImportSgf={() => undefined} defaultBoardSize={9} defaultKomi={6.5} {...props} />,
  );

const png = (name = 'board.png') => new File(['png'], name, { type: 'image/png' });
const heic = () => new File(['heic'], 'board.heic', { type: 'image/heic' });

/** The hidden file input behind the "Photo" button (the gallery, not the camera capture). */
const galleryInput = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>(`input[type="file"][accept="${PHOTO_BOARD_IMAGE_ACCEPT}"]`)!;

const choose = async (input: HTMLInputElement, file: File) => {
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
};

/** The photo drawn under the trace grid. */
const underlay = (container: HTMLElement) =>
  container.querySelector<HTMLImageElement>('[data-photo-board-trace-grid="true"]')!.parentElement!.querySelector('img');

const point = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('[data-photo-board-point="true"]')].find((button) =>
    button.getAttribute('aria-label')!.startsWith(`${label} `),
  )!;

describe('PhotoBoardModal', () => {
  it('renders current-board diff markers on the trace grid', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
        currentBoard={boardWithStone(9, 0, 0, 'black')}
        currentPlayer="white"
      />,
    );

    expect(html).toContain('data-photo-board-delta-summary="true"');
    expect(html).toContain('data-photo-board-delta-legend="true"');
    expect(html).toContain('Photo board diff legend');
    expect(html).toContain('Added in trace');
    expect(html).toContain('Missing from trace');
    expect(html).toContain('data-photo-board-delta-toggle="true"');
    expect(html).toContain('Overlay on');
    expect(html).toContain('data-photo-board-delta-overlay="removed"');
    expect(html).toContain('data-photo-board-delta-marker="removed"');
    expect(html).toContain('data-photo-board-delta-player="black"');
    expect(html).toContain('data-photo-board-delta-list="true"');
    expect(html).toContain('data-photo-board-delta-list-item="removed"');
    expect(html).toContain('-B: 1');
    expect(html).toContain('-B A9');
  });

  it('names source controls and surfaces the selected photo source', async () => {
    const { container, getByRole } = renderModal();
    expect(getByRole('button', { name: 'Take board photo with camera' })).toBeTruthy();
    getByRole('button', { name: 'Choose board photo file' });
    expect(container.querySelector('[data-photo-board-source-name="true"]')).toBeNull();

    await choose(galleryInput(container), png('kitchen-table.png'));
    expect(container.querySelector('[data-photo-board-source-name="true"]')!.textContent).toContain('kitchen-table.png');
  });

  it('opens a live camera capture when the browser can stream one', async () => {
    setCamera({ devices: ['videoinput'], liveStream: true });
    const inputClicks = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const { baseElement, getByRole } = renderModal();
    expect(baseElement.querySelector('[data-camera-capture-modal="true"]')).toBeNull();

    await waitFor(() => expect(getByRole('button', { name: 'Take board photo with camera' }).dataset.photoBoardLiveCamera).toBe('true'));
    fireEvent.click(getByRole('button', { name: 'Take board photo with camera' }));
    expect(baseElement.querySelector('[data-camera-capture-modal="true"]')).not.toBeNull();
    expect(inputClicks).not.toHaveBeenCalled();
  });

  it('falls back to the camera capture input when the browser cannot stream', async () => {
    const inputClicks = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const { baseElement, getByRole } = renderModal();
    await waitFor(() => expect(getByRole('button', { name: 'Take board photo with camera' }).dataset.photoBoardCameraState).toBe('available'));
    fireEvent.click(getByRole('button', { name: 'Take board photo with camera' }));

    expect(baseElement.querySelector('[data-camera-capture-modal="true"]')).toBeNull();
    expect(inputClicks).toHaveBeenCalledTimes(1);
    const clicked = inputClicks.mock.contexts[0] as HTMLInputElement;
    expect(clicked.getAttribute('capture')).toBe('environment');
  });

  it('marks the camera source unavailable when no camera is detected', async () => {
    setCamera({ devices: ['audioinput'], liveStream: false });
    const { container, findByRole } = renderModal();

    const camera = await findByRole('button', { name: 'No camera detected for board photo' });
    expect(camera.dataset.photoBoardCameraState).toBe('unavailable');
    expect((camera as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('[data-photo-board-camera-unavailable="true"]')!.textContent).toBe('No camera detected.');
  });

  it('keeps the camera usable when it can stream even though none was listed', async () => {
    setCamera({ devices: ['audioinput'], liveStream: true });
    const { getByRole } = renderModal();
    await waitFor(() => expect(getByRole('button', { name: 'Take board photo with camera' }).dataset.photoBoardCameraState).toBe('unavailable'));
    expect((getByRole('button', { name: 'Take board photo with camera' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('resets hidden photo inputs so the same image can be selected again', async () => {
    const { container } = renderModal();
    const input = galleryInput(container);
    // A browser fires no change for the file the input already holds; the
    // dialog has to empty it after each pick.
    let held = '';
    Object.defineProperty(input, 'value', { configurable: true, get: () => held, set: (next: string) => { held = next; } });
    held = 'C:\\fakepath\\board.png';
    await choose(input, png());
    expect(input.value).toBe('');
    expect(objectUrls).toBe(1);
  });

  it('rejects unsupported photo formats before creating a preview', async () => {
    const { container, getByRole } = renderModal();
    const input = galleryInput(container);
    expect(input.accept).toBe(PHOTO_BOARD_IMAGE_ACCEPT);

    await choose(input, png());
    expect(underlay(container)?.getAttribute('src')).toBe('blob:photo-1');

    await choose(input, heic());
    const alert = getByRole('alert');
    expect(alert.id).toBe('photo-board-photo-error');
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    expect(alert.dataset.photoBoardPhotoError).toBe('true');
    expect(alert.textContent).toContain(PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE);
    expect(objectUrls).toBe(1);
    expect(underlay(container)).toBeNull();
    expect(container.querySelector('[data-photo-board-empty-source="true"]')).not.toBeNull();
  });

  it('renders a clear empty state before a photo source is selected', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
      />,
    );

    expect(html).toContain('data-photo-board-empty-source="true"');
    expect(html).toContain('data-photo-board-empty="true"');
    expect(html).toContain('No board photo selected');
  });

  it('keeps the empty photo area short and hides unavailable footer actions on a narrow phone', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    try {
      const { container } = renderModal();
      expect(computed(container.querySelector('[data-photo-board-empty-source="true"]')!, 'min-height')).toBe('112px'); // 7rem
      const footer = container.querySelector('[data-photo-board-footer="true"]')!;
      const buttons = [...footer.querySelectorAll('button')];
      expect(buttons.filter((button) => button.disabled).length).toBeGreaterThan(0);
      for (const button of buttons) {
        if (button.disabled) expect(computed(button, 'display')).toBe('none');
        else expect(computed(button, 'display')).not.toBe('none');
      }
    } finally {
      removeStyles();
    }
  });

  it('shortens the empty photo area further in phone landscape', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 844, height: 390 }, touch: true });
    try {
      const { container } = renderModal();
      expect(computed(container.querySelector('[data-photo-board-empty-source="true"]')!, 'min-height')).toBe('72px'); // 4.5rem
    } finally {
      removeStyles();
    }
  });

  it('exposes the selected next player as pressed', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
      />,
    );

    expect(html).toContain('aria-label="Next player"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Black next/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>White next/);
  });

  it('explains unavailable footer actions before stones are traced', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
      />,
    );

    expect(html).toContain('data-photo-board-clear="true"');
    expect(html).toContain('title="No traced stones to clear"');
    expect(html).toContain('data-photo-board-import="true"');
    expect(html).toContain('title="Trace at least one stone to import a board position"');
  });

  it('advertises keyboard shortcuts for trace tools', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
      />,
    );

    expect(html).toContain('title="Trace black stones (1, B)"');
    expect(html).toContain('aria-keyshortcuts="1 B"');
    expect(html).toContain('title="Trace white stones (2, W)"');
    expect(html).toContain('aria-keyshortcuts="2 W"');
    expect(html).toContain('title="Erase traced stones (3, E)"');
    expect(html).toContain('aria-keyshortcuts="3 E"');
    expect(html).toMatch(/aria-pressed="true"[^>]*title="Trace black stones \(1, B\)"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*title="Trace white stones \(2, W\)"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*title="Erase traced stones \(3, E\)"/);
  });

  it('renders trace board transform controls for orientation correction', () => {
    const html = renderToStaticMarkup(
      <PhotoBoardModal
        onClose={() => undefined}
        onImportSgf={() => undefined}
        defaultBoardSize={9}
        defaultKomi={6.5}
      />,
    );

    expect(html).toContain('aria-label="Trace board transforms"');
    expect(html).toContain('data-photo-board-transform="rotate-left"');
    expect(html).toContain('aria-label="Rotate traced board left"');
    expect(html).toContain('data-photo-board-transform="rotate-right"');
    expect(html).toContain('aria-label="Rotate traced board right"');
    expect(html).toContain('data-photo-board-transform="flip-horizontal"');
    expect(html).toContain('aria-label="Flip traced board horizontally"');
    expect(html).toContain('data-photo-board-transform="flip-vertical"');
    expect(html).toContain('aria-label="Flip traced board vertically"');
    expect(html).toContain('data-photo-board-transform="swap-colors"');
    expect(html).toContain('aria-label="Swap traced stone colors"');
    expect(html).toContain('title="Trace stones before transforming the board"');
    expect(html).toContain('title="Trace stones before swapping colors"');
  });

  it('offers auto tracing only after a photo source is available', async () => {
    const { container, getByLabelText } = renderModal();
    const autoTrace = container.querySelector<HTMLButtonElement>('[data-photo-board-auto-trace="true"]')!;
    expect(autoTrace.disabled).toBe(true);
    expect(autoTrace.title).toBe('Choose a board photo before auto tracing');
    expect(getByLabelText('Auto trace sensitivity')).toBeTruthy();
    expect(container.querySelector('[data-photo-board-auto-trace-sensitivity-value="true"]')!.textContent).toBe('50%');

    await choose(galleryInput(container), png());
    expect(autoTrace.disabled).toBe(false);

    fireEvent.change(getByLabelText('Auto trace sensitivity'), { target: { value: '80' } });
    const stones = Array.from({ length: 81 }, (_, index) => (index === 0 ? 'black' : null));
    recognition.recognize.mockResolvedValue({ stones, total: 1 });
    await act(async () => {
      fireEvent.click(autoTrace);
    });

    expect(recognition.recognize).toHaveBeenCalledWith('blob:photo-1', 9, getPhotoBoardRecognitionOptionsForSensitivity(80));
    expect(container.querySelector('[data-photo-board-auto-trace-status="true"]')!.textContent).toBe(
      'Auto traced 1 stone. Review before importing.',
    );
    expect(point(container, 'A9').getAttribute('aria-label')).toBe('A9 black');
  });

  it('renders photo underlay alignment controls for tracing angled photos', async () => {
    const { container, getByLabelText } = renderModal();
    const rotateLeft = container.querySelector<HTMLButtonElement>('[data-photo-board-photo-rotate="left"]')!;
    const reset = container.querySelector<HTMLButtonElement>('[data-photo-board-photo-reset="true"]')!;
    expect(rotateLeft.disabled).toBe(true);
    expect(container.querySelector('[data-photo-board-photo-align="true"]')).not.toBeNull();

    const input = galleryInput(container);
    await choose(input, png());
    expect(reset.disabled).toBe(true);
    fireEvent.change(getByLabelText('Photo underlay zoom'), { target: { value: '1.5' } });
    fireEvent.change(getByLabelText('Photo underlay horizontal position'), { target: { value: '10' } });
    fireEvent.change(getByLabelText('Photo underlay vertical position'), { target: { value: '-5' } });
    fireEvent.click(container.querySelector('[data-photo-board-photo-rotate="right"]')!);

    const photo = underlay(container)!;
    expect(photo.style.objectPosition).toBe('60% 45%');
    expect(photo.style.transform).toBe('scale(1.5) rotate(90deg)');
    expect(container.querySelector('[data-photo-board-photo-rotation="true"]')!.textContent).toContain('90deg');

    fireEvent.click(reset);
    expect(underlay(container)!.style.objectPosition).toBe('50% 50%');
    expect(underlay(container)!.style.transform).toBe('scale(1) rotate(0deg)');

    // A new photo starts square too.
    fireEvent.click(rotateLeft);
    await choose(input, png('second.png'));
    expect(underlay(container)!.style.transform).toBe('scale(1) rotate(0deg)');
  });

  it('paints with a trace tool picked from the keyboard on the very next stroke', () => {
    const { container } = renderModal();
    const a9 = point(container, 'A9');
    // One act: the key and the stroke land before React draws the new tool.
    act(() => {
      fireEvent.keyDown(window, { key: 'w' });
      fireEvent.pointerDown(a9, { button: 0, pointerId: 1 });
      fireEvent.pointerUp(window, { pointerId: 1 });
    });
    expect(point(container, 'A9').getAttribute('aria-label')).toBe('A9 white');
  });

  it('takes focus off a text field when tracing starts, so tool keys reach the board again', () => {
    const { container, getByLabelText } = renderModal();
    const komi = getByLabelText(/komi/i) as HTMLInputElement;
    komi.focus();
    expect(document.activeElement).toBe(komi);

    fireEvent.pointerDown(point(container, 'B8'), { button: 0, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(document.activeElement).not.toBe(komi);

    fireEvent.keyDown(document.activeElement!, { key: 'e' });
    expect(container.querySelector('[title="Erase traced stones (3, E)"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves the trace tool alone while the camera capture is open', async () => {
    setCamera({ devices: ['videoinput'], liveStream: true });
    const { container, getByRole } = renderModal();
    await waitFor(() => expect(getByRole('button', { name: 'Take board photo with camera' }).dataset.photoBoardLiveCamera).toBe('true'));
    fireEvent.click(getByRole('button', { name: 'Take board photo with camera' }));

    fireEvent.keyDown(window, { key: 'w' });
    expect(container.querySelector('[title="Trace white stones (2, W)"]')!.getAttribute('aria-pressed')).toBe('false');
  });
});
