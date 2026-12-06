import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

const banner = readFileSync(new URL('../src/components/PwaInstallBanner.tsx', import.meta.url), 'utf8');

describe('the card floats over the board instead of taking room from it', () => {
  it('publishes no height for the board to reserve', () => {
    // It used to publish --pwa-banner-height, which the phone board column and
    // the desktop board stage both reserved: a Pixel 7's 19x19 board went from
    // 385px to 243px while the offline card was up, and an iPhone 13 with
    // analysis on was left with an 85px board area.
    expect(banner).not.toContain("setProperty('--pwa-banner-height'");
    expect(css).not.toContain('--pwa-banner-height');
    const dashboardCss = readFileSync(
      new URL('../src/components/dashboard/dashboard.css', import.meta.url),
      'utf8'
    );
    expect(dashboardCss).not.toContain('--pwa-banner-height');
    expect(dashboardCss).not.toContain('--pwa-stage-reserve');
  });

  it('still tells the stylesheet which card is up', () => {
    // The invitations step aside for the first-run rail by this attribute.
    expect(banner).toContain('root.dataset.pwaBanner = banner.type;');
  });
});

describe('every card yields on a screen with no height to spare', () => {
  it('steps aside below the height that makes this the desktop shell', () => {
    // The card is fixed, but the board reserves its height so it is never
    // covered -- which on a landscape phone is a 66px band out of 390px of
    // screen. Measured: the board is 203px with the card and 263px without.
    const start = css.indexOf('  @media (max-height: 499px) {\n    .pwa-install-banner');
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('\n  }\n', css.indexOf('display: none;', start)));
    expect(block).toContain('display: none;');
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
    const start = css.indexOf('  @media (max-height: 499px) {\n    .pwa-install-banner');
    const block = css.slice(start, css.indexOf('\n  }\n', css.indexOf('display: none;', start)));
    expect(block).not.toContain("data-pwa-banner='install'");
    expect(block).not.toContain("data-pwa-banner='ios-install'");

    // The promos still yield to the first-run hero, which is a separate rule
    // and about crowding rather than height.
    expect(css).toContain("  :root[data-pwa-banner='install'][data-dashboard-hero='shown'] .pwa-install-banner,");
  });

  it('uses the same height bound as the rest of the shell rules', () => {
    expect(css).toContain('@media (max-width: 1023px), (max-height: 499px)');
  });
});

describe('desktop PWA banner layout', () => {
  it('moves clear of the open analysis panel using the panel width token', () => {
    expect(css).toContain(":root[data-dashboard-sidebar='open'] .pwa-install-banner");
    expect(css).toContain('right: calc(var(--sidebar-w) + max(12px, env(safe-area-inset-right)))');
  });

  it('yields to the mobile More Controls sheet, which it outranks by accident', () => {
    // The sheet is z-50 inside a zIndex: 20 ancestor, so its 50 is local and
    // this banner's root-level 45 paints over it. Measured before the fix:
    // Rotate board 98% covered, Resign and Play on from here 85%, all three
    // returning the banner from elementFromPoint.
    expect(css).toContain(":root[data-bottom-more-sheet='open'] .pwa-install-banner");
    const start = css.indexOf(":root[data-bottom-more-sheet='open'] .pwa-install-banner");
    expect(css.slice(start, css.indexOf('}', start))).toContain('display: none');
  });

  it('yields to the first-run start rail rather than climbing over the board', () => {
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
    const selector = ":root[data-pwa-banner='install'][data-dashboard-hero='shown'] .pwa-install-banner";
    expect(css).toContain(selector);
    expect(css).toContain(":root[data-pwa-banner='ios-install'][data-dashboard-hero='shown']");
    expect(css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)))).toContain('display: none');
    // Only the promos step aside. `offline-ready` and `update-ready` report
    // that something happened and still show; the stage reserve keeps them off
    // the board.
    expect(css).not.toContain(":root[data-dashboard-hero='shown'] .pwa-install-banner");
    expect(css).not.toContain('--desktop-start-rail-height');
  });

  it('keeps the metrics bar reserve without adding one for the card', () => {
    const dashboardCss = readFileSync(
      new URL('../src/components/dashboard/dashboard.css', import.meta.url),
      'utf8'
    );
    expect(dashboardCss).toContain('padding-bottom: calc(var(--stage-pad) + var(--commandbar-reserve));');
  });

  it('yields to a notification on a phone, where the two share the bottom edge', () => {
    /**
     * On a phone the card, the toast, the board controls and the tab bar all
     * stack off the bottom edge, and the card's height pushes the toast up onto
     * the board. Measured at 390x844 with a game loaded: 19 of 361 intersections
     * came back from `elementFromPoint` as the toast, and dismissing the card by
     * hand took that to 0. Pre-existing -- the same 19 at the commit before
     * mobile notifications were last touched.
     */
    const start = css.indexOf(":root[data-notification-shown='true'] .pwa-install-banner");
    expect(start, 'the notification rule is gone').toBeGreaterThan(-1);
    expect(css.slice(start, css.indexOf('}', start))).toContain('display: none');

    // Scoped to the mobile shell: on a wider screen the card sits in the board
    // column's bottom corner and the toast in the top one, so hiding it there
    // would cost a promo for no gain.
    const before = css.slice(0, start);
    // The app's own mobile-shell query, not a phone-width guess: the shell runs
    // to 1023px, so a narrower scope leaves the collision on every tablet.
    const media = before.lastIndexOf('@media');
    expect(before.slice(media, media + 60)).toContain('max-width: 1023px');
  });
});

describe('the card lets its own explanation be read', () => {
  it('wraps the detail line instead of cutting it', () => {
    // Measured at 1440x900 and 1024x800 against the built stylesheet: the line
    // had 224px to itself and the sentence needed 432px, so 208px of it was
    // cut -- "...and the bundled small model are ca". Four of the five strings
    // lost about half, including the two that only work if they are read: the
    // iOS "Tap Share, then Add to Home Screen" instructions, and the advice
    // after a blocked install prompt.
    const start = css.indexOf('  .pwa-install-detail {');
    expect(start).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf('}', start));

    expect(rule).not.toContain('white-space: nowrap');
    expect(rule).not.toContain('text-overflow: ellipsis');
  });

  it('says so once rather than per breakpoint', () => {
    // Viewports under 640px already wrapped, through an override that only
    // existed to undo the rule above. Two rules describing one behaviour is
    // how they drift.
    expect(css).not.toMatch(/\.pwa-install-detail \{\s*white-space: normal;\s*\}/);
  });

  it('lets a wrapped card grow rather than clipping it', () => {
    expect(css).not.toMatch(/\.pwa-install-banner \{[^}]*max-height:/);
  });
});

describe('the card sits inside the board stage on the desktop dashboard', () => {
  it('is placed above everything docked below the stage, not just the navbar', () => {
    // Placed by the navbar's height alone, the card covered the metrics bar
    // (win rate, score) that sits between the stage and the navbar: measured
    // at 1024x768 it hid "Black win 67.9%" and "Score".
    expect(css).toContain('var(--dashboard-stage-bottom-inset, calc(var(--ui-bar-height) + var(--desktop-bottom-controls-height, 0px)))');
    const dashboard = readFileSync(new URL('../src/components/dashboard/DesktopDashboard.tsx', import.meta.url), 'utf8');
    expect(dashboard).toContain("root.style.setProperty('--dashboard-stage-bottom-inset'");
    expect(dashboard).toContain('<div className="board-stage" ref={boardStageRef}');
  });
});
