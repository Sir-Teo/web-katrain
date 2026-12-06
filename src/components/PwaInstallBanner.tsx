import React, { useEffect, useRef, useState } from 'react';
import { FaDownload, FaRedo, FaShareSquare, FaWifi } from 'react-icons/fa';
import {
  getPwaInstallDismissed,
  getPwaInstallEngaged,
  isIosPwaInstallCandidate,
  isStandalonePwa,
  PWA_INSTALL_ENGAGED_EVENT,
  PWA_OFFLINE_READY_EVENT,
  PWA_UPDATE_READY_EVENT,
  requestPwaUpdateActivation,
  runPwaInstallPrompt,
  setPwaInstallDismissed,
  shouldOfferPwaInstall,
  shouldReplacePwaBanner,
  shouldUseBrowserPwaInstallPrompt,
} from '../utils/pwa';
import { getResizeObserverConstructor } from '../utils/resizeObserver';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type BannerState =
  | { type: 'install'; prompt: BeforeInstallPromptEvent }
  | { type: 'ios-install' }
  | { type: 'offline-ready' }
  | { type: 'update-ready' }
  | null;

/** Read fresh each time: engagement and dismissal both change during a visit. */
const canOfferInstall = (): boolean =>
  shouldOfferPwaInstall({
    engaged: getPwaInstallEngaged(),
    dismissed: getPwaInstallDismissed(),
    standalone: isStandalonePwa(),
  });

export const PwaInstallBanner: React.FC = () => {
  const [banner, setBanner] = useState<BannerState>(() =>
    isIosPwaInstallCandidate() && canOfferInstall() ? { type: 'ios-install' } : null
  );
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  // The browser offers installation when it decides to, usually on the first
  // load, and the event is the only way to show its prompt later. Kept until
  // the app has been used for something, then offered.
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const offerInstall = () => {
      if (!canOfferInstall()) return;
      const prompt = deferredPromptRef.current;
      if (prompt && shouldUseBrowserPwaInstallPrompt()) {
        setActionMessage(null);
        setBanner((current) =>
          shouldReplacePwaBanner(current?.type ?? null, 'install') ? { type: 'install', prompt } : current
        );
        return;
      }
      if (isIosPwaInstallCandidate()) {
        setActionMessage(null);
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
      setActionMessage(null);
      setBanner(null);
    };
    const onOfflineReady = () => {
      setActionMessage(null);
      setBanner((current) => current ?? { type: 'offline-ready' });
    };
    const onUpdateReady = () => {
      setActionMessage(null);
      setBanner({ type: 'update-ready' });
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener(PWA_INSTALL_ENGAGED_EVENT, offerInstall);
    window.addEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady);
    window.addEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener(PWA_INSTALL_ENGAGED_EVENT, offerInstall);
      window.removeEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady);
      window.removeEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (!banner) {
      root.removeAttribute('data-pwa-banner');
      root.style.removeProperty('--pwa-banner-height');
      return;
    }

    root.dataset.pwaBanner = banner.type;
    const updateHeight = () => {
      const height = bannerRef.current?.getBoundingClientRect().height ?? 0;
      // Several rules take the card out with `display: none` -- a toast is up,
      // the More Controls sheet is open, the first-run rail is showing -- and a
      // card with no box needs no room below it. The +12 is the gap between the
      // card and what it floats above, not a floor, so reserving it for a card
      // that is not there just moved the board up 12px for nothing.
      if (height <= 0) {
        root.style.removeProperty('--pwa-banner-height');
        return;
      }
      root.style.setProperty('--pwa-banner-height', `${Math.ceil(height + 12)}px`);
    };
    updateHeight();
    const ResizeObserverConstructor = getResizeObserverConstructor();
    if (!ResizeObserverConstructor || !bannerRef.current) {
      window.addEventListener('resize', updateHeight);
      return () => {
        window.removeEventListener('resize', updateHeight);
        root.removeAttribute('data-pwa-banner');
        root.style.removeProperty('--pwa-banner-height');
      };
    }
    const observer = new ResizeObserverConstructor(updateHeight);
    observer.observe(bannerRef.current);
    window.addEventListener('resize', updateHeight);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateHeight);
      root.removeAttribute('data-pwa-banner');
      root.style.removeProperty('--pwa-banner-height');
    };
  }, [banner]);

  if (!banner) return null;

  const isInstall = banner.type === 'install';
  const isIosInstall = banner.type === 'ios-install';
  const isUpdate = banner.type === 'update-ready';
  const icon = isInstall
    ? <FaDownload size={13} />
    : isIosInstall
      ? <FaShareSquare size={13} />
      : isUpdate
        ? <FaRedo size={13} />
        : <FaWifi size={13} />;
  const title = isInstall
    ? 'Install Web KaTrain'
    : isIosInstall
      ? 'Install on iPhone or iPad'
      : isUpdate
        ? 'Update ready'
        : 'Offline ready';
  const detail = isInstall || isIosInstall
    ? isIosInstall
      ? 'Tap Share, then Add to Home Screen for a dock icon and offline study.'
      : 'Keep the board, library, model, and study tools available from your dock.'
    : isUpdate
      ? 'Reload to use the newest study tools.'
      : 'App shell, board assets, TFJS WASM, and the bundled small model are cached.';
  const displayedDetail = actionMessage ?? detail;

  const primaryAction = async () => {
    if (banner.type === 'ios-install') {
      setPwaInstallDismissed(true);
      setActionMessage(null);
      setBanner(null);
      return;
    }
    if (banner.type === 'install') {
      setActionMessage(null);
      setIsWorking(true);
      const outcome = await runPwaInstallPrompt(banner.prompt);
      // A prompt event can be shown once; whatever the answer, it is spent.
      if (deferredPromptRef.current === banner.prompt) deferredPromptRef.current = null;
      setIsWorking(false);
      if (outcome === 'failed') {
        setActionMessage('Install prompt was blocked. Use your browser install menu when available.');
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
    setActionMessage(null);
    setBanner(null);
  };

  return (
    <div ref={bannerRef} className="pwa-install-banner" role="status" aria-live="polite">
      <div className="pwa-install-icon">{icon}</div>
      <div className="min-w-0">
        <div className="pwa-install-title">{title}</div>
        <div className="pwa-install-detail">{displayedDetail}</div>
      </div>
      <div className="pwa-install-actions">
        <button type="button" className="pwa-install-secondary" onClick={dismissBanner} disabled={isWorking}>
          Dismiss
        </button>
        <button type="button" className="pwa-install-primary" onClick={() => void primaryAction()} disabled={isWorking}>
          {isWorking ? 'Working...' : isInstall ? 'Install' : isIosInstall ? 'Got it' : isUpdate ? 'Reload' : 'OK'}
        </button>
      </div>
    </div>
  );
};
