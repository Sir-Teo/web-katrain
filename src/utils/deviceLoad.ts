/**
 * When background work should wait, so Batch review never costs the person
 * using the device more than they would expect from an app they are not
 * looking at:
 *
 * - **hidden**: the tab is in the background. A browser throttles it anyway,
 *   and a review nobody is watching can wait for them to come back.
 * - **save-data**: the browser asks sites to save data (Data Saver, Lite
 *   mode), the nearest thing the web has to a battery-saver signal.
 * - **battery**: running on battery at 20% or less, where the Battery Status
 *   API exists (Chromium); elsewhere this never holds.
 */
export type DeviceHold = 'hidden' | 'save-data' | 'battery';

export const DEVICE_HOLD_TEXT: Record<DeviceHold, string> = {
  hidden: 'Paused while this tab is in the background.',
  'save-data': 'Paused because the browser is set to save data.',
  battery: 'Paused while the battery is low and not charging.',
};

/** Battery at or below this, unplugged, holds the queue. */
const LOW_BATTERY = 0.2;

interface BatteryLike {
  charging: boolean;
  level: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface DeviceEnvironment {
  visibilityState?: string;
  saveData?: boolean;
  battery?: Pick<BatteryLike, 'charging' | 'level'> | null;
}

/** The reason to hold, if any; the first one that applies. */
export function deviceHoldReason(env: DeviceEnvironment): DeviceHold | null {
  if (env.visibilityState === 'hidden') return 'hidden';
  if (env.saveData === true) return 'save-data';
  if (env.battery && !env.battery.charging && env.battery.level <= LOW_BATTERY) return 'battery';
  return null;
}

type NavigatorWithExtras = Navigator & {
  connection?: { saveData?: boolean; addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void };
  getBattery?: () => Promise<BatteryLike>;
};

const browserNavigator = (): NavigatorWithExtras | null =>
  typeof navigator === 'undefined' ? null : (navigator as NavigatorWithExtras);

let battery: BatteryLike | null = null;

/** What the browser says now. */
export function currentDeviceHold(): DeviceHold | null {
  const nav = browserNavigator();
  return deviceHoldReason({
    visibilityState: typeof document === 'undefined' ? undefined : document.visibilityState,
    saveData: nav?.connection?.saveData,
    battery,
  });
}

/**
 * Calls `onChange` whenever any of the three may have changed: the tab shown
 * or hidden, the data-saver setting, the battery charging or draining.
 */
export function watchDeviceLoad(onChange: () => void): () => void {
  const nav = browserNavigator();
  let stopped = false;
  const onVisibility = () => onChange();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  nav?.connection?.addEventListener?.('change', onChange);
  let watched: BatteryLike | null = null;
  if (nav && typeof nav.getBattery === 'function') {
    nav.getBattery().then((found) => {
      if (stopped) return;
      battery = found;
      watched = found;
      found.addEventListener?.('chargingchange', onChange);
      found.addEventListener?.('levelchange', onChange);
      onChange();
    }).catch(() => undefined);
  }
  return () => {
    stopped = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    nav?.connection?.removeEventListener?.('change', onChange);
    watched?.removeEventListener?.('chargingchange', onChange);
    watched?.removeEventListener?.('levelchange', onChange);
  };
}
