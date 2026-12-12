/**
 * Which engine answers analysis requests: KataGo compiled for the browser, or a
 * native KataGo on this computer behind scripts/katago-bridge.mjs.
 *
 * The store pushes the setting here rather than the engine client reading the
 * store, which would make the two modules import each other. It lives apart from
 * client.ts because many tests replace that module wholesale, and a store that
 * imported this from there would find it missing.
 */
import type { GameSettings } from '../../types';
import { embeddedConfig, type EmbeddedConfig } from './embeddedConfig';
type KataGoEngineSourceKind = GameSettings['engineSource'];

/** What getEngineInfo reports as the backend while the native engine is in use. */
export const NATIVE_KATAGO_BACKEND = 'katago (native)';

export const isNativeKataGoBackend = (backend: string | null | undefined): boolean =>
  backend?.trim().toLowerCase() === NATIVE_KATAGO_BACKEND;

type KataGoEngineSource = { kind: 'embedded'; options: EmbeddedConfig } | { kind: 'browser' } | { kind: 'local'; url: string };

let current: KataGoEngineSource = { kind: 'browser' };

const embeddedListeners = new Set<() => void>();
export function onEmbeddedEngineChange(dispose: () => void) {
  embeddedListeners.add(dispose);
}

export function setKataGoEngineSource(kind: KataGoEngineSourceKind, url: string, settings?: GameSettings): void {
  const previous = current;
  if (kind === 'embedded') {
    if (!settings) throw new Error('Missing embedded KataGo settings.');
    current = { kind, options: embeddedConfig(settings) };
  } else current = kind === 'local' ? { kind: 'local', url: url.trim() } : { kind: 'browser' };
  if (previous.kind === 'embedded' && JSON.stringify(previous) !== JSON.stringify(current)) {
    for (const dispose of embeddedListeners) dispose();
  }
}

export function getKataGoEngineSource(): KataGoEngineSource {
  return current;
}

// Older bridges, disconnected sockets and unverified custom URL models get
// isolated session keys. A WebSocket URL may include a secret, never store it.
export const pageSession: string = globalThis.crypto?.randomUUID?.() ?? String(Math.random());
let localSession = { url: '', id: pageSession };
let generation = 0;
const disconnectedSessions = new Map<string, string>();
export function setNativeSession(url: string, id?: string): void {
  localSession = { url: url.trim(), id: id || pageSession + '-' + ++generation };
}
export function nativeSession(url: string): string {
  const endpoint = url.trim();
  if (localSession.url === endpoint) return localSession.id;
  let id = disconnectedSessions.get(endpoint);
  if (!id) {
    id = pageSession + '-' + ++generation;
    disconnectedSessions.set(endpoint, id);
  }
  return id;
}
