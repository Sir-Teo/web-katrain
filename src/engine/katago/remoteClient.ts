import { EMBEDDED_BACKEND } from './embeddedConfig';
import type { GameRules } from '../../types';
import type { KataGoAnalysisPayload } from './types';
import { KataGoCanceledError } from './canceled';
import { setNativeSession, NATIVE_KATAGO_BACKEND } from './engineSource';
import {
  buildKataGoAnalyzeQuery,
  buildKataGoEvalQuery,
  convertKataGoAnalysis,
  convertKataGoEval,
  type KataGoAnalysisQuery,
  type KataGoAnalysisResponse,
  type KataGoAnalyzeInput,
  type KataGoEvalResult,
  type KataGoPositionInput,
} from './remoteProtocol';

/**
 * Client for a native KataGo reached through scripts/katago-bridge.mjs.
 *
 * It answers the same four calls as the browser worker client (analyze,
 * evaluate, evaluateBatch, getEngineInfo), so the store does not know which
 * engine it is talking to. When the bridge cannot be reached every request fails
 * with a message saying so: the person chose the native engine, and quietly
 * answering from the much weaker browser net instead would misrepresent the
 * analysis they are reading.
 */


/** Close codes the bridge uses when it turns a connection away. */
const BRIDGE_CLOSE_BAD_TOKEN = 4401;
const BRIDGE_CLOSE_ORIGIN_NOT_ALLOWED = 4403;
const BRIDGE_CLOSE_ENGINE_EXITED = 4500;

const SHORTENED_HISTORY = 'KataGo used a shorter move history. Ko restrictions may be incomplete.';
const MISSING_HUMAN_MODEL = 'The bridge started without a human model. Restart it with --human-model to enable human policy.';

const CONNECT_TIMEOUT_MS = 8000;
const PROBE_TIMEOUT_MS = 8000;
const OPEN = 1;

/** The part of the browser WebSocket this client uses, so tests can stand in for it. */
export interface BridgeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
}

type BridgeSocketFactory = (url: string) => BridgeSocket;

interface BridgeHello {
  protocol: number;
  ready: boolean;
  model: string | null;
  humanModel: boolean;
}

export interface KataGoBridgeStatus {
  /** False while KataGo is still loading its network; queries wait for it. */
  ready: boolean;
  version: string | null;
  modelName: string | null;
  humanModel: boolean;
}

type RemoteAnalyzeArgs = KataGoAnalyzeInput & {
  signal?: { aborted: boolean; addAbortListener(listener: () => void): () => void };
  onProgress?: (analysis: KataGoAnalysisPayload) => void;
};

type RemoteEvaluateArgs = KataGoPositionInput & { rules?: GameRules; conservativePass?: boolean };

type PendingQuery = {
  /** Called with every message carrying this query's id; returns true once settled. */
  handle: (message: Record<string, unknown>) => boolean;
  reject: (error: Error) => void;
};

const defaultSocketFactory: BridgeSocketFactory = (url) => {
  if (typeof WebSocket === 'undefined') {
    throw new Error('This browser has no WebSocket support, so it cannot reach a local KataGo.');
  }
  return new WebSocket(url) as unknown as BridgeSocket;
};

/** The URL without its query string, so the token never reaches a notification. */
export function describeBridgeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return 'the configured address';
  }
}

/** Why a URL cannot be used, or null when it can. */
export function validateBridgeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return 'Paste the URL the KataGo bridge printed into Settings → AI/Engine → Local KataGo, or switch back to the browser engine.';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'The local KataGo URL is not a valid address. It should look like ws://127.0.0.1:41950/?token=…';
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return 'The local KataGo URL must start with ws:// (as printed by the bridge).';
  }
  return null;
}

const pageOrigin = (): string | null => {
  try {
    return typeof window !== 'undefined' && window.location ? window.location.origin : null;
  } catch {
    return null;
  }
};

function closeError(url: string, code: number | undefined, reason: string | undefined, connected: boolean): Error {
  const where = describeBridgeUrl(url);
  if (code === BRIDGE_CLOSE_BAD_TOKEN) {
    return new Error(`The KataGo bridge at ${where} rejected the token in the URL. Copy the full URL the bridge printed when it started.`);
  }
  if (code === BRIDGE_CLOSE_ORIGIN_NOT_ALLOWED) {
    const origin = pageOrigin();
    return new Error(
      origin
        ? `The KataGo bridge at ${where} does not accept connections from ${origin}. Restart it with --allow-origin ${origin}.`
        : `The KataGo bridge at ${where} does not accept connections from this page. Restart it with --allow-origin and this page's origin.`
    );
  }
  if (code === BRIDGE_CLOSE_ENGINE_EXITED) {
    // The bridge's reason is a sentence of its own; drop its full stop so this one reads as one.
    const detail = reason?.trim().replace(/[.\s]+$/, '');
    return new Error(`KataGo stopped running behind the bridge at ${where}${detail ? `: ${detail}` : ''}. Check the bridge's terminal, then restart it.`);
  }
  if (connected) {
    return new Error(`Lost the connection to the KataGo bridge at ${where}. Restart the bridge, or switch back to the browser engine in Settings.`);
  }
  return new Error(
    `Could not reach the KataGo bridge at ${where}. Start it with "node scripts/katago-bridge.mjs" (see docs/engine.md), or switch back to the browser engine in Settings.`
  );
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const modelNameFromPath = (path: string): string => {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.(?:bin|txt)(?:\.gz)?$/, '');
};

export class KataGoRemoteClient {
  readonly url: string;
  private readonly embedded: boolean;
  private readonly createSocket: BridgeSocketFactory;
  private socket: BridgeSocket | null = null;
  private connecting: Promise<void> | null = null;
  private hello: BridgeHello | null = null;
  private pending = new Map<string, PendingQuery>();
  private latestByGroup = new Map<'interactive' | 'background', string>();
  private nextId = 1;
  private modelName: string | null = null;
  private version: string | null = null;
  private lastBridgeError: string | null = null;
  private warnings = new Set<string>();
  private backendNote: string | null = null;
  private disposed = false;
  private cancelConnect?: () => void;
  private focusSupport?: Promise<boolean>;

  /** The master build and stable release can have the same version string.
   * Ask about a nonexistent target so the probe changes no live query. */
  private async checkExperimentalSupport(): Promise<void> {
    this.focusSupport ??= this.queryAction('set_focus', { targetId: '__capability_probe' }).then(() => true, () => false);
    if (!await this.focusSupport) throw new Error('This KataGo build lacks focus support. Use a compatible build or disable experimental search controls.');
  }

  constructor(url: string, options: { createSocket?: BridgeSocketFactory; embedded?: boolean } = {}) {
    this.embedded = options.embedded === true && !!options.createSocket;
    this.url = url.trim();
    this.createSocket = options.createSocket ?? defaultSocketFactory;
  }

  getEngineInfo(): { backend: string | null; modelName: string | null; backendNote: string | null } {
    return { backend: this.embedded ? EMBEDDED_BACKEND : NATIVE_KATAGO_BACKEND, modelName: this.modelName, backendNote: this.backendNote };
  }

  /** Connect now rather than on the first request. The model is KataGo's own, so its arguments are ignored. */
  init(): Promise<void> {
    return this.connect();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelConnect?.();
    if (shared === this) setNativeSession(this.url);
    this.failAll(new KataGoCanceledError('The local KataGo connection was closed'));
    const socket = this.socket;
    this.socket = null;
    this.hello = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      try {
        socket.close(1000, 'client closed');
      } catch {
        // Already closing; nothing left to release.
      }
    }
  }

  /** Connect and ask KataGo who it is: what "Test connection" shows. */
  async probe(timeoutMs = PROBE_TIMEOUT_MS): Promise<KataGoBridgeStatus> {
    await this.connect();
    const hello = this.hello!;
    if (hello.ready) {
      // Both answers arrive in order behind any queued work; give up on them
      // rather than on the connection if KataGo is busy.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      try {
        await Promise.race([Promise.all([this.queryVersion(), this.queryModels()]).catch(() => undefined), deadline]);
      } finally {
        clearTimeout(timer);
      }
    }
    return {
      ready: this.hello?.ready ?? hello.ready,
      version: this.version,
      modelName: this.modelName,
      humanModel: hello.humanModel,
    };
  }

  connect(): Promise<void> {
    if (this.disposed) return Promise.reject(new KataGoCanceledError('The local KataGo connection was closed'));
    if (this.socket && this.hello && this.socket.readyState === OPEN) return Promise.resolve();
    if (this.connecting) return this.connecting;
    const problem = !this.embedded && validateBridgeUrl(this.url);
    if (problem) return Promise.reject(new Error(problem));

    this.connecting = new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: BridgeSocket;
      // Only the socket's handlers and the timer below call this, and both exist
      // only once the timer does.
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        this.cancelConnect = undefined;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      try {
        socket = this.createSocket(this.url);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      this.socket = socket;
      this.hello = null;
      this.lastBridgeError = null;
      const timer = setTimeout(() => {
        settle(new Error(this.embedded ? 'The embedded KataGo engine timed out while loading the model.' : `The KataGo bridge at ${describeBridgeUrl(this.url)} did not answer. Check that it is running and that the URL matches what it printed.`));
        this.dropSocket(socket);
      }, this.embedded ? 180_000 : CONNECT_TIMEOUT_MS);

      this.cancelConnect = () => settle(new KataGoCanceledError());
      socket.onmessage = (event) => {
        const message = this.parse(event.data);
        if (!message) return;
        if (message.bridge === 'hello') {
          this.focusSupport = undefined;
          this.backendNote = null;
          this.warnings.clear();
          this.hello = {
            protocol: typeof message.protocol === 'number' ? message.protocol : 0,
            ready: message.ready === true,
            model: typeof message.model === 'string' ? message.model : null,
            humanModel: message.humanModel === true,
          };
          if (shared === this) {
            setNativeSession(this.url, typeof message.engineSession === 'string' ? message.engineSession : undefined);
          }
          if (this.hello.model) this.modelName = modelNameFromPath(this.hello.model);
          settle();
          if (this.hello.ready) this.requestEngineDetails();
          return;
        }
        this.handleMessage(message);
      };
      socket.onerror = () => {
        // A close event always follows and carries the code that says why.
      };
      socket.onclose = (event) => {
        if (shared === this) setNativeSession(this.url);
        const wasConnected = settled && this.hello !== null;
        const reason = this.lastBridgeError ?? event.reason;
        const error = this.embedded ? new Error(reason || 'The KataGo worker stopped.') : closeError(this.url, event.code, reason, wasConnected);
        if (this.socket === socket) {
          this.socket = null;
          this.hello = null;
        }
        settle(error);
        this.failAll(error);
      };
    }).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async analyze(args: RemoteAnalyzeArgs): Promise<KataGoAnalysisPayload> {
    if (args.signal?.aborted) throw new KataGoCanceledError();
    await this.connect();
    if (args.signal?.aborted) throw new KataGoCanceledError();

    if (args.focus || args.tuning?.visitCapContempt) await this.checkExperimentalSupport();
    if (args.signal?.aborted) throw new KataGoCanceledError();
    // Like the browser worker, a newer request in the same group replaces the
    // older one instead of queueing behind it.
    const group = args.analysisGroup ?? 'background';
    const superseded = this.latestByGroup.get(group);
    if (superseded) this.cancel(superseded);

    const boardSize = args.board.length;
    const warnings = new Set<string>();
    const warn = (key: string, message: string) => {
      warnings.add(message);
      this.warnOnce(key, message);
    };
    const convert = (response: KataGoAnalysisResponse) => {
      const payload = convertKataGoAnalysis(response, {
        boardSize,
        boardWidth: args.board[0]?.length,
        currentPlayer: args.currentPlayer,
        perspective: 'BLACK',
        topK: args.topK,
        analysisPvLen: args.analysisPvLen,
      });
      if (warnings.size) payload.engineWarning = [...warnings].join(' ');
      return payload;
    };
    if (args.humanModelUrl && args.humanSlProfile && !this.hello?.humanModel) {
      warn('human-model', MISSING_HUMAN_MODEL);
    }

    const buildQuery = (id: string, bare: boolean): KataGoAnalysisQuery => {
      const query = buildKataGoAnalyzeQuery(
        bare ? { ...args, previousBoard: undefined, moveHistory: [] } : args,
        { id, humanModelAvailable: this.hello?.humanModel === true, reportProgress: !!args.onProgress },
      );
      if (query.moves.length < args.moveHistory.length - (args.setup?.turn ?? 0)) {
        if (this.embedded) throw new Error('KataGo could not replay this position with its complete ko history.');
        warn('shortened', SHORTENED_HISTORY);
      }
      return query;
    };

    let id = this.makeId('a');
    let unsubscribe: (() => void) | undefined;
    const result = new Promise<KataGoAnalysisPayload>((resolve, reject) => {
      let retriedBare = false;
      const entry: PendingQuery = {
        reject,
        handle: (message) => {
          if (typeof message.error === 'string') {
            // A history KataGo will not replay (it judges legality itself) is
            // retried once as the bare position, which it always accepts.
            const field = message.field;
            if (!this.embedded && !retriedBare && (field === 'moves' || field === 'initialStones')) {
              retriedBare = true;
              warn('shortened', SHORTENED_HISTORY);
              this.pending.delete(id);
              id = this.makeId('a');
              this.latestByGroup.set(group, id);
              this.pending.set(id, entry);
              try { this.send(buildQuery(id, true)); }
              catch (error) { reject(error as Error); this.pending.delete(id); }
              return false;
            }
            reject(new Error(`KataGo rejected the analysis request: ${message.error}`));
            return true;
          }
          if (typeof message.warning === 'string') {
            warn(`${String(message.field)}:${message.warning}`, `KataGo warning (${String(message.field)}): ${message.warning}`);
            return false;
          }
          if (message.noResults === true) {
            reject(new KataGoCanceledError());
            return true;
          }
          const response = message as unknown as KataGoAnalysisResponse;
          if (response.isDuringSearch === true) {
            if (args.onProgress && response.rootInfo) args.onProgress(convert(response));
            return false;
          }
          if (!response.rootInfo) {
            reject(new Error('KataGo answered without an analysis.'));
            return true;
          }
          resolve(convert(response));
          return true;
        },
      };
      this.pending.set(id, entry);
      this.latestByGroup.set(group, id);
    });

    try {
      this.send(buildQuery(id, false));
      unsubscribe = args.signal?.addAbortListener(() => this.cancel(id));
      return await result;
    } finally {
      unsubscribe?.();
      this.pending.delete(id);
      if (this.latestByGroup.get(group) === id) this.latestByGroup.delete(group);
    }
  }

  /** Analyze one line with a single JSON request. The engine can finish
   * turns in any order. Branches and setup boundaries use separate queries. */
  async analyzeGroup(args: {
    signal?: RemoteAnalyzeArgs['signal'];
    analysisGroup?: 'interactive' | 'background';
    entries: KataGoAnalyzeInput[];
  }): Promise<KataGoAnalysisPayload[]> {
    const { entries, signal } = args;
    if (signal?.aborted) throw new KataGoCanceledError();
    if (!entries.length) return [];
    await this.connect();
    if (signal?.aborted) throw new KataGoCanceledError();
    if (entries.some((e) => e.focus || e.tuning?.visitCapContempt)) await this.checkExperimentalSupport();
    if (signal?.aborted) throw new KataGoCanceledError();
    const group = args.analysisGroup ?? 'background';
    const individual = async () => {
      const results: KataGoAnalysisPayload[] = [];
      for (const entry of entries) results.push(await this.analyze({ ...entry, analysisGroup: group, signal }));
      return results;
    };
    const id = this.makeId('g');
    const queries = entries.map((entry) => buildKataGoAnalyzeQuery({ ...entry, analysisGroup: group }, {
      id, reportProgress: false, humanModelAvailable: this.hello?.humanModel === true,
    }));
    const line = queries.reduce((a, b) => a.moves.length > b.moves.length ? a : b);
    const indices = new Map<number, number>();
    for (const [i, query] of queries.entries()) {
      const turn = query.moves.length;
      const entry = entries[i]!;
      if (this.embedded && turn < entry.moveHistory.length - (entry.setup?.turn ?? 0)) {
        throw new Error('KataGo could not replay this position with its complete ko history.');
      }
      if (indices.has(turn) || JSON.stringify(query) !== JSON.stringify({ ...line, moves: line.moves.slice(0, turn) })) {
        return individual();
      }
      indices.set(turn, i);
    }
    const superseded = this.latestByGroup.get(group);
    if (superseded) this.cancel(superseded);
    const analyzeTurns = [...indices.keys()];
    const request = { ...line, analyzeTurns, priority: undefined, priorities: analyzeTurns.map((_, i) => (line.priority ?? 0) - i) };
    const warnings = new Set<string>();
    if (entries.some((entry) => entry.humanModelUrl && entry.humanSlProfile) && !this.hello?.humanModel) {
      warnings.add(MISSING_HUMAN_MODEL);
      this.warnOnce('human-model', MISSING_HUMAN_MODEL);
    }
    const results = new Array<KataGoAnalysisPayload>(entries.length);
    const result = new Promise<KataGoAnalysisPayload[] | null>((resolve, reject) => {
      this.pending.set(id, { reject, handle: (message) => {
        if (message.warning) {
          warnings.add(String(message.warning));
          this.warnOnce(String(message.warning), String(message.warning));
          return false;
        }
        if (message.error) {
          if (['moves', 'initialStones', 'analyzeTurns', 'priorities'].includes(String(message.field))) resolve(null);
          else reject(new Error(String(message.error)));
          return true;
        }
        if (message.isDuringSearch === true) return false;
        if (message.noResults) { reject(new KataGoCanceledError()); return true; }
        const turn = message.turnNumber;
        const index = typeof turn === 'number' ? indices.get(turn) : undefined;
        if (index === undefined || !message.rootInfo) { reject(new Error('Unexpected KataGo analysis turn.')); return true; }
        const entry = entries[index]!;
        results[index] = convertKataGoAnalysis(message as unknown as KataGoAnalysisResponse, {
          currentPlayer: entry.currentPlayer, perspective: 'BLACK', boardSize: entry.board.length, boardWidth: entry.board[0]?.length,
          topK: entry.topK, analysisPvLen: entry.analysisPvLen,
        });
        indices.delete(turn as number);
        if (indices.size) return false;
        for (const [i, payload] of results.entries()) {
          const notes = [...warnings];
          if (queries[i]!.moves.length < entries[i]!.moveHistory.length - (entries[i]!.setup?.turn ?? 0)) notes.push(SHORTENED_HISTORY);
          if (notes.length) payload.engineWarning = notes.join(' ');
        }
        resolve(results);
        return true;
      } });
    });
    this.latestByGroup.set(group, id);
    const unsubscribe = signal?.addAbortListener(() => this.cancel(id));
    try {
      this.send(request);
      const completed = await result;
      if (completed) return completed;
    } finally {
      unsubscribe?.();
      this.pending.delete(id);
      if (this.latestByGroup.get(group) === id) this.latestByGroup.delete(group);
    }
    return individual();
  }

  async clearCache(): Promise<void> {
    await this.connect();
    await this.queryAction('clear_cache');
  }

  async setFocus(moves: string[], probability = 0.5, turnNumbers?: number[]): Promise<boolean> {
    const targetId = this.latestByGroup.get('interactive');
    if (!targetId) return false;
    await this.queryAction('set_focus', { targetId, focusMoves: moves, focusProb: probability, turnNumbers });
    return true;
  }

  async terminateTurns(turnNumbers: number[]): Promise<void> {
    const terminateId = this.latestByGroup.get('background');
    if (terminateId && turnNumbers.length) await this.queryAction('terminate', { terminateId, turnNumbers });
  }

  async evaluate(args: RemoteEvaluateArgs): Promise<KataGoEvalResult> {
    await this.connect();
    const id = this.makeId('e');
    const result = new Promise<KataGoEvalResult>((resolve, reject) => {
      this.pending.set(id, {
        reject,
        handle: (message) => {
          if (typeof message.error === 'string') {
            reject(new Error(`KataGo rejected the evaluation request: ${message.error}`));
            return true;
          }
          if (typeof message.warning === 'string') {
            this.warnOnce(`${String(message.field)}:${message.warning}`, `KataGo warning (${String(message.field)}): ${message.warning}`);
            return false;
          }
          const response = message as unknown as KataGoAnalysisResponse;
          if (response.isDuringSearch === true) return false;
          if (!response.rootInfo) {
            reject(new Error('KataGo answered without an evaluation.'));
            return true;
          }
          resolve(convertKataGoEval(response, { currentPlayer: args.currentPlayer, perspective: 'BLACK' }));
          return true;
        },
      });
    });
    try {
      this.send(buildKataGoEvalQuery(args, { id, rules: args.rules, conservativePass: args.conservativePass }));
      return await result;
    } finally {
      this.pending.delete(id);
    }
  }

  /**
   * Each position is its own one-visit query; KataGo spreads them over its
   * analysis threads and batches the network calls itself.
   */
  async evaluateBatch(args: {
    positions: Array<KataGoPositionInput>;
    rules?: GameRules;
    conservativePass?: boolean;
  }): Promise<KataGoEvalResult[]> {
    await this.connect();
    return Promise.all(
      args.positions.map((position) => this.evaluate({ ...position, rules: args.rules, conservativePass: args.conservativePass }))
    );
  }

  /** Cancel what `group` is waiting for, as a newer request in it would. */
  supersede(group: 'interactive' | 'background'): void {
    const latest = this.latestByGroup.get(group);
    if (latest) this.cancel(latest);
  }

  /** Stop a query: settle it as canceled now, and tell KataGo to stop searching. */
  private cancel(id: string): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    for (const [group, latest] of this.latestByGroup) {
      if (latest === id) this.latestByGroup.delete(group);
    }
    try {
      this.send({ id: this.makeId('t'), action: 'terminate', terminateId: id });
    } catch {
      // The connection is already gone, and the search with it.
    }
    entry.reject(new KataGoCanceledError());
  }

  private makeId(prefix: string): string {
    return `${prefix}${this.nextId++}`;
  }

  private send(message: object): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN) throw closeError(this.url, undefined, undefined, true);
    socket.send(JSON.stringify(message));
  }

  private parse(data: unknown): Record<string, unknown> | null {
    if (typeof data !== 'string') return null;
    try {
      return asRecord(JSON.parse(data));
    } catch {
      return null;
    }
  }

  private handleMessage(message: Record<string, unknown>): void {
    if (message.bridge === 'ready') {
      if (this.hello) this.hello.ready = true;
      this.requestEngineDetails();
      return;
    }
    if (message.bridge === 'error') {
      this.lastBridgeError = typeof message.message === 'string' ? message.message : null;
      return;
    }
    const id = typeof message.id === 'string' ? message.id : null;
    if (!id) {
      if (typeof message.error === 'string') console.warn(`[katago] native engine error: ${message.error}`);
      return;
    }
    const entry = this.pending.get(id);
    if (!entry) return;
    if (entry.handle(message)) this.pending.delete(id);
  }

  private failAll(error: Error): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    this.latestByGroup.clear();
    for (const entry of entries) entry.reject(error);
  }

  private dropSocket(socket: BridgeSocket): void {
    if (this.socket === socket) {
      this.socket = null;
      this.hello = null;
    }
    socket.onclose = null;
    socket.onmessage = null;
    try {
      socket.close();
    } catch {
      // Never opened; nothing to close.
    }
  }

  private warnOnce(key: string, message: string): void {
    this.backendNote = message;
    if (this.warnings.has(key)) return;
    this.warnings.add(key);
    console.warn(`[katago] ${message}`);
  }

  /** Ask KataGo for its version and network name; either may be missing on old builds. */
  private requestEngineDetails(): void {
    void this.queryVersion().catch(() => undefined);
    void this.queryModels().catch(() => undefined);
  }

  private queryAction(action: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = this.makeId(action === 'query_models' ? 'm' : 'v');
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      this.pending.set(id, {
        reject,
        handle: (message) => {
          if (typeof message.error === 'string') reject(new Error(message.error));
          else resolve(message);
          return true;
        },
      });
      try {
        this.send({ ...fields, id, action });
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async queryVersion(): Promise<void> {
    const response = await this.queryAction('query_version');
    if (typeof response.version === 'string') this.version = response.version;
  }

  private async queryModels(): Promise<void> {
    const response = await this.queryAction('query_models');
    const models = Array.isArray(response.models) ? response.models.map(asRecord).filter((m) => m !== null) : [];
    // The main net is the one that is not the human SL net.
    const main = models.find((m) => m.usesHumanSLProfile !== true) ?? models[0];
    if (!main) return;
    const name = typeof main.internalName === 'string' && main.internalName
      ? main.internalName
      : typeof main.name === 'string'
        ? modelNameFromPath(main.name)
        : null;
    if (name) this.modelName = name;
  }
}

let shared: KataGoRemoteClient | null = null;

/** The one connection the app uses, replaced when the URL changes. */
export function getRemoteKataGoClient(url: string): KataGoRemoteClient {
  const trimmed = url.trim();
  if (shared && shared.url === trimmed) return shared;
  shared?.dispose();
  shared = new KataGoRemoteClient(trimmed);
  return shared;
}

export function disposeRemoteKataGoClient(): void {
  shared?.dispose();
  shared = null;
}

/** "Test connection": a throwaway connection, so a failed test leaves the app's own alone. */
export async function probeKataGoBridge(url: string, options: { createSocket?: BridgeSocketFactory } = {}): Promise<KataGoBridgeStatus> {
  const client = new KataGoRemoteClient(url, options);
  try {
    return await client.probe();
  } finally {
    client.dispose();
  }
}
