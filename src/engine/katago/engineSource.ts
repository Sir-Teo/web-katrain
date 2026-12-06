/**
 * Which engine answers analysis requests: KataGo compiled for the browser, or a
 * native KataGo on this computer behind scripts/katago-bridge.mjs.
 *
 * The store pushes the setting here rather than the engine client reading the
 * store, which would make the two modules import each other. It lives apart from
 * client.ts because many tests replace that module wholesale, and a store that
 * imported this from there would find it missing.
 */
export type KataGoEngineSourceKind = 'browser' | 'local';

/** What getEngineInfo reports as the backend while the native engine is in use. */
export const NATIVE_KATAGO_BACKEND = 'katago (native)';

export const isNativeKataGoBackend = (backend: string | null | undefined): boolean =>
  backend?.trim().toLowerCase() === NATIVE_KATAGO_BACKEND;

export type KataGoEngineSource = { kind: 'browser' } | { kind: 'local'; url: string };

let current: KataGoEngineSource = { kind: 'browser' };

export function setKataGoEngineSource(kind: KataGoEngineSourceKind, url: string): void {
  current = kind === 'local' ? { kind: 'local', url: url.trim() } : { kind: 'browser' };
}

export function getKataGoEngineSource(): KataGoEngineSource {
  return current;
}
