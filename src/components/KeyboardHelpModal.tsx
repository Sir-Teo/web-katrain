import React from 'react';
import { FaCog, FaGamepad, FaMouse, FaSearch, FaTimes } from 'react-icons/fa';
import {
  filterShortcutGroups,
  getShortcutBindings,
  getShortcutGroups,
  loadShortcutOverrides,
  SHORTCUTS_UPDATED_EVENT,
  shortcutCategoryLabel,
  shortcutDisplay,
  shortcutLabel,
} from '../utils/shortcuts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { filterKeyboardReferenceItems } from '../utils/keyboardHelp';
import { MAX_SEARCH_QUERY_LENGTH } from '../utils/searchTerms';
import { useT } from '../i18n/useT';
import type { PlainMessageKey } from '../i18n/translate';

interface KeyboardHelpModalProps {
  onClose: () => void;
  onOpenShortcutSettings?: () => void;
  returnFocus?: HTMLElement | null;
}

/**
 * A control is a catalog key, or a button name printed on the pad itself
 * (`name`), which stays as it is in every language.
 */
type ReferenceRow = { id: string; action: PlainMessageKey } & ({ control: PlainMessageKey } | { name: string });

const GAMEPAD_HELP: readonly ReferenceRow[] = [
  // The D-pad and both sticks map to the same four commands in
  // getGamepadNavigationInput, so they are one row rather than two identical ones.
  { id: 'dpad', control: 'keys.gamepad.dpad', action: 'keys.gamepad.dpadAction' },
  { id: 'bumpers', name: 'LB / RB', action: 'keys.gamepad.bumpersAction' },
  { id: 'select-start', name: 'Select / Start', action: 'keys.gamepad.selectStartAction' },
  { id: 'face', name: 'B / A', action: 'keys.gamepad.faceAction' },
];

const POINTER_HELP: readonly ReferenceRow[] = [
  { id: 'pinch', control: 'keys.pointer.pinch', action: 'keys.pointer.pinchAction' },
  { id: 'wheel', control: 'keys.pointer.wheel', action: 'keys.pointer.wheelAction' },
  { id: 'shift-wheel', control: 'keys.pointer.shiftWheel', action: 'keys.pointer.shiftWheelAction' },
  { id: 'wheel-candidate', control: 'keys.pointer.wheelCandidate', action: 'keys.pointer.wheelCandidateAction' },
  { id: 'middle-click', control: 'keys.pointer.middleClick', action: 'keys.pointer.middleClickAction' },
];

/** The footer's sentence with its two key names set as `<kbd>` where the language puts them. */
const FOOTER_SLOT = /\{(help|close)\}/;

export const KeyboardHelpModal: React.FC<KeyboardHelpModalProps> = ({ onClose, onOpenShortcutSettings, returnFocus }) => {
  const t = useT();
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { returnFocus });
  const [overrides, setOverrides] = React.useState(() => loadShortcutOverrides());
  const [query, setQuery] = React.useState('');
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const refresh = () => setOverrides(loadShortcutOverrides());
    window.addEventListener(SHORTCUTS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(SHORTCUTS_UPDATED_EVENT, refresh);
  }, []);

  const groups = React.useMemo(() => getShortcutGroups(overrides), [overrides]);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleGroups = React.useMemo(
    () => filterShortcutGroups(groups, normalizedQuery, t.locale),
    [groups, normalizedQuery, t.locale]
  );
  const visibleShortcutCount = visibleGroups.reduce((count, group) => count + group.shortcuts.length, 0);
  const visibleGamepadHelp = React.useMemo(
    () => filterKeyboardReferenceItems(
      GAMEPAD_HELP.map((row) => ({ id: row.id, control: 'name' in row ? row.name : t(row.control), action: t(row.action) })),
      normalizedQuery
    ),
    [normalizedQuery, t]
  );
  const visiblePointerHelp = React.useMemo(
    () => filterKeyboardReferenceItems(
      POINTER_HELP.map((row) => ({ id: row.id, control: 'name' in row ? row.name : t(row.control), action: t(row.action) })),
      normalizedQuery
    ),
    [normalizedQuery, t]
  );
  const visibleResultCount = visibleShortcutCount + visibleGamepadHelp.length + visiblePointerHelp.length;
  const helpShortcutLabel = shortcutDisplay(getShortcutBindings('keyboard-help', overrides));
  const closeShortcutLabel = shortcutDisplay(getShortcutBindings('escape', overrides));
  const footerKeys = { help: helpShortcutLabel, close: closeShortcutLabel };
  // Filled with its own slot names, so the split can find where each key goes.
  const footerParts = t('keys.footer', { help: '{help}', close: '{close}' }).split(FOOTER_SLOT);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6 mobile-safe-inset mobile-safe-area-bottom">
      <div
        className="ui-panel rounded-lg shadow-xl w-[92vw] max-w-[800px] max-h-[90dvh] overflow-hidden flex flex-col border"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-help-title"
      >
        <div className="flex items-center justify-between p-4 border-b border-[var(--ui-border)] ui-bar">
          {/* The header compacts below 360px, but a viewport threshold cannot
              know the reader enlarged their text: at 200% on a 375px phone the
              controls kept their full width and squeezed the title to 7px of
              the 161px it needs. Claim the leftover space and ellipsize instead
              of hard-clipping, so this degrades at any width and text size. */}
          <div className="min-w-0 flex-1">
            <h2 id="keyboard-help-title" className="keyboard-help-title truncate font-semibold text-[var(--ui-text)]">
              {t('keys.title')}
            </h2>
            <div className="mt-0.5 truncate text-xs ui-text-faint" aria-live="polite" data-keyboard-help-count="true">
              {normalizedQuery
                ? t.plural('keys.results', visibleResultCount, { count: visibleResultCount })
                : t.plural('keys.commands', visibleShortcutCount, { count: visibleShortcutCount })}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onOpenShortcutSettings && (
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-xs font-semibold text-[var(--ui-text-muted)] transition-colors hover:border-[var(--ui-accent)] hover:text-[var(--ui-text)]"
                onClick={onOpenShortcutSettings}
                aria-label={t('keys.customizeLabel')}
                data-keyboard-help-customize="true"
              >
                <FaCog aria-hidden="true" size={12} />
                <span className="keyboard-help-customize-label" aria-hidden="true">{t('keys.customize')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
              aria-label={t('keys.close')}
            >
              <FaTimes aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="p-4 overflow-y-auto overscroll-contain">
          <label className="relative mb-4 block">
            <FaSearch
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-text-faint)]"
              aria-hidden="true"
              size={12}
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              maxLength={MAX_SEARCH_QUERY_LENGTH}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
              className="ui-input h-11 w-full rounded-lg border py-2 pl-8 pr-12 text-sm text-[var(--ui-text)]"
              placeholder={t('keys.search')}
              aria-label={t('keys.search')}
              data-keyboard-help-search="true"
            />
            {query && (
              <button
                type="button"
                className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label={t('keys.clearSearch')}
              >
                <FaTimes aria-hidden="true" size={11} />
              </button>
            )}
          </label>
          {(visibleGamepadHelp.length > 0 || visiblePointerHelp.length > 0) && (
          <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
            {visiblePointerHelp.length > 0 && (
            <section className="ui-surface rounded-lg border p-3" data-keyboard-help-pointer="true">
              <div className="mb-2 flex items-center gap-2 border-b border-[var(--ui-border)] pb-2">
                <FaMouse aria-hidden="true" className="text-[var(--ui-accent)]" />
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('keys.pointer')}</h3>
              </div>
              <div className="grid grid-cols-1 gap-1">
                {/* These chips hold whatever the list calls a control, and some of
                    those are phrases rather than key names: "Middle-click a
                    candidate" renders 189px wide. shrink-0 keeps a key name from
                    being squeezed into nonsense, but with nowhere to wrap, a 189px
                    chip in a 234px row simply painted 48px outside it and 5px past
                    a 320px viewport. Wrapping puts the chip on its own line exactly
                    when it does not fit, and never fires at a width where it does. */}
                {visiblePointerHelp.map((item) => (
                  <div key={item.id} data-keyboard-help-row="true" className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[var(--ui-surface-2)] px-2 py-1.5 text-sm">
                    <span className="max-w-full wrap-anywhere ui-text-faint">{item.action}</span>
                    <kbd className="shrink-0 rounded bg-[var(--ui-panel)] max-w-full wrap-anywhere px-2 py-0.5 text-xs font-mono text-[var(--ui-text)]">
                      {item.control}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
            )}
            {visibleGamepadHelp.length > 0 && (
            <section className="ui-surface rounded-lg border p-3" data-keyboard-help-gamepad="true">
              <div className="mb-2 flex items-center gap-2 border-b border-[var(--ui-border)] pb-2">
                <FaGamepad aria-hidden="true" className="text-[var(--ui-accent)]" />
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('keys.gamepad')}</h3>
              </div>
              <div className="grid grid-cols-1 gap-1">
                {visibleGamepadHelp.map((item) => (
                  <div key={item.id} data-keyboard-help-row="true" className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[var(--ui-surface-2)] px-2 py-1.5 text-sm">
                    <span className="max-w-full wrap-anywhere ui-text-faint">{item.action}</span>
                    <kbd className="shrink-0 rounded bg-[var(--ui-panel)] max-w-full wrap-anywhere px-2 py-0.5 text-xs font-mono text-[var(--ui-text)]">
                      {item.control}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
            )}
          </div>
          )}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
            {visibleGroups.map((category) => (
              <div key={category.title} className="ui-surface rounded-lg p-3 border">
                <h3 className="text-sm font-semibold text-[var(--ui-text)] mb-2 pb-2 border-b border-[var(--ui-border)]">
                  {shortcutCategoryLabel(category.title, t.locale)}
                </h3>
                <div className="space-y-1">
                  {category.shortcuts.map((shortcut) => (
                    <div key={shortcut.id} data-keyboard-help-row="true" className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
                      <span className="max-w-full wrap-anywhere ui-text-faint">{shortcutLabel(shortcut, t.locale)}</span>
                      <kbd className="max-w-full shrink-0 wrap-anywhere px-2 py-0.5 ui-surface-2 rounded text-xs font-mono text-[var(--ui-text)]">
                        {shortcutDisplay(shortcut.bindings)}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {normalizedQuery && visibleResultCount === 0 && (
            <div className="ui-surface wrap-anywhere rounded-lg border p-4 text-sm ui-text-muted" data-keyboard-help-empty="true" data-search-empty="true">
              {t('keys.noMatch', { query: query.trim() })}
            </div>
          )}
        </div>
        {/* Keys the device may not have: on touch the X beside the title is the
            way out, and the app hides keyboard hints elsewhere on mobile too. */}
        <div className="mobile-shortcut-hint p-3 border-t border-[var(--ui-border)] text-center">
          <span className="text-xs ui-text-faint">
            {footerParts.map((part, index) =>
              index % 2 === 1 ? (
                <kbd key={index} className="px-1.5 py-0.5 ui-surface-2 rounded text-xs font-mono text-[var(--ui-text)]">
                  {footerKeys[part as keyof typeof footerKeys]}
                </kbd>
              ) : (
                <React.Fragment key={index}>{part}</React.Fragment>
              )
            )}
          </span>
        </div>
      </div>
    </div>
  );
};
