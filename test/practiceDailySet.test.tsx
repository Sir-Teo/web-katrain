import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRACTICE_SET,
  PRACTICE_SET_KEY,
  describePracticeSet,
  loadPracticeSetPreference,
  practiceSetOptions,
  resolvePracticeSet,
  savePracticeSetPreference,
  selectPracticeSet,
} from '../src/utils/practiceDailySet';
import { PracticeSessionView } from '../src/components/PracticeModal';
import { initialPracticeSession, practiceSessionReducer } from '../src/utils/practiceSession';
import { practiceCard, PRACTICE_NOW } from './helpers/practiceCardFixture';
import { replayPracticePosition, type PracticeCard } from '../src/utils/practiceCards';

const DAY = 86_400_000;

const ownGame = (id: string, gameId: string, moveNumber: number, tags: string[], dueIn = 0, extra: Partial<PracticeCard> = {}) =>
  practiceCard(id, {
    origin: 'own-game',
    tags: ['own-game', '9x9', 'black', ...tags],
    source: { title: gameId === 'g1' ? 'Ann vs Bob' : 'Cat vs Dan', date: null, moveNumber, gameId },
    schedule: { box: dueIn > 0 ? 2 : 0, dueAt: PRACTICE_NOW + dueIn * DAY, reviews: dueIn > 0 ? 2 : 0, lapses: 0, lastReviewedAt: null, lastOutcome: null },
    ...extra,
  });

const cards = [
  practiceCard('drill-due'),
  ownGame('g1-ko-due', 'g1', 80, ['missed', 'ko']),
  ownGame('g1-ko-later', 'g1', 20, ['missed', 'ko'], 4),
  ownGame('g1-ladder-later', 'g1', 50, ['only-move', 'ladder'], 2),
  ownGame('g2-ko-soon', 'g2', 33, ['missed', 'ko'], 1),
];

const ids = (list: readonly { id: string }[]) => list.map((card) => card.id);

describe("steering Practice's daily set", () => {
  it('is the plain daily set with nothing chosen', () => {
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, DEFAULT_PRACTICE_SET))).toEqual(['drill-due', 'g1-ko-due']);
  });

  it('narrows to a topic, topped up with the next cards coming due', () => {
    const ko = { ...DEFAULT_PRACTICE_SET, tag: 'ko' };
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, ko))).toEqual(['g1-ko-due', 'g2-ko-soon', 'g1-ko-later']);
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, { ...ko, size: 5 }, new Set(['g1-ko-due'])))).toEqual(['g2-ko-soon', 'g1-ko-later']);
    // Where the card came from is a topic too.
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, { ...DEFAULT_PRACTICE_SET, tag: 'drill' }))).toEqual(['drill-due']);
  });

  it('drills one game whole, in move order, due or not', () => {
    const game = { ...DEFAULT_PRACTICE_SET, gameId: 'g1' };
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, game))).toEqual(['g1-ko-later', 'g1-ladder-later', 'g1-ko-due']);
    expect(ids(selectPracticeSet(cards, PRACTICE_NOW, { ...game, tag: 'ladder' }))).toEqual(['g1-ladder-later']);
  });

  it('asks for as many as the count says', () => {
    const many = Array.from({ length: 12 }, (_, i) => practiceCard(`c${i}`, { createdAt: PRACTICE_NOW - i }));
    expect(selectPracticeSet(many, PRACTICE_NOW, { ...DEFAULT_PRACTICE_SET, size: 10 })).toHaveLength(10);
    expect(selectPracticeSet(many, PRACTICE_NOW, { ...DEFAULT_PRACTICE_SET, size: 7 })).toHaveLength(5);
  });

  it('lists the topics and games there are cards for', () => {
    const options = practiceSetOptions(cards);
    expect(options.topics.map((topic) => [topic.tag, topic.count])).toEqual([
      ['own-game', 4], ['drill', 1], ['ladder', 1], ['ko', 3],
    ]);
    expect(options.topics.find((topic) => topic.tag === 'ko')?.label).toBe('Ko');
    expect(options.games.map((game) => [game.title, game.count])).toEqual([['Ann vs Bob', 3], ['Cat vs Dan', 1]]);
    expect(describePracticeSet({ tag: 'ko', gameId: 'g1', size: 10 }, options)).toBe('Game: Ann vs Bob, Ko, up to 10 cards');
    expect(describePracticeSet(DEFAULT_PRACTICE_SET, options)).toBe('Everything due, up to 5 cards');
  });

  it('remembers the count and topic, never the game', () => {
    const store = new Map<string, string>();
    savePracticeSetPreference({ tag: 'ko', gameId: 'g1', size: 10 }, (key, value) => (store.set(key, value), true));
    expect(JSON.parse(store.get(PRACTICE_SET_KEY)!)).toEqual({ tag: 'ko', size: 10 });
    expect(loadPracticeSetPreference((key) => store.get(key) ?? null)).toEqual({ tag: 'ko', gameId: null, size: 10 });
    expect(loadPracticeSetPreference(() => '{"tag":"flying","size":7}')).toEqual(DEFAULT_PRACTICE_SET);
    expect(loadPracticeSetPreference(() => 'not json')).toEqual(DEFAULT_PRACTICE_SET);
    expect(resolvePracticeSet({ gameId: 'g2' }, { tag: 'ko', gameId: null, size: 10 })).toEqual({ tag: 'ko', gameId: 'g2', size: 10 });
    expect(resolvePracticeSet({ gameId: 'g2', tag: null }, { tag: 'ko', gameId: null, size: 10 })).toEqual({ tag: null, gameId: 'g2', size: 10 });
  });
});

describe('own-game cards in the practice dialog', () => {
  const noop = () => undefined;
  const view = (props: Partial<Parameters<typeof PracticeSessionView>[0]> = {}) => {
    const missed = cards[1]!;
    return renderToStaticMarkup(
      <PracticeSessionView
        status="ready"
        started
        cards={cards}
        card={missed}
        position={null}
        session={initialPracticeSession}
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
        {...props}
      />,
    );
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('offers the set between rounds, and more of the same set', () => {
    const html = view({ setFilter: { tag: 'ko', gameId: null, size: 10 }, onSetChange: noop, onStartSet: noop });
    expect(html).toContain('data-practice-set="true"');
    expect(text(html)).toContain('Ko (3)');
    expect(text(html)).toContain('Ann vs Bob (3)');
    expect(text(html)).toContain('Start this set');
    // Without steering the dialog is as it was.
    expect(view()).not.toContain('data-practice-set="true"');
  });

  it('keeps a missing topic and game visible so a saved filter can be cleared', () => {
    const html = view({
      cards: [cards[0]!], setFilter: { tag: 'ko', gameId: 'missing', size: 5 },
      onSetChange: noop, onStartSet: noop,
    });
    expect(text(html)).toContain('Ko (0)');
    expect(text(html)).toContain('one game (0)');
    expect(html).not.toMatch(/<select[^>]*disabled[^>]*data-practice-set-game/);
    expect(text(html)).toContain('No cards match this set yet.');
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-practice-set-start/);
    expect(text(html)).not.toContain('Nothing due right now');
  });

  it('offers the actual number of remaining topic cards without calling future cards due', () => {
    const html = view({
      session: { ...initialPracticeSession, asked: ['g1-ko-due'] },
      setFilter: { tag: 'ko', gameId: null, size: 5 },
    });
    expect(text(html)).toContain('Practice 2 more');
    expect(text(html)).not.toMatch(/More cards are due|Nothing due right now/);
  });

  it('says a card came from your game', () => {
    const asking = practiceSessionReducer(initialPracticeSession, { type: 'start', queue: ['g1-ko-due'] });
    const missed = cards[1]!;
    expect(text(view({ session: asking, card: missed, position: replayPracticePosition(missed.position) })))
      .toContain('From a reviewed game · Ann vs Bob · move 80');
    const checked = { ...missed, evidence: { version: 1 as const, requested: 100, model: 'net', before: 100,
      after: 100, checkedAt: PRACTICE_NOW, replyLine: [] } };
    const html = view({ session: asking, card: checked, position: replayPracticePosition(missed.position) });
    expect(text(html)).toContain('Missed in your game · Ann vs Bob · move 80');
    const only = { ...checked, id: 'only', played: null };
    const onlyHtml = view({
      session: practiceSessionReducer(initialPracticeSession, { type: 'start', queue: ['only'] }),
      cards: [only],
      card: only,
      position: replayPracticePosition(only.position),
    });
    expect(text(onlyHtml)).toContain('Only move in your game');
  });
});
