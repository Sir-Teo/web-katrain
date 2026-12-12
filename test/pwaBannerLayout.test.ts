// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PwaInstallBanner } from '../src/components/PwaInstallBanner';
import { useGameStore } from '../src/store/gameStore';
import { isDesktopLayoutSize, isMobileLayoutSize } from '../src/utils/responsiveLayout';
import { parseSgf } from '../src/utils/sgf';
import {
  PWA_INSTALL_ENGAGED_KEY,
  PWA_INSTALL_REQUEST_EVENT,
  PWA_OFFLINE_READY_EVENT,
  PWA_UPDATE_READY_EVENT,
  type PwaBannerType,
} from '../src/utils/pwa';
import { appStylesheet, DESKTOP, lengthPx, PHONE, PHONE_LANDSCAPE, type Media } from './helpers/appStylesheet';
import { DESKTOP_VIEWPORT, freshTab, PHONE_VIEWPORT, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

/*
 * The install / offline card, rendered and brought up the way the app brings
 * it up, and asked what the built stylesheet gives it under the flags the
 * rest of the app sets on the root element. Those flags are set here by hand,
 * as the components that own them set them: `dashboard-sidebar` and
 * `dashboard-hero` by DesktopDashboard, `bottom-more-sheet` by
 * BottomControlBar, `notification-shown` by NotificationToast.
 */

const sheet = await appStylesheet();
const root = document.documentElement;

const TYPES: PwaBannerType[] = ['install', 'ios-install', 'install-help', 'offline-ready', 'update-ready'];
const PROMOS: PwaBannerType[] = ['install', 'ios-install'];

const size = (width: number, height: number): Media => ({ ...DESKTOP, width, height });

const setUserAgent = (userAgent: string | null) => {
  if (userAgent === null) Reflect.deleteProperty(navigator, 'userAgent');
  else Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => userAgent });
};

/** Render the card and bring up one of its kinds through the app's own events. */
const bringUp = (type: PwaBannerType): HTMLElement => {
  render(createElement(PwaInstallBanner));
  act(() => {
    switch (type) {
      case 'offline-ready':
        window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT));
        break;
      case 'update-ready':
        window.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
        break;
      case 'install-help':
        // Asked for from the menu, with no browser prompt to run.
        window.dispatchEvent(new Event(PWA_INSTALL_REQUEST_EVENT));
        break;
      case 'ios-install':
        setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
        window.dispatchEvent(new Event(PWA_INSTALL_REQUEST_EVENT));
        break;
      case 'install': {
        // The browser offers its prompt; the app has been used, so it is shown.
        localStorage.setItem(PWA_INSTALL_ENGAGED_KEY, 'true');
        const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt: async () => undefined,
          userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
        });
        window.dispatchEvent(offer);
        break;
      }
    }
  });
  const card = document.querySelector<HTMLElement>('.pwa-install-banner');
  if (!card) throw new Error(`no ${type} card on screen`);
  expect(root.dataset.pwaBanner, 'the card it rendered').toBe(type);
  return card;
};

/** Set root flags for the length of `check`, as their owners do. */
const withFlags = <T>(flags: Record<string, string>, check: () => T): T => {
  for (const [name, value] of Object.entries(flags)) root.setAttribute(`data-${name}`, value);
  try {
    return check();
  } finally {
    for (const name of Object.keys(flags)) root.removeAttribute(`data-${name}`);
  }
};

const display = (card: Element, media: Media) => sheet.value(card, 'display', media);
const shown = (card: Element, media: Media) => display(card, media) !== 'none';

afterEach(() => {
  cleanup();
  setUserAgent(null);
  localStorage.clear();
});

describe('the card floats over the board instead of taking room from it', () => {
  it('offers just one dismissal for offline readiness and preserves a separate reload action for updates', () => {
    const offline = bringUp('offline-ready');
    expect(offline.querySelectorAll('button')).toHaveLength(1);
    expect(offline.querySelector('button')!.textContent).toBe('Dismiss');
    act(() => window.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT)));
    expect(offline.querySelectorAll('button')).toHaveLength(2);
  });

  it('publishes no height for the board to reserve, whichever card is up', () => {
    // It used to publish --pwa-banner-height, which the phone board column and
    // the desktop board stage both reserved: a Pixel 7's 19x19 board went from
    // 385px to 243px while the offline card was up, and an iPhone 13 with
    // analysis on was left with an 85px board area.
    for (const type of TYPES) {
      const before = root.getAttribute('style');
      bringUp(type);
      expect(root.getAttribute('style'), type).toBe(before);
      cleanup();
      setUserAgent(null);
    }
  });

  it('tells the stylesheet which card is up, and stops when it goes', () => {
    // The invitations step aside for the first-run rail by this attribute.
    for (const type of TYPES) {
      bringUp(type);
      expect(root.dataset.pwaBanner).toBe(type);
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(root.hasAttribute('data-pwa-banner'), type).toBe(false);
      cleanup();
      setUserAgent(null);
    }
  });
});

describe('every card yields on a screen with no height to spare', () => {
  it('steps aside below the height that makes this the desktop shell', () => {
    // The card is fixed, but the board reserves its height so it is never
    // covered -- which on a landscape phone is a 66px band out of 390px of
    // screen. Measured: the board is 203px with the card and 263px without.
    const card = bringUp('offline-ready');
    expect(isDesktopLayoutSize(1440, 499)).toBe(false);
    expect(isDesktopLayoutSize(1440, 500)).toBe(true);
    expect(shown(card, size(1440, 499))).toBe(false);
    expect(shown(card, PHONE_LANDSCAPE)).toBe(false);
    expect(shown(card, size(1440, 500))).toBe(true);
    expect(display(card, DESKTOP)).toBe('grid');
  });

  it('no longer exempts the two that report something', () => {
    // This rule used to hide only `install` and `ios-install`, on the grounds
    // that offline-ready and update-ready report something that happened and
    // "the stage reserve keeps them off the board". The reserve stops holding
    // once the board has shrunk as far as it goes. Measured with the update
    // card up, counting intersections elementFromPoint returns as something
    // other than the board: 171 at 568x320 (with the board shoved to top:4,
    // under the top bar), 95 at 568x360, 19 at 740x360 and 19 at 568x400, then
    // 0 from 568x440 up. A report withheld until the next portrait view is a
    // smaller loss than one sitting on a quarter of the board.
    for (const type of TYPES) {
      const card = bringUp(type);
      for (const media of [PHONE_LANDSCAPE, size(568, 320), size(568, 440), size(1440, 499)]) {
        expect(shown(card, media), `${type} at ${media.width}x${media.height}`).toBe(false);
      }
      expect(shown(card, PHONE), `${type} on a phone held upright`).toBe(true);
      cleanup();
      setUserAgent(null);
    }
  });
});

describe('desktop PWA banner layout', () => {
  it('moves clear of the open analysis panel by the panel width token', () => {
    const card = bringUp('offline-ready');
    const right = (media: Media) => sheet.value(card, 'right', media) ?? '';
    const sidebarColumn = (() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="wk-dashboard"><div class="body" id="dashboard-body"></div></div>');
      const body = document.getElementById('dashboard-body')!;
      const columns = sheet.value(body, 'grid-template-columns', DESKTOP) ?? '';
      body.parentElement!.remove();
      return columns.trim().split(/\s+/).at(-1);
    })();
    // The sidebar is the dashboard grid's last column, and the card keeps
    // that same width clear of the right edge, so the two stay aligned as
    // the panel grows.
    expect(sidebarColumn).toBe('var(--sidebar-w)');
    withFlags({ 'dashboard-sidebar': 'open' }, () => {
      expect(right(DESKTOP)).toContain('var(--sidebar-w)');
      // The phone shell has no side panel to clear.
      expect(right(PHONE)).not.toContain('var(--sidebar-w)');
    });
    expect(right(DESKTOP)).not.toContain('var(--sidebar-w)');
  });

  it('yields to the mobile More Controls sheet, which it outranks by accident', () => {
    // The sheet is z-50 inside a zIndex: 20 ancestor, so its 50 is local and
    // this banner's root-level 45 paints over it. Measured before the fix:
    // Rotate board 98% covered, Resign and Play on from here 85%, all three
    // returning the banner from elementFromPoint.
    const card = bringUp('update-ready');
    expect(shown(card, PHONE)).toBe(true);
    withFlags({ 'bottom-more-sheet': 'open' }, () => {
      expect(shown(card, PHONE)).toBe(false);
    });
  });

  it('lets the invitations yield to the first-run start rail rather than climb over the board', () => {
    /**
     * The card is fixed inside the board column, so it has only two places to
     * go on a first visit: on the start rail, or on the board. Raising it clear
     * of the rail put it over 14 intersections, N1 to T2, where a click reached
     * the card and did nothing.
     *
     * So it steps aside entirely while the rail is up -- the same treatment the
     * mobile sheet gets above -- and the rail-height reserve it used to stack on
     * is gone with it.
     */
    for (const type of TYPES) {
      const card = bringUp(type);
      const bottom = sheet.value(card, 'bottom', DESKTOP);
      withFlags({ 'dashboard-hero': 'shown' }, () => {
        // Only the promos step aside. The rest report something, or were
        // asked for from the menu, and still show -- no higher than usual.
        expect(shown(card, DESKTOP), type).toBe(!PROMOS.includes(type));
        expect(sheet.value(card, 'bottom', DESKTOP), type).toBe(bottom);
      });
      expect(shown(card, DESKTOP), `${type} once the rail is gone`).toBe(true);
      cleanup();
      setUserAgent(null);
    }
  });

  it('yields to a notification wherever the app is the mobile shell, and only there', () => {
    /**
     * On a phone the card, the toast, the board controls and the tab bar all
     * stack off the bottom edge, and the card's height pushes the toast up onto
     * the board. Measured at 390x844 with a game loaded: 19 of 361 intersections
     * came back from `elementFromPoint` as the toast, and dismissing the card by
     * hand took that to 0. Pre-existing -- the same 19 at the commit before
     * mobile notifications were last touched.
     *
     * Scoped to the mobile shell: on a wider screen the card sits in the board
     * column's bottom corner and the toast in the top one, so hiding it there
     * would cost a promo for no gain. The app's own mobile-shell bound, not a
     * phone-width guess: the shell runs to 1023px, so a narrower scope leaves
     * the collision on every tablet.
     */
    const card = bringUp('offline-ready');
    for (const [width, height] of [[390, 844], [768, 1024], [1023, 800], [1024, 800], [1440, 900], [1440, 500]] as const) {
      const media = size(width, height);
      const where = `${width}x${height}`;
      expect(shown(card, media), `${where} with no toast`).toBe(true);
      const withToast = withFlags({ 'notification-shown': 'true' }, () => shown(card, media));
      expect(withToast, `${where} with a toast`).toBe(!isMobileLayoutSize(width, height));
    }
  });
});

describe('the card lets its own explanation be read', () => {
  it('wraps the detail line instead of cutting it, at every width', () => {
    // Measured at 1440x900 and 1024x800 against the built stylesheet: the line
    // had 224px to itself and the sentence needed 432px, so 208px of it was
    // cut -- "...and the bundled small model are ca". Four of the five strings
    // lost about half, including the two that only work if they are read: the
    // iOS "Tap Share, then Add to Home Screen" instructions, and the advice
    // after a blocked install prompt.
    bringUp('ios-install');
    const detail = screen.getByText(/Tap Share, then Add to Home Screen/);
    expect(detail.classList.contains('pwa-install-detail')).toBe(true);
    for (const media of [DESKTOP, size(1024, 800), size(640, 900), PHONE]) {
      const where = `${media.width}x${media.height}`;
      expect(sheet.value(detail, 'white-space', media) ?? 'normal', where).toBe('normal');
      expect(sheet.value(detail, 'text-overflow', media) ?? 'clip', where).not.toBe('ellipsis');
    }
  });

  it('lets a wrapped card grow rather than clipping it', () => {
    const card = bringUp('install-help');
    for (const media of [DESKTOP, size(1024, 800), PHONE]) {
      expect(sheet.value(card, 'max-height', media) ?? 'none', `${media.width}x${media.height}`).toBe('none');
    }
  });
});

describe('the card sits inside the board stage on the desktop dashboard', () => {
  const s = () => useGameStore.getState();

  beforeAll(async () => {
    await freshTab();
    s().resetGame();
  });
  afterAll(async () => {
    cleanup();
    vi.restoreAllMocks();
    s().resetGame();
    await freshTab();
  });

  /**
   * The card's `bottom` in px: custom properties from the root's own style
   * first, as DesktopDashboard publishes there, then from the stylesheet; no
   * safe-area inset, as on a desktop screen.
   */
  const bottomPx = (card: Element, media: Media): number => {
    let text = sheet.value(card, 'bottom', media) ?? '';
    // Substitute the leftmost var() or env() until none is left.
    for (let guard = 0; ; guard += 1) {
      if (guard > 20) throw new Error(`cannot resolve "${text}"`);
      const call = /\b(var|env)\(/.exec(text);
      if (!call) break;
      const open = call.index + call[0].length - 1;
      let depth = 0;
      let close = open;
      let comma = -1;
      for (; close < text.length; close += 1) {
        if (text[close] === '(') depth += 1;
        else if (text[close] === ')' && --depth === 0) break;
        else if (text[close] === ',' && depth === 1 && comma < 0) comma = close;
      }
      const name = text.slice(open + 1, comma < 0 ? close : comma).trim();
      const fallback = comma < 0 ? undefined : text.slice(comma + 1, close).trim();
      const value = call[1] === 'env'
        ? '0px'
        : root.style.getPropertyValue(name).trim() || sheet.value(root, name, media) || fallback;
      if (value === undefined) throw new Error(`${name} is not set`);
      text = text.slice(0, call.index) + value + text.slice(close + 1);
    }
    text = text.replace(/max\(([^()]*)\)/g, (_, list: string) =>
      `${Math.max(...list.split(',').map((part) => Number.parseFloat(part)))}px`);
    // What is left is lengths in calc(), which lengthPx reads.
    return lengthPx({ ...sheet, value: () => text }, card, 'bottom', media)!;
  };

  it('is placed above everything docked below the stage, not just the navbar', async () => {
    // Placed by the navbar's height alone, the card covered the metrics bar
    // (win rate, score) that sits between the stage and the navbar: measured
    // at 1024x768 it hid "Black win 67.9%" and "Score".
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // The stage ends 160px above the window's bottom edge: the metrics bar
      // and the navbar between them.
      return this.classList.contains('board-stage') ? new DOMRect(0, 60, 1100, 680) : original.call(this);
    });
    const app = await renderApp(DESKTOP_VIEWPORT);
    expect(app.container.querySelector('.wk-dashboard .board-stage')).not.toBeNull();
    expect(root.style.getPropertyValue('--dashboard-stage-bottom-inset')).toBe(`${DESKTOP_VIEWPORT.height - 740}px`);

    // A free header slot keeps offline status above both the board and
    // the start actions. An update needs its full card and must still
    // clear the measured stage inset by its 12px margin.
    const card = bringUp('offline-ready');
    const slot = app.container.querySelector('.wk-dashboard .header-spacer')!;
    expect(sheet.value(slot, 'anchor-name', DESKTOP)).toBe('--dashboard-status');
    expect(sheet.value(card, 'position-anchor', DESKTOP)).toBe('--dashboard-status');
    expect(sheet.value(card, 'bottom', DESKTOP)).toBe('auto');
    act(() => window.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT)));
    expect(root.dataset.pwaBanner).toBe('update-ready');
    expect(bottomPx(card, DESKTOP)).toBe(160 + 12);

    // And with no dashboard to measure, it falls back to the bars it knows of.
    cleanup();
    expect(root.style.getPropertyValue('--dashboard-stage-bottom-inset')).toBe('');
    const alone = bringUp('offline-ready');
    const bar = lengthPx(sheet, root, '--ui-bar-height', DESKTOP)!;
    expect(bottomPx(alone, DESKTOP)).toBe(bar + 12);
  }, 30_000);

  it('takes no room from the board column on either shell while it is up', async () => {
    // A game under way, analysis off: the dashboard holds the metrics bar's
    // room under the board, and no first-run rail is up.
    s().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dp];B[qp])'));
    s().navigateEnd();
    if (s().isAnalysisMode) s().toggleAnalysisMode();

    for (const viewport of [DESKTOP_VIEWPORT, PHONE_VIEWPORT]) {
      const media = viewport === DESKTOP_VIEWPORT ? DESKTOP : PHONE;
      const app = await renderApp(viewport);
      const board = app.container.querySelector('[data-board-snapshot="true"]');
      expect(board, `${viewport.width}x${viewport.height}`).not.toBeNull();
      const column: Element[] = [];
      for (let element: Element | null = board; element && element !== document.body; element = element.parentElement) {
        column.push(element);
      }
      const PROPERTIES = ['padding-bottom', 'padding-top', 'margin-bottom', 'bottom', 'height', 'max-height', 'min-height', 'flex-basis', 'grid-template-rows', 'display'];
      const room = () => column.map((element) => PROPERTIES.map((property) => sheet.explain(element, property, media)));
      const without = room();
      for (const type of TYPES) {
        const up = withFlags({ 'pwa-banner': type }, room);
        expect(up, `${type} at ${viewport.width}x${viewport.height}`).toEqual(without);
      }

      if (viewport === DESKTOP_VIEWPORT) {
        // The one reserve the stage does keep: the metrics bar's footprint,
        // so Tab does not resize the board. 12px of stage padding and the
        // bar's 44px, with a card up or not.
        const stage = app.container.querySelector('.wk-dashboard .board-stage')!;
        expect(stage.closest('.wk-dashboard')!.getAttribute('data-commandbar')).toBe('reserved');
        expect(lengthPx(sheet, stage, 'padding-bottom', DESKTOP)).toBe(12 + 44);
        for (const type of TYPES) {
          expect(withFlags({ 'pwa-banner': type }, () => lengthPx(sheet, stage, 'padding-bottom', DESKTOP)), type).toBe(56);
        }
      }
      cleanup();
    }
  }, 60_000);
});
