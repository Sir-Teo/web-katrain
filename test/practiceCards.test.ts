import { describe, expect, it } from 'vitest';
import type { AnalysisResult, BoardState, CandidateMove, GameNode, Move, Player } from '../src/types';
import { applyCapturesInPlace } from '../src/utils/gameLogic';
import {
  buildPracticeCard,
  gradePracticeGuess,
  mergePracticeCards,
  normalizePracticeCard,
  parsePracticeCardsFile,
  practiceGuessNeedsEvaluation,
  practiceVerdictText,
  replayPracticePosition,
  serializePracticeCards,
  suggestedPracticeOutcome,
  type PracticeCard,
} from '../src/utils/practiceCards';

const SIZE = 9;
const NOW = Date.UTC(2026, 5, 1, 12);

const emptyBoard = (): BoardState => Array.from({ length: SIZE }, () => Array<BoardState[number][number]>(SIZE).fill(null));

const node = (id: string, parent: GameNode | null, move: Move | null, board: BoardState, history: Move[], toPlay: Player): GameNode => {
  const created: GameNode = {
    id,
    parent,
    children: [],
    move,
    gameState: { board, currentPlayer: toPlay, moveHistory: history, capturedBlack: 0, capturedWhite: 0, komi: 6.5 },
    properties: parent ? {} : { GN: ['Club league, round 3'], DT: ['2026-05-30'] },
  };
  parent?.children.push(created);
  return created;
};

/** Plays a line from the empty board with captures, returning every node. */
const playLine = (moves: Move[]): GameNode[] => {
  const nodes = [node('root', null, null, emptyBoard(), [], 'black')];
  let board = emptyBoard();
  const history: Move[] = [];
  for (const move of moves) {
    board = board.map((row) => [...row]);
    if (move.x >= 0) {
      board[move.y]![move.x] = move.player;
      applyCapturesInPlace(board, move.x, move.y, move.player);
    }
    history.push(move);
    const toPlay: Player = move.player === 'black' ? 'white' : 'black';
    nodes.push(node(`n${history.length}`, nodes[nodes.length - 1]!, move, board, [...history], toPlay));
  }
  return nodes;
};

const candidate = (x: number, y: number, pointsLost: number, order: number, extra: Partial<CandidateMove> = {}): CandidateMove => ({
  x, y, winRate: 0.5, scoreLead: 2 - pointsLost, visits: 100, pointsLost, order, ...extra,
});
const analysis = (moves: CandidateMove[]): AnalysisResult => ({ rootWinRate: 0.5, rootScoreLead: 1.8, moves, territory: [] });

// Black takes the white stone at A9 (0,0) with B9... then White passes.
const LINE: Move[] = [
  { x: 1, y: 0, player: 'black' },
  { x: 0, y: 0, player: 'white' },
  { x: 0, y: 1, player: 'black' }, // captures A9
  { x: -1, y: -1, player: 'white' }, // pass
];

const drillCard = (): { card: PracticeCard; position: GameNode } => {
  const nodes = playLine(LINE);
  const position = nodes[nodes.length - 1]!; // Black to play
  position.analysis = analysis([
    candidate(4, 4, 0, 0, { pv: ['E5', 'C3', 'G7'] }),
    candidate(2, 6, 0.6, 1),
    candidate(6, 2, 2.5, 2),
    candidate(8, 8, 7, 3),
  ]);
  const card = buildPracticeCard({
    node: position,
    rootNode: nodes[0]!,
    rules: 'japanese',
    origin: 'drill',
    played: { x: 8, y: 8, pointsLost: 7 },
    now: NOW,
    id: 'card-1',
  })!;
  return { card, position };
};

describe('a card made from a failed drill position', () => {
  it('records the position, the answers, the line, the mistake and where it came from', () => {
    const { card } = drillCard();

    expect(card.position).toMatchObject({
      boardSize: 9,
      setup: { black: [], white: [] },
      moves: ['B[ba]', 'W[aa]', 'B[ab]', 'W[]'],
      toPlay: 'black',
      rules: 'japanese',
      komi: 6.5,
      engineKomi: 6.5,
    });
    // The engine's move and the near-equal within a point; not the 2.5 or the mistake.
    expect(card.answers).toEqual([
      { x: 4, y: 4, pointsLost: 0 },
      { x: 2, y: 6, pointsLost: 0.6 },
    ]);
    expect(card.candidates).toHaveLength(4);
    expect(card.bestScoreLead).toBeCloseTo(2);
    expect(card.line).toEqual(['E5', 'C3', 'G7']);
    expect(card.played).toEqual({ x: 8, y: 8, pointsLost: 7 });
    expect(card.source).toEqual({ title: 'Club league, round 3', date: '2026-05-30', moveNumber: 5 });
    expect(card.tags).toEqual(['drill', '9x9', 'black']);
    expect(card.schedule).toMatchObject({ box: 0, dueAt: NOW, reviews: 0 });
    expect(card.createdAt).toBe(NOW);
  });

  it('replays to exactly the position it was made from, ko state and history included', () => {
    const { card, position } = drillCard();

    const replayed = replayPracticePosition(card.position)!;

    expect(replayed.board).toEqual(position.gameState.board);
    expect(replayed.board[0]![0]).toBeNull(); // the capture happened
    expect(replayed.currentPlayer).toBe('black');
    expect(replayed.moveHistory).toEqual(LINE);
    // The last move was a pass, so the ko reference is the same stones.
    expect(replayed.previousBoard).toEqual(position.gameState.board);
    expect(replayed.lastMove).toBeNull();
  });

  it('falls back to the stones themselves when a setup edit broke the move list', () => {
    const nodes = playLine(LINE.slice(0, 2));
    const position = nodes[2]!;
    // Someone added a stone with the editor: the moves no longer lead here.
    position.gameState.board = position.gameState.board.map((row) => [...row]);
    position.gameState.board[5]![5] = 'white';
    position.analysis = analysis([candidate(4, 4, 0, 0)]);

    const card = buildPracticeCard({ node: position, rootNode: nodes[0]!, rules: 'japanese', origin: 'remembered', now: NOW })!;

    expect(card.position.moves).toEqual([]);
    expect(card.position.setup.white.sort()).toEqual(['aa', 'ff']);
    expect(replayPracticePosition(card.position)!.board).toEqual(position.gameState.board);
  });

  it('is not made without analysis, or when the engine would pass', () => {
    const nodes = playLine(LINE);
    const position = nodes[nodes.length - 1]!;
    expect(buildPracticeCard({ node: position, rootNode: nodes[0]!, rules: 'japanese', origin: 'drill', now: NOW })).toBeNull();

    position.analysis = analysis([candidate(-1, -1, 0, 0), candidate(4, 4, 0.2, 1)]);
    expect(buildPracticeCard({ node: position, rootNode: nodes[0]!, rules: 'japanese', origin: 'drill', now: NOW })).toBeNull();
  });
});

describe('grading a guess on a card', () => {
  it('solves on any accepted answer', () => {
    const { card } = drillCard();

    expect(gradePracticeGuess(card, { x: 4, y: 4 })).toMatchObject({ kind: 'best', bestLabel: 'E5' });
    const good = gradePracticeGuess(card, { x: 2, y: 6 })!;
    expect(good).toMatchObject({ kind: 'good', guessPointsLost: 0.6 });
    expect(suggestedPracticeOutcome(good)).toBe('good');
  });

  it('grades a listed candidate that is not an answer by what it lost', () => {
    const { card } = drillCard();

    const better = gradePracticeGuess(card, { x: 6, y: 2 })!;
    expect(better.kind).toBe('better');
    expect(practiceVerdictText(better)).toContain('instead of 7.0');
    expect(suggestedPracticeOutcome(better)).toBe('again');
    expect(gradePracticeGuess(card, { x: 8, y: 8 })!.kind).toBe('miss');
  });

  it('asks for a search on an unlisted point and grades it with the injected result', () => {
    const { card } = drillCard();
    const unlisted = { x: 3, y: 5 };

    expect(practiceGuessNeedsEvaluation(card, unlisted)).toBe(true);
    expect(practiceGuessNeedsEvaluation(card, { x: 2, y: 6 })).toBe(false);

    const good = gradePracticeGuess(card, unlisted, { ...unlisted, pointsLost: 0.3 })!;
    expect(good).toMatchObject({ kind: 'good', source: 'search' });
    const bad = gradePracticeGuess(card, unlisted, { ...unlisted, pointsLost: 9 })!;
    expect(bad).toMatchObject({ kind: 'miss', source: 'search' });
    // A result for a different point is stale and grades nothing.
    const stale = gradePracticeGuess(card, unlisted, { x: 0, y: 8, pointsLost: 0 })!;
    expect(stale).toMatchObject({ kind: 'miss', guessPointsLost: null });
    expect(practiceVerdictText(stale)).toContain('did not consider');
  });

  it('accepts only the margin on a remembered position with no move played', () => {
    const { card } = drillCard();
    const remembered: PracticeCard = { ...card, played: null };
    const unlisted = { x: 3, y: 5 };

    expect(gradePracticeGuess(remembered, unlisted, { ...unlisted, pointsLost: 0.9 })!.kind).toBe('good');
    const miss = gradePracticeGuess(remembered, unlisted, { ...unlisted, pointsLost: 3 })!;
    expect(miss.kind).toBe('miss');
    expect(practiceVerdictText(miss)).toBe('D4 still loses 3.0 (quick search). The engine plays E5.');
  });
});

describe('export and import', () => {
  it('round-trips a card through a file', () => {
    const { card } = drillCard();

    const text = serializePracticeCards([card], NOW);
    const parsed = parsePracticeCardsFile(text, NOW);

    expect(JSON.parse(text)).toMatchObject({ format: 'web-katrain-practice-cards', version: 1 });
    expect(parsed.skipped).toBe(0);
    expect(parsed.cards).toEqual([card]);
  });

  it('refuses a damaged card whole rather than failing mid-session', () => {
    const { card } = drillCard();
    const damaged = [
      { ...card, id: 'occupied-answer', answers: [{ x: 1, y: 0, pointsLost: 0 }] },
      { ...card, id: 'bad-move', position: { ...card.position, moves: ['B[zz]'] } },
      { ...card, id: 'stone-on-stone', position: { ...card.position, moves: ['B[ba]', 'W[ba]'] } },
      { ...card, id: 'no-answers', answers: [] },
      { ...card, id: 'bad-size', position: { ...card.position, boardSize: 8 } },
      { ...card, id: 'bad-schedule', schedule: { ...card.schedule, box: 9 } },
      'not a card',
    ];

    const parsed = parsePracticeCardsFile(JSON.stringify(damaged), NOW);

    expect(parsed.cards).toEqual([]);
    expect(parsed.skipped).toBe(damaged.length);
  });

  it('recomputes the position key instead of trusting the file', () => {
    const { card } = drillCard();

    expect(normalizePracticeCard({ ...card, positionKey: 'forged' }, NOW)?.positionKey).toBe(card.positionKey);
  });

  it('rejects files that are not practice cards, or from a newer version', () => {
    expect(() => parsePracticeCardsFile('{"items":[]}')).toThrow('Not a practice card file');
    expect(() => parsePracticeCardsFile(JSON.stringify({ format: 'web-katrain-practice-cards', version: 99, cards: [] })))
      .toThrow('newer version');
  });

  it('merges without losing progress on either side', () => {
    const { card } = drillCard();
    const practised: PracticeCard = { ...card, updatedAt: NOW + 10, schedule: { ...card.schedule, box: 3, reviews: 3 } };
    const otherId: PracticeCard = { ...card, id: 'same-position-other-id' };
    const { card: fresh } = drillCard();
    const another: PracticeCard = { ...fresh, id: 'card-2', positionKey: 'elsewhere' };

    const merged = mergePracticeCards([card], [practised, otherId, another]);

    expect(merged).toMatchObject({ added: 1, updated: 1, unchanged: 1 });
    expect(merged.cards.find((c) => c.id === 'card-1')?.schedule.box).toBe(3);
    expect(merged.cards.map((c) => c.id).sort()).toEqual(['card-1', 'card-2']);
    // An older copy never overwrites a newer one.
    expect(mergePracticeCards([practised], [card]).cards[0]!.schedule.box).toBe(3);
  });
});
