// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { PwaInstallBanner } from '../src/components/PwaInstallBanner';
import { openDialog } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import {
  getPwaInstallEngaged,
  markPwaInstallEngaged,
  PWA_INSTALL_DISMISSED_KEY,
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
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { pasteText, preloadLayout, settle } from './helpers/renderLayout';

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

/** The browser's offer to install, as Chrome fires it on load. */
function offerInstallFromBrowser() {
  const prompt = vi.fn(async () => undefined);
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return prompt;
}

const installCard = () => screen.queryByText('Install Web KaTrain');
const iosInstallCard = () => screen.queryByText('Install on iPhone or iPad');

describe('install card wiring', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('holds the browser prompt until use is recorded, then offers it', async () => {
    render(<PwaInstallBanner />);
    const prompt = offerInstallFromBrowser();
    expect(installCard()).toBeNull();

    act(() => {
      markPwaInstallEngaged();
    });
    expect(installCard()).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Install/ }));
    });
    // The prompt kept from the load is the one shown.
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('keeps a dismissal final, whatever use follows', () => {
    localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, 'true');
    render(<PwaInstallBanner />);
    offerInstallFromBrowser();
    act(() => {
      markPwaInstallEngaged();
    });
    expect(installCard()).toBeNull();
  });

  it('offers the iPhone card at load only to someone who has used the app and not dismissed it', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    );
    const first = render(<PwaInstallBanner />);
    expect(iosInstallCard()).toBeNull();
    first.unmount();

    localStorage.setItem(PWA_INSTALL_ENGAGED_KEY, 'true');
    const used = render(<PwaInstallBanner />);
    expect(iosInstallCard()).not.toBeNull();
    used.unmount();

    localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, 'true');
    render(<PwaInstallBanner />);
    expect(iosInstallCard()).toBeNull();
  });
});

describe('install card engagement in the app', () => {
  beforeAll(preloadLayout, 60_000);

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    useGameStore.getState().resetGame();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const renderApp = async () => {
    let result!: ReturnType<typeof render>;
    await act(async () => {
      result = render(<App />);
    });
    await settle();
    return result;
  };

  it('counts opening a game file, and brings up the install card the browser offered', async () => {
    const app = await renderApp();
    offerInstallFromBrowser();
    expect(getPwaInstallEngaged()).toBe(false);

    const input = app.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['(;GM[1]FF[4]SZ[19];B[pd])'], 'game.sgf')] } });
    });
    await waitFor(() => expect(getPwaInstallEngaged()).toBe(true));
    expect(installCard()).not.toBeNull();
  });

  it('counts a pasted game', async () => {
    await renderApp();
    await act(async () => {
      pasteText('(;GM[1]FF[4]SZ[19];B[pd];W[dp])');
    });
    await waitFor(() => expect(getPwaInstallEngaged()).toBe(true));
  });

  it('counts saving a game, but not starting a new one', async () => {
    const app = await renderApp();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:game');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    act(() => {
      openDialog('newGame', {});
    });
    const newGame = await screen.findByRole('dialog', { name: 'New game' }, { timeout: 10_000 });
    await act(async () => {
      fireEvent.click(within(newGame).getByRole('button', { name: 'Start' }));
    });
    await settle();
    expect(screen.queryByRole('dialog', { name: 'New game' })).toBeNull();
    expect(getPwaInstallEngaged()).toBe(false);

    await act(async () => {
      fireEvent.click(app.getAllByTitle('Save SGF')[0]!);
    });
    await waitFor(() => expect(getPwaInstallEngaged()).toBe(true));
  });

  it('counts a game’s worth of new moves played on the board', async () => {
    await renderApp();
    act(() => {
      for (let i = 0; i < PWA_INSTALL_ENGAGEMENT_MOVES - 1; i += 1) {
        useGameStore.getState().playMove(i % 19, 2 * Math.floor(i / 19));
      }
    });
    expect(getPwaInstallEngaged()).toBe(false);
    act(() => {
      useGameStore.getState().playMove(18, 18);
    });
    expect(getPwaInstallEngaged()).toBe(true);
  });
});
