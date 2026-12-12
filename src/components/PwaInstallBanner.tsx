import React, { useEffect, useRef, useState } from 'react';
import { FaDownload, FaRedo, FaShareSquare, FaWifi } from 'react-icons/fa';
import { useT } from '../i18n/useT';
import {
  getPwaBannerAutoDismissMs,
  getPwaInstallDismissed,
  getPwaInstallEngaged,
  isIosPwaInstallCandidate,
  isStandalonePwa,
  PWA_INSTALL_ENGAGED_EVENT,
  PWA_INSTALL_REQUEST_EVENT,
  PWA_OFFLINE_READY_EVENT,
  PWA_UPDATE_READY_EVENT,
  requestPwaUpdateActivation,
  runPwaInstallPrompt,
  setPwaInstallDismissed,
  shouldOfferPwaInstall,
  shouldReplacePwaBanner,
  shouldUseBrowserPwaInstallPrompt,
} from '../utils/pwa';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

/** `requested`: opened from the menu's Install app item, so it stays until closed. */
type BannerState =
  | { type: 'install'; prompt: BeforeInstallPromptEvent; requested?: boolean }
  | { type: 'ios-install'; requested?: boolean }
  | { type: 'install-help'; requested?: boolean }
  | { type: 'offline-ready'; requested?: boolean }
  | { type: 'update-ready'; requested?: boolean }
  | null;

/** Read fresh each time: engagement and dismissal both change during a visit. */
const canOfferInstall = (): boolean =>
  shouldOfferPwaInstall({
    engaged: getPwaInstallEngaged(),
    dismissed: getPwaInstallDismissed(),
    standalone: isStandalonePwa(),
  });

export const PwaInstallBanner: React.FC = () => {
  const t = useT();
  const [banner, setBanner] = useState<BannerState>(() =>
    isIosPwaInstallCandidate() && canOfferInstall() ? { type: 'ios-install' } : null
  );
  // Whether the browser refused to show its install prompt: the card then says
  // so in place of its usual line. A flag rather than the sentence, so the
  // sentence follows the language.
  const [installBlocked, setInstallBlocked] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  // Hovering or focusing the card holds its timer, so nobody loses a card
  // they are reading or about to press (WCAG 2.2.1).
  // Kept per card, so a hold ends with the card it was on.
  const [heldBanner, setHeldBanner] = useState<BannerState>(null);
  const held = banner !== null && heldBanner === banner;
  // The browser offers installation when it decides to, usually on the first
  // load, and the event is the only way to show its prompt later. Kept until
  // the app has been used for something, then offered.
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const offerInstall = () => {
      if (!canOfferInstall()) return;
      const prompt = deferredPromptRef.current;
      if (prompt && shouldUseBrowserPwaInstallPrompt()) {
        setInstallBlocked(false);
        setBanner((current) =>
          shouldReplacePwaBanner(current?.type ?? null, 'install') ? { type: 'install', prompt } : current
        );
        return;
      }
      if (isIosPwaInstallCandidate()) {
        setInstallBlocked(false);
        setBanner((current) =>
          shouldReplacePwaBanner(current?.type ?? null, 'ios-install') ? { type: 'ios-install' } : current
        );
      }
    };
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (!shouldUseBrowserPwaInstallPrompt()) return;
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      offerInstall();
    };
    const onAppInstalled = () => {
      deferredPromptRef.current = null;
      setPwaInstallDismissed(false);
      setInstallBlocked(false);
      setBanner(null);
    };
    const onOfflineReady = () => {
      setInstallBlocked(false);
      setBanner((current) => current ?? { type: 'offline-ready' });
    };
    const onUpdateReady = () => {
      setInstallBlocked(false);
      setBanner({ type: 'update-ready' });
    };
    // The menu's Install app item. Dispatched synchronously from its click, so
    // the browser's prompt still has the user activation it needs.
    const onInstallRequest = () => {
      setInstallBlocked(false);
      if (isStandalonePwa()) return;
      const prompt = deferredPromptRef.current;
      if (prompt && shouldUseBrowserPwaInstallPrompt()) {
        setBanner(null);
        void runPwaInstallPrompt(prompt).then((outcome) => {
          if (deferredPromptRef.current === prompt) deferredPromptRef.current = null;
          if (outcome === 'failed') {
            setInstallBlocked(true);
            setBanner({ type: 'install-help', requested: true });
            return;
          }
          setPwaInstallDismissed(outcome !== 'accepted');
        });
        return;
      }
      setBanner(isIosPwaInstallCandidate() ? { type: 'ios-install', requested: true } : { type: 'install-help', requested: true });
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener(PWA_INSTALL_ENGAGED_EVENT, offerInstall);
    window.addEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady);
    window.addEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady);
    window.addEventListener(PWA_INSTALL_REQUEST_EVENT, onInstallRequest);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener(PWA_INSTALL_ENGAGED_EVENT, offerInstall);
      window.removeEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady);
      window.removeEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady);
      window.removeEventListener(PWA_INSTALL_REQUEST_EVENT, onInstallRequest);
    };
  }, []);

  // The card floats over the board and never takes room from it: it used to
  // publish its height as --pwa-banner-height, which the board column reserved,
  // and the board shrank for as long as the card was up -- 385px to 243px on a
  // Pixel 7, and an 85px board area on an iPhone 13 with analysis on. The root
  // attribute stays: CSS hides the invitations while the first-run rail is up.
  useEffect(() => {
    const root = document.documentElement;
    if (!banner) {
      root.removeAttribute('data-pwa-banner');
      return;
    }
    root.dataset.pwaBanner = banner.type;
    return () => root.removeAttribute('data-pwa-banner');
  }, [banner]);

  // Floating means leaving on its own. An invitation that times out counts as
  // seen: it does not come back on the next visit, and the menu keeps it.
  const autoDismissMs = banner ? getPwaBannerAutoDismissMs(banner.type, banner.requested) : null;
  useEffect(() => {
    if (!banner || autoDismissMs === null || held || isWorking) return;
    const timer = window.setTimeout(() => {
      if (banner.type === 'install' || banner.type === 'ios-install') setPwaInstallDismissed(true);
      setInstallBlocked(false);
      setBanner((current) => (current === banner ? null : current));
    }, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [autoDismissMs, banner, held, isWorking]);

  if (!banner) return null;

  const isInstall = banner.type === 'install';
  const isIosInstall = banner.type === 'ios-install';
  const isInstallHelp = banner.type === 'install-help';
  const isUpdate = banner.type === 'update-ready';
  const icon = isInstall || isInstallHelp
    ? <FaDownload size={13} />
    : isIosInstall
      ? <FaShareSquare size={13} />
      : isUpdate
        ? <FaRedo size={13} />
        : <FaWifi size={13} />;
  const title = isInstall || isInstallHelp
    ? t('pwa.installTitle')
    : isIosInstall
      ? t('pwa.iosTitle')
      : isUpdate
        ? t('pwa.updateTitle')
        : t('pwa.offlineTitle');
  const detail = isInstallHelp
    ? t('pwa.installHelp')
    : isInstall || isIosInstall
    ? isIosInstall
      ? t('pwa.iosDetail')
      : t('pwa.installDetail')
    : isUpdate
      ? t('pwa.updateDetail')
      : t('pwa.offlineDetail');
  const displayedDetail = installBlocked ? t('pwa.blocked') : detail;

  const primaryAction = async () => {
    if (banner.type === 'install-help') {
      setInstallBlocked(false);
      setBanner(null);
      return;
    }
    if (banner.type === 'ios-install') {
      setPwaInstallDismissed(true);
      setInstallBlocked(false);
      setBanner(null);
      return;
    }
    if (banner.type === 'install') {
      setInstallBlocked(false);
      setIsWorking(true);
      const outcome = await runPwaInstallPrompt(banner.prompt);
      // A prompt event can be shown once; whatever the answer, it is spent.
      if (deferredPromptRef.current === banner.prompt) deferredPromptRef.current = null;
      setIsWorking(false);
      if (outcome === 'failed') {
        setInstallBlocked(true);
        return;
      }
      setPwaInstallDismissed(outcome !== 'accepted');
      setBanner(null);
      return;
    }
    if (banner.type === 'update-ready') {
      void requestPwaUpdateActivation();
      return;
    }
    setBanner(null);
  };
  const dismissBanner = () => {
    if (banner.type === 'install' || banner.type === 'ios-install') setPwaInstallDismissed(true);
    setInstallBlocked(false);
    setBanner(null);
  };

  return (
    <div
      className="pwa-install-banner"
      role="status"
      aria-live="polite"
      data-pwa-banner-auto-dismiss={autoDismissMs ?? 'off'}
      // A mouse moving over the card holds it. Not pointerenter: the card
      // mounts where the last card's Dismiss was pressed, and a cursor that
      // never moved would hold it forever. Not touch: a finger lifting off a
      // phone screen is not "still reading".
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse' && !held) setHeldBanner(banner);
      }}
      onPointerLeave={() => setHeldBanner(null)}
      onFocus={() => setHeldBanner(banner)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeldBanner(null);
      }}
    >
      <div className="pwa-install-icon">{icon}</div>
      <div className="pwa-install-message min-w-0" title={banner.type === 'offline-ready' ? displayedDetail : undefined}>
        <div className="pwa-install-title">{title}</div>
        <div className="pwa-install-detail">{displayedDetail}</div>
      </div>
      <div className="pwa-install-actions">
        <button type="button" className="pwa-install-secondary" onClick={dismissBanner} disabled={isWorking}>
          {t('start.dismiss')}
        </button>
        {banner.type !== 'offline-ready' && (
          <button type="button" className="pwa-install-primary" onClick={() => void primaryAction()} disabled={isWorking}>
            {isWorking
              ? t('pwa.working')
              : isInstall
                ? t('pwa.install')
                : isIosInstall || isInstallHelp
                  ? t('pwa.gotIt')
                  : isUpdate
                    ? t('pwa.reload')
                    : t('pwa.ok')}
          </button>
        )}
      </div>
    </div>
  );
};
