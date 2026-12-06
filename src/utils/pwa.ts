import { getLocalStorage } from './storage';
import { mediaQueryMatches } from './mediaQuery';

export const PWA_OFFLINE_READY_EVENT = 'web-katrain:pwa-offline-ready';
export const PWA_UPDATE_READY_EVENT = 'web-katrain:pwa-update-ready';
/** Dispatched by a menu's "Install app" item; the install card answers it. */
export const PWA_INSTALL_REQUEST_EVENT = 'web-katrain:pwa-install-request';
export const PWA_INSTALL_DISMISSED_KEY = 'web-katrain:pwa-install-dismissed:v1';
export const PWA_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const PWA_VERSION_UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const PWA_UPDATE_ACTIVATION_TIMEOUT_MS = 2_000;

type PwaStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type PwaTimerTarget = Pick<Window, 'setInterval' | 'clearInterval'>;
type PwaEventTarget = Pick<Window, 'addEventListener' | 'removeEventListener' | 'dispatchEvent'>;
type PwaReloadTarget = { location?: Pick<Location, 'reload'> };
type PwaControllerChangeTarget = {
  addEventListener: (type: 'controllerchange', listener: () => void) => void;
  removeEventListener: (type: 'controllerchange', listener: () => void) => void;
};
type PwaUpdateRegistration = Pick<ServiceWorkerRegistration, 'update' | 'waiting'>;
type PwaVersionResponse = Pick<Response, 'ok' | 'json'>;
type PwaVersionFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<PwaVersionResponse>;
export type PwaBannerType = 'install' | 'ios-install' | 'install-help' | 'offline-ready' | 'update-ready';
type InstallPromptChoice = { outcome: 'accepted' | 'dismissed'; platform?: string };
type InstallPromptLike = {
  prompt: () => Promise<void> | void;
  userChoice?: Promise<InstallPromptChoice>;
};
type IosInstallNavigator = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>;

let activePwaRegistration: ServiceWorkerRegistration | null = null;
let activePwaServiceWorker: PwaControllerChangeTarget | null = null;

function getNavigator(target?: Navigator | null): Navigator | null {
  if (target !== undefined) return target;
  try {
    return typeof globalThis.navigator === 'undefined' ? null : globalThis.navigator;
  } catch {
    return null;
  }
}

function getStorage(storage?: PwaStorage | null): PwaStorage | null {
  if (storage !== undefined) return storage;
  return getLocalStorage();
}

export function getServiceWorkerUrl(baseUrl: string): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalized}sw.js`;
}

export function getVersionMetadataUrl(baseUrl: string, timestamp = Date.now()): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalized}version.json?t=${encodeURIComponent(String(timestamp))}`;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const source = getNavigator();
  return (
    mediaQueryMatches('(display-mode: standalone)') ||
    (source !== null && (source as Navigator & { standalone?: boolean }).standalone === true)
  );
}

export function isIosPwaInstallCandidate(target?: IosInstallNavigator | Navigator | null): boolean {
  const source = getNavigator(target as Navigator | null | undefined) as IosInstallNavigator | null;
  if (!source) return false;
  try {
    const userAgent = source.userAgent || '';
    const platform = source.platform || '';
    const maxTouchPoints = Number(source.maxTouchPoints || 0);
    return /iPad|iPhone|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
  } catch {
    return false;
  }
}

export function shouldUseBrowserPwaInstallPrompt(target?: IosInstallNavigator | Navigator | null): boolean {
  return !isIosPwaInstallCandidate(target);
}

export function shouldReplacePwaBanner(currentType: PwaBannerType | null, nextType: PwaBannerType): boolean {
  return currentType !== 'update-ready' || nextType === 'update-ready';
}

/**
 * How long a card stays up on its own, or null for "until answered".
 *
 * The cards float over the board rather than taking room from it, so they have
 * to leave by themselves: on a phone the offline card sat over the candidate
 * chips until someone found its Dismiss button, and the install card sat there
 * on every visit. A report ("Offline ready") needs a few seconds; an
 * invitation a few more, and the menu's Install app item keeps it reachable.
 * An update is something to act on, and a card the person asked for from the
 * menu is theirs to close.
 */
export const PWA_OFFLINE_READY_DISMISS_MS = 6_000;
export const PWA_INSTALL_PROMO_DISMISS_MS = 12_000;

export function getPwaBannerAutoDismissMs(type: PwaBannerType, requested = false): number | null {
  if (requested || type === 'update-ready') return null;
  if (type === 'offline-ready') return PWA_OFFLINE_READY_DISMISS_MS;
  return PWA_INSTALL_PROMO_DISMISS_MS;
}

/** Ask the install card to install now, or to say how. Call from a click. */
export function requestPwaInstall(target?: Pick<Window, 'dispatchEvent'> | null): void {
  try {
    const eventTarget = target ?? (typeof window === 'undefined' ? null : window);
    eventTarget?.dispatchEvent(new Event(PWA_INSTALL_REQUEST_EVENT));
  } catch {
    // Nothing is listening outside a browser.
  }
}

export function getServiceWorkerContainer(target?: Navigator | null): ServiceWorkerContainer | null {
  const source = getNavigator(target);
  if (!source) return null;
  try {
    const serviceWorker = (source as Navigator & { serviceWorker?: ServiceWorkerContainer }).serviceWorker;
    if (!serviceWorker || typeof serviceWorker.register !== 'function') return null;
    return serviceWorker;
  } catch {
    return null;
  }
}

export function schedulePwaUpdateChecks(
  registration: Pick<ServiceWorkerRegistration, 'update'> | null,
  intervalMs = PWA_UPDATE_CHECK_INTERVAL_MS,
  target?: PwaTimerTarget | null
): (() => void) | null {
  if (!registration || intervalMs <= 0) return null;
  const timerTarget = target ?? (typeof window === 'undefined' ? null : window);
  if (!timerTarget) return null;
  const id = timerTarget.setInterval(() => {
    try {
      void registration.update().catch((err: unknown) => {
        console.warn('[pwa] service worker update check failed', err);
      });
    } catch (err) {
      console.warn('[pwa] service worker update check failed', err);
    }
  }, intervalMs);
  return () => timerTarget.clearInterval(id);
}

function getPwaFetch(fetcher?: PwaVersionFetch | null): PwaVersionFetch | null {
  if (fetcher !== undefined) return fetcher;
  try {
    return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
  } catch {
    return null;
  }
}

function getPwaEventTarget(target?: PwaEventTarget | null): PwaEventTarget | null {
  if (target !== undefined) return target;
  try {
    return typeof window === 'undefined' ? null : window;
  } catch {
    return null;
  }
}

function isComparableBuildHash(value: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(value);
}

export async function checkVersionMetadataUpdate({
  currentGitHash,
  baseUrl,
  fetcher,
  target,
  timestamp = Date.now(),
}: {
  currentGitHash: string;
  baseUrl: string;
  fetcher?: PwaVersionFetch | null;
  target?: PwaEventTarget | null;
  timestamp?: number;
}): Promise<boolean> {
  if (!isComparableBuildHash(currentGitHash)) return false;
  const pwaFetch = getPwaFetch(fetcher);
  const eventTarget = getPwaEventTarget(target);
  if (!pwaFetch || !eventTarget) return false;

  try {
    const response = await pwaFetch(getVersionMetadataUrl(baseUrl, timestamp), { cache: 'no-store' });
    if (!response.ok) return false;
    const metadata = (await response.json()) as { gitHash?: unknown };
    const latestGitHash = typeof metadata.gitHash === 'string' ? metadata.gitHash : '';
    if (!isComparableBuildHash(latestGitHash) || latestGitHash === currentGitHash) return false;

    eventTarget.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function scheduleVersionMetadataUpdateChecks({
  currentGitHash,
  baseUrl,
  intervalMs = PWA_VERSION_UPDATE_CHECK_INTERVAL_MS,
  fetcher,
  target,
}: {
  currentGitHash: string;
  baseUrl: string;
  intervalMs?: number;
  fetcher?: PwaVersionFetch | null;
  target?: (PwaTimerTarget & PwaEventTarget) | null;
}): (() => void) | null {
  if (intervalMs <= 0 || !isComparableBuildHash(currentGitHash)) return null;
  const timerTarget = target ?? (typeof window === 'undefined' ? null : window);
  if (!timerTarget) return null;
  let updateSeen = false;
  const check = () => {
    if (updateSeen) return;
    void checkVersionMetadataUpdate({ currentGitHash, baseUrl, fetcher, target: timerTarget }).then((found) => {
      updateSeen ||= found;
    });
  };
  const id = timerTarget.setInterval(check, intervalMs);
  timerTarget.addEventListener('focus', check);
  return () => {
    timerTarget.clearInterval(id);
    timerTarget.removeEventListener('focus', check);
  };
}

export async function requestPwaUpdateActivation(
  registration: Pick<PwaUpdateRegistration, 'waiting'> | null = activePwaRegistration,
  target?: PwaReloadTarget | null,
  serviceWorker: PwaControllerChangeTarget | null = activePwaServiceWorker,
  timeoutMs = PWA_UPDATE_ACTIVATION_TIMEOUT_MS
): Promise<void> {
  const waiting = registration?.waiting;
  if (waiting && serviceWorker) {
    await new Promise<void>((resolve) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        serviceWorker.removeEventListener('controllerchange', finish);
        if (timeoutId !== null) clearTimeout(timeoutId);
        resolve();
      };
      try {
        serviceWorker.addEventListener('controllerchange', finish);
        timeoutId = setTimeout(finish, Math.max(0, timeoutMs));
        waiting.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        finish();
      }
    });
  } else {
    try {
      waiting?.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      // Ignore blocked service worker messaging.
    }
  }
  try {
    const reloadTarget = target ?? (typeof window === 'undefined' ? null : window);
    reloadTarget?.location?.reload();
  } catch {
    // Ignore reload failures.
  }
}

export function hasServiceWorkerController(serviceWorker: Pick<ServiceWorkerContainer, 'controller'> | null): boolean {
  try {
    return !!serviceWorker?.controller;
  } catch {
    return false;
  }
}

/**
 * Whether a registration is already holding an update at the moment this page
 * finds it.
 *
 * `updatefound` only fires for a worker that begins installing while this page
 * is listening, and `install` in sw.js deliberately no longer calls
 * `skipWaiting()`. So a worker that finished installing earlier -- on a
 * previous visit, or in another tab -- is parked in `waiting` and stays there
 * across reloads, with nothing to announce it: the update was offered once,
 * dismissed, and then never offered again by this path. Ask the registration
 * directly instead of waiting for an event that has already been and gone.
 *
 * Only when this page is controlled. Without a controller there is no previous
 * version to replace, so a waiting worker is the first install finishing, which
 * the offline-ready notice already covers.
 */
export function hasPendingServiceWorkerUpdate(
  registration: Pick<PwaUpdateRegistration, 'waiting'> | null,
  serviceWorker: Pick<ServiceWorkerContainer, 'controller'> | null
): boolean {
  try {
    if (!registration?.waiting) return false;
  } catch {
    return false;
  }
  return hasServiceWorkerController(serviceWorker);
}

export async function runPwaInstallPrompt(prompt: InstallPromptLike): Promise<'accepted' | 'dismissed' | 'failed'> {
  try {
    await prompt.prompt();
    const choice = prompt.userChoice ? await prompt.userChoice : null;
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'failed';
  }
}

export function getPwaInstallDismissed(storage?: PwaStorage | null): boolean {
  try {
    return getStorage(storage)?.getItem(PWA_INSTALL_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPwaInstallDismissed(dismissed: boolean, storage?: PwaStorage | null): void {
  try {
    const target = getStorage(storage);
    if (!target) return;
    if (dismissed) target.setItem(PWA_INSTALL_DISMISSED_KEY, 'true');
    else target.removeItem(PWA_INSTALL_DISMISSED_KEY);
  } catch {
    // Ignore storage failures.
  }
}

/**
 * The install invitation waits until the app has been used for something.
 *
 * It used to appear on the very first load, and on a phone that meant the
 * "Install on iPhone or iPad" card covering half the home menu before the
 * visitor had seen what the app was. Asking someone to keep an app lands better
 * once they have a reason to: a game saved or opened, a review run to the end,
 * or a game's worth of moves played. Remembered, so a later visit can offer it
 * straight away; dismissal is separate and still final.
 */
export const PWA_INSTALL_ENGAGED_KEY = 'web-katrain:pwa-install-engaged:v1';
export const PWA_INSTALL_ENGAGED_EVENT = 'web-katrain:pwa-install-engaged';
/**
 * Moves added to the board in one visit, the player's and the engine's
 * together, before playing counts as using the app: a 9x9 game is about 40 to
 * 60, so this is a third of a short game, well past trying out a few clicks.
 */
export const PWA_INSTALL_ENGAGEMENT_MOVES = 20;

export function getPwaInstallEngaged(storage?: PwaStorage | null): boolean {
  try {
    return getStorage(storage)?.getItem(PWA_INSTALL_ENGAGED_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Record that the app has been used, and tell a listening install card. Safe
 * to call as often as convenient: after the first time it does nothing.
 * Returns whether this call was the one that recorded it.
 *
 * Without storage nothing is recorded and the card is not told. A dismissal
 * could not be kept either, so offering the card then would mean offering it
 * again after every save.
 */
export function markPwaInstallEngaged(
  storage?: PwaStorage | null,
  target?: Pick<Window, 'dispatchEvent'> | null,
): boolean {
  if (getPwaInstallEngaged(storage)) return false;
  const store = getStorage(storage);
  if (!store) return false;
  try {
    store.setItem(PWA_INSTALL_ENGAGED_KEY, 'true');
  } catch {
    return false;
  }
  try {
    const eventTarget = target ?? (typeof window === 'undefined' ? null : window);
    eventTarget?.dispatchEvent(new Event(PWA_INSTALL_ENGAGED_EVENT));
  } catch {
    // Nothing is listening outside a browser.
  }
  return true;
}

/**
 * Whether an install invitation (the browser's or the iOS instructions) may be
 * shown now. Update and offline notices are not invitations and do not ask.
 */
export function shouldOfferPwaInstall(state: { engaged: boolean; dismissed: boolean; standalone: boolean }): boolean {
  return state.engaged && !state.dismissed && !state.standalone;
}

/**
 * Tell the worker which bundles this page actually loaded.
 *
 * The worker precaches what `index.html` names, but the app imports the rest
 * of its first paint itself, and those requests are made while the worker is
 * still installing -- fetched outside it, and never seen again. A first visit
 * therefore reached the error page offline, while a second visit was fine.
 *
 * Reporting them keeps the worker's own rule: cache what was used, not what
 * might be. Exported for the test; safe to call when nothing is controlling
 * the page, in which case there is nobody to tell and it does nothing.
 */
function reportUsedAssetsToServiceWorker(
  container: ServiceWorkerContainer | null = getServiceWorkerContainer(),
): void {
  const controller = container?.controller;
  if (!controller || typeof performance === 'undefined') return;
  try {
    const urls = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.startsWith(window.location.origin) && name.includes('/assets/'));
    if (urls.length === 0) return;
    controller.postMessage({ type: 'CACHE_USED_ASSETS', urls });
  } catch {
    // Never let an optimisation of the next visit disturb this one.
  }
}

export function registerServiceWorker(): void {
  if (import.meta.env.DEV) return;
  if (typeof window === 'undefined') return;
  const serviceWorker = getServiceWorkerContainer();
  if (!serviceWorker) return;

  const swUrl = getServiceWorkerUrl(import.meta.env.BASE_URL || '/');
  activePwaServiceWorker = serviceWorker;
  window.addEventListener('load', () => {
    serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL || '/' })
      .then((registration) => {
        activePwaRegistration = registration;
        schedulePwaUpdateChecks(registration);
        // Once a worker is in charge, hand it the bundles this load already
        // fetched past it. `controllerchange` covers the first visit, where
        // nothing is controlling the page until `clients.claim()` runs.
        reportUsedAssetsToServiceWorker(serviceWorker);
        serviceWorker.addEventListener('controllerchange', () => {
          reportUsedAssetsToServiceWorker(serviceWorker);
        });
        if (hasPendingServiceWorkerUpdate(registration, serviceWorker)) {
          window.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
        }
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state !== 'installed') return;
            const eventName = hasServiceWorkerController(serviceWorker)
              ? PWA_UPDATE_READY_EVENT
              : PWA_OFFLINE_READY_EVENT;
            window.dispatchEvent(new Event(eventName));
          });
        });
      })
      .catch((err: unknown) => {
        console.warn('[pwa] service worker registration failed', err);
      });
  });
}
