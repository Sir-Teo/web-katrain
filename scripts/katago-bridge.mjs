#!/usr/bin/env node
/**
 * Relays KataGo's JSON analysis engine to web-katrain over a local WebSocket.
 *
 *   node scripts/katago-bridge.mjs --katago ./katago --config analysis.cfg --model model.bin.gz
 *
 * The page cannot start a program on this computer, so this script does: it
 * runs `katago analysis`, prints a ws:// URL, and passes each JSON line between
 * the page and KataGo's stdin and stdout. See docs/engine.md, "Local KataGo".
 *
 * Any page in any browser tab can try to open a WebSocket to 127.0.0.1, so the
 * bridge does not rely on being local alone. It listens on the loopback
 * interface only, answers only the origins on its allowlist, refuses Host
 * headers other than its own address (which defeats DNS rebinding), and wants a
 * random token in the URL that only the person who started it has seen.
 *
 * Node has a WebSocket client but no server, and this repository has no runtime
 * dependency to provide one, so the small part of RFC 6455 a text relay needs is
 * implemented here.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export const DEFAULT_PORT = 41950;
export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://teozeng.dev',
  'https://sir-teo.github.io',
]);
export const BRIDGE_PROTOCOL_VERSION = 1;
/** Close codes the app turns into specific advice. */
export const CLOSE_BAD_TOKEN = 4401;
export const CLOSE_ORIGIN_NOT_ALLOWED = 4403;
export const CLOSE_ENGINE_EXITED = 4500;

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** A 19x19 query with every option on is a few kilobytes; this is generous. */
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const LISTEN_HOST = '127.0.0.1';

const HELP = `Usage: node scripts/katago-bridge.mjs [options] [-- extra katago arguments]

Runs "katago analysis" and lets web-katrain use it over ws://127.0.0.1.

Options:
  --katago <path>        KataGo executable (env KATAGO_PATH, default "katago" on PATH)
  --config <path>        Analysis config, e.g. analysis_example.cfg (env KATAGO_CONFIG)
  --model <path>         Network file, e.g. kata1-b28c512nbt-....bin.gz (env KATAGO_MODEL)
  --human-model <path>   Optional human SL network (env KATAGO_HUMAN_MODEL)
  --port <n>             Port on 127.0.0.1 (env KATAGO_BRIDGE_PORT, default ${DEFAULT_PORT})
  --allow-origin <url>   Also accept this page origin; repeat or comma-separate
                         (env KATAGO_BRIDGE_ALLOW_ORIGINS). Always accepted:
                         ${DEFAULT_ALLOWED_ORIGINS.join(', ')}
  --token <text>         Use this token instead of a random one, so the URL stays
                         the same between runs (env KATAGO_BRIDGE_TOKEN)
  --help                 Show this help

Anything after "--" is passed to KataGo unchanged.`;

/** Parse argv (without node and the script) plus environment into options. */
export function parseBridgeArgs(argv, env = {}) {
  const options = {
    katago: env.KATAGO_PATH || 'katago',
    config: env.KATAGO_CONFIG || null,
    model: env.KATAGO_MODEL || null,
    humanModel: env.KATAGO_HUMAN_MODEL || null,
    port: env.KATAGO_BRIDGE_PORT ? Number(env.KATAGO_BRIDGE_PORT) : DEFAULT_PORT,
    allowedOrigins: [...DEFAULT_ALLOWED_ORIGINS],
    token: env.KATAGO_BRIDGE_TOKEN || null,
    extraArgs: [],
    help: false,
  };
  const addOrigins = (value) => {
    for (const part of String(value).split(',')) {
      const origin = normalizeOrigin(part);
      if (origin && !options.allowedOrigins.includes(origin)) options.allowedOrigins.push(origin);
    }
  };
  if (env.KATAGO_BRIDGE_ALLOW_ORIGINS) addOrigins(env.KATAGO_BRIDGE_ALLOW_ORIGINS);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      options.extraArgs = argv.slice(i + 1);
      break;
    }
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} needs a value.`);
      return next;
    };
    switch (flag) {
      case '--katago': options.katago = value(); break;
      case '--config': options.config = value(); break;
      case '--model': options.model = value(); break;
      case '--human-model': options.humanModel = value(); break;
      case '--port': options.port = Number(value()); break;
      case '--allow-origin': addOrigins(value()); break;
      case '--token': options.token = value(); break;
      case '--help':
      case '-h': options.help = true; break;
      default: throw new Error(`Unknown option ${arg}. Run with --help for the list.`);
    }
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error('--port must be a whole number from 1 to 65535.');
  }
  if (options.token !== null && options.token.length < 16) {
    throw new Error('--token must be at least 16 characters, so that it cannot be guessed.');
  }
  return options;
}

/** "https://Example.com/" and "https://example.com" are the same origin. */
export function normalizeOrigin(origin) {
  const trimmed = String(origin ?? '').trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    return url.origin === 'null' ? '' : url.origin;
  } catch {
    return '';
  }
}

/** A browser always sends Origin with a WebSocket; one without it is not a page we know. */
export function isOriginAllowed(origin, allowedOrigins) {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return allowedOrigins.some((allowed) => normalizeOrigin(allowed) === normalized);
}

/**
 * Only our own address. A page that rebinds its domain to 127.0.0.1 still sends
 * its own name as Host, so this turns it away even before the Origin check.
 */
export function isHostAllowed(host, port) {
  const value = String(host ?? '').trim().toLowerCase();
  return value === `127.0.0.1:${port}` || value === `localhost:${port}` || value === `[::1]:${port}`;
}

export function generateToken() {
  return randomBytes(24).toString('base64url');
}

/** Constant-time comparison, so response timing says nothing about the token. */
export function isTokenValid(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function tokenFromRequestUrl(requestUrl) {
  try {
    return new URL(requestUrl ?? '/', 'http://bridge.invalid').searchParams.get('token');
  } catch {
    return null;
  }
}

export function websocketAcceptKey(key) {
  return createHash('sha1').update(`${key}${WEBSOCKET_GUID}`).digest('base64');
}

/** One unmasked server frame. */
export function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

export function encodeCloseFrame(code, reason = '') {
  const text = Buffer.from(reason, 'utf8').subarray(0, 123);
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(code, 0);
  text.copy(payload, 2);
  return encodeFrame(0x8, payload);
}

export class WebSocketProtocolError extends Error {
  constructor(message, closeCode = 1002) {
    super(message);
    this.closeCode = closeCode;
  }
}

/**
 * Reassembles client frames into messages. Clients must mask every frame
 * (RFC 6455 section 5.1); fragmented text is joined; control frames come out
 * on their own.
 */
export class FrameDecoder {
  constructor(maxMessageBytes = MAX_MESSAGE_BYTES) {
    this.maxMessageBytes = maxMessageBytes;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentBytes = 0;
    this.fragmentOpcode = null;
  }

  /** Feed bytes; returns [{ opcode, payload }] for each complete message or control frame. */
  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.buffer.length < 2) break;
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = (first & 0x80) !== 0;
      if (first & 0x70) throw new WebSocketProtocolError('Reserved bits set.');
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      if (!masked) throw new WebSocketProtocolError('Client frames must be masked.');
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) break;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) break;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(this.maxMessageBytes)) throw new WebSocketProtocolError('Message too large.', 1009);
        length = Number(big);
        offset = 10;
      }
      const isControl = (opcode & 0x08) !== 0;
      if (isControl && (!fin || length > 125)) throw new WebSocketProtocolError('Malformed control frame.');
      if (length > this.maxMessageBytes) throw new WebSocketProtocolError('Message too large.', 1009);
      if (this.buffer.length < offset + 4 + length) break;
      const mask = this.buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(this.buffer.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buffer = this.buffer.subarray(offset + 4 + length);

      if (isControl) {
        out.push({ opcode, payload });
        continue;
      }
      if (opcode === 0x0) {
        if (this.fragmentOpcode === null) throw new WebSocketProtocolError('Continuation without a first frame.');
      } else {
        if (this.fragmentOpcode !== null) throw new WebSocketProtocolError('New message inside a fragmented one.');
        this.fragmentOpcode = opcode;
      }
      this.fragments.push(payload);
      this.fragmentBytes += payload.length;
      if (this.fragmentBytes > this.maxMessageBytes) throw new WebSocketProtocolError('Message too large.', 1009);
      if (fin) {
        out.push({ opcode: this.fragmentOpcode, payload: Buffer.concat(this.fragments) });
        this.fragments = [];
        this.fragmentBytes = 0;
        this.fragmentOpcode = null;
      }
    }
    return out;
  }
}

/**
 * The katago command line. reportAnalysisWinratesAs is pinned to BLACK because
 * that is how the app stores every number; a user's own -override-config is
 * merged in rather than repeated, which KataGo would refuse.
 */
export function buildKataGoArgs(options) {
  const args = ['analysis'];
  if (options.config) args.push('-config', options.config);
  if (options.model) args.push('-model', options.model);
  if (options.humanModel) args.push('-human-model', options.humanModel);
  const extra = [...(options.extraArgs ?? [])];
  const overrides = ['reportAnalysisWinratesAs=BLACK'];
  for (let i = 0; i < extra.length; i++) {
    if ((extra[i] === '-override-config' || extra[i] === '--override-config') && extra[i + 1] !== undefined) {
      overrides.push(extra[i + 1]);
      extra.splice(i, 2);
      i--;
    }
  }
  args.push('-override-config', overrides.join(','), ...extra);
  return args;
}

/**
 * Each connection's query ids are prefixed with its own number on the way to
 * KataGo and stripped on the way back, so two tabs can share one engine without
 * reading or cancelling each other's analyses.
 */
export function scopeId(connectionId, id) {
  return `${connectionId}:${id}`;
}

export function unscopeId(scopedId) {
  const text = String(scopedId);
  const colon = text.indexOf(':');
  if (colon <= 0) return null;
  const connectionId = Number(text.slice(0, colon));
  if (!Number.isInteger(connectionId)) return null;
  return { connectionId, id: text.slice(colon + 1) };
}

/** The message from the page as KataGo should see it, or an error to send back. */
export function scopeClientMessage(connectionId, message, openQueries) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return { error: { error: 'Each message must be a JSON object.' } };
  }
  if (typeof message.id !== 'string' || !message.id) {
    return { error: { error: 'Each message needs a string "id".' } };
  }
  const scoped = { ...message, id: scopeId(connectionId, message.id) };
  if (message.action === 'terminate_all') {
    // Another tab's analyses are not this page's to stop.
    return {
      forward: [...openQueries].map((queryId) => ({ id: scoped.id, action: 'terminate', terminateId: queryId,
        ...(Array.isArray(message.turnNumbers) ? { turnNumbers: message.turnNumbers } : {}) })),
      ack: { ...message },
    };
  }
  if (typeof message.terminateId === 'string') scoped.terminateId = scopeId(connectionId, message.terminateId);
  if (typeof message.targetId === 'string') scoped.targetId = scopeId(connectionId, message.targetId);
  return { forward: [scoped], isQuery: message.action === undefined };
}

function connectionIdOf(response) {
  if (typeof response.id !== 'string') return null;
  return unscopeId(response.id)?.connectionId ?? null;
}

/** KataGo's response with the connection's own ids put back. */
export function unscopeResponse(response) {
  const out = { ...response };
  for (const key of ['id', 'terminateId', 'targetId']) {
    if (typeof out[key] === 'string') {
      const parsed = unscopeId(out[key]);
      if (parsed) out[key] = parsed.id;
    }
  }
  return out;
}

function rejectUpgrade(socket, status, text) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
}

export function startBridge(options, io = {}) {
  const log = io.log ?? ((line) => process.stderr.write(`${line}\n`));
  const token = options.token ?? generateToken();
  const spawnEngine = io.spawn ?? spawn;
  const katagoArgs = buildKataGoArgs(options);
  // One process owns exactly one engine configuration. Do not expose its
  // filesystem paths or use credentials as a persistent cache identifier.
  const engineSession = randomBytes(16).toString('hex');
  const connections = new Map();
  let nextConnectionId = 1;
  let ready = false;
  let engineExited = false;
  let lastEngineLines = [];
  let shuttingDown = false;
  // The port actually bound, which differs from options.port when that is 0.
  let boundPort = options.port;

  const engine = spawnEngine(options.katago, katagoArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
  // Writing to a KataGo that has just died raises EPIPE here; the exit handler reports it.
  engine.stdin.on('error', () => undefined);

  const send = (connection, message) => {
    if (connection.closed) return;
    connection.socket.write(encodeFrame(0x1, JSON.stringify(message)));
  };
  const closeConnection = (connection, code, reason) => {
    if (connection.closed) return;
    connection.closed = true;
    try {
      connection.socket.write(encodeCloseFrame(code, reason));
    } catch {
      // The peer may already be gone.
    }
    connection.socket.end();
    connections.delete(connection.id);
    // The searches it left running are of no use to anyone now.
    for (const queryId of connection.openQueries) {
      writeToEngine({ id: scopeId(connection.id, '__closed'), action: 'terminate', terminateId: queryId });
    }
    connection.openQueries.clear();
  };
  const writeToEngine = (message) => {
    if (engineExited || !engine.stdin.writable) return;
    engine.stdin.write(`${JSON.stringify(message)}\n`);
  };

  engine.on('error', (err) => {
    log(`Could not start KataGo (${options.katago}): ${err.message}`);
    engineExited = true;
    shutdown(1, `Could not start KataGo: ${err.message}`);
  });
  engine.on('exit', (code, signal) => {
    if (engineExited) return;
    engineExited = true;
    if (shuttingDown) return;
    const tail = lastEngineLines.slice(-3).join(' | ');
    const why = signal ? `signal ${signal}` : `code ${code}`;
    log(`KataGo exited (${why}).`);
    shutdown(1, `KataGo exited (${why})${tail ? `: ${tail}` : ''}.`);
  });

  createInterface({ input: engine.stderr }).on('line', (line) => {
    lastEngineLines.push(line);
    if (lastEngineLines.length > 20) lastEngineLines = lastEngineLines.slice(-20);
    log(`[katago] ${line}`);
    if (!ready && line.includes('ready to begin handling requests')) {
      ready = true;
      log('KataGo is ready.');
      for (const connection of connections.values()) send(connection, { bridge: 'ready' });
    }
  });

  createInterface({ input: engine.stdout }).on('line', (line) => {
    let response;
    try {
      response = JSON.parse(line);
    } catch {
      // KataGo's AppImage builds print launcher notices on stdout; they are not answers.
      log(`[katago stdout] ${line}`);
      return;
    }
    if (!response || typeof response !== 'object') return;
    const connectionId = connectionIdOf(response);
    if (connectionId === null) {
      // An error about no query in particular concerns everyone.
      for (const connection of connections.values()) send(connection, response);
      return;
    }
    const connection = connections.get(connectionId);
    if (!connection) return;
    if (response.isDuringSearch === false || typeof response.error === 'string') {
      const turns = connection.turns.get(response.id);
      turns?.delete(response.turnNumber);
      if (!turns?.size || typeof response.error === 'string') {
        connection.turns.delete(response.id);
        connection.openQueries.delete(response.id);
      }
    }
    send(connection, unscopeResponse(response));
  });

  const server = createServer((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain', Connection: 'close' });
    res.end('web-katrain KataGo bridge. Connect to it from web-katrain with the WebSocket URL it printed.\n');
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => undefined);
    const key = req.headers['sec-websocket-key'];
    if (
      req.method !== 'GET'
      || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket'
      || req.headers['sec-websocket-version'] !== '13'
      || typeof key !== 'string'
    ) {
      rejectUpgrade(socket, '400 Bad Request', 'Expected a WebSocket upgrade.');
      return;
    }
    if (!isHostAllowed(req.headers.host, boundPort)) {
      rejectUpgrade(socket, '403 Forbidden', 'Unexpected Host header.');
      log(`Refused a connection with Host ${req.headers.host ?? '(none)'}.`);
      return;
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${websocketAcceptKey(key)}\r\n\r\n`,
    );
    const connection = { id: nextConnectionId++, socket, openQueries: new Set(), turns: new Map(), closed: false };

    // A refused page still completes the handshake, but only so it can be told
    // why in a close frame: a bare 403 reaches the page as an anonymous network
    // error, and the person would have nothing to go on. Nothing it sends is read.
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, options.allowedOrigins)) {
      log(`Refused a page from ${origin ?? '(no origin)'}; start with --allow-origin ${origin ?? '<origin>'} to accept it.`);
      closeConnection(connection, CLOSE_ORIGIN_NOT_ALLOWED, 'origin not allowed');
      return;
    }
    if (!isTokenValid(tokenFromRequestUrl(req.url), token)) {
      log(`Refused a page from ${origin}: wrong or missing token.`);
      closeConnection(connection, CLOSE_BAD_TOKEN, 'bad token');
      return;
    }

    connections.set(connection.id, connection);
    log(`Connected: ${origin} (connection ${connection.id}).`);
    send(connection, {
      bridge: 'hello',
      engineSession,
      protocol: BRIDGE_PROTOCOL_VERSION,
      ready,
      // The file name only: the page has no business knowing local paths.
      model: options.model ? basename(options.model) : null,
      humanModel: !!options.humanModel,
      reportAnalysisWinratesAs: 'BLACK',
    });

    const decoder = new FrameDecoder();
    const onData = (chunk) => {
      let frames;
      try {
        frames = decoder.push(chunk);
      } catch (err) {
        closeConnection(connection, err.closeCode ?? 1002, 'protocol error');
        return;
      }
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          closeConnection(connection, 1000, '');
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(0xa, frame.payload));
          continue;
        }
        if (frame.opcode === 0xa) continue;
        if (frame.opcode !== 0x1) {
          closeConnection(connection, 1003, 'text only');
          return;
        }
        let message;
        try {
          message = JSON.parse(frame.payload.toString('utf8'));
        } catch {
          send(connection, { error: 'Could not parse the message as JSON.' });
          continue;
        }
        const scoped = scopeClientMessage(connection.id, message, connection.openQueries);
        if (scoped.error) {
          send(connection, scoped.error);
          continue;
        }
        if (scoped.ack) send(connection, scoped.ack);
        for (const outgoing of scoped.forward) {
          if (scoped.isQuery) {
            connection.openQueries.add(outgoing.id);
            if (Array.isArray(outgoing.analyzeTurns)) connection.turns.set(outgoing.id, new Set(outgoing.analyzeTurns));
          }
          writeToEngine(outgoing);
        }
      }
    };
    if (head && head.length) onData(head);
    socket.on('data', onData);
    socket.on('close', () => closeConnection(connection, 1001, 'gone'));
  });

  function shutdown(exitCode, reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const connection of [...connections.values()]) {
      send(connection, { bridge: 'error', message: reason });
      closeConnection(connection, CLOSE_ENGINE_EXITED, reason.slice(0, 120));
    }
    server.close();
    if (!engineExited) engine.kill();
    (io.exit ?? ((code) => process.exit(code)))(exitCode);
  }

  const listening = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, LISTEN_HOST, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : options.port;
      boundPort = port;
      resolve({ port, url: `ws://${LISTEN_HOST}:${port}/?token=${token}` });
    });
  });

  return {
    token,
    katagoArgs,
    listening,
    close: () => shutdown(0, 'The bridge was stopped.'),
  };
}

async function main() {
  let options;
  try {
    options = parseBridgeArgs(process.argv.slice(2), process.env);
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${HELP}\n`);
    process.exit(2);
  }
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const bridge = startBridge(options);
  process.on('SIGINT', () => bridge.close());
  process.on('SIGTERM', () => bridge.close());
  try {
    const { url } = await bridge.listening;
    process.stdout.write(
      `\nKataGo bridge listening on 127.0.0.1:${options.port}\n`
      + `Command: ${options.katago} ${bridge.katagoArgs.join(' ')}\n`
      + `Pages allowed: ${options.allowedOrigins.join(', ')}\n\n`
      + 'In web-katrain, open Settings → AI/Engine → Local KataGo and paste:\n\n'
      + `  ${url}\n\n`
      + 'Keep this URL private: it lets a page use KataGo on this computer.\n\n',
    );
  } catch (err) {
    process.stderr.write(`Could not listen on 127.0.0.1:${options.port}: ${err.message}\n`);
    bridge.close();
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) void main();
