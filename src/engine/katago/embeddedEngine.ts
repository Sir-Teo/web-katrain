import { onEmbeddedEngineChange } from './engineSource';
import { embeddedAvailable, type EmbeddedConfig, type NativeCommand } from './embeddedConfig';
import { KataGoRemoteClient, type BridgeSocket } from './remoteClient';

export function startNativeWorker(command: NativeCommand, options: EmbeddedConfig,
                                  receive: (line: string) => void, fail: (reason: string) => void) {
  if (!embeddedAvailable()) throw new Error('KataGo C++ requires cross-origin isolation and WebAssembly threads. Reload after the first visit or choose a different engine.');
  const worker = new Worker(new URL('./embeddedWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<{ line: string } | { error: string }>) => {
    if ('error' in data) fail(data.error);
    else receive(data.line);
  };
  worker.onerror = (e) => fail(e.message || 'Could not start the KataGo worker.');
  worker.onmessageerror = () => fail('Unreadable KataGo worker response.');
  worker.postMessage({ command, options });
  return worker;
}

// Mirror the native JSON transport so groups, query priorities, cancellation,
// live focus and the perspective/ownership conversion have a single code path.
function embeddedSocket(options: EmbeddedConfig): BridgeSocket {
  let open = false;
  const socket: BridgeSocket = {
    readyState: 0, onmessage: null, onclose: null, onopen: null, onerror: null,
    send: (line) => {
      if (options.mode === 'reference') {
        const query = JSON.parse(line);
        if (query.overrideSettings) {
          query.overrideSettings.wideRootNoise = 0;
          query.overrideSettings.rootNumSymmetriesToSample = 1;
          // Reference searches run to the visit budget. Keep user cancellation
          // and live updates available throughout a long review.
          delete query.overrideSettings.maxTime;
          line = JSON.stringify(query);
        }
      }
      worker.postMessage(line);
    },
    close: () => { worker.terminate(); open = false; Object.assign(socket, { readyState: 3 }); },
  };
  const worker = startNativeWorker('analysis', options, (line) => {
    if (!open) {
      if (!line.startsWith('{')) return;
      const message = JSON.parse(line);
      if (message.id !== 'init') return;
      if (message.error || !message.models?.length) {
        fail(message.error || 'KataGo could not identify its model.');
        return;
      }
      open = true;
      Object.assign(socket, { readyState: 1 });
      socket.onmessage?.({ data: JSON.stringify({
        bridge: 'hello', protocol: 1, ready: true, model: message.models[0].internalName,
        humanModel: message.models.length > 1,
      }) });
    } else socket.onmessage?.({ data: line });
  }, fail);
  function fail(reason: string) {
    socket.close();
    socket.onclose?.({ reason });
  }
  worker.postMessage(JSON.stringify({ id: 'init', action: 'query_models' }));
  return socket;
}

export function createEmbeddedClient(options: EmbeddedConfig) {
  return new KataGoRemoteClient('embedded', { embedded: true, createSocket: () => embeddedSocket(options) });
}

let active: { key: string; client: KataGoRemoteClient } | undefined;
export function getEmbeddedClient(options: EmbeddedConfig) {
  const key = JSON.stringify(options);
  if (active?.key !== key) {
    disposeEmbeddedClient();
    active = { key, client: createEmbeddedClient(options) };
  }
  return active.client;
}

export function disposeEmbeddedClient() {
  active?.client.dispose();
  active = undefined;
}

onEmbeddedEngineChange(disposeEmbeddedClient);
