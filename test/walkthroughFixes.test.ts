import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nextUntitledGameName, createLibraryItem, createLibraryFolder } from '../src/utils/library';

const read = (path: string) => readFileSync(path, 'utf8');

describe('resigning against the engine', () => {
  const layout = read('src/components/Layout.tsx');
  const handler = layout.slice(layout.indexOf('const handleResign = () => {'), layout.indexOf('const handlePlayFromHere'));

  it('resigns for the human even while the engine is thinking', () => {
    // Reading the side to move resigned for the engine mid-think: "White
    // resigns, B+R", a win recorded for the player who gave up.
    expect(handler).toContain("st.isAiPlaying && st.aiColor ? (st.aiColor === 'black' ? 'white' : 'black') : currentPlayer");
  });

  it('does not offer to resign a game that already has its result', () => {
    expect(handler).toMatch(/const recorded = st\.currentNode\.endState \|\| readRecordedResult\(st\.rootNode\.properties\?\.RE\?\.\[0\]\);\s*if \(recorded\) \{/);
  });
});

describe('library dialogs', () => {
  it('consume the Enter that submits them', () => {
    // It went on to the button focus returned to and reopened the dialog; a
    // second Enter saved a duplicate game.
    expect(read('src/components/LibraryPanel.tsx')).toMatch(/if \(e\.key === 'Enter'\) \{\s*(?:\/\/[^\n]*\n\s*)*e\.preventDefault\(\);\s*submit\(\);/);
    expect(read('src/components/SaveToLibraryDialog.tsx')).toMatch(/if \(event\.key === 'Enter'\) \{\s*(?:\/\/[^\n]*\n\s*)*event\.preventDefault\(\);\s*void submit\(\);/);
  });

  it('number untitled games after the player\'s own, not every library item', () => {
    const famous = createLibraryFolder('Famous Games');
    const bundled = Array.from({ length: 7 }, (_, i) => createLibraryItem(`Pro game ${i}`, '(;GM[1])', famous.id));
    expect(nextUntitledGameName([famous, ...bundled])).toBe('Game 1');
    expect(nextUntitledGameName([famous, ...bundled, createLibraryItem('Game 3', '(;GM[1])')])).toBe('Game 4');
  });
});

describe('desktop move rail', () => {
  it('drops the "Move" label before a two-digit count can wrap it', () => {
    expect(read('src/components/dashboard/dashboard.css')).toMatch(/@container boardcol \(max-width: 940px\) \{\s*\.wk-dashboard \.move-counter \.mc-label \{ display: none; \}/);
  });
});

describe('coach candidate wording', () => {
  it('says what a move costs, not how far it is behind the top candidate', () => {
    // pointsLost is measured against the position, so "0.3 points behind the
    // best move" sat beside a move 1.9 points better.
    const list = read('src/components/CandidateMoveList.tsx');
    expect(list).not.toContain('points behind the best move`');
    expect(list).not.toContain("the engine's top choice`");
    expect(list).toContain("translate(locale, 'candidates.coach.cost', { quality, points: lost.toFixed(1) })");
    expect(read('src/i18n/messages/en.ts')).toContain("costs about {points} points by the engine's estimate");
  });
});

describe('a clock chosen for a new game', () => {
  it('starts running with the game', () => {
    // Every game started paused, and phones under 430px hide the only start
    // control: a "5 × 30s" game never spent a second.
    expect(read('src/components/Layout.tsx')).toContain('...(timerEnabled && !setupPosition.enabled ? { timerPaused: false } : {}),');
  });
});
