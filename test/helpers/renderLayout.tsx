import { act, render, waitFor, type RenderResult } from '@testing-library/react';

/*
 * The whole app shell, rendered in happy-dom with the real store, so a test can
 * drive what a person does (open a dialog, paste, press a key) and read what
 * the app shows. Start the test file with `// @vitest-environment happy-dom`
 * and call `cleanup` from @testing-library/react after each test.
 *
 * Nothing is laid out and no engine runs: this is for wiring -- which handler a
 * control reaches and what the app says back -- not for sizes or analysis.
 */

export type LayoutHarness = RenderResult & {
  /** The toasts on screen, by type, in document order. */
  toasts: () => { type: string; message: string }[];
};

let layoutModule: Promise<typeof import('../../src/components/Layout')> | null = null;

/**
 * Import Layout ahead of the tests, with the desktop dashboard and library it
 * loads lazily. The first import transforms most of the app, which takes
 * seconds; call it from `beforeAll(preloadLayout, 60_000)` so that time is not
 * charged to the first test.
 */
export const preloadLayout = async (): Promise<void> => {
  layoutModule ??= import('../../src/components/Layout');
  await Promise.all([
    layoutModule,
    import('../../src/components/dashboard/DesktopDashboard'),
    import('../../src/components/LibraryPanel'),
  ]);
};

export async function renderLayout(): Promise<LayoutHarness> {
  layoutModule ??= import('../../src/components/Layout');
  const { Layout } = await layoutModule;
  let result!: RenderResult;
  await act(async () => {
    result = render(<Layout />);
  });
  const toasts = () =>
    [...result.container.ownerDocument.querySelectorAll<HTMLElement>('[data-notification="true"]')].map((toast) => ({
      type: toast.dataset.notificationType ?? '',
      message: toast.querySelector('.notification-toast-message')?.getAttribute('title') ?? '',
    }));
  return Object.assign(result, { toasts });
}

/** Let pending promises, timers at 0 ms and React updates run. */
export async function settle(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/**
 * The board's pointer surface, and where a point on it is in client
 * coordinates. Nothing is laid out, so the surface sits at 0,0 and the board
 * sizes itself from the window; the grid starts a margin in from its edge
 * (wider on the coordinate side when coordinates are shown).
 */
export function boardSurface(container: HTMLElement) {
  const surface = container.querySelector<HTMLDivElement>('[data-board-stones]');
  if (!surface) throw new Error('no board on screen');
  const at = (x: number, y: number, showCoordinates = true) => {
    const size = Number(surface.dataset.boardSize) || 19;
    const margins = showCoordinates ? { left: 1.5, right: 0.75, top: 0.75 } : { left: 0.75, right: 0.75, top: 0.75 };
    const cell = Number.parseFloat(surface.style.width) / (size - 1 + margins.left + margins.right);
    return {
      clientX: Math.floor(cell * margins.left + 0.5) + x * cell,
      clientY: Math.floor(cell * margins.top + 0.5) + y * cell,
    };
  };
  return { surface, at };
}

/** The board, once the lazily loaded workspace around it is on screen. */
export const findBoardSurface = (container: HTMLElement) =>
  waitFor(() => boardSurface(container), { timeout: 15_000 });

/** Dispatch a paste of plain text on the document, as a person pressing Ctrl+V. */
export function pasteText(text: string, target: EventTarget = document.body): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' || type === 'text' ? text : ''),
      items: [],
      files: [],
      types: ['text/plain'],
    },
  });
  target.dispatchEvent(event);
}
