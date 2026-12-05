import type { PracticeCard } from '../../src/utils/practiceCards';

export const PRACTICE_NOW = Date.UTC(2026, 5, 1, 12);
const NOW = PRACTICE_NOW;

/** Empty 9x9, Black to play: E5 best, C3 within a point, G7 2.5, J1 (the game's move) 7. */
export const practiceCard = (id: string, extra: Partial<PracticeCard> = {}): PracticeCard => ({
  id,
  positionKey: `key-${id}`,
  position: { boardSize: 9, setup: { black: [], white: [] }, moves: [], toPlay: 'black', rules: 'japanese', komi: 6.5, engineKomi: 6.5 },
  answers: [{ x: 4, y: 4, pointsLost: 0 }, { x: 2, y: 6, pointsLost: 0.6 }],
  candidates: [
    { x: 4, y: 4, pointsLost: 0 },
    { x: 2, y: 6, pointsLost: 0.6 },
    { x: 6, y: 2, pointsLost: 2.5 },
    { x: 8, y: 8, pointsLost: 7 },
  ],
  bestScoreLead: 2,
  line: ['E5', 'C3', 'G7'],
  played: { x: 8, y: 8, pointsLost: 7 },
  source: { title: 'Club league, round 3', date: '2026-05-30', moveNumber: 41 },
  origin: 'drill',
  tags: ['drill', '9x9', 'black'],
  createdAt: NOW,
  updatedAt: NOW,
  schedule: { box: 0, dueAt: NOW, reviews: 0, lapses: 0, lastReviewedAt: null, lastOutcome: null },
  ...extra,
});

