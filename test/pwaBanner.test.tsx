import { describe, expect, it } from 'vitest';
import {
  getPwaBannerAutoDismissMs,
  PWA_INSTALL_PROMO_DISMISS_MS,
  PWA_INSTALL_REQUEST_EVENT,
  PWA_OFFLINE_READY_DISMISS_MS,
  requestPwaInstall,
  shouldReplacePwaBanner,
} from '../src/utils/pwa';

describe('PwaInstallBanner', () => {
  it('keeps update-ready banners ahead of generic install prompts', () => {
    expect(shouldReplacePwaBanner(null, 'install')).toBe(true);
    expect(shouldReplacePwaBanner('offline-ready', 'install')).toBe(true);
    expect(shouldReplacePwaBanner('update-ready', 'install')).toBe(false);
    expect(shouldReplacePwaBanner('update-ready', 'offline-ready')).toBe(false);
    expect(shouldReplacePwaBanner('install', 'update-ready')).toBe(true);
  });
});

describe('PWA card timing', () => {
  it('lets a report and an invitation leave on their own, but not an update', () => {
    expect(getPwaBannerAutoDismissMs('offline-ready')).toBe(PWA_OFFLINE_READY_DISMISS_MS);
    expect(getPwaBannerAutoDismissMs('install')).toBe(PWA_INSTALL_PROMO_DISMISS_MS);
    expect(getPwaBannerAutoDismissMs('ios-install')).toBe(PWA_INSTALL_PROMO_DISMISS_MS);
    expect(getPwaBannerAutoDismissMs('update-ready')).toBeNull();
    expect(PWA_OFFLINE_READY_DISMISS_MS).toBeLessThan(PWA_INSTALL_PROMO_DISMISS_MS);
    expect(PWA_INSTALL_PROMO_DISMISS_MS).toBeLessThanOrEqual(15_000);
  });

  it('keeps a card the person asked for from the menu until they close it', () => {
    expect(getPwaBannerAutoDismissMs('ios-install', true)).toBeNull();
    expect(getPwaBannerAutoDismissMs('install-help', true)).toBeNull();
  });

  it('asks the card to install through one window event', () => {
    const events: string[] = [];
    requestPwaInstall({ dispatchEvent: (event: Event) => { events.push(event.type); return true; } });
    expect(events).toEqual([PWA_INSTALL_REQUEST_EVENT]);
  });
});
