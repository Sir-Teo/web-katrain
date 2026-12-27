// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PracticeModal } from '../src/components/PracticeModal';
import { PlayOutPanel } from '../src/components/PlayOutPanel';
import { useGameStore } from '../src/store/gameStore';
import { usePracticeStore } from '../src/store/practiceStore';
import { practiceCard } from './helpers/practiceCardFixture';

const analyze = vi.hoisted(() => vi.fn());
vi.mock('../src/engine/katago/client', () => ({ getKataGoEngineClient: () => ({ analyze }) }));

const card = practiceCard('local');
const response = (score: number, first: number, second: number) => ({
  rootScoreLead: score, rootVisits: 100,
  moves: [first, second].map((i, order) => ({
    ...card.candidates[i], order, visits: 40, scoreLead: score, pointsLost: order * 0.5,
    pv: [['E5', 'C3', 'G7', 'J1'][i]],
  })),
});
const start = () => analyze.mockResolvedValueOnce(response(3, 0, 1)).mockResolvedValueOnce(response(-7, 2, 1));
const clickPoint = (x: number, y: number) => {
  fireEvent.click(document.querySelectorAll('circle[fill="transparent"]')[9 * y + x]!);
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  analyze.mockReset();
});

describe('two decisions on the study board', () => {
  it('replays the real continuation, offers its solution and schedules without touching the game', async () => {
    const original = useGameStore.getState().currentNode;
    const close = vi.fn();
    const save = vi.spyOn(usePracticeStore.getState(), 'saveLesson').mockResolvedValue();
    start().mockResolvedValueOnce(response(3, 1, 2)).mockResolvedValueOnce(response(3, 2, 3));
    render(<PlayOutPanel card={card} onClose={close} />);
    await screen.findByText('Find a good move for Black.');
    fireEvent.keyDown(screen.getByRole('application'), { key: 'Enter' });
    await screen.findByText('After C3, what would you play?');
    expect(analyze.mock.calls[3]![0].board[4][4]).toBe('black');
    expect(analyze.mock.calls[3]![0].board[6][2]).toBe('white');
    clickPoint(4, 4); // occupied
    expect(document.querySelector('[data-play-out="second"]')).toBeTruthy();
    clickPoint(8, 8); // a close alternative at this point
    expect(await screen.findAllByText('Found')).toHaveLength(2);
    fireEvent.click(screen.getByText('After the reply'));
    expect(screen.getByText(/3 \/ 3 · G7/)).toBeTruthy();
    const continuation = screen.getByText('After the reply');
    fireEvent.keyDown(continuation, { key: 'ArrowLeft' });
    expect(screen.getByText(/2 \/ 3 · C3/)).toBeTruthy();
    fireEvent.keyDown(continuation, { key: 'Home' });
    expect(screen.getByText(/0 \/ 3/)).toBeTruthy();
    fireEvent.keyDown(continuation, { key: 'ArrowRight' });
    expect(screen.getByText(/1 \/ 3 · E5/)).toBeTruthy();
    fireEvent.keyDown(continuation, { key: 'End' });
    expect(screen.getByText(/3 \/ 3 · G7/)).toBeTruthy();
    fireEvent.click(screen.getByText('In the game'));
    expect(screen.getByText('Example reply after the move played')).toBeTruthy();
    fireEvent.click(screen.getByText('Practice tomorrow'));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ evidence: expect.anything() }),
      { first: true, firstMove: 'E5', follow: true, reply: 'C3' }, true, undefined);
    expect(close).toHaveBeenCalledOnce();
    expect(useGameStore.getState().currentNode).toBe(original);
  });

  it('does not treat a short search as a disputed answer or a mistake', async () => {
    const suspend = vi.spyOn(usePracticeStore.getState(), 'suspend').mockResolvedValue();
    analyze.mockResolvedValueOnce({ ...response(3, 0, 1), rootVisits: 5 });
    render(<PlayOutPanel card={{ ...card, origin: 'own-game' }} onClose={() => {}} />);
    await screen.findByText(/No grade/);
    expect(suspend).not.toHaveBeenCalled();
    expect(screen.queryByText('Practice tomorrow')).toBeNull();
  });

  it('stops checking a stale card after disputing its answer and lets the player continue', async () => {
    const store = usePracticeStore.getState();
    await store.load();
    const stale = practiceCard('stale', {
      origin: 'own-game', evidence: { version: 1, requested: 100, before: 100,
        after: 100, checkedAt: 1, model: 'old', replyLine: [] },
      schedule: { ...card.schedule, dueAt: 0 }, createdAt: 2,
    });
    usePracticeStore.setState({ cards: [stale, practiceCard('next', {
      schedule: { ...card.schedule, dueAt: 0 }, createdAt: 1,
    })] });
    analyze.mockResolvedValueOnce(response(3, 2, 3));
    render(<PracticeModal onClose={() => {}} />);
    await screen.findByText(/No grade/);
    expect(usePracticeStore.getState().cards[0]?.suspended).toBe('disputed');
    expect(analyze).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('Done'));
    await screen.findByText('Black to play. Find the best move.');
  });

  it('cancels a pending reply if the player shows the example', async () => {
    start().mockImplementationOnce(() => new Promise(() => {}));
    render(<PlayOutPanel card={card} onClose={() => {}} />);
    await screen.findByText('Find a good move for Black.');
    clickPoint(4, 4);
    await act(async () => {});
    const signal = analyze.mock.calls[2]![0].signal;
    fireEvent.click(screen.getByText('Compare lines'));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText('Practice tomorrow')).toBeNull();
    expect(document.querySelector('[data-play-out="compare"]')).toBeTruthy();
  });
});
