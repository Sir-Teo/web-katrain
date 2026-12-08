import type { ComponentProps } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import { GoBoard } from '../../src/components/GoBoard';

/*
 * The board, rendered into happy-dom with the two things happy-dom lacks:
 * a size (it does no layout, and the board sizes itself to its container)
 * and a 2D canvas (it has none, and the board draws its overlays on one).
 * The canvas records what was drawn on it, so a test can ask whether a ring
 * went round a point without comparing pixels.
 */

export type BoardProps = ComponentProps<typeof GoBoard>;

export interface CanvasCall {
  canvas: HTMLCanvasElement;
  method: string;
  args: unknown[];
}

/** Every element is laid out as a `size` px square at the page origin. */
export function stubLayout(size = 600): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, size, size));
}

/** A 2D context that accepts any call and remembers it. */
export function recordCanvas(): { calls: CanvasCall[] } {
  const calls: CanvasCall[] = [];
  const contexts = new WeakMap<HTMLCanvasElement, object>();
  const contextFor = (canvas: HTMLCanvasElement) => {
    const state: Record<string | symbol, unknown> = { canvas, font: '10px sans-serif' };
    const proxy: object = new Proxy(state, {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'measureText') return (text: string) => ({ width: String(text).length * 6, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2 });
        if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createConicGradient' || key === 'createPattern') {
          return () => ({ addColorStop: () => undefined, setTransform: () => undefined });
        }
        if (key === 'getImageData' || key === 'createImageData') {
          return (...args: number[]) => new ImageData(Math.max(1, args.at(-2) ?? 1), Math.max(1, args.at(-1) ?? 1));
        }
        if (key === 'getLineDash') return () => [];
        if (key === 'getTransform') return () => new DOMMatrix();
        if (key === 'isPointInPath' || key === 'isPointInStroke') return () => false;
        return (...args: unknown[]) => {
          calls.push({ canvas, method: String(key), args });
        };
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      },
    });
    return proxy;
  };
  (vi.spyOn(HTMLCanvasElement.prototype, 'getContext') as unknown as {
    mockImplementation: (impl: (this: HTMLCanvasElement, kind: string) => unknown) => void;
  }).mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null;
    let context = contexts.get(this);
    if (!context) {
      context = contextFor(this);
      contexts.set(this, context);
    }
    return context;
  });
  return { calls };
}

export interface RenderedBoard extends RenderResult {
  /** The element that takes the board's pointer, keyboard and wheel input. */
  surface: HTMLElement;
  /** Where on the page the intersection at column x, row y is. */
  at(x: number, y: number): { clientX: number; clientY: number };
  cellSize(): number;
}

/** Render the board for the store's current game. Call stubLayout first. */
export function renderBoard(props: Partial<BoardProps> = {}): RenderedBoard {
  const result = render(
    <GoBoard hoveredMove={null} onHoverMove={() => undefined} pvUpToMove={null} uiMode="play" {...props} />,
  );
  const surface = result.container.querySelector<HTMLElement>('[data-board-snapshot]')!;
  const read = (name: string) => Number(surface.getAttribute(name));
  return {
    ...result,
    surface,
    at: (x, y) => ({
      clientX: read('data-board-origin-x') + x * read('data-board-cell-size'),
      clientY: read('data-board-origin-y') + y * read('data-board-cell-size'),
    }),
    cellSize: () => read('data-board-cell-size'),
  };
}
