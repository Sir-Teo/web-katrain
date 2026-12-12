import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardState, Player } from '../src/types';
import { isKataGoCanceledError } from '../src/engine/katago/canceled';
import {
  KataGoRemoteClient,
  describeBridgeUrl,
  disposeRemoteKataGoClient,
  getRemoteKataGoClient,
  probeKataGoBridge,
  validateBridgeUrl,
  type BridgeSocket,
} from '../src/engine/katago/remoteClient';
import { getKataGoEngineSource, setKataGoEngineSource } from '../src/engine/katago/engineSource';
import { getKataGoEngineClient } from '../src/engine/katago/client';
import recordings from './fixtures/katagoAnalysisRecordings.json';

const URL_WITH_TOKEN = 'ws://127.0.0.1:41950/?token=secret-token-value-123';

/** Stands in for the browser WebSocket and records what the client sends. */
class FakeSocket implements BridgeSocket {
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    this.readyState = 3;
  }

  /** The bridge accepted the page and said hello. */
  accept(hello: Record<string, unknown> = {}) {
    this.readyState = 1;
    this.onopen?.({});
    this.receive({ bridge: 'hello', protocol: 1, ready: true, model: 'kata1-b18c384nbt.bin.gz', humanModel: false, ...hello });
  }

  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** The bridge or the network ended the connection. */
  end(code: number, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  queries() {
    return this.sent.filter((message) => message.action === undefined);
  }

  last(action?: string) {
    return [...this.sent].reverse().find((message) => message.action === action)!;
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const client = new KataGoRemoteClient(URL_WITH_TOKEN, {
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  return { client, sockets, socket: () => sockets[sockets.length - 1]! };
}

const emptyBoard = (size: number): BoardState => Array.from({ length: size }, () => Array<Player | null>(size).fill(null));

const position19 = () => {
  const board = emptyBoard(19);
  board[3]![15] = 'black';
  board[15]![3] = 'white';
  board[15]![15] = 'black';
  const previousBoard = board.map((row) => [...row]);
  previousBoard[15]![15] = null;
  const previousPreviousBoard = previousBoard.map((row) => [...row]);
  previousPreviousBoard[15]![3] = null;
  return {
    board,
    previousBoard,
    previousPreviousBoard,
    currentPlayer: 'white' as const,
    moveHistory: [
      { x: 15, y: 3, player: 'black' as const },
      { x: 3, y: 15, player: 'white' as const },
      { x: 15, y: 15, player: 'black' as const },
    ],
    komi: 6.5,
    rules: 'japanese' as const,
    visits: 24,
    analysisPvLen: 3,
  };
};

function abortable() {
  const listeners = new Set<() => void>();
  return {
    signal: {
      aborted: false,
      addAbortListener(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    abort() {
      this.signal.aborted = true;
      for (const listener of listeners) listener();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  disposeRemoteKataGoClient();
  setKataGoEngineSource('browser', '');
  vi.restoreAllMocks();
});

describe('remote KataGo client', () => {
  it('routes out-of-order multi-turn finals back to their requested positions', async () => {
    const { client, socket } = setup();
    const last = position19();
    const first = { ...last, board: last.previousPreviousBoard, previousBoard: emptyBoard(19), moveHistory: last.moveHistory.slice(0, 1) };
    const result = client.analyzeGroup({ entries: [last, first] });
    socket().accept();
    await flush();
    expect(socket().queries()).toHaveLength(1);
    const query = socket().queries()[0]!;
    expect(query).toMatchObject({ analyzeTurns: [3, 1], priorities: [0, -1], moves: [['B', 'Q16'], ['W', 'D4'], ['B', 'Q4']] });
    const send = (turnNumber: number, visits: number, isDuringSearch = false) => socket().receive({
      id: query.id, turnNumber, isDuringSearch, rootInfo: { visits, utility: -0.1, weight: 22, thisHash: 'a' },
    });
    send(3, 2, true);
    send(1, 24);
    send(3, 18);
    expect((await result).map((a) => [a.rootVisits, a.rootUtility, a.rootWeight, a.thisHash])).toEqual([[18, -0.1, 22, 'a'], [24, -0.1, 22, 'a']]);
  });

  it('connects, reports progress and resolves with the converted analysis', async () => {
    const { client, socket } = setup();
    const progress = vi.fn();
    const pending = client.analyze({ ...position19(), analysisGroup: 'interactive', reportDuringSearchEveryMs: 100, onProgress: progress });
    socket().accept();
    await flush();

    const [query] = socket().queries();
    expect(query).toMatchObject({
      moves: [['B', 'Q16'], ['W', 'D4'], ['B', 'Q4']],
      komi: 6.5,
      maxVisits: 24,
      reportDuringSearchEvery: 0.1,
      priority: 10,
      overrideSettings: { reportAnalysisWinratesAs: 'BLACK' },
    });

    const recorded = recordings.black.w19;
    socket().receive({ ...recorded, id: query!.id, isDuringSearch: true });
    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress.mock.calls[0]![0].rootWinRate).toBeCloseTo(0.496373572, 8);
    socket().receive({ ...recorded, id: query!.id });
    const result = await pending;
    expect(result.rootScoreLead).toBeCloseTo(0.0385713863, 8);
    expect(result.moves.map((m) => [m.x, m.y])).toEqual([[3, 2], [2, 3], [3, 3]]);
  });

  it('reports the native backend and the network KataGo names', async () => {
    const { client, socket } = setup();
    expect(client.getEngineInfo()).toEqual({ backend: 'katago (native)', modelName: null, backendNote: null });
    const connected = client.init();
    socket().accept();
    await connected;
    // The bridge's file name stands in until KataGo answers.
    expect(client.getEngineInfo().modelName).toBe('kata1-b18c384nbt');
    socket().receive({ id: socket().last('query_version').id, action: 'query_version', version: '1.16.4' });
    socket().receive({
      id: socket().last('query_models').id,
      action: 'query_models',
      models: [
        { name: 'human.bin.gz', internalName: 'b18c384nbt-humanv0', usesHumanSLProfile: true },
        { name: 'main.bin.gz', internalName: 'kata1-b28c512nbt-s1234', usesHumanSLProfile: false },
      ],
    });
    await flush();
    expect(client.getEngineInfo()).toEqual({ backend: 'katago (native)', modelName: 'kata1-b28c512nbt-s1234', backendNote: null });
  });

  it('cancels with KataGo’s terminate action', async () => {
    const { client, socket } = setup();
    const control = abortable();
    const pending = client.analyze({ ...position19(), signal: control.signal });
    socket().accept();
    await flush();
    const id = socket().queries()[0]!.id;
    control.abort();
    await expect(pending).rejects.toSatisfy(isKataGoCanceledError);
    expect(socket().last('terminate')).toMatchObject({ action: 'terminate', terminateId: id });
    // KataGo's late answer for the stopped search is ignored.
    socket().receive({ id, isDuringSearch: false, noResults: true });
  });

  it('replaces an older request in the same group', async () => {
    const { client, socket } = setup();
    const first = client.analyze({ ...position19(), analysisGroup: 'interactive' });
    const firstOutcome = first.catch((err: unknown) => err);
    socket().accept();
    await flush();
    const second = client.analyze({ ...position19(), analysisGroup: 'interactive' });
    const background = client.analyze({ ...position19(), analysisGroup: 'background' });
    await flush();
    expect(isKataGoCanceledError(await firstOutcome)).toBe(true);
    const [firstQuery, secondQuery, backgroundQuery] = socket().queries();
    expect(socket().last('terminate').terminateId).toBe(firstQuery!.id);
    socket().receive({ ...recordings.black.w19, id: secondQuery!.id });
    socket().receive({ ...recordings.black.w19, id: backgroundQuery!.id });
    await expect(second).resolves.toMatchObject({ rootVisits: 24 });
    await expect(background).resolves.toMatchObject({ rootVisits: 24 });
  });

  it('retries a history KataGo refuses as the bare position', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    const first = socket().queries()[0]!;
    socket().receive({ id: first.id, error: 'Illegal move 2: D4', field: 'moves' });
    const retry = socket().queries()[1]!;
    expect(retry.id).not.toBe(first.id);
    expect(retry).toMatchObject({ moves: [], initialPlayer: 'W' });
    expect(retry.initialStones).toHaveLength(3);
    socket().receive({ id: retry.id, field: 'rules', warning: 'Using adjusted rules' });
    socket().receive({ ...recordings.black.w19, id: retry.id });
    const result = await pending;
    expect(result.rootVisits).toBe(24);
    expect(result.engineWarning).toContain('shorter move history');
    expect(result.engineWarning).toContain('Using adjusted rules');
  });

  it('reports other KataGo errors as engine errors', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    socket().receive({ id: socket().queries()[0]!.id, error: 'Board size not supported', field: 'boardXSize' });
    await expect(pending).rejects.toThrow('KataGo rejected the analysis request: Board size not supported');
  });

  it('settles a search KataGo ended without results as canceled', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    socket().receive({ id: socket().queries()[0]!.id, isDuringSearch: false, noResults: true });
    await expect(pending).rejects.toSatisfy(isKataGoCanceledError);
  });

  it('evaluates positions as one-visit queries using the raw network values', async () => {
    const { client, socket } = setup();
    const empty = { board: emptyBoard(9), currentPlayer: 'black' as const, moveHistory: [], komi: 7 };
    const pending = client.evaluateBatch({ positions: [empty, { ...empty, komi: 5.5 }], rules: 'chinese' });
    socket().accept();
    await flush();
    await flush();
    const queries = socket().queries();
    expect(queries).toHaveLength(2);
    expect(queries.map((q) => [q.maxVisits, q.komi, q.rules])).toEqual([[1, 7, 'chinese'], [1, 5.5, 'chinese']]);
    socket().receive({ id: queries[1]!.id, rootInfo: { currentPlayer: 'B', rawWinrate: 0.4, rawLead: -1, rawScoreSelfplay: -1.5, rawScoreSelfplayStdev: 9 } });
    socket().receive({ id: queries[0]!.id, rootInfo: { currentPlayer: 'B', rawWinrate: 0.6, rawLead: 2, rawScoreSelfplay: 2.5, rawScoreSelfplayStdev: 10 } });
    await expect(pending).resolves.toEqual([
      { rootWinRate: 0.6, rootScoreLead: 2, rootScoreSelfplay: 2.5, rootScoreStdev: 10 },
      { rootWinRate: 0.4, rootScoreLead: -1, rootScoreSelfplay: -1.5, rootScoreStdev: 9 },
    ]);
  });

  it('warns once when a human profile is asked of a bridge without a human net', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, socket } = setup();
    const human = { ...position19(), humanModelUrl: 'h.bin.gz', humanSlProfile: 'rank_3d' };
    const first = client.analyze(human);
    socket().accept();
    await flush();
    expect(socket().queries()[0]!.overrideSettings).not.toHaveProperty('humanSLProfile');
    socket().receive({ ...recordings.black.w19, id: socket().queries()[0]!.id });
    await first;
    const second = client.analyze(human);
    await flush();
    socket().receive({ ...recordings.black.w19, id: socket().queries()[1]!.id });
    await second;
    expect(warn.mock.calls.filter(([text]) => String(text).includes('without a human model'))).toHaveLength(1);
  });
});

describe('remote KataGo connection failures', () => {
  it('says how to start the bridge when nothing answers, without showing the token', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().end(1006);
    const error = await pending.then(() => new Error('resolved'), (err: Error) => err);
    expect(error.message).toBe(
      'Could not reach the KataGo bridge at ws://127.0.0.1:41950. Start it with "node scripts/katago-bridge.mjs" (see docs/engine.md), or switch back to the browser engine in Settings.'
    );
    expect(error.message).not.toContain('secret-token');
  });

  it('explains a rejected token', async () => {
    const { client, socket } = setup();
    const pending = client.init();
    socket().end(4401, 'bad token');
    await expect(pending).rejects.toThrow('rejected the token in the URL. Copy the full URL the bridge printed when it started.');
  });

  it('explains a page origin the bridge does not accept', async () => {
    const { client, socket } = setup();
    const pending = client.init();
    socket().end(4403, 'origin not allowed');
    await expect(pending).rejects.toThrow(/does not accept connections from .*--allow-origin/);
  });

  it('fails running requests when the connection drops, and reconnects on the next one', async () => {
    const { client, sockets, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    socket().end(1006);
    await expect(pending).rejects.toThrow(
      'Lost the connection to the KataGo bridge at ws://127.0.0.1:41950. Restart the bridge, or switch back to the browser engine in Settings.'
    );
    const next = client.analyze(position19());
    expect(sockets).toHaveLength(2);
    socket().accept();
    await flush();
    socket().receive({ ...recordings.black.w19, id: socket().queries()[0]!.id });
    await expect(next).resolves.toMatchObject({ rootVisits: 24 });
  });

  it('passes on why KataGo stopped', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    socket().receive({ bridge: 'error', message: 'KataGo exited (code 1): Could not open model file.' });
    socket().end(4500, 'KataGo exited (code 1)');
    await expect(pending).rejects.toThrow(
      "KataGo stopped running behind the bridge at ws://127.0.0.1:41950: KataGo exited (code 1): Could not open model file. Check the bridge's terminal, then restart it."
    );
  });

  it('cancels outstanding requests when disposed', async () => {
    const { client, socket } = setup();
    const pending = client.analyze(position19());
    socket().accept();
    await flush();
    client.dispose();
    await expect(pending).rejects.toSatisfy(isKataGoCanceledError);
    expect(socket().closedWith?.code).toBe(1000);
  });

  it('checks the URL before trying it', () => {
    expect(validateBridgeUrl('')).toMatch(/Paste the URL/);
    expect(validateBridgeUrl('not a url')).toMatch(/not a valid address/);
    expect(validateBridgeUrl('http://127.0.0.1:41950/?token=x')).toMatch(/must start with ws:\/\//);
    expect(validateBridgeUrl(URL_WITH_TOKEN)).toBeNull();
    expect(describeBridgeUrl(URL_WITH_TOKEN)).toBe('ws://127.0.0.1:41950');
  });
});

describe('testing the connection', () => {
  it('reports KataGo’s version and network, then closes the trial connection', async () => {
    const sockets: FakeSocket[] = [];
    const probing = probeKataGoBridge(URL_WITH_TOKEN, {
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    const socket = sockets[0]!;
    socket.accept({ humanModel: true });
    await flush();
    for (const message of [...socket.sent]) {
      if (message.action === 'query_version') socket.receive({ id: message.id, action: 'query_version', version: '1.16.4' });
      if (message.action === 'query_models') socket.receive({ id: message.id, action: 'query_models', models: [{ name: 'net.bin.gz', internalName: 'kata1-b18' }] });
    }
    await expect(probing).resolves.toEqual({ ready: true, version: '1.16.4', modelName: 'kata1-b18', humanModel: true });
    expect(socket.closedWith?.code).toBe(1000);
  });

  it('says when KataGo is still loading', async () => {
    const sockets: FakeSocket[] = [];
    const probing = probeKataGoBridge(URL_WITH_TOKEN, {
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    sockets[0]!.accept({ ready: false });
    await expect(probing).resolves.toMatchObject({ ready: false, modelName: 'kata1-b18c384nbt' });
  });
});

describe('choosing the engine', () => {
  it('routes to the bridge only while the local engine is selected', () => {
    expect(getKataGoEngineSource()).toEqual({ kind: 'browser' });
    setKataGoEngineSource('local', ` ${URL_WITH_TOKEN} `);
    const remote = getKataGoEngineClient();
    expect(remote).toBeInstanceOf(KataGoRemoteClient);
    expect(remote.getEngineInfo().backend).toBe('katago (native)');
    expect(getKataGoEngineClient()).toBe(remote);
    expect(getRemoteKataGoClient(URL_WITH_TOKEN)).toBe(remote);

    setKataGoEngineSource('local', 'ws://127.0.0.1:41951/?token=other-token-value-123');
    const moved = getKataGoEngineClient();
    expect(moved).not.toBe(remote);
    expect((moved as KataGoRemoteClient).url).toBe('ws://127.0.0.1:41951/?token=other-token-value-123');
  });
});
