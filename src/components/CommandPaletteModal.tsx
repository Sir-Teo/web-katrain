import React from 'react';
import { FaSearch, FaTimes } from 'react-icons/fa';
import {
  getShortcutBindings,
  loadShortcutOverrides,
  SHORTCUTS_UPDATED_EVENT,
  shortcutDisplay,
} from '../utils/shortcuts';
import {
  addRecentCommandId,
  getCommandNavigationIndex,
  normalizeCommandQuery,
  orderCommandsByRecency,
  readRecentCommandIds,
  scoreCommandMatch,
  writeRecentCommandIds,
} from '../utils/commandPalette';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { MAX_SEARCH_QUERY_LENGTH } from '../utils/searchTerms';
import { useT } from '../i18n/useT';

export type CommandPaletteCommand = {
  id: string;
  label: string;
  category: string;
  run: () => void;
  shortcutId?: string;
  keywords?: string[];
  disabledReason?: string;
};

interface CommandPaletteModalProps {
  commands: CommandPaletteCommand[];
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({ commands, onClose }) => {
  useEscapeToClose(onClose);
  const t = useT();
  const [query, setQuery] = React.useState('');
  const [selectedCommandId, setSelectedCommandId] = React.useState<string | null>(null);
  const [overrides, setOverrides] = React.useState(() => loadShortcutOverrides());
  const inputRef = React.useRef<HTMLInputElement>(null);
  const activeOptionRef = React.useRef<HTMLButtonElement>(null);
  const listboxId = React.useId();
  // The search field is the right landing spot here, so only the Tab wrap and the
  // focus restore are wanted from the dialog focus hook.
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { focusContainer: false });

  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);

  React.useEffect(() => {
    const refresh = () => setOverrides(loadShortcutOverrides());
    window.addEventListener(SHORTCUTS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(SHORTCUTS_UPDATED_EVENT, refresh);
  }, []);

  const shortcutLabels = React.useMemo(() => {
    const labels = new Map<string, string>();
    for (const command of commands) {
      if (!command.shortcutId || labels.has(command.shortcutId)) continue;
      labels.set(command.shortcutId, shortcutDisplay(getShortcutBindings(command.shortcutId, overrides)));
    }
    return labels;
  }, [commands, overrides]);

  // Read once per open: the palette closes on every run, so the list never has
  // to react to its own writes.
  const [recentIds] = React.useState(readRecentCommandIds);

  const filteredCommands = React.useMemo(() => {
    const normalizedQuery = normalizeCommandQuery(query);
    if (!normalizedQuery) {
      return orderCommandsByRecency(commands, recentIds)
        .map((command, index) => ({ command, index }))
        .sort((a, b) => (
          Number(!!a.command.disabledReason) - Number(!!b.command.disabledReason) || a.index - b.index
        ))
        .map((entry) => entry.command);
    }
    return commands.flatMap((command, index) => {
      const shortcut = command.shortcutId ? shortcutLabels.get(command.shortcutId) : '';
      const score = scoreCommandMatch({
        label: command.label,
        category: command.category,
        id: command.id,
        shortcut,
        keywords: command.keywords,
      }, normalizedQuery);
      return score === null ? [] : [{ command, index, score }];
    })
      .sort((a, b) => a.score - b.score || a.index - b.index)
      .map((entry) => entry.command);
  }, [commands, query, recentIds, shortcutLabels]);

  // Only labelled as recent on the unfiltered list; once a query narrows things
  // down, the badge would just be noise next to a match.
  const recentSet = React.useMemo(
    () => (normalizeCommandQuery(query) ? new Set<string>() : new Set(recentIds)),
    [query, recentIds]
  );

  const firstEnabledIndex = getCommandNavigationIndex(filteredCommands, -1, 1);
  const selectedIndex = filteredCommands.findIndex(command => command.id === selectedCommandId && !command.disabledReason);
  const activeIndex = selectedIndex >= 0 ? selectedIndex : firstEnabledIndex;
  const activeCommand = filteredCommands[activeIndex] ?? null;
  const activeOptionId = activeCommand ? `${listboxId}-option-${activeIndex}` : undefined;

  React.useEffect(() => {
    activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId, activeCommand?.id, query]);

  const runCommand = React.useCallback((command: CommandPaletteCommand) => {
    if (command.disabledReason) return;
    writeRecentCommandIds(addRecentCommandId(command.id));
    onClose();
    command.run();
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-[8dvh] sm:p-6 sm:pt-[12dvh] mobile-safe-inset mobile-safe-area-bottom">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-[84dvh] w-[94vw] max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        onKeyDown={(event) => {
          if (isComposingKeyEvent(event.nativeEvent)) return;
          const fromSearch = event.target === inputRef.current || event.target === event.currentTarget;
          if (fromSearch && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            setSelectedCommandId(previousId => {
              const previousIndex = filteredCommands.findIndex(command => command.id === previousId && !command.disabledReason);
              const nextIndex = getCommandNavigationIndex(filteredCommands, previousIndex >= 0 ? previousIndex : firstEnabledIndex, direction);
              return filteredCommands[nextIndex]?.id ?? null;
            });
            return;
          }
          // Enter runs the highlighted command only from the search field. On
          // a focused button it is that button's press: caught here, Enter on
          // Close ran Quick new game, and on Clear ran the command it filtered.
          if (event.key === 'Enter' && activeCommand && fromSearch) {
            event.preventDefault();
            runCommand(activeCommand);
          }
        }}
        data-command-palette="true"
      >
        <div className="ui-bar flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ui-border)] p-4">
          <div className="min-w-0">
            <h2 id="command-palette-title" className="text-lg font-semibold text-[var(--ui-text)]">
              {t('palette.title')}
            </h2>
            <div className="mt-0.5 text-xs ui-text-faint" aria-live="polite" data-command-palette-count="true">
              {t.plural('palette.count', filteredCommands.length, { count: filteredCommands.length })}
            </div>
          </div>
          <button
            type="button"
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            onClick={onClose}
            aria-label={t('palette.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="shrink-0 p-3">
          <label className="relative block">
            <FaSearch
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-text-faint)]"
              aria-hidden="true"
              size={12}
            />
            <input
              ref={inputRef}
              type="search"
              role="combobox"
              value={query}
              maxLength={MAX_SEARCH_QUERY_LENGTH}
              // A query is not a sentence. Left to itself a phone capitalises
              // the first letter and autocorrects the rest, so "sgf" arrives
              // as "SGF" or worse, and the list goes empty for a word the user
              // typed correctly.
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setSelectedCommandId(null);
              }}
              className="ui-input h-11 w-full rounded-lg border py-2 pl-8 pr-12 text-sm text-[var(--ui-text)]"
              placeholder={t('palette.search')}
              aria-label={t('palette.search')}
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              data-command-palette-search="true"
            />
            {query && (
              <button
                type="button"
                className="absolute right-0 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                onClick={() => {
                  setQuery('');
                  setSelectedCommandId(null);
                  inputRef.current?.focus();
                }}
                aria-label={t('palette.clearSearch')}
              >
                <FaTimes aria-hidden="true" size={11} />
              </button>
            )}
          </label>
        </div>
        <div id={listboxId} className="min-h-0 max-h-[56dvh] flex-1 overflow-y-auto overscroll-contain px-3 pb-3" role="listbox" aria-label={t('palette.list')}>
          {filteredCommands.length === 0 ? (
            <div className="ui-surface wrap-anywhere rounded-lg border p-4 text-sm ui-text-muted" data-command-palette-empty="true" data-search-empty="true">
              {t('palette.empty', { query: query.trim() })}
            </div>
          ) : (
            <div className="space-y-1">
              {filteredCommands.map((command, index) => {
                const selected = index === activeIndex;
                const shortcut = command.shortcutId ? shortcutLabels.get(command.shortcutId) : null;
                return (
                  <button
                    key={command.id}
                    ref={selected ? activeOptionRef : undefined}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-label={[
                      command.label,
                      command.disabledReason ? t('palette.unavailable', { reason: command.disabledReason }) : '',
                      recentSet.has(command.id) ? t('palette.recent') : '',
                      command.category,
                      shortcut,
                    ].filter(Boolean).join(', ')}
                    aria-selected={selected}
                    disabled={!!command.disabledReason}
                    title={command.disabledReason || undefined}
                    className={[
                      'flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                      selected
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                        : 'border-transparent hover:border-[var(--ui-border)] hover:bg-[var(--ui-surface-2)]',
                      command.disabledReason ? 'cursor-not-allowed opacity-50' : '',
                    ].join(' ')}
                    // Opening the palette from the mobile menu can place its new
                    // list underneath the stationary pointer. Mouse enter would
                    // then silently replace the keyboard selection before the
                    // user moved at all; only deliberate pointer movement should.
                    onPointerMove={(event) => {
                      if (event.pointerType !== 'touch' && !command.disabledReason) setSelectedCommandId(command.id);
                    }}
                    onClick={() => runCommand(command)}
                    data-command-palette-item={command.id}
                  >
                    {/* One line per command. The category mostly restates the
                        label ("Save SGF · File"), and stacking it halved how
                        many commands a screen could hold — the thing a palette
                        is for. It keeps its place beside the shortcut on the
                        widths that have room, and the full reading stays in the
                        option's accessible name either way. */}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--ui-text)]">
                        {command.label}
                      </span>
                      {command.disabledReason && (
                        <span className="block truncate text-xs text-[var(--ui-text-muted)]">
                          {command.disabledReason}
                        </span>
                      )}
                    </span>
                    <span className="command-palette-category shrink-0 text-xs ui-text-faint">
                      {recentSet.has(command.id) ? t('palette.recentCategory', { category: command.category }) : command.category}
                    </span>
                    {/* The chip column keeps its width whether or not this
                        command has a shortcut; without it the categories drift
                        left and right down the list by however wide the chip
                        beside them happened to be. */}
                    <span className="command-palette-shortcut-slot">
                      {shortcut ? (
                        <kbd className="command-palette-shortcut rounded ui-surface-2 px-2 py-0.5 text-xs font-mono text-[var(--ui-text)]" aria-hidden="true">
                          {shortcut}
                        </kbd>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
