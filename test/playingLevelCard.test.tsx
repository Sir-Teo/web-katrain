import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PlayingLevelView, type PlayingLevelViewProps } from '../src/components/PlayingLevelCard';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { RANK_ESTIMATE_GRID, describeRankEstimate, estimateRank } from '../src/utils/rankEstimate';

const noop = () => undefined;
const curve = (peak: number, moves = 30) => ({
  grid: RANK_ESTIMATE_GRID,
  logLikelihood: RANK_ESTIMATE_GRID.map((g) => -(((g - peak) / 4) ** 2)),
  moves,
});

const render = (over: Partial<PlayingLevelViewProps>) =>
  renderToStaticMarkup(
    <PlayingLevelView
      playerNames={{ black: 'Student', white: 'Rival' }}
      state={{ kind: 'idle' }}
      humanNetReady={false}
      onGpu={false}
      savedIds={new Set()}
      idFor={(p) => `game:${p}`}
      history={{ estimate: null, games: 0 }}
      botProfile={null}
      onStart={noop}
      onCancel={noop}
      onToggleMine={noop}
      onMatchBot={noop}
      {...over}
    />,
  );

describe('playing level card', () => {
  it('says what it does, that it is not a rating, and what starting costs', () => {
    const html = render({});
    expect(html).toContain('not a rating');
    expect(html).toContain('Estimate levels');
    expect(html).toMatch(/Downloads the human-style net \(~\d+ MB\)/);
    expect(html).toContain('a few minutes without a GPU');
    expect(render({ humanNetReady: true, onGpu: true })).not.toContain('Downloads');
  });

  it('shows progress with a way out while it runs', () => {
    const html = render({ state: { kind: 'running', done: 12, total: 60 } });
    expect(html).toContain('Scoring moves: 12 of 60');
    expect(html).toContain('Cancel');
    expect(html).not.toContain('Estimate levels');
  });

  it('gives each side a reading and lets the player keep theirs', () => {
    const html = render({
      state: { kind: 'done', curves: { black: curve(14), white: curve(14, 5) } },
      savedIds: new Set(['game:black']),
    });
    expect(html).toContain('Student</span> <span class="text-[var(--ui-text-muted)]">plays like about 5k (11k to 2d), from 30 moves');
    expect(html).toContain('Rival</span> <span class="text-[var(--ui-text-muted)]">played too few moves to say');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Kept as mine');
  });

  it('reads kept games together and offers to match the bot', () => {
    const estimate = estimateRank(curve(14, 90))!;
    const html = render({ history: { estimate, games: 3 } });
    expect(html).toContain('Your games kept here (3) read together as about 5k');
    expect(html).toContain('Match the human-style bot to it');
    const matched = render({ history: { estimate, games: 3 }, botProfile: 'rank_5k' });
    expect(matched).toContain('The human-style bot plays at your level');
  });

  it('shows an error with a retry', () => {
    const html = render({ state: { kind: 'error', message: 'Could not estimate levels: offline' } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Try again');
  });
});

describe('playing level card in another language', () => {
  const setStoredLocale = (appLocale: AppLocaleId) =>
    useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

  beforeAll(async () => {
    await Promise.all((['ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
  });
  afterEach(() => setStoredLocale('en'));

  it('explains itself and reads each side in the reader’s language', () => {
    setStoredLocale('ja');
    expect(render({})).toContain('レーティングではありません');
    const html = render({
      state: { kind: 'done', curves: { black: curve(14), white: curve(14, 5) } },
      savedIds: new Set(['game:black']),
    });
    expect(html).toContain('約5級（11級～2段）の打ち方（30 手から判定）');
    expect(html).toContain('着手が少なすぎて判定できません');
    expect(html).toContain('自分の対局として保存済み');
    expect(html).not.toContain('plays like');
  });

  it('counts kept games and offers the bot in Korean', () => {
    setStoredLocale('ko');
    const estimate = estimateRank(curve(14))!;
    expect(render({ history: { estimate: null, games: 2 } })).toContain('2판을 저장했지만');
    const html = render({ history: { estimate, games: 3 } });
    expect(html).toContain('여기 저장한 내 대국 3판을 합치면 약 5급(11급~2단) 수준입니다.');
    expect(html).toContain('사람 같은 AI를 이 수준에 맞추기');
    expect(render({ state: { kind: 'running', done: 12, total: 60 } })).toContain('수 평가 중: 12/60');
  });

  it('keeps the English reading word for word', () => {
    const estimate = estimateRank(curve(14))!;
    expect(describeRankEstimate(estimate)).toBe(describeRankEstimate(estimate, 'en'));
    expect(describeRankEstimate(estimate, 'ko')).toBe('약 5급(11급~2단)');
  });
});
