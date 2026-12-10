// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProblemModal } from '../src/components/ProblemModal';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import {
  classifyProblemNode,
  findChildForMove,
  findSolutionPath,
  getProblemStarts,
} from '../src/utils/problemMode';
import type { BoardState, GameNode, Move, Player } from '../src/types';

const emptyBoard = (size = 9): BoardState =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => null));

interface NodeSpec {
  move?: Move | null;
  note?: string;
  properties?: Record<string, string[]>;
  stones?: boolean;
  player?: Player;
  children?: NodeSpec[];
}

let counter = 0;
const build = (spec: NodeSpec): GameNode => {
  const board = emptyBoard();
  if (spec.stones) board[0]![0] = 'black';
  const node = {
    id: `n${counter++}`,
    parent: null,
    children: [],
    move: spec.move ?? null,
    note: spec.note,
    properties: spec.properties,
    gameState: {
      board,
      currentPlayer: spec.player ?? 'black',
      moveHistory: [],
      capturedBlack: 0,
      capturedWhite: 0,
      komi: 6.5,
    },
  } as unknown as GameNode;
  node.children = (spec.children ?? []).map(build);
  return node;
};

describe('classifyProblemNode', () => {
  it('detects correct from comments and good-position markers', () => {
    expect(classifyProblemNode(build({ note: 'Correct, black lives.' }))).toBe('correct');
    expect(classifyProblemNode(build({ properties: { GB: ['1'] } }))).toBe('correct');
    expect(classifyProblemNode(build({ note: '正解' }))).toBe('correct');
  });

  it('detects wrong and prefers it over weak positive signals', () => {
    expect(classifyProblemNode(build({ note: 'Wrong — black dies.' }))).toBe('wrong');
    expect(classifyProblemNode(build({ note: 'Failure', properties: { GB: ['1'] } }))).toBe('wrong');
  });

  it('returns unknown without any signal', () => {
    expect(classifyProblemNode(build({ note: 'hello' }))).toBe('unknown');
    expect(classifyProblemNode(build({}))).toBe('unknown');
  });
});

describe('findChildForMove', () => {
  it('matches a child by coordinates', () => {
    const root = build({ children: [{ move: { x: 2, y: 4, player: 'black' } }, { move: { x: 5, y: 5, player: 'black' } }] });
    expect(findChildForMove(root, 2, 4)).toBe(root.children[0]);
    expect(findChildForMove(root, 9, 9)).toBeNull();
  });
});

describe('getProblemStarts', () => {
  it('treats a single problem (root with stones) as one problem', () => {
    const root = build({ stones: true, children: [{ move: { x: 2, y: 2, player: 'black' } }] });
    expect(getProblemStarts(root)).toEqual([root]);
  });

  it('splits an empty synthetic root with stone-bearing children into a collection', () => {
    const root = build({
      children: [
        { stones: true, children: [{ move: { x: 1, y: 1, player: 'black' } }] },
        { stones: true, children: [{ move: { x: 2, y: 2, player: 'black' } }] },
      ],
    });
    expect(getProblemStarts(root)).toHaveLength(2);
  });

  it('offers no problem for a plain game record, which would just be a blank board', () => {
    const root = build({ children: [{ move: { x: 3, y: 3, player: 'black' } }] });
    expect(getProblemStarts(root)).toEqual([]);
  });

  it('accepts an empty-board tree that still records a verdict', () => {
    const root = build({
      children: [{ move: { x: 3, y: 3, player: 'black' }, note: 'Correct' }],
    });
    expect(getProblemStarts(root)).toEqual([root]);
  });

  it('offers no problem for a start with no continuations', () => {
    expect(getProblemStarts(build({ stones: true }))).toEqual([]);
  });
});

describe('findSolutionPath', () => {
  it('finds the branch ending in a correct leaf', () => {
    const root = build({
      stones: true,
      children: [
        { move: { x: 1, y: 1, player: 'black' }, note: 'Wrong' },
        {
          move: { x: 2, y: 2, player: 'black' },
          children: [{ move: { x: 3, y: 3, player: 'white' }, note: 'Correct' }],
        },
      ],
    });
    const path = findSolutionPath(root);
    expect(path[0]).toBe(root);
    expect(path[path.length - 1]!.note).toBe('Correct');
  });

  it('falls back to the main line when nothing is marked', () => {
    const root = build({ stones: true, children: [{ move: { x: 1, y: 1, player: 'black' }, children: [{ move: { x: 2, y: 2, player: 'white' } }] }] });
    const path = findSolutionPath(root);
    expect(path).toHaveLength(3);
  });
});

describe('ProblemModal reply handling', () => {
  // One problem: Black plays C9, White answers C8 from the record, and
  // Black's D9 is marked correct.
  const PROBLEM = '(;GM[1]FF[4]SZ[9]AB[aa][ba]AW[ab][bb]C[Black to play];B[ca];W[cb];B[da]C[Correct])';
  const COLLECTION = (count: number) =>
    `(;GM[1]FF[4]SZ[9]${Array.from({ length: count }, (_, index) => `(;AB[${'abcdefg'[index]}a]AW[${'abcdefg'[index]}b];B[ee]C[Correct])`).join('')})`;

  const hitPoints = (container: HTMLElement) =>
    [...container.querySelectorAll<SVGCircleElement>('circle[fill="transparent"]')];
  const clickPoint = (container: HTMLElement, x: number, y: number) =>
    fireEvent.click(hitPoints(container)[y * 9 + x]!);
  const prompt = (container: HTMLElement) => container.querySelector('[data-problem-prompt="true"]')!.textContent;

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('locks solver input while the recorded opponent reply is pending', () => {
    vi.useFakeTimers();
    act(() => useGameStore.getState().loadGame(parseSgf(PROBLEM)));
    const { container } = render(<ProblemModal onClose={() => undefined} onOpenSgf={() => undefined} />);
    expect(prompt(container)).toBe('Black to play');

    clickPoint(container, 2, 0);
    expect(prompt(container)).toBe('Opponent replying…');
    // Nothing on the board answers a click until the reply lands.
    expect(hitPoints(container)).toHaveLength(0);

    act(() => vi.advanceTimersByTime(420));
    expect(prompt(container)).toBe('Black to play');
    clickPoint(container, 3, 0);
    expect(container.querySelector('[data-problem-message="true"]')!.textContent).toBe('Correct — that solves it!');
  });

  it('settles on the last problem when the collection shrinks under it', () => {
    const errors = vi.spyOn(console, 'error');
    act(() => useGameStore.getState().loadGame(parseSgf(COLLECTION(3))));
    const { container, getByLabelText, getByText } = render(<ProblemModal onClose={() => undefined} onOpenSgf={() => undefined} />);
    fireEvent.click(getByLabelText('Next problem'));
    fireEvent.click(getByLabelText('Next problem'));
    expect(getByText('Problem 3 / 3')).toBeTruthy();

    act(() => useGameStore.getState().loadGame(parseSgf(COLLECTION(2))));
    expect(getByText('Problem 2 / 2')).toBeTruthy();
    expect((getByLabelText('Next problem') as HTMLButtonElement).disabled).toBe(true);
    expect(prompt(container)).toBe('Black to play');
    expect(errors).not.toHaveBeenCalled();
  });

  it('keeps the board and result side by side in short landscape', () => {
    const removeStyles = installAppStylesheets({ viewport: { width: 844, height: 390 }, touch: true });
    try {
      act(() => useGameStore.getState().loadGame(parseSgf(PROBLEM)));
      const { container } = render(<ProblemModal onClose={() => undefined} onOpenSgf={() => undefined} />);
      const body = container.querySelector('.problem-body')!;
      const board = container.querySelector('.problem-board')!;
      expect(body.contains(board)).toBe(true);
      expect(body.contains(container.querySelector('.problem-toolbar'))).toBe(true);
      expect(computed(body, 'display')).toBe('grid');
      expect(computed(body, 'grid-template-columns')).toMatch(/^minmax\((8rem|128px), 0\.72fr\) minmax\(0(px)?, 1fr\)$/);
      expect(computed(board, 'max-width')).toBe('180px'); // 11.25rem
      expect(computed(board, 'grid-column')).toBe('1');
    } finally {
      removeStyles();
    }
  });
});

describe('"right." as a solution comment', () => {
  // The pattern list spelled `right\.` on purpose -- the period keeps "right
  // side" out -- but it sat inside a group ending in `\b`, and a word boundary
  // after a period needs a word character next. So the one place anyone writes
  // it, the end of a sentence, never matched, while "right.Next" did.
  it('reads a solution comment that ends in "right."', () => {
    for (const note of ['Right.', 'That is right.', 'Right. Black lives.', 'and black is right.']) {
      expect(classifyProblemNode(build({ note })), note).toBe('correct');
    }
  });

  it('still keeps "right" without a period out of it', () => {
    for (const note of ['right side', 'the right group', 'rights.', 'outright.']) {
      expect(classifyProblemNode(build({ note })), note).toBe('unknown');
    }
  });

  it('still lets a wrong marker win over it', () => {
    expect(classifyProblemNode(build({ note: 'This looks right. Wrong, black dies.' }))).toBe('wrong');
  });

  it('finds the solution line through a leaf marked only "Right."', () => {
    // The verdict drives the grading, so an unread comment sent the solver
    // down the main line instead of the marked answer.
    const start = build({
      stones: true,
      children: [
        { move: { x: 0, y: 1, player: 'black' }, note: 'Fails.', children: [] },
        { move: { x: 1, y: 1, player: 'black' }, note: 'Right.', children: [] },
      ],
    });

    const path = findSolutionPath(start);

    expect(path).toHaveLength(2);
    expect(path[1]?.move).toEqual({ x: 1, y: 1, player: 'black' });
  });
});


describe('grading against the solver', () => {
  const mv = (x: number, y: number, player: Player): Move => ({ x, y, player });

  it('reads GB and GW as good for one side, not success for whoever solves', () => {
    const goodForWhite = build({ move: mv(1, 1, 'black'), properties: { GW: ['1'] } });
    expect(classifyProblemNode(goodForWhite, 'black')).toBe('wrong');
    expect(classifyProblemNode(goodForWhite, 'white')).toBe('correct');
    expect(classifyProblemNode(goodForWhite)).toBe('correct');
  });

  it('shows the line marked correct, even with the verdict on the key move', () => {
    const start = build({
      stones: true,
      children: [
        { move: mv(1, 1, 'black'), note: 'Wrong', children: [{ move: mv(2, 2, 'white') }] },
        { move: mv(3, 3, 'black'), note: 'Correct', children: [{ move: mv(4, 4, 'white') }] },
      ],
    });
    const path = findSolutionPath(start, 'black');
    expect(path[1]!.move).toMatchObject({ x: 3, y: 3 });
    expect(classifyProblemNode(path[path.length - 1]!, 'black')).toBe('correct');
  });

  it('steers the fallback main line around a refuted move', () => {
    const start = build({
      stones: true,
      children: [
        { move: mv(1, 1, 'black'), note: 'Wrong' },
        { move: mv(3, 3, 'black'), children: [{ move: mv(4, 4, 'white') }] },
      ],
    });
    expect(findSolutionPath(start, 'black').map((node) => node.move?.x ?? null)).toEqual([null, 3, 4]);
  });
});
