import React from 'react';
import { FaCheck, FaChevronDown, FaGlobe } from 'react-icons/fa';
import type { AppLocaleId } from '../../types';
import {
  getAppLocaleHtmlLang,
  getAppLocaleOption,
  getAppLocaleShortLabel,
  getUntranslatedStoredLocale,
  SWITCHER_LOCALE_OPTIONS,
} from '../../utils/locales';
import { getNextLanguageOptionIndex, isLanguageSwitcherNavigationKey } from '../../utils/languageSwitcherNavigation';
import { useT } from '../../i18n/useT';
import { loadLocaleCatalog, resolveRenderedLocale } from '../../i18n/translate';

interface LanguageSwitcherProps {
  /** The stored choice, which may be a language with no translation yet. */
  appLocale: AppLocaleId;
  onLocaleChange: (locale: AppLocaleId) => void;
  className?: string;
}

const LanguageSwitcherView: React.FC<LanguageSwitcherProps> = ({ appLocale, onLocaleChange, className }) => {
  const t = useT();
  // The switcher shows the language on screen, not the one stored. A stored
  // French (from when every Kaya locale was offered) renders English, so
  // English is what is checked here; the stored value is left alone and the
  // tooltip says why the app is not in French.
  const renderedLocale = resolveRenderedLocale(appLocale);
  const untranslated = getUntranslatedStoredLocale(appLocale);
  const options = SWITCHER_LOCALE_OPTIONS;
  const [open, setOpen] = React.useState(false);
  const [activeOptionIndex, setActiveOptionIndex] = React.useState(() =>
    Math.max(0, options.findIndex((locale) => locale.value === renderedLocale))
  );
  const containerRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const optionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const activeLocale = getAppLocaleOption(renderedLocale);
  const menuId = React.useId();
  const activeOptionId = `${menuId}-option-${options[activeOptionIndex]?.value ?? activeLocale.value}`;

  const closeWithFocus = React.useCallback(() => {
    setOpen(false);
    window.setTimeout(() => triggerRef.current?.focus({ preventScroll: true }), 0);
  }, []);

  React.useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) closeWithFocus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeWithFocus, open]);

  React.useEffect(() => {
    const index = options.findIndex((locale) => locale.value === renderedLocale);
    if (index >= 0) setActiveOptionIndex(index);
  }, [options, renderedLocale]);

  React.useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      optionRefs.current[activeOptionIndex]?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, [activeOptionIndex, open]);

  const openAtIndex = (index: number) => {
    setActiveOptionIndex(index);
    setOpen(true);
  };

  const selectLocale = (locale: AppLocaleId) => {
    // Asked for here as well as by the store subscription: picking the
    // language already stored changes nothing in the store, and is how a
    // reader retries a catalog that failed to download.
    void loadLocaleCatalog(locale);
    onLocaleChange(locale);
    closeWithFocus();
  };

  const handleButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!isLanguageSwitcherNavigationKey(event.key)) return;
    event.preventDefault();
    const currentIndex = options.findIndex((locale) => locale.value === activeLocale.value);
    openAtIndex(getNextLanguageOptionIndex(event.key, currentIndex, options.length));
  };

  const handleOptionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeWithFocus();
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectLocale(options[activeOptionIndex]?.value ?? activeLocale.value);
      return;
    }

    if (!isLanguageSwitcherNavigationKey(event.key)) return;
    event.preventDefault();
    const navigationKey = event.key;
    setActiveOptionIndex((index) =>
      getNextLanguageOptionIndex(navigationKey, index, options.length)
    );
  };

  const shortLabel = getAppLocaleShortLabel(activeLocale.value);
  const uiLang = getAppLocaleHtmlLang(t.locale);

  return (
    <div className={['app-language-switcher relative', className ?? ''].join(' ')} ref={containerRef} data-language-switcher="desktop">
      <button
        ref={triggerRef}
        type="button"
        className="h-8 min-w-[88px] px-2 rounded-lg bg-[var(--ui-surface)] border border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
        onClick={() => setOpen((value) => !value)}
        title={t.sentences(
          t('language.triggerTitle', { name: activeLocale.nativeLabel }),
          untranslated && t('language.untranslated', { name: untranslated.label })
        )}
        aria-label={t('language.triggerLabel', { code: shortLabel, name: activeLocale.nativeLabel })}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onKeyDown={handleButtonKeyDown}
        data-language-switcher-button="true"
        data-current-locale={activeLocale.value}
      >
        <FaGlobe aria-hidden="true" size={13} />
        {/* Not "SGF · …": nothing here is written into a saved game. */}
        <span>{shortLabel}</span>
        <FaChevronDown aria-hidden="true" size={9} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>

      {open && (
        <div
          id={menuId}
          role="listbox"
          aria-label={t('language.select')}
          aria-activedescendant={activeOptionId}
          className="absolute right-0 top-full mt-2 w-[224px] ui-panel border rounded-lg shadow-xl overflow-hidden z-50"
          data-language-switcher-menu="true"
        >
          <div className="px-3 py-2 text-xs font-semibold text-[var(--ui-text-muted)] uppercase tracking-wider bg-[var(--ui-surface-2)] border-b border-[var(--ui-border)]">
            {t('language.heading')}
          </div>
          {options.map((locale, index) => {
            const active = locale.value === activeLocale.value;
            const uiName = t(`language.name.${locale.value}`);
            return (
              <button
                type="button"
                key={locale.value}
                id={`${menuId}-option-${locale.value}`}
                ref={(element) => {
                  optionRefs.current[index] = element;
                }}
                role="option"
                aria-selected={active}
                tabIndex={index === activeOptionIndex ? 0 : -1}
                className={[
                  'w-full min-h-10 px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--ui-surface-2)]',
                  active ? 'text-[var(--ui-text)] bg-[var(--ui-accent-soft)]' : 'text-[var(--ui-text-muted)]',
                ].join(' ')}
                onFocus={() => setActiveOptionIndex(index)}
                onKeyDown={handleOptionKeyDown}
                onClick={() => selectLocale(locale.value)}
                data-language-option={locale.value}
              >
                <span lang={locale.htmlLang} className="w-8 shrink-0 text-xs font-semibold text-[var(--ui-text-faint)]">{getAppLocaleShortLabel(locale.value)}</span>
                <span className="min-w-0 flex-1">
                  {/* Each part carries its own language: these options have no
                      aria-label, so their accessible name is this visible text
                      and a screen reader would otherwise read the native names
                      with the page language's phonetics. The select in
                      SettingsModal already marks its options this way. */}
                  <span lang={locale.htmlLang} className="block truncate text-sm font-medium">{locale.nativeLabel}</span>
                  {/* The name in the interface's own language only earns a
                      line when it differs from the native one -- for the
                      language on screen the two are identical. */}
                  {uiName !== locale.nativeLabel && (
                    <span lang={uiLang} className="block truncate text-[0.6875rem] text-[var(--ui-text-faint)]">{uiName}</span>
                  )}
                </span>
                {active && <FaCheck aria-hidden="true" className="shrink-0 text-[var(--ui-accent)]" size={12} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const LanguageSwitcher = React.memo(LanguageSwitcherView);
