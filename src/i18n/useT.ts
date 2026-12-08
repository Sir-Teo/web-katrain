import React from 'react';
import { useGameStore } from '../store/gameStore';
import type { AppLocaleId } from '../types';
import {
  createTranslator,
  getCatalogVersion,
  loadLocaleCatalog,
  resolveRenderedLocale,
  subscribeToCatalogs,
  type TranslatedLocaleId,
  type Translator,
} from './translate';

const readStoredLocale = (): AppLocaleId => useGameStore.getState().settings.appLocale;

/**
 * The locale the player chose, as stored -- possibly one with no catalog.
 *
 * Read through a subscription of its own rather than `useGameStore(selector)`:
 * zustand hands a server render the store's *initial* state, and the
 * component tests render with `renderToStaticMarkup` after setting a locale.
 * The app never renders on a server, so the live value is right for both.
 */
function useStoredLocale(): AppLocaleId {
  return React.useSyncExternalStore(useGameStore.subscribe, readStoredLocale, readStoredLocale);
}

/**
 * What the UI is actually in for `stored`, re-rendering when its catalog
 * arrives, and asking for that catalog if nothing has yet.
 */
function useRenderedLocale(stored: AppLocaleId): TranslatedLocaleId {
  React.useSyncExternalStore(subscribeToCatalogs, getCatalogVersion, getCatalogVersion);
  React.useEffect(() => {
    void loadLocaleCatalog(stored);
  }, [stored]);
  return resolveRenderedLocale(stored);
}

/** The translator for the stored locale, in English until its catalog has loaded. */
export function useT(): Translator {
  const locale = useRenderedLocale(useStoredLocale());
  return React.useMemo(() => createTranslator(locale), [locale]);
}

/**
 * The translator for the stored locale as it is now, for text made outside a
 * render: a toast raised from an event handler or a store. English until the
 * catalog has loaded, as `useT` is.
 */
export function currentTranslator(): Translator {
  return createTranslator(resolveRenderedLocale(readStoredLocale()));
}

/**
 * Starts the stored locale's catalog downloading before the first render, so
 * a returning reader's language usually arrives with the app rather than a
 * frame after it. Never waited on: English renders meanwhile.
 */
export function preloadStoredLocaleCatalog(): void {
  void loadLocaleCatalog(readStoredLocale());
}
