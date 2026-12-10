// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PracticeSessionView, type PracticeSessionViewProps } from '../src/components/PracticeModal';
import { replayPracticePosition } from '../src/utils/practiceCards';
import { addLocalDays } from '../src/utils/practiceScheduler';
import {
  initialPracticeSession,
  practiceSessionReducer,
  type PracticeSessionAction,
} from '../src/utils/practiceSession';
import { practiceCard, PRACTICE_NOW } from './helpers/practiceCardFixture';
import { openDialog, selectAnyDialogOpen, useDialogStore } from '../src/store/dialogStore';
import { PracticeModal, WARMED_DIALOG_CHUNKS } from '../src/components/layout/dialogChunks';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useDialogStore.setState({ stack: [] });
});

const card = practiceCard('a');
const other = practiceCard('b', { positionKey: 'key-b' });
const noop = () => undefined;

const session = (...actions: PracticeSessionAction[]) =>
  [{ type: 'start', queue: ['a', 'b'] } as PracticeSessionAction, ...actions].reduce(practiceSessionReducer, initialPracticeSession);

const render = (overrides: Partial<PracticeSessionViewProps> = {}) =>
  renderToStaticMarkup(
    <PracticeSessionView
      status="ready"
      started
      cards={[card, other]}
      card={card}
      position={replayPracticePosition(card.position)}
      session={session()}
      now={PRACTICE_NOW}
      location="indexeddb"
      message={null}
      confirmingDelete={false}
      onGuess={noop}
      onReveal={noop}
      onRate={noop}
      onMore={noop}
      onDelete={noop}
      onExport={noop}
      onImport={noop}
      onClose={noop}
      {...overrides}
    />,
  );

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the practice dialog', () => {
  it('asks the question with the answer hidden, and says where the position came from', () => {
    const html = render();

    expect(html).toContain('data-practice-phase="asking"');
    expect(text(html)).toContain('Black to play. Find the best move.');
    expect(text(html)).toContain('Card 1 of 2 · New');
    expect(text(html)).toContain('Missed in a drill · Club league, round 3 · 2026-05-30 · move 41');
    expect(html).toContain('aria-label="Practice position, Black to play. Arrow keys move the cursor');
    expect(html).toContain('data-practice-reveal="true"');
    // Nothing about the answer yet: no rating buttons, no engine line.
    expect(html).not.toContain('data-practice-rate');
    expect(text(html)).not.toContain('Engine line');
  });

  it('says it is evaluating while an unlisted guess is searched', () => {
    const html = render({ session: session({ type: 'guess', card, point: { x: 3, y: 5 }, token: 1 }) });

    expect(html).toContain('data-practice-phase="evaluating"');
    expect(text(html)).toContain('Evaluating your move…');
    expect(html).toContain('aria-live="polite"');
  });

  it('reveals the verdict and the line, and suggests Good for a solved card', () => {
    const html = render({ session: session({ type: 'guess', card, point: { x: 2, y: 6 }, token: 1 }) });

    expect(html).toContain('data-practice-result="true"');
    expect(text(html)).toContain('Engine line: E5 C3 G7');
    expect(text(html)).toContain('In the game: J1, losing 7.0 points');
    expect(html).toMatch(/data-practice-rate="good" data-practice-suggested="true"/);
    // Each button says when the card comes back: Good from new is tomorrow.
    expect(html).toContain('aria-label="Good: comes back tomorrow"');
    expect(html).toContain('aria-label="Again: comes back tomorrow"');
  });

  it('suggests Again after a miss, and after asking to be shown', () => {
    const missed = render({ session: session({ type: 'guess', card, point: { x: 8, y: 8 }, token: 1 }) });
    expect(missed).toMatch(/data-practice-rate="again" data-practice-suggested="true"/);

    const shown = render({ session: session({ type: 'reveal' }) });
    expect(text(shown)).toContain('The engine plays E5.');
    expect(shown).toMatch(/data-practice-rate="again" data-practice-suggested="true"/);
  });

  it('says how the round went, and offers more only when more are due', () => {
    const done = session(
      { type: 'reveal' },
      { type: 'rated', id: 'a', outcome: 'again' },
      { type: 'guess', card: other, point: { x: 4, y: 4 }, token: 1 },
      { type: 'rated', id: 'b', outcome: 'good' },
    );
    const rescheduled = [card, other].map((c) => ({ ...c, schedule: { ...c.schedule, box: 1, reviews: 1, dueAt: addLocalDays(PRACTICE_NOW, 1) } }));

    const finished = render({ session: done, card: null, position: null, cards: rescheduled });
    expect(text(finished)).toContain('Round complete: 1 of 2 found');
    expect(text(finished)).toContain('The next card comes back tomorrow.');
    expect(finished).not.toContain('data-practice-more');

    const withMore = render({ session: done, card: null, position: null, cards: [...rescheduled, practiceCard('c', { positionKey: 'key-c' })] });
    expect(withMore).toContain('data-practice-more="true"');
    expect(text(withMore)).toContain('Practice 5 more');
  });

  it('explains where cards come from when there are none', () => {
    const html = render({ cards: [], card: null, position: null, session: initialPracticeSession });

    expect(html).toContain('data-practice-empty="true"');
    expect(text(html)).toContain('Remember this position');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Save every practice card/);
  });

  it('warns when the cards cannot outlive a reload', () => {
    expect(text(render({ location: 'memory' }))).toContain('will be gone after a reload');
    expect(text(render({ location: 'local' }))).not.toContain('will be gone after a reload');
  });

  it('asks before deleting a card', () => {
    expect(render()).toContain('data-practice-delete="ask"');
    expect(render({ confirmingDelete: true })).toContain('aria-label="Confirm: delete this card"');
  });

  it('is warmed with the other dialogs, so it opens without suspending', async () => {
    const warmer = WARMED_DIALOG_CHUNKS.find((entry) => entry.name === 'PracticeModal');
    expect(warmer).toBeDefined();
    await warmer!.load();
    // No Suspense boundary: a dialog that still had to load would throw here.
    expect(renderToStaticMarkup(<PracticeModal onClose={noop} />)).toContain('data-practice-modal="true"');
  });

  it('opens from the dialog stack, which the gamepad guard reads as a whole', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    const app = await renderLayout();
    act(() => openDialog('practice'));
    expect(selectAnyDialogOpen(useDialogStore.getState())).toBe(true);
    const dialog = await app.findByRole('dialog', { name: 'Practice' });
    expect(dialog.dataset.practiceModal).toBe('true');
  });
});
