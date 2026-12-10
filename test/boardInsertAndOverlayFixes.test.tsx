// @vitest-environment happy-dom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts } from '../src/hooks/useKeyboardShortcuts';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult } from '../src/types';
import { parseSgf } from '../src/utils/sgf';
import { recordCanvas, renderBoard, stubLayout, type CanvasCall } from './helpers/renderBoard';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
let canvas: { calls: CanvasCall[] };

beforeEach(() => {
  stubLayout();
  canvas = recordCanvas();
  s().resetGame();
  s().clearNotification();
  if (s().isEditMode) s().toggleEditMode();
  if (s().isInsertMode) s().toggleInsertMode();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The overlay canvas stacked at this z-index: each board layer has its own. */
const layer = (container: HTMLElement, zIndex: number) =>
  Array.from(container.querySelectorAll('canvas')).find((element) => element.style.zIndex === String(zIndex)) ?? null;
const RINGS_LAYER = 14;
const OWNERSHIP_LAYER = 3;

const analysisWith = (territory: number[][]): AnalysisResult => ({
  rootWinRate: 0.5, rootScoreLead: 0, moves: [], territory,
});
const grid = (size: number, value: (x: number, y: number) => number) =>
  Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => value(x, y)));

describe('board overlays follow in-place tree changes', () => {
  beforeEach(() => {
    if (!s().isAnalysisMode) s().toggleAnalysisMode();
  });

  it('recomputes the swing wash when analysis lands on the same node', () => {
    s().updateSettings({ analysisShowSwing: true, analysisShowOwnership: false });
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])'));
    s().navigateEnd();
    const node = s().currentNode;
    node.parent!.analysis = analysisWith(grid(9, () => 0));
    const board = renderBoard({ uiMode: 'analyze' });
    expect(layer(board.container, OWNERSHIP_LAYER)).toBeNull();

    // A game review writes the analysis onto the node it is showing, in place,
    // and moves the tree's version: the wash has to follow without a move
    // away and back.
    act(() => {
      node.analysis = analysisWith(grid(9, (x, y) => (x >= 5 && y >= 5 ? -0.9 : 0)));
      useGameStore.setState({ treeVersion: s().treeVersion + 1 });
    });

    expect(s().currentNode).toBe(node);
    const wash = layer(board.container, OWNERSHIP_LAYER);
    expect(wash).not.toBeNull();
    expect(canvas.calls.some((call) => call.canvas === wash && call.method === 'putImageData')).toBe(true);
  });

  it('redraws next-move rings when Add PV adds a child to this node', () => {
    s().updateSettings({ analysisShowChildren: true });
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc])'));
    s().navigateEnd();
    const node = s().currentNode;
    const board = renderBoard({ uiMode: 'analyze' });
    const rings = layer(board.container, RINGS_LAYER)!;
    const ringAt = (x: number, y: number) => {
      const { clientX, clientY } = board.at(x, y);
      return canvas.calls.some((call) =>
        call.canvas === rings && call.method === 'arc' && call.args[0] === clientX && call.args[1] === clientY);
    };
    expect(ringAt(6, 6)).toBe(false);

    act(() => s().addPvVariation(['G3']));

    expect(s().currentNode).toBe(node);
    expect(ringAt(6, 6)).toBe(true);
  });
});

describe('board input while inserting or selecting a region', () => {
  const insertAtFirstMove = () => {
    s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg])'));
    s().navigateStart();
    s().navigateForward();
    s().toggleInsertMode();
    expect(s().isInsertMode).toBe(true);
    return s().currentNode;
  };

  it('refuses wheel forward navigation mid-insert', () => {
    const node = insertAtFirstMove();
    const board = renderBoard();

    fireEvent.wheel(board.surface, { deltaY: 240 });

    expect(s().currentNode).toBe(node);
    expect(s().notification?.message).toBe('Finish inserting before navigating.');
  });

  it('still lets the wheel step back mid-insert', () => {
    const node = insertAtFirstMove();
    const board = renderBoard();

    fireEvent.wheel(board.surface, { deltaY: -240 });

    expect(s().currentNode).toBe(node.parent);
  });

  it('refuses swipe forward navigation mid-insert', () => {
    const node = insertAtFirstMove();
    const board = renderBoard({ uiMode: 'play' });
    const start = board.at(6, 4);
    const touch = (clientX: number) => ({ identifier: 1, clientX, clientY: start.clientY, target: board.surface });
    const touches = (...list: ReturnType<typeof touch>[]) => Object.assign(list, { item: (index: number) => list[index] ?? null });

    act(() => {
      fireEvent.touchStart(board.surface, { touches: touches(touch(start.clientX)), changedTouches: touches(touch(start.clientX)) });
      fireEvent.touchEnd(board.surface, { touches: touches(), changedTouches: touches(touch(start.clientX - 200)) });
    });

    expect(s().currentNode).toBe(node);
    expect(s().notification?.message).toBe('Finish inserting before navigating.');
  });

  it('does not play a stone from the keyboard cursor while a region is being selected', () => {
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
    s().startSelectRegionOfInterest();
    const board = renderBoard();

    act(() => board.surface.focus());
    fireEvent.keyDown(board.surface, { key: 'ArrowRight' });
    fireEvent.keyDown(board.surface, { key: 'Enter' });

    expect(s().currentNode.gameState.moveHistory).toHaveLength(0);
    s().cancelSelectRegionOfInterest();
  });

  it('refuses the mistake keys mid-insert', () => {
    const node = insertAtFirstMove();
    const toast = vi.fn();
    const noop = () => undefined;
    renderHook(() => useKeyboardShortcuts({
      mode: 'analyze',
      sgfExportOptions: {},
      saveSgf: noop, saveCopyToLibrary: noop, openSgf: noop,
      setIsSettingsOpen: noop, setIsGameAnalysisOpen: noop, setIsGameReportOpen: noop, setIsTsumegoFrameOpen: noop,
      setViewMenuOpen: noop, setMenuOpen: noop, setIsCommandPaletteOpen: noop, setIsKeyboardHelpOpen: noop,
      openPasteSgf: noop, openNewGame: noop, toggleLibrary: noop, closeLibrary: noop, toggleSidebar: noop,
      toggleScoringMode: noop, editCurrentNote: noop, runMoveTreeCommand: noop, toggleTopBar: noop, toggleBottomBar: noop,
      toast,
    }));

    for (const shiftKey of [false, true]) {
      toast.mockClear();
      fireEvent.keyDown(document.body, { key: shiftKey ? 'N' : 'n', code: 'KeyN', shiftKey });
      expect(toast).toHaveBeenCalledWith('Finish inserting before navigating.', 'error');
      expect(s().currentNode).toBe(node);
    }
  });
});
