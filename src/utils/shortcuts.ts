import { readLocalStorage, writeLocalStorage } from './storage';
import { translate, type PlainMessageKey } from '../i18n/translate';
import type { AppLocaleId, EditTool } from '../types';

type ShortcutCategory =
  | 'Navigation'
  | 'Edit'
  | 'Game Control'
  | 'Visualization'
  | 'Analysis'
  | 'File Operations'
  | 'Modals'
  | 'View';

export type ShortcutBinding = {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
};

type ShortcutDefinition = {
  id: string;
  category: ShortcutCategory;
  label: string;
  defaultBindings: ShortcutBinding[];
};

type ShortcutOverrides = Record<string, ShortcutBinding[] | null>;
type ShortcutWithBindings = ShortcutDefinition & { bindings: ShortcutBinding[] | null };
type ShortcutGroup = { title: ShortcutCategory; shortcuts: ShortcutWithBindings[] };

const SHORTCUT_CATEGORY_KEYS: Record<ShortcutCategory, PlainMessageKey> = {
  Navigation: 'shortcuts.category.navigation',
  Edit: 'shortcuts.category.edit',
  'Game Control': 'shortcuts.category.gameControl',
  Visualization: 'shortcuts.category.visualization',
  Analysis: 'shortcuts.category.analysis',
  'File Operations': 'shortcuts.category.fileOperations',
  Modals: 'shortcuts.category.modals',
  View: 'shortcuts.category.view',
};

/** A shortcut group's heading in `locale`. */
export const shortcutCategoryLabel = (category: ShortcutCategory, locale: AppLocaleId = 'en'): string =>
  translate(locale, SHORTCUT_CATEGORY_KEYS[category]);

/**
 * A command's name in `locale`. Every definition has a `shortcuts.label.<id>`
 * entry in the catalog (test/i18nShortcuts checks), and the English there is
 * the definition's own label, so English callers can keep using `label`.
 */
export const shortcutLabel = (shortcut: { id: string; label: string }, locale: AppLocaleId = 'en'): string =>
  locale === 'en' ? shortcut.label : translate(locale, `shortcuts.label.${shortcut.id}` as PlainMessageKey);
export type ShortcutStatusFilter = 'all' | 'custom' | 'disabled';

const STORAGE_KEY = 'web-katrain:shortcuts:v1';
export const SHORTCUTS_UPDATED_EVENT = 'web-katrain:shortcuts-updated';

type EditToolShortcutDefinition = ShortcutDefinition & { tool: EditTool };

export const EDIT_TOOL_SHORTCUT_DEFINITIONS: EditToolShortcutDefinition[] = [
  { id: 'edit-tool-setup-black', category: 'Edit', label: 'Select black setup stone', tool: 'setup-black', defaultBindings: [{ key: '1' }] },
  { id: 'edit-tool-setup-white', category: 'Edit', label: 'Select white setup stone', tool: 'setup-white', defaultBindings: [{ key: '2' }] },
  { id: 'edit-tool-setup-alternate', category: 'Edit', label: 'Select alternate setup stones', tool: 'setup-alternate', defaultBindings: [{ key: '3' }] },
  { id: 'edit-tool-setup-erase', category: 'Edit', label: 'Select setup eraser', tool: 'setup-erase', defaultBindings: [{ key: '4' }] },
  { id: 'edit-tool-marker-triangle', category: 'Edit', label: 'Select triangle marker', tool: 'marker-triangle', defaultBindings: [{ key: '5' }] },
  { id: 'edit-tool-marker-square', category: 'Edit', label: 'Select square marker', tool: 'marker-square', defaultBindings: [{ key: '6' }] },
  { id: 'edit-tool-marker-circle', category: 'Edit', label: 'Select circle marker', tool: 'marker-circle', defaultBindings: [{ key: '7' }] },
  { id: 'edit-tool-marker-cross', category: 'Edit', label: 'Select cross marker', tool: 'marker-cross', defaultBindings: [{ key: '8' }] },
  { id: 'edit-tool-label-alpha', category: 'Edit', label: 'Select letter label', tool: 'label-alpha', defaultBindings: [{ key: '9' }] },
  { id: 'edit-tool-label-number', category: 'Edit', label: 'Select number label', tool: 'label-number', defaultBindings: [{ key: '0' }] },
  { id: 'edit-tool-marker-erase', category: 'Edit', label: 'Select marker eraser', tool: 'marker-erase', defaultBindings: [{ key: '-' }] },
  { id: 'edit-tool-markup-arrow', category: 'Edit', label: 'Select arrow tool', tool: 'markup-arrow', defaultBindings: [{ key: '[' }] },
  { id: 'edit-tool-markup-line', category: 'Edit', label: 'Select line tool', tool: 'markup-line', defaultBindings: [{ key: ']' }] },
  { id: 'edit-tool-draw-pen', category: 'Edit', label: 'Select freehand pen', tool: 'draw-pen', defaultBindings: [{ key: ';' }] },
  { id: 'edit-tool-draw-highlight', category: 'Edit', label: 'Select highlighter', tool: 'draw-highlight', defaultBindings: [{ key: "'" }] },
  { id: 'edit-tool-region-count', category: 'Edit', label: 'Select region stone count', tool: 'region-count', defaultBindings: [{ key: ',' }] },
  { id: 'edit-tool-region-score', category: 'Edit', label: 'Select region AI score', tool: 'region-score', defaultBindings: [{ key: '.' }] },
];

export const EDIT_TOOL_SHORTCUT_IDS = EDIT_TOOL_SHORTCUT_DEFINITIONS.map((shortcut) => shortcut.id);
export const EDIT_TOOL_SHORTCUT_ID_BY_TOOL = Object.fromEntries(
  EDIT_TOOL_SHORTCUT_DEFINITIONS.map((shortcut) => [shortcut.tool, shortcut.id])
) as Record<EditTool, string>;

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  { id: 'nav-back', category: 'Navigation', label: 'Previous move', defaultBindings: [{ key: 'ArrowLeft' }, { key: 'z' }] },
  { id: 'nav-forward', category: 'Navigation', label: 'Next move', defaultBindings: [{ key: 'ArrowRight' }, { key: 'x' }] },
  { id: 'nav-back-10', category: 'Navigation', label: 'Back 10 moves', defaultBindings: [{ key: 'ArrowLeft', shift: true }] },
  { id: 'nav-forward-10', category: 'Navigation', label: 'Forward 10 moves', defaultBindings: [{ key: 'ArrowRight', shift: true }] },
  { id: 'nav-start', category: 'Navigation', label: 'Go to start', defaultBindings: [{ key: 'Home' }] },
  { id: 'nav-end', category: 'Navigation', label: 'Go to end', defaultBindings: [{ key: 'End' }] },
  { id: 'branch-prev', category: 'Navigation', label: 'Previous branch', defaultBindings: [{ key: 'ArrowUp' }] },
  { id: 'branch-next', category: 'Navigation', label: 'Next branch', defaultBindings: [{ key: 'ArrowDown' }] },
  { id: 'make-main-branch', category: 'Navigation', label: 'Make current branch main', defaultBindings: [{ key: 'PageUp' }] },
  { id: 'toggle-branch-collapse', category: 'Navigation', label: 'Collapse / expand branch', defaultBindings: [{ key: 'c', alt: true }] },
  { id: 'undo-branch-point', category: 'Navigation', label: 'Undo to branch point', defaultBindings: [{ key: 'b' }] },
  { id: 'undo-main-branch', category: 'Navigation', label: 'Undo to main branch', defaultBindings: [{ key: 'b', shift: true }] },
  { id: 'center-move-tree', category: 'Navigation', label: 'Center current move in tree', defaultBindings: [{ key: 'c', shift: true }] },
  { id: 'toggle-move-tree-layout', category: 'Navigation', label: 'Toggle move tree layout', defaultBindings: [{ key: 'g', shift: true }] },
  { id: 'toggle-move-tree-map', category: 'Navigation', label: 'Toggle move tree map', defaultBindings: [{ key: 't', shift: true }] },
  { id: 'edit-undo', category: 'Edit', label: 'Undo edit', defaultBindings: [{ key: 'z', ctrl: true }] },
  { id: 'edit-redo', category: 'Edit', label: 'Redo edit', defaultBindings: [{ key: 'z', ctrl: true, shift: true }, { key: 'y', ctrl: true }] },
  { id: 'edit-note', category: 'Edit', label: 'Edit current note', defaultBindings: [{ key: 'c' }] },
  ...EDIT_TOOL_SHORTCUT_DEFINITIONS,
  { id: 'pass', category: 'Game Control', label: 'Pass', defaultBindings: [{ key: 'p' }] },
  { id: 'ai-move', category: 'Game Control', label: 'AI move', defaultBindings: [{ key: 'Enter' }] },
  { id: 'selfplay', category: 'Game Control', label: 'Selfplay to end', defaultBindings: [{ key: 'l' }] },
  { id: 'rotate-board', category: 'Game Control', label: 'Rotate board', defaultBindings: [{ key: 'o' }] },
  { id: 'toggle-sound', category: 'Game Control', label: 'Toggle sound', defaultBindings: [{ key: 'm', shift: true }] },
  { id: 'toggle-scoring', category: 'Game Control', label: 'Score position', defaultBindings: [{ key: 's', shift: true }] },
  { id: 'toggle-edit-mode', category: 'Game Control', label: 'Toggle edit mode', defaultBindings: [{ key: 'e', shift: true }] },
  { id: 'toggle-insert', category: 'Game Control', label: 'Toggle insert mode', defaultBindings: [{ key: 'i' }] },
  { id: 'toggle-children', category: 'Visualization', label: 'Toggle children', defaultBindings: [{ key: 'q' }] },
  { id: 'toggle-eval', category: 'Visualization', label: 'Toggle eval dots', defaultBindings: [{ key: 'w' }] },
  { id: 'toggle-hints', category: 'Visualization', label: 'Toggle top moves', defaultBindings: [{ key: 'e' }] },
  { id: 'toggle-policy', category: 'Visualization', label: 'Toggle policy', defaultBindings: [{ key: 'r' }] },
  { id: 'cycle-policy-metric', category: 'Visualization', label: 'Cycle policy metric', defaultBindings: [{ key: 'r', shift: true }] },
  { id: 'toggle-territory', category: 'Visualization', label: 'Toggle territory', defaultBindings: [{ key: 't' }] },
  { id: 'toggle-next-move-preview', category: 'Visualization', label: 'Toggle next move preview', defaultBindings: [{ key: 'v' }] },
  { id: 'toggle-coordinates', category: 'Visualization', label: 'Toggle coordinates', defaultBindings: [{ key: 'k' }] },
  { id: 'toggle-move-numbers', category: 'Visualization', label: 'Toggle move numbers', defaultBindings: [{ key: 'm' }] },
  // Not KaTrain's Tab: on a web page that key moves focus, and taking it left
  // keyboard users on the board with no way to the toolbar.
  { id: 'toggle-analysis', category: 'Analysis', label: 'Toggle analysis mode', defaultBindings: [{ key: 'a', shift: true }] },
  { id: 'continuous-analysis', category: 'Analysis', label: 'Continuous analysis', defaultBindings: [{ key: 'Space' }, { key: 'Space', shift: true }] },
  { id: 'analysis-extra', category: 'Analysis', label: 'Extra analysis', defaultBindings: [{ key: 'a' }] },
  { id: 'analysis-equalize', category: 'Analysis', label: 'Equalize', defaultBindings: [{ key: 's' }] },
  { id: 'analysis-sweep', category: 'Analysis', label: 'Sweep', defaultBindings: [{ key: 'd' }] },
  { id: 'analysis-alternative', category: 'Analysis', label: 'Alternative', defaultBindings: [{ key: 'f' }] },
  { id: 'select-region', category: 'Analysis', label: 'Select region', defaultBindings: [{ key: 'g' }] },
  { id: 'reset-analysis', category: 'Analysis', label: 'Reset analysis', defaultBindings: [{ key: 'h' }] },
  { id: 'next-mistake', category: 'Analysis', label: 'Next mistake', defaultBindings: [{ key: 'n' }] },
  { id: 'prev-mistake', category: 'Analysis', label: 'Previous mistake', defaultBindings: [{ key: 'n', shift: true }] },
  { id: 'new-game', category: 'File Operations', label: 'New game', defaultBindings: [{ key: 'n', ctrl: true }] },
  { id: 'save-sgf', category: 'File Operations', label: 'Save SGF', defaultBindings: [{ key: 's', ctrl: true }] },
  { id: 'save-library', category: 'File Operations', label: 'Save copy to library', defaultBindings: [{ key: 's', ctrl: true, shift: true }] },
  { id: 'open-sgf', category: 'File Operations', label: 'Open game', defaultBindings: [{ key: 'o', ctrl: true }] },
  { id: 'toggle-library', category: 'File Operations', label: 'Toggle library', defaultBindings: [{ key: 'l', ctrl: true }] },
  { id: 'toggle-sidebar', category: 'File Operations', label: 'Toggle sidebar', defaultBindings: [{ key: 'b', ctrl: true }] },
  { id: 'copy-sgf', category: 'File Operations', label: 'Copy SGF', defaultBindings: [{ key: 'c', ctrl: true }] },
  { id: 'paste-sgf', category: 'File Operations', label: 'Paste SGF / OGS URL', defaultBindings: [{ key: 'v', ctrl: true }] },
  { id: 'command-palette', category: 'Modals', label: 'Command palette', defaultBindings: [{ key: 'k', ctrl: true }] },
  { id: 'keyboard-help', category: 'Modals', label: 'Keyboard shortcuts', defaultBindings: [{ key: '?' }] },
  { id: 'game-analysis-modal', category: 'Modals', label: 'Game re-analysis', defaultBindings: [{ key: 'F2' }] },
  { id: 'game-report-modal', category: 'Modals', label: 'Game report', defaultBindings: [{ key: 'F3' }] },
  { id: 'tsumego-frame-modal', category: 'Modals', label: 'Frame as tsumego', defaultBindings: [{ key: 'F10' }] },
  { id: 'settings-modal', category: 'Modals', label: 'Settings', defaultBindings: [{ key: ',', ctrl: true }, { key: 'F8' }] },
  { id: 'escape', category: 'Modals', label: 'Close / cancel', defaultBindings: [{ key: 'Escape' }] },
  { id: 'toggle-focus-mode', category: 'View', label: 'Toggle focus mode', defaultBindings: [{ key: 'f', shift: true }] },
  { id: 'toggle-top-bar', category: 'View', label: 'Toggle top bar', defaultBindings: [{ key: 'm', ctrl: true, shift: true }] },
  { id: 'toggle-bottom-bar', category: 'View', label: 'Toggle bottom controls', defaultBindings: [{ key: 'u', ctrl: true, shift: true }] },
  { id: 'fullscreen', category: 'View', label: 'Toggle fullscreen', defaultBindings: [{ key: 'F11' }] },
];

const shortcutById = new Map(SHORTCUT_DEFINITIONS.map((shortcut) => [shortcut.id, shortcut]));

const normalizeKey = (key: string): string => {
  if (key === ' ') return 'Space';
  if (key === 'Spacebar') return 'Space';
  if (key === 'Esc') return 'Escape';
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase();
  return key.length === 1 ? key.toLowerCase() : key;
};

const SHIFTED_KEY_BY_BASE_KEY: Record<string, string> = {
  '`': '~',
  '1': '!',
  '2': '@',
  '3': '#',
  '4': '$',
  '5': '%',
  '6': '^',
  '7': '&',
  '8': '*',
  '9': '(',
  '0': ')',
  '-': '_',
  '=': '+',
  '[': '{',
  ']': '}',
  '\\': '|',
  ';': ':',
  "'": '"',
  ',': '<',
  '.': '>',
  '/': '?',
};

const SHIFT_IMPLIED_KEYS = new Set(Object.values(SHIFTED_KEY_BY_BASE_KEY));

const normalizeBinding = (binding: ShortcutBinding): ShortcutBinding => {
  let key = normalizeKey(binding.key);
  let shift = !!binding.shift;

  if (shift && SHIFTED_KEY_BY_BASE_KEY[key]) {
    key = SHIFTED_KEY_BY_BASE_KEY[key];
    shift = false;
  } else if (SHIFT_IMPLIED_KEYS.has(key)) {
    shift = false;
  }

  return {
    key,
    ctrl: !!binding.ctrl,
    shift,
    alt: !!binding.alt,
  };
};

const displayKey = (key: string): string => {
  switch (key) {
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'Escape':
      return 'Esc';
    case 'PageUp':
      return 'PgUp';
    case 'PageDown':
      return 'PgDn';
    case 'Delete':
      return 'Del';
    case 'Space':
      return 'Space';
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
};

const bindingKey = (binding: ShortcutBinding): string => {
  const b = normalizeBinding(binding);
  return `${b.ctrl ? 'C' : '-'}${b.shift ? 'S' : '-'}${b.alt ? 'A' : '-'}:${b.key}`;
};

const bindingsEqual = (a: ShortcutBinding[], b: ShortcutBinding[]): boolean => {
  if (a.length !== b.length) return false;
  return a.every((binding, index) => {
    const other = b[index];
    return !!other && bindingKey(binding) === bindingKey(other);
  });
};

const normalizeBindingList = (bindings: ShortcutBinding[]): ShortcutBinding[] => {
  const seen = new Set<string>();
  const normalized: ShortcutBinding[] = [];
  for (const binding of bindings) {
    const next = normalizeBinding(binding);
    if (!next.key) continue;
    const key = bindingKey(next);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(next);
  }
  return normalized;
};

const canonicalizeShortcutOverride = (
  id: string,
  bindings: ShortcutBinding[] | null
): ShortcutBinding[] | null | undefined => {
  if (!shortcutById.has(id)) return undefined;
  if (bindings === null) return null;

  const normalized = normalizeBindingList(bindings);
  if (normalized.length === 0) return undefined;

  const defaults = shortcutById.get(id)?.defaultBindings.map(normalizeBinding) ?? [];
  if (bindingsEqual(normalized, defaults)) return undefined;

  return normalized;
};

const canonicalizeShortcutOverrides = (overrides: ShortcutOverrides): ShortcutOverrides => {
  const next: ShortcutOverrides = {};
  for (const [id, value] of Object.entries(overrides)) {
    const canonicalValue = canonicalizeShortcutOverride(id, value);
    if (canonicalValue !== undefined) next[id] = canonicalValue;
  }
  return next;
};

export const bindingToDisplay = (binding: ShortcutBinding): string => {
  const b = normalizeBinding(binding);
  const parts: string[] = [];
  if (b.ctrl) parts.push('Ctrl');
  if (b.shift) parts.push('Shift');
  if (b.alt) parts.push('Alt');
  parts.push(displayKey(b.key));
  return parts.join('+');
};

export const shortcutDisplay = (bindings: ShortcutBinding[] | null, locale: AppLocaleId = 'en'): string =>
  bindings === null ? translate(locale, 'shortcuts.unbound') : bindings.map(bindingToDisplay).join(' / ');

export const loadShortcutOverrides = (): ShortcutOverrides => {
  try {
    const raw = readLocalStorage(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: ShortcutOverrides = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (value === null) {
        const canonicalValue = canonicalizeShortcutOverride(id, null);
        if (canonicalValue !== undefined) out[id] = canonicalValue;
      } else if (Array.isArray(value)) {
        const bindings = value.filter(
          (v): v is ShortcutBinding => !!v && typeof v === 'object' && typeof v.key === 'string'
        );
        const canonicalValue = canonicalizeShortcutOverride(id, bindings);
        if (canonicalValue !== undefined) out[id] = canonicalValue;
      }
    }
    return out;
  } catch {
    return {};
  }
};

export const saveShortcutOverrides = (overrides: ShortcutOverrides): void => {
  const canonicalOverrides = canonicalizeShortcutOverrides(overrides);
  if (writeLocalStorage(STORAGE_KEY, JSON.stringify(canonicalOverrides))) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SHORTCUTS_UPDATED_EVENT));
    }
  }
};

export const getShortcutBindings = (id: string, overrides = loadShortcutOverrides()): ShortcutBinding[] | null => {
  if (Object.prototype.hasOwnProperty.call(overrides, id)) {
    const override = overrides[id];
    return override === null ? null : override.map(normalizeBinding);
  }
  return shortcutById.get(id)?.defaultBindings.map(normalizeBinding) ?? null;
};

export const getShortcutGroups = (overrides = loadShortcutOverrides()): ShortcutGroup[] => {
  const groups = new Map<ShortcutCategory, ShortcutWithBindings[]>();
  for (const definition of SHORTCUT_DEFINITIONS) {
    const list = groups.get(definition.category) ?? [];
    list.push({ ...definition, bindings: getShortcutBindings(definition.id, overrides) });
    groups.set(definition.category, list);
  }
  return Array.from(groups.entries()).map(([title, shortcuts]) => ({ title, shortcuts }));
};

export const filterShortcutGroups = (groups: ShortcutGroup[], query: string, locale: AppLocaleId = 'en'): ShortcutGroup[] => {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return groups;
  return groups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((shortcut) => {
        // The English names stay searchable beside the translated ones.
        const textHaystack = [
          group.title,
          shortcut.label,
          shortcut.id,
          ...(locale === 'en' ? [] : [shortcutCategoryLabel(group.title, locale), shortcutLabel(shortcut, locale)]),
        ].join(' ').toLowerCase();
        const bindingDisplay = shortcutDisplay(shortcut.bindings).toLowerCase();
        const bindingMatches = normalizedQuery.includes('+')
          ? bindingDisplay.split('/').some((binding) => binding.trim() === normalizedQuery)
          : bindingDisplay.includes(normalizedQuery);
        return textHaystack.includes(normalizedQuery) || bindingMatches;
      }),
    }))
    .filter((group) => group.shortcuts.length > 0);
};

export const filterShortcutGroupsByStatus = (
  groups: ShortcutGroup[],
  filter: ShortcutStatusFilter,
  overrides: ShortcutOverrides
): ShortcutGroup[] => {
  if (filter === 'all') return groups;
  return groups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((shortcut) => {
        if (filter === 'disabled') return shortcut.bindings === null;
        return Object.prototype.hasOwnProperty.call(overrides, shortcut.id);
      }),
    }))
    .filter((group) => group.shortcuts.length > 0);
};

/**
 * The key an event names. On macOS, Option turns letters into other
 * characters -- Option+C is 'ç' -- so an Alt binding never matched and a
 * recorded one was saved as Alt+Ç. With Alt held and a character that is not
 * a plain letter or digit, read the physical key instead.
 */
const eventKeyName = (event: KeyboardEvent | React.KeyboardEvent): string => {
  if (!event.altKey || /^[a-z0-9]$/i.test(event.key)) return event.key;
  const code = typeof event.code === 'string' ? event.code : '';
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!.toLowerCase();
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1]!;
  return event.key;
};

export const eventToShortcutBinding = (event: KeyboardEvent | React.KeyboardEvent): ShortcutBinding | null => {
  const binding = normalizeBinding({
    key: eventKeyName(event),
    ctrl: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  });
  const key = binding.key;
  if (key === 'Control' || key === 'Meta' || key === 'Shift' || key === 'Alt') return null;
  return binding;
};

export const isShortcutRecordingCancelKey = (event: KeyboardEvent | React.KeyboardEvent): boolean =>
  normalizeKey(event.key) === 'Escape';

export const isNativePasteShortcutEvent = (event: KeyboardEvent | React.KeyboardEvent): boolean =>
  normalizeKey(event.key) === 'v' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;

export const eventMatchesBinding = (event: KeyboardEvent, binding: ShortcutBinding): boolean => {
  const b = normalizeBinding(binding);
  const eventBinding = normalizeBinding({
    key: eventKeyName(event),
    ctrl: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  });
  return bindingKey(eventBinding) === bindingKey(b);
};

export const eventMatchesShortcut = (event: KeyboardEvent, id: string, overrides = loadShortcutOverrides()): boolean => {
  const bindings = getShortcutBindings(id, overrides);
  if (!bindings) return false;
  return bindings.some((binding) => eventMatchesBinding(event, binding));
};

export const findShortcutCollision = (
  binding: ShortcutBinding,
  currentId: string,
  overrides = loadShortcutOverrides()
): ShortcutDefinition | null => {
  const key = bindingKey(binding);
  for (const definition of SHORTCUT_DEFINITIONS) {
    if (definition.id === currentId) continue;
    const bindings = getShortcutBindings(definition.id, overrides);
    if (!bindings) continue;
    if (bindings.some((candidate) => bindingKey(candidate) === key)) return definition;
  }
  return null;
};

export const createShortcutCollisionReplacement = (
  overrides: ShortcutOverrides,
  currentId: string,
  conflictingId: string,
  binding: ShortcutBinding
): ShortcutOverrides => {
  const next: ShortcutOverrides = { ...overrides };
  const normalizedBinding = normalizeBinding(binding);
  const collisionKey = bindingKey(normalizedBinding);
  const conflictingBindings = getShortcutBindings(conflictingId, overrides);
  const remainingConflictingBindings = conflictingBindings?.filter(
    (candidate) => bindingKey(candidate) !== collisionKey
  );

  next[conflictingId] =
    remainingConflictingBindings && remainingConflictingBindings.length > 0
      ? remainingConflictingBindings.map(normalizeBinding)
      : null;
  const currentOverride = canonicalizeShortcutOverride(currentId, [normalizedBinding]);
  if (currentOverride === undefined) {
    delete next[currentId];
  } else {
    next[currentId] = currentOverride;
  }
  return canonicalizeShortcutOverrides(next);
};

export const setShortcutOverride = (id: string, bindings: ShortcutBinding[] | null): void => {
  const overrides = loadShortcutOverrides();
  const nextValue = canonicalizeShortcutOverride(id, bindings);
  if (nextValue === undefined) {
    delete overrides[id];
  } else {
    overrides[id] = nextValue;
  }
  saveShortcutOverrides(overrides);
};

export const replaceShortcutCollisionOverride = (
  currentId: string,
  conflictingId: string,
  binding: ShortcutBinding
): void => {
  const overrides = loadShortcutOverrides();
  saveShortcutOverrides(createShortcutCollisionReplacement(overrides, currentId, conflictingId, binding));
};

/**
 * A default that resetting `id` would restore but another command now holds.
 * Recording checks for clashes; resetting did not, so after moving Toggle
 * children off Q and giving Q to Pass, resetting Toggle children put Q on
 * both -- and Pass, checked first, took every press.
 */
export const findShortcutResetCollision = (
  id: string,
  overrides = loadShortcutOverrides()
): { binding: ShortcutBinding; conflict: ShortcutDefinition } | null => {
  const withoutOverride: ShortcutOverrides = { ...overrides };
  delete withoutOverride[id];
  for (const binding of shortcutById.get(id)?.defaultBindings ?? []) {
    const conflict = findShortcutCollision(binding, id, withoutOverride);
    if (conflict) return { binding: normalizeBinding(binding), conflict };
  }
  return null;
};

export const resetShortcutOverride = (id: string): void => {
  const overrides = loadShortcutOverrides();
  delete overrides[id];
  saveShortcutOverrides(overrides);
};

export const resetAllShortcutOverrides = (): void => {
  saveShortcutOverrides({});
};
