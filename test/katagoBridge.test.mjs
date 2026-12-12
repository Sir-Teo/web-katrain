import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLOSE_BAD_TOKEN,
  CLOSE_ENGINE_EXITED,
  CLOSE_ORIGIN_NOT_ALLOWED,
  DEFAULT_ALLOWED_ORIGINS,
  DEFAULT_PORT,
  FrameDecoder,
  WebSocketProtocolError,
  buildKataGoArgs,
  encodeCloseFrame,
  encodeFrame,
  generateToken,
  isHostAllowed,
  isOriginAllowed,
  isTokenValid,
  normalizeOrigin,
  parseBridgeArgs,
  scopeClientMessage,
  startBridge,
  tokenFromRequestUrl,
  unscopeResponse,
  websocketAcceptKey,
} from '../scripts/katago-bridge.mjs';

const FAKE_KATAGO = fileURLToPath(new URL('./fixtures/fake-katago.mjs', import.meta.url));

/** A client frame as a browser sends it: always masked. */
function clientFrame(opcode, text, { fin = true, mask = [1, 2, 3, 4] } = {}) {
  const payload = Buffer.from(text, 'utf8');
  const header = payload.length < 126
    ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | payload.length])
    : Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, payload.length >> 8, payload.length & 0xff]);
  const masked = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]));
  return Buffer.concat([header, Buffer.from(mask), masked]);
}

describe('katago bridge arguments', () => {
  it('defaults to the local dev server and the published site', () => {
    const options = parseBridgeArgs([], {});
    expect(options.port).toBe(DEFAULT_PORT);
    expect(options.katago).toBe('katago');
    expect(options.allowedOrigins).toEqual([...DEFAULT_ALLOWED_ORIGINS]);
    expect(options.allowedOrigins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173', 'https://teozeng.dev', 'https://sir-teo.github.io']);
    expect(options.token).toBeNull();
  });

  it('reads paths, origins and the token from flags and the environment', () => {
    const options = parseBridgeArgs(
      [
        '--katago', '/opt/katago', '--config=analysis.cfg', '--model', 'net.bin.gz',
        '--allow-origin', 'http://localhost:4173/', '--allow-origin', 'https://A.example,https://b.example',
        '--port', '5000', '--', '-override-config', 'numSearchThreads=4',
      ],
      { KATAGO_BRIDGE_ALLOW_ORIGINS: 'https://env.example', KATAGO_BRIDGE_TOKEN: 'x'.repeat(20), KATAGO_HUMAN_MODEL: 'human.bin.gz' },
    );
    expect(options).toMatchObject({
      katago: '/opt/katago',
      config: 'analysis.cfg',
      model: 'net.bin.gz',
      humanModel: 'human.bin.gz',
      port: 5000,
      token: 'x'.repeat(20),
      extraArgs: ['-override-config', 'numSearchThreads=4'],
    });
    expect(options.allowedOrigins).toEqual([
      ...DEFAULT_ALLOWED_ORIGINS,
      'https://env.example',
      'http://localhost:4173',
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('refuses a guessable token, a bad port and unknown flags', () => {
    expect(() => parseBridgeArgs(['--token', 'short'])).toThrow(/at least 16/);
    expect(() => parseBridgeArgs(['--port', '70000'])).toThrow(/--port/);
    expect(() => parseBridgeArgs(['--port'])).toThrow(/needs a value/);
    expect(() => parseBridgeArgs(['--modle', 'x'])).toThrow(/Unknown option --modle/);
  });

  it('pins black-perspective reporting and merges the user’s own overrides', () => {
    expect(buildKataGoArgs({ config: 'a.cfg', model: 'm.bin.gz', extraArgs: [] })).toEqual([
      'analysis', '-config', 'a.cfg', '-model', 'm.bin.gz', '-override-config', 'reportAnalysisWinratesAs=BLACK',
    ]);
    expect(buildKataGoArgs({
      config: 'a.cfg', model: 'm.bin.gz', humanModel: 'h.bin.gz',
      extraArgs: ['-override-config', 'numSearchThreads=8', '-quit-without-waiting'],
    })).toEqual([
      'analysis', '-config', 'a.cfg', '-model', 'm.bin.gz', '-human-model', 'h.bin.gz',
      '-override-config', 'reportAnalysisWinratesAs=BLACK,numSearchThreads=8', '-quit-without-waiting',
    ]);
  });
});

describe('katago bridge access checks', () => {
  it('accepts only allowlisted page origins', () => {
    const allowed = [...DEFAULT_ALLOWED_ORIGINS];
    expect(isOriginAllowed('http://localhost:5173', allowed)).toBe(true);
    expect(isOriginAllowed('https://teozeng.dev', allowed)).toBe(true);
    expect(isOriginAllowed('HTTPS://TEOZENG.DEV', allowed)).toBe(true);
    expect(isOriginAllowed('http://localhost:5174', allowed)).toBe(false);
    expect(isOriginAllowed('http://teozeng.dev', allowed)).toBe(false);
    expect(isOriginAllowed('https://teozeng.dev.evil.example', allowed)).toBe(false);
    expect(isOriginAllowed('https://evil.example', allowed)).toBe(false);
    expect(isOriginAllowed('null', allowed)).toBe(false);
    expect(isOriginAllowed(undefined, allowed)).toBe(false);
    expect(isOriginAllowed('', allowed)).toBe(false);
    expect(normalizeOrigin('https://example.com:443/path?q=1')).toBe('https://example.com');
  });

  it('accepts only its own loopback address as Host, which defeats DNS rebinding', () => {
    expect(isHostAllowed('127.0.0.1:41950', 41950)).toBe(true);
    expect(isHostAllowed('localhost:41950', 41950)).toBe(true);
    expect(isHostAllowed('[::1]:41950', 41950)).toBe(true);
    expect(isHostAllowed('rebind.evil.example:41950', 41950)).toBe(false);
    expect(isHostAllowed('127.0.0.1:41951', 41950)).toBe(false);
    expect(isHostAllowed(undefined, 41950)).toBe(false);
  });

  it('checks the token exactly', () => {
    const token = generateToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(generateToken()).not.toBe(token);
    expect(isTokenValid(token, token)).toBe(true);
    expect(isTokenValid(`${token}x`, token)).toBe(false);
    expect(isTokenValid(token.slice(0, -1), token)).toBe(false);
    expect(isTokenValid('', token)).toBe(false);
    expect(isTokenValid(null, token)).toBe(false);
    expect(isTokenValid('', '')).toBe(false);
    expect(tokenFromRequestUrl(`/?token=${token}`)).toBe(token);
    expect(tokenFromRequestUrl('/?other=1')).toBeNull();
    expect(tokenFromRequestUrl(undefined)).toBeNull();
  });
});

describe('katago bridge WebSocket framing', () => {
  it('computes the handshake answer from RFC 6455', () => {
    expect(websocketAcceptKey('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  });

  it('encodes each payload length form', () => {
    expect(encodeFrame(0x1, 'hi')).toEqual(Buffer.from([0x81, 2, 0x68, 0x69]));
    const medium = encodeFrame(0x1, 'x'.repeat(300));
    expect([medium[0], medium[1], medium.readUInt16BE(2), medium.length]).toEqual([0x81, 126, 300, 304]);
    const large = encodeFrame(0x1, 'x'.repeat(70000));
    expect([large[1], Number(large.readBigUInt64BE(2)), large.length]).toEqual([127, 70000, 70010]);
    const close = encodeCloseFrame(4401, 'bad token');
    expect([close[0], close.readUInt16BE(2), close.subarray(4).toString()]).toEqual([0x88, 4401, 'bad token']);
  });

  it('decodes masked frames split across reads and joins fragments', () => {
    const decoder = new FrameDecoder();
    const whole = Buffer.concat([
      clientFrame(0x1, '{"id":"a"}'),
      clientFrame(0x1, 'par', { fin: false }),
      clientFrame(0x9, 'ping'),
      clientFrame(0x0, 'tial', { fin: true }),
      clientFrame(0x1, 'y'.repeat(200)),
    ]);
    const out = [];
    for (let i = 0; i < whole.length; i += 7) out.push(...decoder.push(whole.subarray(i, i + 7)));
    expect(out.map((frame) => [frame.opcode, frame.payload.toString()])).toEqual([
      [0x1, '{"id":"a"}'],
      [0x9, 'ping'],
      [0x1, 'partial'],
      [0x1, 'y'.repeat(200)],
    ]);
  });

  it('refuses unmasked, oversized and out-of-order frames', () => {
    expect(() => new FrameDecoder().push(Buffer.from([0x81, 0x02, 0x68, 0x69]))).toThrow(WebSocketProtocolError);
    expect(() => new FrameDecoder(10).push(clientFrame(0x1, 'x'.repeat(11)))).toThrow(/too large/);
    expect(() => new FrameDecoder().push(clientFrame(0x0, 'x'))).toThrow(/Continuation/);
    expect(() => new FrameDecoder().push(clientFrame(0x9, 'x', { fin: false }))).toThrow(/control/);
  });
});

describe('katago bridge id scoping', () => {
  it('prefixes query and terminate ids with the connection', () => {
    expect(scopeClientMessage(3, { id: 'q1', moves: [] }, new Set())).toEqual({
      forward: [{ id: '3:q1', moves: [] }],
      isQuery: true,
    });
    expect(scopeClientMessage(3, { id: 't1', action: 'terminate', terminateId: 'q1' }, new Set())).toEqual({
      forward: [{ id: '3:t1', action: 'terminate', terminateId: '3:q1' }],
      isQuery: false,
    });
  });

  it('limits terminate_all to the connection’s own queries', () => {
    const scoped = scopeClientMessage(2, { id: 'all', action: 'terminate_all' }, new Set(['2:a', '2:b']));
    expect(scoped.forward).toEqual([
      { id: '2:all', action: 'terminate', terminateId: '2:a' },
      { id: '2:all', action: 'terminate', terminateId: '2:b' },
    ]);
    expect(scoped.ack).toEqual({ id: 'all', action: 'terminate_all' });
  });

  it('rejects messages KataGo could not route back', () => {
    expect(scopeClientMessage(1, [], new Set()).error).toBeTruthy();
    expect(scopeClientMessage(1, { moves: [] }, new Set()).error).toBeTruthy();
    expect(scopeClientMessage(1, { id: 7 }, new Set()).error).toBeTruthy();
  });

  it('strips the prefix from responses', () => {
    expect(unscopeResponse({ id: '12:q:with:colons', isDuringSearch: false })).toEqual({ id: 'q:with:colons', isDuringSearch: false });
    expect(unscopeResponse({ id: '4:t', action: 'terminate', terminateId: '4:q' })).toEqual({ id: 't', action: 'terminate', terminateId: 'q' });
  });
});

/** KataGo may finish loading before or after the page connects; the bridge says so either way. */
const isReady = (m) => m.bridge === 'ready' || (m.bridge === 'hello' && m.ready === true);

// Each test starts a real child process, which can take a while on a loaded machine.
describe('katago bridge end to end with a fake KataGo', { timeout: 20_000 }, () => {
  const TOKEN = 'test-token-0123456789abcdef';
  const ORIGIN = 'http://localhost:5173';
  let running = [];

  afterEach(() => {
    for (const item of running) item.close();
    running = [];
  });

  async function start() {
    const logs = [];
    const exits = [];
    const bridge = startBridge(
      {
        katago: 'katago',
        config: '/home/someone/analysis.cfg',
        model: '/home/someone/models/net-b18.bin.gz',
        port: 0,
        allowedOrigins: [...DEFAULT_ALLOWED_ORIGINS],
        token: TOKEN,
        extraArgs: [],
      },
      {
        log: (line) => logs.push(line),
        spawn: (command, args, options) => spawn(process.execPath, [FAKE_KATAGO, ...args], options),
        exit: (code) => exits.push(code),
      },
    );
    const { port, url } = await bridge.listening;
    running.push(bridge);
    return { bridge, port, url, logs, exits };
  }

  /** Opens a socket and collects everything it receives. */
  function open(url, origin = ORIGIN) {
    const ws = new WebSocket(url, { headers: origin ? { Origin: origin } : {} });
    const messages = [];
    const waiters = [];
    const flush = () => {
      for (const waiter of [...waiters]) {
        const found = messages.find(waiter.match);
        if (found) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(found);
        }
      }
    };
    ws.onmessage = (event) => {
      messages.push(JSON.parse(event.data));
      flush();
    };
    const closed = new Promise((resolve) => {
      ws.onclose = (event) => resolve({ code: event.code, reason: event.reason });
    });
    running.push({ close: () => ws.close() });
    return {
      ws,
      messages,
      closed,
      next: (match) => new Promise((resolve) => {
        waiters.push({ match, resolve });
        flush();
      }),
      send: (message) => ws.send(JSON.stringify(message)),
    };
  }

  it('relays queries, progress and model details, and hides local paths', async () => {
    const { url, logs } = await start();
    expect(url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/\?token=test-token-0123456789abcdef$/);
    const client = open(url);
    const hello = await client.next((m) => m.bridge === 'hello');
    expect(hello).toMatchObject({ protocol: 1, model: 'net-b18.bin.gz', humanModel: false, reportAnalysisWinratesAs: 'BLACK' });
    await client.next(isReady);

    client.send({ id: 'q1', moves: [['B', 'Q16']], reportDuringSearchEvery: 0.1 });
    const progress = await client.next((m) => m.id === 'q1' && m.isDuringSearch === true);
    const final = await client.next((m) => m.id === 'q1' && m.isDuringSearch === false);
    expect(progress.turnNumber).toBe(1);
    expect(final.rootInfo.rawWinrate).toBe(0.57);

    client.send({ id: 'm', action: 'query_models' });
    const models = await client.next((m) => m.id === 'm');
    expect(models.models[0].internalName).toBe('fake-b6c96');

    // KataGo saw the pinned perspective and the connection-scoped id.
    expect(logs.some((line) => line.includes('"-override-config","reportAnalysisWinratesAs=BLACK"'))).toBe(true);
    expect(logs.some((line) => line.includes('got {"id":"1:q1"'))).toBe(true);
    // A non-JSON line on stdout was logged, not forwarded.
    expect(logs).toContain('[katago stdout] Launcher notice that is not JSON');
    expect(client.messages.every((m) => typeof m === 'object')).toBe(true);
  });

  it('cancels a search with terminate and answers with noResults', async () => {
    const { url } = await start();
    const client = open(url);
    await client.next(isReady);
    client.send({ id: 'hold-1', moves: [], reportDuringSearchEvery: 0.1 });
    await client.next((m) => m.id === 'hold-1' && m.isDuringSearch === true);
    client.send({ id: 't1', action: 'terminate', terminateId: 'hold-1' });
    const ack = await client.next((m) => m.id === 't1');
    const done = await client.next((m) => m.id === 'hold-1' && m.isDuringSearch === false);
    expect(ack).toMatchObject({ action: 'terminate', terminateId: 'hold-1' });
    expect(done.noResults).toBe(true);
  });

  it('keeps two pages’ queries apart even when they reuse ids', async () => {
    const { url } = await start();
    const first = open(url);
    const second = open(url);
    await first.next((m) => m.bridge === 'hello');
    await second.next((m) => m.bridge === 'hello');
    first.send({ id: 'same', moves: [['B', 'D4']] });
    second.send({ id: 'same', moves: [['B', 'D4'], ['W', 'Q16'], ['B', 'Q4']] });
    expect((await first.next((m) => m.id === 'same')).turnNumber).toBe(1);
    expect((await second.next((m) => m.id === 'same')).turnNumber).toBe(3);
    second.send({ id: 'all', action: 'terminate_all' });
    expect(await second.next((m) => m.id === 'all')).toEqual({ id: 'all', action: 'terminate_all' });
    expect(first.messages.filter((m) => m.id === 'same')).toHaveLength(1);
  });

  it('stops a closed page’s searches', async () => {
    const { url, logs } = await start();
    const client = open(url);
    await client.next(isReady);
    client.send({ id: 'hold-2', moves: [] });
    await waitFor(() => logs.some((line) => line.includes('got {"id":"1:hold-2"')));
    client.ws.close();
    await waitFor(() => logs.some((line) => line.includes('"terminateId":"1:hold-2"')));
  });

  it('closes with 4401 when the token is wrong or missing', async () => {
    const { port, url } = await start();
    expect((await open(url.replace(TOKEN, `${TOKEN}x`)).closed).code).toBe(CLOSE_BAD_TOKEN);
    const missing = await open(`ws://127.0.0.1:${port}/`).closed;
    expect(missing).toEqual({ code: CLOSE_BAD_TOKEN, reason: 'bad token' });
  });

  it('closes with 4403 for a page that is not on the allowlist', async () => {
    const { url, logs } = await start();
    const refused = open(url, 'https://evil.example');
    expect(await refused.closed).toEqual({ code: CLOSE_ORIGIN_NOT_ALLOWED, reason: 'origin not allowed' });
    expect(refused.messages).toEqual([]);
    expect(logs.some((line) => line.includes('--allow-origin https://evil.example'))).toBe(true);
    expect((await open(url, null).closed).code).toBe(CLOSE_ORIGIN_NOT_ALLOWED);
  });

  it('refuses a rebinding Host header before the handshake', async () => {
    const { port } = await start();
    const status = await new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1',
        port,
        path: `/?token=${TOKEN}`,
        headers: {
          Host: `rebind.evil.example:${port}`,
          Origin: ORIGIN,
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        },
      });
      req.on('response', (res) => resolve(res.statusCode));
      req.on('upgrade', () => resolve(101));
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it('tells pages and exits when KataGo dies', async () => {
    const { url, exits } = await start();
    const client = open(url);
    await client.next(isReady);
    client.send({ id: 'crash', moves: [] });
    const error = await client.next((m) => m.bridge === 'error');
    expect(error.message).toMatch(/KataGo exited \(code 3\).*Simulated crash/);
    expect((await client.closed).code).toBe(CLOSE_ENGINE_EXITED);
    expect(exits).toEqual([1]);
  });
});

async function waitFor(check, timeoutMs = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for the condition.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
