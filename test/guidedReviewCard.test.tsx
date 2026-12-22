import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GuidedReviewCard, type GuidedReviewCardActions } from '../src/components/GuidedReviewCard';
import {
  computeGuidedReviewSummary,
  createGuidedReviewSession,
  currentGuidedReviewMoment,
  goToGuidedReviewMoment,
  recordGuidedReviewAnswer,
  selectGuidedReviewMoments,
  stepGuidedReviewLine,
  type GuidedReviewSession,
} from '../src/utils/guidedReview';
import { drillVerdictText, gradeDrillGuess } from '../src/utils/mistakeDrill';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

/**
 * The card is drawn from the session alone, so the flow is walked here with
 * the same session functions the store calls, and each screen is checked for
 * what a newcomer has to see on it.
 */
const noop = () => undefined;
const actions: GuidedReviewCardActions = {
  begin: noop,
  goTo: noop,
  reveal: noop,
  retry: noop,
  resume: noop,
  stepLine: noop,
  stop: noop,
  setPlayer: noop,
  setCount: noop,
  setLevel: noop,
  stopAnalysis: noop,
  restartAnalysis: noop,
  drillMistakes: noop,
  openReport: noop,
};

/** Visible text, with markup dropped and the few entities React writes decoded. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
const normalise = (value: string) => value.replace(/'/g, '’').replace(/\s+/g, ' ');

const setUp = () => {
  const { root, nodes } = reviewedTwelveMoveGame();
  const args = { rootNode: root, activeBranchChildIds: {}, thresholds: DEFAULT_EVAL_THRESHOLDS };
  const moments = selectGuidedReviewMoments({ ...args, player: 'all', count: 3 });
  const summary = computeGuidedReviewSummary({ ...args, result: 'W+1.5' });
  const session = createGuidedReviewSession({ phase: 'summary', moments, readFirstBefore: false });
  return { nodes, summary, session };
};

const render = (
  session: GuidedReviewSession,
  extra: {
    onPosition?: boolean;
    summary?: ReturnType<typeof setUp>['summary'] | null;
    explanation?: string[];
    progress?: ComponentProps<typeof GuidedReviewCard>['progress'];
    preliminary?: boolean;
  } = {},
) =>
  renderToStaticMarkup(
    <GuidedReviewCard
      session={session}
      summary={extra.summary ?? null}
      playerNames={{ black: 'Student', white: 'Rival' }}
      studentLevel="1d"
      progress={extra.progress ?? { done: 4, total: 13 }}
      preliminary={extra.preliminary}
      onPosition={extra.onPosition ?? true}
      explanation={extra.explanation}
      actions={actions}
    />
  );

describe('the guided review card, from summary to finish', () => {
  it('opens on a summary of accuracy, band counts, tags and the moments to come', () => {
    const { summary, session } = setUp();
    const html = render(session, { summary });
    const visible = text(html);

    expect(html).toContain('data-guided-review="summary"');
    expect(visible).toContain('Student');
    expect(visible).toContain('Rival');
    expect(visible).toContain('Accuracy');
    for (const band of ['best', 'good', 'inaccuracy', 'mistake', 'blunder']) {
      expect(html).toContain(`data-guided-review-band="${band}"`);
      expect(html).toContain(`data-move-quality-icon="${band}"`);
    }
    expect(visible).toContain('Close game');
    expect(visible).toContain('3 key moments');
    expect(visible).toContain('Move 5');
    expect(visible).toContain('Move 8');
    expect(html).toContain('data-guided-review-start="true"');
    // The side filter is a set of toggles that say which one is on.
    expect(html).toMatch(/aria-pressed="true"[^>]*>Both</);
  });

  it('asks at the first moment without giving the answer away', () => {
    const { session: summary } = setUp();
    const session = goToGuidedReviewMoment(summary, 0);
    const html = render(session);
    const visible = text(html);

    expect(html).toContain('data-guided-review="moment"');
    expect(visible).toContain('Key moment 1 of 3 · Move 5, Black to play. What would you play?');
    expect(visible).toContain('Engine hints are hidden until you answer.');
    expect(visible).toContain('Show me');
    expect(visible).toContain('Skip');
    // Neither the engine's move nor the cost is on screen yet.
    expect(html).not.toContain('data-guided-review-cost');
    expect(visible).not.toContain('Q16');
  });

  it('counts Only moves and Misses beside the bands, with their own icons', () => {
    const { summary, session } = setUp();
    const html = render(session, { summary });
    for (const label of ['onlyMove', 'miss']) {
      expect(html).toContain(`data-guided-review-label="${label}"`);
      expect(html).toContain(`data-move-label-icon="${label}"`);
    }
    expect(text(html)).toContain('Only moves');
    expect(text(html)).toContain('Misses');
  });

  it('names a moment that let the opponent’s mistake go, once it is answered', () => {
    const { nodes, session: summary } = setUp();
    const labelled = { ...summary, moments: summary.moments.map((moment, index) => (index === 0 ? { ...moment, label: 'miss' as const } : moment)) };
    const asking = goToGuidedReviewMoment(labelled, 0);
    expect(render(asking)).not.toContain('data-guided-review-move-label');
    const moment = currentGuidedReviewMoment(asking)!;
    const verdict = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    const html = render(recordGuidedReviewAnswer(asking, { verdict, guess: { x: 15, y: 3 } }));
    expect(html).toContain('data-guided-review-move-label="miss"');
    expect(normalise(text(html))).toContain('Miss Let the opponent’s mistake go: gave back half or more of what it offered.');
  });

  it('explains the moment from engine facts only once it is answered', () => {
    const { nodes, session: summary } = setUp();
    const asking = goToGuidedReviewMoment(summary, 0);
    const explanation = ["After K10, White's best reply R5 captures the black stone at R4."];
    expect(render(asking, { explanation })).not.toContain('data-guided-review-explanation');
    const moment = currentGuidedReviewMoment(asking)!;
    const verdict = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    const answered = recordGuidedReviewAnswer(asking, { verdict, guess: { x: 15, y: 3 } });
    const html = render(answered, { explanation });
    expect(html).toContain('data-guided-review-explanation="true"');
    expect(text(html)).toContain(normalise(explanation[0]!));
  });

  it('says whether the moments are ordered for the level, and offers it only when it can', () => {
    const { session, summary } = setUp();
    expect(render(session, { summary })).not.toContain('data-guided-review-level-ranking');
    const done = render({ ...session, levelRanking: 'done' }, { summary });
    expect(text(done)).toContain('Mistakes a 9 dan player makes less often count for more here.');
    expect(done).not.toContain('Order for my level');
    const offered = renderToStaticMarkup(
      <GuidedReviewCard session={session} summary={summary} playerNames={{ black: 'Student', white: 'Rival' }} studentLevel="10k"
        progress={null} onPosition actions={{ ...actions, rankForLevel: noop }} />,
    );
    expect(text(offered)).toContain('can favour mistakes a 2 kyu player makes less often');
    expect(offered).toContain('Order for my level');
  });

  it('tells how often each level plays the move, after the answer and only when one of them does', () => {
    const { session } = setUp();
    const withChance = (own: number, stronger: number) => {
      const moments = session.moments.map((moment) => ({ ...moment, levelChance: { own, stronger } }));
      return goToGuidedReviewMoment({ ...session, moments, levelChances: { level: '10k', byNode: {} }, levelRanking: 'done' }, 0);
    };
    const shown = { verdict: null, guess: null };
    expect(render(withChance(0.3, 0.004))).not.toContain('data-guided-review-level-chance');
    expect(text(render(recordGuidedReviewAnswer(withChance(0.3, 0.004), shown))))
      .toContain('expects this move from 30% of 10 kyu players and under 1% of 2 kyu players.');
    expect(render(recordGuidedReviewAnswer(withChance(0.002, 0.001), shown))).not.toContain('data-guided-review-level-chance');
  });

  it('grades a guess with the drill’s grader, then shows the verdict and the cost', () => {
    const { nodes, session: summary } = setUp();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    const verdict = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict, guess: { x: 15, y: 3 } });
    const html = render(session);
    const visible = text(html);

    expect(verdict?.kind).toBe('best');
    expect(visible).toContain('Found it.');
    expect(visible).toContain(normalise(drillVerdictText(verdict!)));
    expect(html).toContain('data-guided-review-cost="true"');
    expect(visible).toContain('Black played K10 (Mistake): it gave up 5.0 points and 26% win rate.');
    expect(visible).toContain('Show line');
    expect(html).toMatch(/>Next<\/button>/);
    expect(visible).toContain('Try again');
  });

  it('shrinks to one row while the engine line is stepped', () => {
    const { nodes, session: summary } = setUp();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    session = recordGuidedReviewAnswer(session, {
      verdict: gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played),
      guess: { x: 15, y: 3 },
    });
    session = stepGuidedReviewLine(stepGuidedReviewLine(session, 1), 1);
    const html = render(session);
    const visible = text(html);

    expect(html).toContain('data-guided-review-line="true"');
    expect(visible).toContain('Line 2/3: D4');
    // The verdict and the cost have been read; the board needs the room.
    expect(html).not.toContain('data-guided-review-cost');
    expect(html).toContain('aria-label="Previous move of the engine line"');
    expect(html).toContain('aria-label="Hide engine line"');
  });

  it('says so plainly when the guess was not better', () => {
    const { nodes, session: summary } = setUp();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    const verdict = gradeDrillGuess(nodes[3]!, moment.played, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict, guess: moment.played });

    expect(text(render(session))).toContain('Not quite.');
  });

  it('moves on to the next moment, and to a finish screen after the last', () => {
    const { nodes, session: summary } = setUp();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    const verdict = gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played);
    session = recordGuidedReviewAnswer(session, { verdict, guess: { x: 15, y: 3 } });

    session = goToGuidedReviewMoment(session, session.index + 1);
    expect(text(render(session))).toContain('Key moment 2 of 3 · Move 8, White to play. What would you play?');

    session = goToGuidedReviewMoment(session, session.moments.length);
    const html = render(session);
    const visible = text(html);
    expect(html).toContain('data-guided-review="done"');
    expect(visible).toContain('Review complete. You found a better move at 1 of 3 key moments.');
    expect(visible).toContain('Found');
    expect(visible).toContain('Skipped');
    expect(visible).toContain('Drill all mistakes');
    expect(visible).toContain('Full report');
  });

  it('pauses rather than asking when the board is elsewhere', () => {
    const { session: summary } = setUp();
    const html = render(goToGuidedReviewMoment(summary, 1), { onPosition: false });
    const visible = text(html);

    expect(visible).toContain('Review paused at key moment 2 of 3.');
    expect(visible).toContain('Resume');
    expect(visible).not.toContain('What would you play?');
  });

  it('shows progress while the game is being analysed first', () => {
    const html = render(createGuidedReviewSession({ phase: 'analyzing', readFirstBefore: false }));

    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="4"');
    expect(html).toContain('aria-valuemax="13"');
    expect(text(html)).toContain('Stop and review what is done');
  });

  it('names the pass "Review game" is on while it analyses', () => {
    const session = createGuidedReviewSession({ phase: 'analyzing', readFirstBefore: false });
    const pass = text(render(session, { progress: { done: 40, total: 232, phase: 'pass' } }));
    expect(pass).toContain('First pass over every move — 40 of 232 positions');
    const deep = text(render(session, { progress: { done: 3, total: 20, phase: 'keyMoves' } }));
    expect(deep).toContain('Searching the key moves deeper — 3 of 20 positions');
  });

  it('says when some key moves have only the quick first pass', () => {
    const { summary, session } = setUp();
    expect(render(session, { summary })).not.toContain('data-guided-review-preliminary');
    const html = render(session, { summary, preliminary: true });
    expect(html).toContain('data-guided-review-preliminary="true"');
    expect(normalise(text(html))).toContain('Preliminary: some key moves have only the first pass’s quick search.');
    expect(text(html)).toContain('Search them deeper');
  });

  it('keeps every action a full touch target on phones', () => {
    const { nodes, session: summary } = setUp();
    let session = goToGuidedReviewMoment(summary, 0);
    const moment = currentGuidedReviewMoment(session)!;
    session = recordGuidedReviewAnswer(session, {
      verdict: gradeDrillGuess(nodes[3]!, { x: 15, y: 3 }, moment.pointsLost, moment.played),
      guess: { x: 15, y: 3 },
    });
    const html = render(session);
    const buttons = html.match(/<button[^>]*>/g) ?? [];

    expect(buttons.length).toBeGreaterThan(3);
    for (const button of buttons) expect(button).toMatch(/min-h-11|h-11/);
  });
});
