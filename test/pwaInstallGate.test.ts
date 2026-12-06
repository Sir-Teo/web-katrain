import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  getPwaInstallEngaged,
  markPwaInstallEngaged,
  PWA_INSTALL_ENGAGED_EVENT,
  PWA_INSTALL_ENGAGED_KEY,
  PWA_INSTALL_ENGAGEMENT_MOVES,
  shouldOfferPwaInstall,
} from '../src/utils/pwa';
import {
  createPwaEngagementTracker,
  isGameAnalysisFinished,
  isNewMovePlayed,
  type PwaEngagementSnapshot,
} from '../src/utils/pwaEngagement';

function makeStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

function makeTarget() {
  const events: string[] = [];
  return {
    events,
    dispatchEvent: (event: Event) => {
      events.push(event.type);
      return true;
    },
  };
}

type TestNode = { parent: TestNode | null };

function makeGame() {
  const root: TestNode = { parent: null };
  let state: PwaEngagementSnapshot = {
    rootNode: root,
    currentNode: root,
    treeVersion: 0,
    isGameAnalysisRunning: false,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
  };
  const history: TestNode[] = [root];
  return {
    get state() {
      return state;
    },
    /** A new move: a new child of the current node, and a tree change. */
    play(): [PwaEngagementSnapshot, PwaEngagementSnapshot] {
      const prev = state;
      const node: TestNode = { parent: prev.currentNode as TestNode };
      history.push(node);
      state = { ...prev, currentNode: node, treeVersion: prev.treeVersion + 1 };
      return [state, prev];
    },
    /** Stepping back and forward through moves that already exist. */
    back(): [PwaEngagementSnapshot, PwaEngagementSnapshot] {
      const prev = state;
      state = { ...prev, currentNode: (prev.currentNode as TestNode).parent ?? prev.currentNode };
      return [state, prev];
    },
    forwardTo(node: TestNode): [PwaEngagementSnapshot, PwaEngagementSnapshot] {
      const prev = state;
      state = { ...prev, currentNode: node };
      return [state, prev];
    },
    history,
    /** Opening another game: a new root, with its moves already in it. */
    load(): [PwaEngagementSnapshot, PwaEngagementSnapshot] {
      const prev = state;
      const newRoot: TestNode = { parent: null };
      const child: TestNode = { parent: newRoot };
      state = { ...prev, rootNode: newRoot, currentNode: child, treeVersion: prev.treeVersion + 1 };
      return [state, prev];
    },
    set(patch: Partial<PwaEngagementSnapshot>): [PwaEngagementSnapshot, PwaEngagementSnapshot] {
      const prev = state;
      state = { ...prev, ...patch };
      return [state, prev];
    },
  };
}

describe('install card gate', () => {
  it('offers installation only after the app has been used, and never after a dismissal or once installed', () => {
    expect(shouldOfferPwaInstall({ engaged: false, dismissed: false, standalone: false })).toBe(false);
    expect(shouldOfferPwaInstall({ engaged: true, dismissed: false, standalone: false })).toBe(true);
    expect(shouldOfferPwaInstall({ engaged: true, dismissed: true, standalone: false })).toBe(false);
    expect(shouldOfferPwaInstall({ engaged: true, dismissed: false, standalone: true })).toBe(false);
  });

  it('records use once, and tells the card the first time only', () => {
    const storage = makeStorage();
    const target = makeTarget();

    expect(getPwaInstallEngaged(storage)).toBe(false);
    expect(markPwaInstallEngaged(storage, target)).toBe(true);
    expect(storage.values.get(PWA_INSTALL_ENGAGED_KEY)).toBe('true');
    expect(getPwaInstallEngaged(storage)).toBe(true);
    expect(target.events).toEqual([PWA_INSTALL_ENGAGED_EVENT]);

    expect(markPwaInstallEngaged(storage, target)).toBe(false);
    expect(target.events).toHaveLength(1);
  });

  it('records nothing and tells no one without storage', () => {
    const target = makeTarget();
    expect(markPwaInstallEngaged(null, target)).toBe(false);
    expect(target.events).toEqual([]);

    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    expect(markPwaInstallEngaged(failing, target)).toBe(false);
    expect(target.events).toEqual([]);
  });

  it('keeps the dismissal key separate from the engagement key', () => {
    const storage = makeStorage();
    markPwaInstallEngaged(storage, makeTarget());
    expect([...storage.values.keys()]).toEqual([PWA_INSTALL_ENGAGED_KEY]);
  });
});

describe('engagement from the game store', () => {
  it('counts a new move but not stepping through existing ones', () => {
    const game = makeGame();
    const [afterPlay, beforePlay] = game.play();
    expect(isNewMovePlayed(afterPlay, beforePlay)).toBe(true);

    const [afterBack, beforeBack] = game.back();
    expect(isNewMovePlayed(afterBack, beforeBack)).toBe(false);

    const [afterForward, beforeForward] = game.forwardTo(game.history[1]!);
    expect(isNewMovePlayed(afterForward, beforeForward)).toBe(false);
  });

  it('does not count the moves a loaded game brings with it', () => {
    const game = makeGame();
    const [afterLoad, beforeLoad] = game.load();
    expect(isNewMovePlayed(afterLoad, beforeLoad)).toBe(false);
  });

  it('counts a whole-game review only when it runs to the end', () => {
    const game = makeGame();
    game.set({ isGameAnalysisRunning: true, gameAnalysisTotal: 40, gameAnalysisDone: 0 });

    const [stopped, running] = game.set({ isGameAnalysisRunning: false, gameAnalysisDone: 12 });
    expect(isGameAnalysisFinished(stopped, running)).toBe(false);

    game.set({ isGameAnalysisRunning: true, gameAnalysisDone: 12 });
    const [finished, last] = game.set({ isGameAnalysisRunning: false, gameAnalysisDone: 40 });
    expect(isGameAnalysisFinished(finished, last)).toBe(true);

    // A run over an empty game is not a review.
    const empty = makeGame();
    empty.set({ isGameAnalysisRunning: true });
    const [emptyDone, emptyRunning] = empty.set({ isGameAnalysisRunning: false });
    expect(isGameAnalysisFinished(emptyDone, emptyRunning)).toBe(false);
  });

  it('reports after the configured number of new moves, once', () => {
    const onEngaged = vi.fn();
    const track = createPwaEngagementTracker(onEngaged, 3);
    const game = makeGame();

    track(...game.play());
    track(...game.back());
    track(...game.forwardTo(game.history[1]!));
    track(...game.play());
    expect(onEngaged).not.toHaveBeenCalled();

    track(...game.play());
    expect(onEngaged).toHaveBeenCalledTimes(1);
    expect(onEngaged).toHaveBeenCalledWith('moves-played');

    track(...game.play());
    track(...game.play());
    expect(onEngaged).toHaveBeenCalledTimes(1);
  });

  it('reports a finished review straight away', () => {
    const onEngaged = vi.fn();
    const track = createPwaEngagementTracker(onEngaged);
    const game = makeGame();

    track(...game.set({ isGameAnalysisRunning: true, gameAnalysisTotal: 5 }));
    track(...game.set({ isGameAnalysisRunning: false, gameAnalysisDone: 5 }));
    expect(onEngaged).toHaveBeenCalledWith('analysis-finished');
  });

  it('asks for a real share of a short game by default', () => {
    expect(PWA_INSTALL_ENGAGEMENT_MOVES).toBeGreaterThanOrEqual(10);
    expect(PWA_INSTALL_ENGAGEMENT_MOVES).toBeLessThanOrEqual(40);
  });
});

describe('install card wiring', () => {
  it('holds the browser prompt until use is recorded, and keeps dismissal final', () => {
    const banner = readFileSync('src/components/PwaInstallBanner.tsx', 'utf8');

    expect(banner).toContain('deferredPromptRef.current = event as BeforeInstallPromptEvent;');
    expect(banner).toContain('window.addEventListener(PWA_INSTALL_ENGAGED_EVENT, offerInstall);');
    expect(banner).toContain('dismissed: getPwaInstallDismissed(),');
    expect(banner).toContain('isIosPwaInstallCandidate() && canOfferInstall()');
  });

  it('records saves and opened games where they happen', () => {
    const layout = readFileSync('src/components/Layout.tsx', 'utf8');
    const app = readFileSync('src/App.tsx', 'utf8');

    expect(app).toContain('usePwaInstallEngagement();');
    expect(layout).toContain('if (sgf !== undefined) markPwaInstallEngaged();');
    expect((layout.match(/markPwaInstallEngaged\(\);/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
});
