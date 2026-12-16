import { PRELOADED_GAMES } from '../data/preloadedGames';
import { createSerialTaskQueue } from './serialTaskQueue';
import { broadcastCrossTab, subscribeCrossTab, withCrossTabLock } from './crossTab';
import { applyLibraryChanges, type LibraryEditBatch } from './libraryEdits';
import { stripUnsafeFilenameControls } from './filename';
import { countSgfGames, countSgfMoves, sgfTrailingGames, splitSgfGames } from './sgfScan';
import { expandSgfPointList } from './sgf';
import { getIndexedDB, getLocalStorage, readLocalStorage, removeLocalStorage, writeLocalStorage } from './storage';
import { toSearchTerms } from './searchTerms';
import { translate, translatePlural } from '../i18n/translate';
import { getAppLocaleHtmlLang } from './locales';
import type { AppLocaleId } from '../types';

type LibraryBase = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  parentId: string | null;
  type: 'file' | 'folder';
};

type LibraryFileMetadata = {
  gameName?: string;
  black?: string;
  white?: string;
  event?: string;
  date?: string;
  result?: string;
  boardSize?: number;
  komi?: number;
  handicap?: number;
  rules?: string;
  setupStoneCount?: number;
};

export type LibraryFile = LibraryBase & {
  type: 'file';
  sgf: string;
  moveCount: number;
  size: number;
  metadata: LibraryFileMetadata;
  favorite?: boolean;
  tags?: string[];
};

export type LibraryFolder = LibraryBase & {
  type: 'folder';
};

export type LibraryItem = LibraryFile | LibraryFolder;

type LibraryBackup = {
  version: 2;
  exportedAt: string;
  app: 'web-katrain';
  items: LibraryItem[];
};

type DuplicateLibraryItemResult = {
  items: LibraryItem[];
  duplicated: LibraryItem | null;
  duplicatedIds: string[];
};

type MoveLibraryItemsResult = {
  items: LibraryItem[];
  movedIds: string[];
  skippedIds: string[];
};

type LibraryStats = {
  files: number;
  folders: number;
  size: number;
};

export type LibraryFolderOption = {
  id: string;
  name: string;
  depth: number;
};

const LEGACY_STORAGE_KEY = 'web-katrain:library:v1';
const MIGRATION_FLAG_KEY = 'web-katrain:library_migrated_to_idb:v1';
/** Persisted twin of `fallbackHasUnflushedWrites`; see `setFallbackUnflushed`. */
const FALLBACK_UNFLUSHED_KEY = 'web-katrain:library_fallback_unflushed:v1';
const PRELOADED_VERSION_KEY = 'web-katrain:library_preloaded_version:v1';
export const LIBRARY_CURRENT_FOLDER_STORAGE_KEY = 'web-katrain:library_current_folder:v1';
const PRELOADED_VERSION = 3;
const PRELOADED_FOLDER_NAME = 'Famous Games';
const DB_NAME = 'web-katrain-library';
const DB_VERSION = 1;
const ITEM_STORE = 'items';
const META_STORE = 'meta';
/** Held across every tab while one of them reads, changes and writes the library. */
const LIBRARY_LOCK_NAME = 'web-katrain:library-lock:v1';
/** Where a tab says it changed the library, so the others read it again. */
const LIBRARY_CHANNEL_NAME = 'web-katrain:library-changes:v1';

let memoryItems: LibraryItem[] | null = null;
/**
 * The localStorage text `memoryItems` was read from or written as. Another tab
 * writing the fallback changes that text, and a cache that did not notice
 * wrote its own older copy back over the other tab's save.
 */
let memoryItemsRaw: string | null = null;

const createId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `lib_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
};

const unescapeSgfValue = (value: string): string => value.replace(/\\([\s\S])/g, '$1').trim();

const readRootSgfProperties = (sgf: string): Record<string, string[]> => {
  // SGF allows whitespace between '(' and ';', and the parser accepts it; a
  // bare indexOf('(;') read such a file as having no metadata at all.
  const opening = /\(\s*;/.exec(sgf);
  if (!opening) return {};
  const rootStart = opening.index + opening[0].length;
  let i = rootStart;
  let inValue = false;
  let escaped = false;
  while (i < sgf.length) {
    const ch = sgf[i]!;
    if (escaped) {
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '[') {
      inValue = true;
    } else if (ch === ']') {
      inValue = false;
    } else if (!inValue && (ch === ';' || ch === '(' || ch === ')')) {
      break;
    }
    i++;
  }

  const root = sgf.slice(rootStart, i);
  const props: Record<string, string[]> = {};
  // Values may be separated by whitespace, as wrapped AB lists are.
  const propRe = /([A-Za-z]+)((?:\s*\[(?:\\.|[^\]])*\])+)/g;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = propRe.exec(root))) {
    const key = propMatch[1]!.replace(/[a-z]/g, '');
    const valuesRaw = propMatch[2]!;
    const values: string[] = [];
    const valueRe = /\[((?:\\.|[^\]])*)\]/g;
    let valueMatch: RegExpExecArray | null;
    while ((valueMatch = valueRe.exec(valuesRaw))) values.push(unescapeSgfValue(valueMatch[1] ?? ''));
    if (values.length > 0) props[key] = props[key] ? props[key]!.concat(values) : values;
  }
  return props;
};

const numberProp = (value: string | undefined): number | undefined => {
  if (!value) return undefined;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : undefined;
};

export const extractLibraryMetadata = (sgf: string): LibraryFileMetadata => {
  const props = readRootSgfProperties(sgf);
  // Stones, not values: AB[aa:cc] is nine of them, as the board shows.
  const boardSizeProp = numberProp(props.SZ?.[0]);
  const countPoints = (values: string[] | undefined) =>
    (values ?? []).reduce((total, value) => total + expandSgfPointList(value, boardSizeProp ?? 19).length, 0);
  const setupStoneCount = countPoints(props.AB) + countPoints(props.AW);
  return {
    gameName: props.GN?.[0] || undefined,
    black: props.PB?.[0] || undefined,
    white: props.PW?.[0] || undefined,
    event: props.EV?.[0] || undefined,
    date: props.DT?.[0] || undefined,
    result: props.RE?.[0] || undefined,
    boardSize: numberProp(props.SZ?.[0]),
    komi: numberProp(props.KM?.[0]),
    handicap: numberProp(props.HA?.[0]),
    rules: props.RU?.[0] || undefined,
    setupStoneCount: setupStoneCount > 0 ? setupStoneCount : undefined,
  };
};

const sanitizeLibraryItemName = (value: string): string | null => {
  const cleaned = stripUnsafeFilenameControls(value)
    .trim()
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .replace(/\.sgf$/i, '');
  // By code point: a UTF-16 slice split an emoji at the limit and left a lone
  // surrogate, shown as "�" in the row and in the downloaded file's name.
  const limited = Array.from(cleaned).slice(0, 96).join('').trim();
  return limited || null;
};

export const suggestLibraryItemNameFromSgf = (sgf: string, fallback = 'Untitled'): string => {
  const metadata = extractLibraryMetadata(sgf);
  const gameName = metadata.gameName ? sanitizeLibraryItemName(metadata.gameName) : null;
  if (gameName) return gameName;

  const black = metadata.black ? sanitizeLibraryItemName(metadata.black) : null;
  const white = metadata.white ? sanitizeLibraryItemName(metadata.white) : null;
  if (black && white) return `${black} vs ${white}`;
  if (black) return black;
  if (white) return white;

  return sanitizeLibraryItemName(fallback) ?? 'Untitled';
};

export const librarySgfDownloadFilename = (name: string): string => {
  const stem = sanitizeLibraryItemName(name) ?? 'game';
  return `${stem}.sgf`;
};

export const getLibraryStats = (items: LibraryItem[]): LibraryStats =>
  items.reduce<LibraryStats>(
    (stats, item) => {
      if (item.type === 'folder') {
        stats.folders += 1;
      } else {
        stats.files += 1;
        stats.size += item.size;
      }
      return stats;
    },
    { files: 0, folders: 0, size: 0 }
  );

export const getLibraryFolderOptions = (items: readonly LibraryItem[]): LibraryFolderOption[] => {
  const folders = items.filter((item): item is LibraryFolder => item.type === 'folder');
  const folderIds = new Set(folders.map((folder) => folder.id));
  const childrenByParent = new Map<string | null, LibraryFolder[]>();

  for (const folder of folders) {
    const parentId = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : null;
    const siblings = childrenByParent.get(parentId) ?? [];
    siblings.push(folder);
    childrenByParent.set(parentId, siblings);
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort((a, b) => compareLibraryNames(a.name, b.name) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  const options: LibraryFolderOption[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const pending = (childrenByParent.get(parentId) ?? []).map(child => ({ child, depth })).reverse();
    while (pending.length > 0) {
      const { child, depth } = pending.pop()!;
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      options.push({ id: child.id, name: child.name, depth });
      const children = childrenByParent.get(child.id) ?? [];
      for (let i = children.length - 1; i >= 0; i--) {
        pending.push({ child: children[i]!, depth: depth + 1 });
      }
    }
  };

  walk(null, 0);
  for (const folder of folders) {
    if (visited.has(folder.id)) continue;
    visited.add(folder.id);
    options.push({ id: folder.id, name: folder.name, depth: 0 });
    walk(folder.id, 1);
  }
  return options;
};

// Backups can contain arbitrarily deep folders. Keep indentation bounded while
// retaining the destination name and its exact nesting level.
export const formatLibraryFolderOptionLabel = (option: LibraryFolderOption, locale: AppLocaleId = 'en'): string => {
  return option.depth > 4
    ? translate(locale, 'library.folderLevel', { name: option.name, level: option.depth + 1 })
    : `${'-- '.repeat(option.depth)}${option.name}`;
};

export const getLibrarySaveTargetFolderId = ({
  items,
  loadedLibraryFileId,
  preferredFolderId,
}: {
  items: LibraryItem[];
  loadedLibraryFileId?: string | null;
  preferredFolderId?: string | null;
}): string | null => {
  const loadedLibraryItem = loadedLibraryFileId ? items.find((item) => item.id === loadedLibraryFileId) : null;
  if (loadedLibraryItem?.type === 'file') return loadedLibraryItem.parentId ?? null;
  if (!preferredFolderId) return null;
  return items.some((item) => item.type === 'folder' && item.id === preferredFolderId) ? preferredFolderId : null;
};

/**
 * Library name order, reading numbers as numbers. The app names games
 * "Game 1".."Game 10" and suffixes duplicates " 2", " 10"; a plain
 * localeCompare put Game 10 and Game 11 before Game 2.
 */
export const compareLibraryNames = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true });

export const formatLibrarySize = (bytes: number): string => {
  const normalized = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (normalized < 1024) return `${normalized} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = normalized / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
};

/**
 * Timestamp for recency lists: date plus hour and minute, never seconds — nobody
 * scans a "Recent" list to the second, and the extra digits wrapped the line.
 * Matches the minute precision already used for save status and game reports.
 */
export const formatLibraryTimestamp = (updatedAt: number, locale?: AppLocaleId): string => {
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return '';
  const targetLocale = locale && locale !== 'en' ? getAppLocaleHtmlLang(locale) : [];
  return date.toLocaleString(targetLocale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/**
 * The games a "Recent" list should offer. The bundled Famous Games are seeded
 * with the moment of the first visit, so by `updatedAt` alone a new player's
 * "Recent" list was pro games they never opened, each stamped with today.
 * Seeded games still unchanged since seeding are left out; when nothing else
 * remains, they come back as `featured`, to be labelled and dated as what they
 * are rather than as the player's history.
 */
export type RecentLibraryFiles = { kind: 'recent' | 'featured'; files: LibraryFile[] };

export const selectRecentLibraryFiles = (
  items: LibraryItem[],
  limit = 6,
  /** A seeded game the player has opened counts as theirs. */
  wasOpened: (id: string) => boolean = () => false
): RecentLibraryFiles => {
  const preloadedFolderIds = new Set(
    items
      .filter((item) => item.type === 'folder' && item.parentId === null && item.name === PRELOADED_FOLDER_NAME)
      .map((item) => item.id)
  );
  const preloadedNames = new Set(PRELOADED_GAMES.map((game) => game.name));
  const files = items
    .filter((item): item is LibraryFile => item.type === 'file')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const isUntouchedSeed = (file: LibraryFile) =>
    file.parentId !== null
    && preloadedFolderIds.has(file.parentId)
    && preloadedNames.has(file.name)
    && file.updatedAt === file.createdAt
    && !file.favorite
    && !(file.tags && file.tags.length > 0)
    && !wasOpened(file.id);
  const touched = files.filter((file) => !isUntouchedSeed(file));
  if (touched.length > 0) return { kind: 'recent', files: touched.slice(0, limit) };
  return { kind: 'featured', files: files.slice(0, limit) };
};

/** The detail line under a Recent or featured game: moves, size, and a date. */
export const formatRecentLibraryFileDetail = (
  file: Pick<LibraryFile, 'name' | 'moveCount' | 'size' | 'updatedAt' | 'metadata'>,
  kind: 'recent' | 'featured',
  locale: AppLocaleId = 'en'
): string => {
  const parts = [translatePlural(locale, 'library.moveCount', file.moveCount, { count: file.moveCount })];
  if (kind === 'featured') {
    // Bundled names already end in "(2005-12-10)"; don't say it twice.
    if (file.metadata.date && !file.name.includes(file.metadata.date)) parts.push(file.metadata.date);
    if (file.metadata.result) parts.push(file.metadata.result);
  } else {
    parts.push(formatLibrarySize(file.size), formatLibraryTimestamp(file.updatedAt, locale));
  }
  return parts.filter(Boolean).join(' · ');
};

export const getLibraryFileMoveSortCount = (item: LibraryFile): number =>
  item.moveCount > 0 ? item.moveCount : item.metadata.setupStoneCount ?? 0;

export const getLibraryFileMoveSummary = (item: LibraryFile, locale: AppLocaleId = 'en'): string => {
  const setupStoneCount = item.metadata.setupStoneCount ?? 0;
  if (item.moveCount <= 0 && setupStoneCount > 0) {
    return translatePlural(locale, 'library.setupStones', setupStoneCount, { count: setupStoneCount });
  }
  const moves = Math.max(0, item.moveCount);
  return translatePlural(locale, 'library.moves', moves, { count: moves });
};

/**
 * True when a row's name already reads "<black> vs <white>", as imported game
 * records almost always do. The meta line below repeats that pair, and since the
 * name is what gets truncated at phone widths, the repetition costs the row the
 * event or date that actually tells it apart from its neighbours.
 */
export const libraryNameRepeatsPlayers = (
  name: string,
  black: string | undefined,
  white: string | undefined
): boolean => {
  const blackName = black?.trim();
  const whiteName = white?.trim();
  if (!blackName || !whiteName) return false;
  return name.toLowerCase().includes(`${blackName} vs ${whiteName}`.toLowerCase());
};

const librarySearchTokens = (query: string): string[] => toSearchTerms(query);

export const getLibraryItemSearchText = (item: LibraryItem): string => {
  const fields: Array<string | undefined> = [item.name, item.type];
  if (item.type === 'file') {
    const metadata = item.metadata;
    fields.push(
      metadata.gameName,
      metadata.black,
      metadata.white,
      metadata.event,
      metadata.date,
      metadata.result,
      metadata.rules,
      typeof metadata.boardSize === 'number' ? `${metadata.boardSize}x${metadata.boardSize}` : undefined,
      typeof metadata.komi === 'number' ? `komi ${metadata.komi}` : undefined,
      typeof metadata.handicap === 'number' ? `handicap ${metadata.handicap}` : undefined,
      typeof metadata.setupStoneCount === 'number' ? `${metadata.setupStoneCount} setup stones` : undefined,
      getLibraryFileMoveSummary(item),
      item.favorite ? 'favorite starred' : undefined,
      ...(item.tags ?? []),
    );
  }
  return fields.filter((field): field is string => !!field).join(' ').toLowerCase();
};

export const libraryItemMatchesQuery = (item: LibraryItem, query: string): boolean => {
  const tokens = librarySearchTokens(query);
  if (tokens.length === 0) return true;
  const haystack = getLibraryItemSearchText(item);
  return tokens.every((token) => haystack.includes(token));
};

const countMoves = countSgfMoves;

const normalizeParentId = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/**
 * Puts back at the root anything the folder tree cannot reach.
 *
 * Every item carries a `parentId` and nothing checked that it named a folder
 * that exists, or that following it ever arrived anywhere. The mutating
 * operations all guard against making such a tree -- `moveLibraryItems` and the
 * panel's drag-and-drop both refuse to put a folder inside its own descendant
 * -- but restoring a backup hands a file the reader chose straight to the store,
 * and a backup is plain JSON that anything may have produced.
 *
 * Measured by restoring one: eight items in, "Restored 8 library items." on
 * screen and 5 files / 3 folders in the footer, with **three** of them
 * reachable from the root. Two games under a folder id that was not in the
 * file, and a game inside a two-folder cycle, were stored, counted, and
 * invisible -- across reloads, with no way back to them. The move-to-folder
 * picker offered the cycled folders as destinations, because it does its own
 * rescue, so the one surface that could still see them was a route to lose more.
 *
 * Cutting the one link that closes a cycle is enough to bring the whole run
 * back, so a folder keeps its contents and only loses a parent it could never
 * legitimately have had.
 */
const rerootUnreachableItems = (items: LibraryItem[]): LibraryItem[] => {
  const byId = new Map(items.map((item) => [item.id, item]));
  const folderIds = new Set(items.filter((item) => item.type === 'folder').map((item) => item.id));

  // A parent that is not a folder in this library is not a parent at all.
  for (const item of items) {
    if (item.parentId !== null && !folderIds.has(item.parentId)) item.parentId = null;
  }

  // Then the chains that never arrive: each walk cuts at the node it revisits.
  const reachesRoot = new Set<string>();
  for (const item of items) {
    if (reachesRoot.has(item.id)) continue;
    const walked: LibraryItem[] = [];
    const onPath = new Set<string>();
    let current: LibraryItem | undefined = item;
    while (current) {
      if (reachesRoot.has(current.id)) break;
      if (onPath.has(current.id)) {
        current.parentId = null;
        break;
      }
      onPath.add(current.id);
      walked.push(current);
      if (current.parentId === null) break;
      const parent = byId.get(current.parentId);
      if (!parent) {
        current.parentId = null;
        break;
      }
      current = parent;
    }
    for (const node of walked) reachesRoot.add(node.id);
  }

  return items;
};

export const normalizeLibraryItems = (rawItems: unknown): LibraryItem[] => {
  if (!Array.isArray(rawItems)) return [];
  const now = Date.now();
  // Ids key the IndexedDB store, so a second record under one id -- a backup
  // merged by hand from two devices -- replaced the first on write: "Restored
  // 2 library items", and one after a reload. A repeat gets a fresh id; links
  // to the id keep pointing at the first.
  const seenIds = new Set<string>();
  const normalized: LibraryItem[] = rawItems
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const raw = item as Record<string, unknown>;
      const parentId = normalizeParentId(raw.parentId);
      const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now;
      const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;
      const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled';
      const storedId = typeof raw.id === 'string' && raw.id ? raw.id : null;
      const id = storedId && !seenIds.has(storedId) ? storedId : createId();
      seenIds.add(id);
      const isFolder = raw.type === 'folder' || typeof raw.sgf !== 'string';
      if (isFolder) {
        return {
          id,
          name,
          createdAt,
          updatedAt,
          parentId,
          type: 'folder',
        } as LibraryFolder;
      }
      const sgf = typeof raw.sgf === 'string' ? raw.sgf : '';
      // Everything here is read from the SGF, and read afresh: a stored copy
      // took precedence, so each fix to that reading -- a player name after
      // "( ;", an AB[aa:cc] rectangle, a comment before the first move --
      // never reached games already in the library.
      const metadata: LibraryFileMetadata = extractLibraryMetadata(sgf);
      const tags = Array.isArray(raw.tags)
        ? Array.from(
            new Set(
              raw.tags
                .filter((tag): tag is string => typeof tag === 'string')
                .map((tag) => tag.trim())
                .filter(Boolean)
            )
          )
        : [];
      // Only attach favorite/tags when meaningful so untagged items keep their
      // original shape (no forced defaults), which keeps round-trips stable.
      return {
        id,
        name,
        createdAt,
        updatedAt,
        parentId,
        type: 'file',
        sgf,
        moveCount: countMoves(sgf),
        size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : sgf.length,
        metadata,
        ...(raw.favorite === true ? { favorite: true } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      } as LibraryFile;
    });
  return rerootUnreachableItems(normalized);
};

const safeParse = (raw: string | null): LibraryItem[] => {
  if (!raw) return [];
  try {
    return normalizeLibraryItems(JSON.parse(raw));
  } catch {
    return [];
  }
};

const getPreloadedVersion = (): number => {
  const raw = readLocalStorage(PRELOADED_VERSION_KEY);
  const parsed = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
};

const setPreloadedVersion = (version: number): void => {
  writeLocalStorage(PRELOADED_VERSION_KEY, String(version));
};

const ensurePreloadedLibrary = (items: LibraryItem[]): { items: LibraryItem[]; changed: boolean } => {
  if (getPreloadedVersion() >= PRELOADED_VERSION || PRELOADED_GAMES.length === 0) {
    return { items, changed: false };
  }
  const now = Date.now();
  let changed = false;
  let nextItems = [...items];
  let folder = nextItems.find(
    (item): item is LibraryFolder =>
      item.type === 'folder' && item.parentId === null && item.name === PRELOADED_FOLDER_NAME
  );

  if (!folder) {
    folder = {
      id: createId(),
      name: PRELOADED_FOLDER_NAME,
      createdAt: now,
      updatedAt: now,
      parentId: null,
      type: 'folder',
    };
    nextItems = [folder, ...nextItems];
    changed = true;
  }

  const existingNames = new Set(
    nextItems
      .filter((item): item is LibraryFile => item.type === 'file' && item.parentId === folder!.id)
      .map((item) => item.name)
  );

  for (const game of PRELOADED_GAMES) {
    if (existingNames.has(game.name)) continue;
    nextItems.push(createLibraryItem(game.name, game.sgf, folder.id, now));
    changed = true;
  }

  return { items: nextItems, changed };
};

const requestToPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

const transactionDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });

const openLibraryDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const indexedDb = getIndexedDB();
    if (!indexedDb) {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const request = indexedDb.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ITEM_STORE)) {
        const store = db.createObjectStore(ITEM_STORE, { keyPath: 'id' });
        store.createIndex('parentId', 'parentId', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('type', 'type', { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });

const loadFromIndexedDb = async (): Promise<LibraryItem[]> => {
  const db = await openLibraryDb();
  try {
    const tx = db.transaction(ITEM_STORE, 'readonly');
    const result = await requestToPromise(tx.objectStore(ITEM_STORE).getAll());
    return normalizeLibraryItems(result);
  } finally {
    db.close();
  }
};

const sameTags = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((tag, index) => tag === right[index]);
};

/**
 * Whether two records would store the same thing. Metadata and the move count
 * are left out: both are read afresh from the SGF whenever a record is loaded,
 * so a stored copy of them is never what anyone sees.
 */
const sameLibraryRecord = (a: LibraryItem, b: LibraryItem): boolean => {
  if (
    a.id !== b.id
    || a.type !== b.type
    || a.name !== b.name
    || a.parentId !== b.parentId
    || a.createdAt !== b.createdAt
    || a.updatedAt !== b.updatedAt
  ) return false;
  if (a.type === 'folder' || b.type === 'folder') return true;
  return a.sgf === b.sgf && a.size === b.size && !!a.favorite === !!b.favorite && sameTags(a.tags, b.tags);
};

type LibraryWrite = { put: LibraryItem[]; remove: string[] };

/** The records to put and the ids to delete that turn `before` into `after`. */
export const diffLibraryItems = (before: readonly LibraryItem[], after: readonly LibraryItem[]): LibraryWrite => {
  const previous = new Map(before.map((item) => [item.id, item]));
  const kept = new Set(after.map((item) => item.id));
  return {
    put: after.filter((item) => {
      const prior = previous.get(item.id);
      return !prior || !sameLibraryRecord(prior, item);
    }),
    remove: before.filter((item) => !kept.has(item.id)).map((item) => item.id),
  };
};

/**
 * Writes `items` as the library, one record at a time, and says whether
 * anything was written.
 *
 * Every save used to clear the store and put back every record. Besides the
 * cost -- a star toggled on one of 3,000 games rewrote all 3,000 -- that made
 * each save a whole-library snapshot, and with the installed app and a
 * browser tab open, whichever saved last erased what the other had added. Now
 * a save puts only the records that changed and deletes only the ones that
 * went, measured against `base`: what this task read before changing it. A
 * caller replacing the library outright passes no base, and the records in
 * the database are read for the comparison.
 */
const saveToIndexedDb = async (
  items: LibraryItem[],
  alreadyNormalized = false,
  base?: readonly LibraryItem[]
): Promise<boolean> => {
  const next = alreadyNormalized ? items : normalizeLibraryItems(items);
  const stored = base ?? await loadFromIndexedDb();
  const { put, remove } = diffLibraryItems(stored, next);
  if (put.length === 0 && remove.length === 0) {
    setPreloadedVersion(PRELOADED_VERSION);
    return false;
  }
  const db = await openLibraryDb();
  try {
    const tx = db.transaction([ITEM_STORE, META_STORE], 'readwrite');
    const store = tx.objectStore(ITEM_STORE);
    for (const id of remove) store.delete(id);
    for (const item of put) store.put(item);
    tx.objectStore(META_STORE).put({ key: 'updatedAt', value: Date.now() });
    tx.objectStore(META_STORE).put({ key: 'schemaVersion', value: DB_VERSION });
    await transactionDone(tx);
    setPreloadedVersion(PRELOADED_VERSION);
    return true;
  } finally {
    db.close();
  }
};

const loadFallbackLibrary = (): LibraryItem[] => {
  const raw = readLocalStorage(LEGACY_STORAGE_KEY);
  if (memoryItems && raw === memoryItemsRaw) return memoryItems;
  // Use the same version check as IndexedDB, including on the first load.
  // Saving records initialization only after the library is persisted.
  const ensured = ensurePreloadedLibrary(safeParse(raw));
  memoryItems = ensured.items;
  memoryItemsRaw = raw;
  return memoryItems;
};

/** Keep the in-memory copy, noting which stored text it matches. */
const rememberLibrary = (items: LibraryItem[]): void => {
  memoryItems = items;
  memoryItemsRaw = readLocalStorage(LEGACY_STORAGE_KEY);
};

/**
 * Last resort when IndexedDB is gone.
 *
 * Reports whether the bytes actually landed, which used to be dropped on the
 * floor here. `writeLocalStorage` answers false for two very different things,
 * so they are separated: a store that is simply *absent* is a standing
 * condition outside a browser -- SSR, a Node test -- and memory-only is the
 * right answer there. A store that exists and *refuses* the write is out of
 * room. Inside a browser, absent means site data is switched off, and the
 * caller treats that as the failure it is; see `saveLibrarySnapshot`.
 */
const saveFallbackLibrary = (items: LibraryItem[]): 'saved' | 'rejected' | 'no-storage' => {
  memoryItems = normalizeLibraryItems(items);
  if (!getLocalStorage()) return 'no-storage';
  const serialized = JSON.stringify(memoryItems);
  if (!writeLocalStorage(LEGACY_STORAGE_KEY, serialized)) return 'rejected';
  memoryItemsRaw = serialized;
  setPreloadedVersion(PRELOADED_VERSION);
  return 'saved';
};

// Set when reading IndexedDB failed while IndexedDB itself is available.
// A failed load leaves us holding a fallback snapshot (preloaded games or
// stale legacy data), so persisting it back would wipe the real library.
let idbLoadFailed = false;
/**
 * Set when a save went to the fallback only because IndexedDB was unavailable.
 *
 * IndexedDB can fail for a while and then work again, and every read retried it
 * unconditionally -- so the first read after it recovered returned the database
 * as it stood *before* the outage and threw away everything saved during it.
 * Measured: with 8 games stored, breaking IndexedDB, saving a ninth, then
 * letting it recover left the ninth gone for good.
 *
 * While this is set the fallback is the newer copy, so a recovered database is
 * written from it rather than read over it.
 */
let fallbackHasUnflushedWrites = false;

/**
 * The flag above, kept in storage too. Held only in memory, it was gone after
 * a reload: the recovered database was read on its own and the save made in
 * the fallback -- reported as "Saved to Library" -- vanished, then the next
 * fallback save wrote over it for good.
 */
const setFallbackUnflushed = (value: boolean): void => {
  fallbackHasUnflushedWrites = value;
  if (value) writeLocalStorage(FALLBACK_UNFLUSHED_KEY, 'true');
  else removeLocalStorage(FALLBACK_UNFLUSHED_KEY);
};

const hasUnflushedFallback = (): boolean =>
  fallbackHasUnflushedWrites || readLocalStorage(FALLBACK_UNFLUSHED_KEY) === 'true';

/**
 * Once the database holds the library, the legacy copy is never a first
 * migration again. A fallback written during an outage stays in that key, and
 * with the flag unset an emptied library read it back as one: clearing the
 * library returned the games just deleted.
 */
const markMigrated = (): void => {
  if (readLocalStorage(MIGRATION_FLAG_KEY) !== 'true') writeLocalStorage(MIGRATION_FLAG_KEY, 'true');
  // With the database holding everything, the legacy copy is only a stale
  // snapshot. Kept, it came back the next time an IndexedDB read failed: the
  // panel showed it, its first write put it back in the fallback as unflushed
  // work, and the next good load merged it in -- deleted games returned, and a
  // game edited since the outage reverted to its old moves for good. It also
  // held a whole library's worth of the localStorage quota.
  if (readLocalStorage(LEGACY_STORAGE_KEY) !== null) removeLocalStorage(LEGACY_STORAGE_KEY);
};

/**
 * Both copies of the library, keeping the newer record of anything in both.
 *
 * Used only to reconcile a fallback written during an IndexedDB outage with the
 * database that comes back afterwards; `updatedAt` is the only ordering either
 * side carries.
 */
export const mergeLibrariesByNewest = (stored: LibraryItem[], fallback: LibraryItem[]): LibraryItem[] => {
  const byId = new Map<string, LibraryItem>();
  for (const item of [...stored, ...fallback]) {
    const existing = byId.get(item.id);
    if (!existing || item.updatedAt > existing.updatedAt) byId.set(item.id, item);
  }
  return normalizeLibraryItems([...byId.values()]);
};

const loadLibrarySnapshot = async (): Promise<LibraryItem[]> => {
  if (!getIndexedDB()) {
    return loadFallbackLibrary();
  }

  try {
    let items = await loadFromIndexedDb();
    idbLoadFailed = false;
    // The database is back, and the fallback holds work it never saw. Merge
    // rather than replace: during an outage the fallback is whatever could be
    // scraped together, often nothing, so writing it over a recovered database
    // would destroy everything stored before the outage. A union keeps both
    // sides -- an item deleted during the outage comes back, which is the
    // failure worth having when the alternative is losing one for good.
    if (hasUnflushedFallback()) {
      const merged = mergeLibrariesByNewest(items, loadFallbackLibrary());
      if (await saveToIndexedDb(merged, true, items)) announceSavedLibrary();
      setFallbackUnflushed(false);
      markMigrated();
      rememberLibrary(merged);
      return merged;
    }
    const legacyRaw = readLocalStorage(LEGACY_STORAGE_KEY);
    const hasMigrated = readLocalStorage(MIGRATION_FLAG_KEY) === 'true';

    if (items.length === 0 && legacyRaw !== null && !hasMigrated) {
      items = safeParse(legacyRaw);
      const ensured = ensurePreloadedLibrary(items);
      items = ensured.items;
      if (await saveToIndexedDb(items, false, [])) announceSavedLibrary();
      writeLocalStorage(MIGRATION_FLAG_KEY, 'true');
      return items;
    }

    // Empty is also a valid saved library. Let the version check distinguish
    // first-run samples from an existing collection the user has cleared.
    const ensured = ensurePreloadedLibrary(items);
    if (ensured.changed) {
      if (await saveToIndexedDb(ensured.items, false, items)) announceSavedLibrary();
      items = ensured.items;
    }
    return items;
  } catch (error) {
    idbLoadFailed = true;
    // A read that failed is not an empty library. Falling back silently put
    // "Library is empty" on screen over games that were still in the database
    // -- alarming on its own, and an invitation to save something over them,
    // which is the write the outage reconciliation then has to rescue.
    //
    // A fallback with something in it is a real, if older, copy and worth
    // showing. An empty one says nothing, so say that instead of inventing an
    // answer: every caller already handles this rejection, and the panel has a
    // storage-error state waiting for it.
    const fallback = loadFallbackLibrary();
    if (fallback.length > 0) return fallback;
    const reason = error instanceof Error && error.message ? ` (${error.message})` : '';
    throw new Error(`${LIBRARY_READ_FAILED_MESSAGE}${reason}`);
  }
};

/**
 * Thrown when neither IndexedDB nor localStorage would take the library.
 *
 * Every caller already handles a rejection, and each does the right thing with
 * it: the panel shows its inline error status instead of "ready", saving to the
 * Library reports the failure rather than a green "Saved", and updating a
 * loaded file falls back to downloading the SGF. What none of them could do was
 * notice a save that quietly persisted nothing.
 */
export const LIBRARY_SAVE_FAILED_MESSAGE =
  'Could not save the library: browser storage is full or unavailable.';

export const LIBRARY_READ_FAILED_MESSAGE =
  'Could not read the library from browser storage. Your games are still there; reload to try again.';

/**
 * Persist the library, preferring IndexedDB and falling back to localStorage.
 *
 * Rejects if neither accepted the write. It used to resolve regardless, so a
 * device out of storage got "Saved to Library." and, on that same path, had its
 * autosave cleared straight afterwards -- the games were only in `memoryItems`
 * and went with the tab. Throwing runs the callers' existing catch blocks
 * *before* that cleanup, which is what keeps the fallback copy alive.
 *
 * That first fix only covered `'rejected'`. A browser with site data switched
 * off has *no* localStorage at all, which is `'no-storage'`, and took the
 * resolving path -- the same false "Saved to Library." and the same cleared
 * recovery, on the one configuration least able to survive it. Outside a
 * browser there is nobody to tell and memory-only is the intended mode, so the
 * distinction is `window`, not the store.
 */
const persistFallback = (items: LibraryItem[]): void => {
  const outcome = saveFallbackLibrary(items);
  const inBrowser = typeof window !== 'undefined';
  if (outcome === 'rejected' || (outcome === 'no-storage' && inBrowser)) {
    throw new Error(LIBRARY_SAVE_FAILED_MESSAGE);
  }
};

/**
 * @see the note above `persistFallback` for why a fallback can reject.
 *
 * `base` is the library this task read before changing it; only the
 * difference is written. Without one the stored library is replaced.
 */
const saveLibrarySnapshot = async (items: LibraryItem[], base?: readonly LibraryItem[]): Promise<void> => {
  const normalized = normalizeLibraryItems(items);
  const hasIndexedDb = !!getIndexedDB();
  if (!hasIndexedDb || idbLoadFailed) {
    persistFallback(normalized);
    // Only a database that exists can come back and read over this. Where
    // there is none, the fallback is simply the store.
    if (hasIndexedDb) setFallbackUnflushed(true);
    announceSavedLibrary();
    return;
  }
  try {
    // Normalised just above; a second pass re-read every game's metadata.
    const wrote = await saveToIndexedDb(normalized, true, base);
    if (hasUnflushedFallback()) setFallbackUnflushed(false);
    markMigrated();
    rememberLibrary(normalized);
    if (wrote) announceSavedLibrary();
  } catch {
    persistFallback(normalized);
    setFallbackUnflushed(true);
    announceSavedLibrary();
  }
};

const localLibraryListeners = new Set<() => void>();

/** Tell the other tabs; this tab's own views already hold what they saved. */
function announceSavedLibrary(): void {
  broadcastCrossTab(LIBRARY_CHANNEL_NAME, { type: 'library-changed' });
}

/**
 * Calls `listener` when the library changes underneath this view: saved by
 * another tab, or announced in this one with `announceLibraryChange`.
 */
export const subscribeToLibraryChanges = (listener: () => void): (() => void) => {
  localLibraryListeners.add(listener);
  const stopCrossTab = subscribeCrossTab(LIBRARY_CHANNEL_NAME, () => listener());
  return () => {
    localLibraryListeners.delete(listener);
    stopCrossTab();
  };
};

/** For a write made outside the Library panel that the panel should show. */
export const announceLibraryChange = (): void => {
  for (const listener of [...localLibraryListeners]) listener();
};

const runQueuedLibraryTask = createSerialTaskQueue();

/**
 * Each tab orders its own library tasks with a queue, and a lock orders them
 * across tabs. Without the lock two tabs could each read the library, change
 * it and write it back, the second write undoing the first.
 */
const runLibraryTask = <T>(task: () => Promise<T>): Promise<T> =>
  runQueuedLibraryTask(() => withCrossTabLock(LIBRARY_LOCK_NAME, task));

let gameSaveRequestId = 0;
/** Order game-save UI notifications by request, independent of storage latency. */
export const nextLibraryGameSaveRequestId = (): number => ++gameSaveRequestId;

export const loadLibrary = (): Promise<LibraryItem[]> => runLibraryTask(loadLibrarySnapshot);

export const saveLibrary = (items: LibraryItem[]): Promise<void> =>
  runLibraryTask(() => saveLibrarySnapshot(items));

/** Keep a read/modify/write operation together, in the order it was requested. */
export const updateStoredLibrary = <T>(
  update: (items: LibraryItem[]) => { items: LibraryItem[]; result: T }
): Promise<T> => runLibraryTask(async () => {
  const loaded = await loadLibrarySnapshot();
  const mutation = update(loaded);
  // An update that changed nothing need not rewrite every record. Opening the
  // Library is one: it cleared and re-put the whole store each time -- 2.6s
  // to rows at 3,000 games. A fallback-only library still writes, since that
  // write is what keeps the fallback current.
  const unchanged = mutation.items === loaded && !!getIndexedDB() && !idbLoadFailed;
  if (!unchanged) await saveLibrarySnapshot(mutation.items, loaded);
  return mutation.result;
});

/** One panel's pending edits, acknowledged only after their write succeeds. */
export const createLibraryEditSaver = () => {
  let savedRevision = 0;
  return (batches: LibraryEditBatch[]): Promise<{ items: LibraryItem[]; revision: number }> => runLibraryTask(async () => {
    const loaded = await loadLibrarySnapshot();
    let items = loaded;
    const pending = batches.filter(batch => batch.revision > savedRevision);
    for (const batch of pending) items = applyLibraryChanges(items, batch.changes);
    if (pending.length) {
      await saveLibrarySnapshot(items, loaded);
      // A later batch can contain earlier in-flight edits. Do not replay those
      // over another caller's intervening save once they have succeeded.
      savedRevision = pending[pending.length - 1].revision;
    }
    return { items, revision: savedRevision };
  });
};

/**
 * "Game N" for a game with no name of its own, numbered after the player's
 * earlier ones. Counting every item made a first save "Game 9", since the
 * bundled famous games and their folder were counted too.
 */
export const nextUntitledGameName = (items: LibraryItem[]): string => {
  let highest = 0;
  for (const item of items) {
    const match = item.type === 'file' ? /^Game (\d+)$/.exec(item.name) : null;
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `Game ${highest + 1}`;
};

export const createLibraryItem = (
  name: string,
  sgf: string,
  parentId: string | null = null,
  timestamp = Date.now()
): LibraryFile => {
  return {
    id: createId(),
    name: name.trim() || 'Untitled',
    sgf,
    createdAt: timestamp,
    updatedAt: timestamp,
    moveCount: countMoves(sgf),
    size: sgf.length,
    metadata: extractLibraryMetadata(sgf),
    parentId,
    type: 'file',
  };
};

/**
 * Writes an edited game back over the record it came from.
 *
 * A record may hold a collection: several complete games in one file, of which
 * the app opens the first. The editor therefore hands back one game, and
 * writing it straight over the record deleted the rest. Measured by dropping a
 * three-game file on the panel, opening it and pressing Update: 187 bytes of
 * Alice, Carol and Eve became 165 bytes of Alice alone, with no prompt and no
 * way back -- two complete games gone because the save could only see the one
 * that was open.
 *
 * The games after the first are carried across as the text they already were.
 * Re-serializing them is not an option: nothing parsed them.
 */
export const updateLibraryFileSgf = (
  items: LibraryItem[],
  id: string,
  sgf: string,
  timestamp = Date.now()
): LibraryItem[] => {
  let changed = false;
  const nextItems = items.map((item) => {
    if (item.id !== id || item.type !== 'file') return item;
    changed = true;
    // Only when the edit is the single game this record opens; an incoming
    // collection is already whole and must not have the old tail appended.
    const trailing = countSgfGames(sgf) === 1 ? sgfTrailingGames(item.sgf) : '';
    const nextSgf = trailing ? `${sgf}\n${trailing}` : sgf;
    return {
      ...item,
      sgf: nextSgf,
      updatedAt: timestamp,
      moveCount: countMoves(nextSgf),
      size: nextSgf.length,
      metadata: extractLibraryMetadata(nextSgf),
    };
  });
  return changed ? nextItems : items;
};

export const createLibraryFolder = (name: string, parentId: string | null = null): LibraryFolder => {
  const now = Date.now();
  return {
    id: createId(),
    name: name.trim() || 'New Folder',
    createdAt: now,
    updatedAt: now,
    parentId,
    type: 'folder',
  };
};

const createCopyName = (name: string): string => {
  if (name.toLowerCase().endsWith('.sgf')) return `${name.slice(0, -4)} (copy).sgf`;
  return `${name} (copy)`;
};

type LibraryNamePool = { names: Set<string>; nextSuffix: Map<string, number> };

const reserveLibraryName = (preferred: string, pool: LibraryNamePool): string => {
  const key = preferred.toLowerCase();
  if (!pool.names.has(key)) {
    pool.names.add(key);
    return preferred;
  }

  const dotSgf = key.endsWith('.sgf');
  const base = dotSgf ? preferred.slice(0, -4) : preferred;
  const suffix = dotSgf ? '.sgf' : '';
  for (let i = pool.nextSuffix.get(key) ?? 2; ; i++) {
    const candidate = `${base} ${i}${suffix}`;
    const candidateKey = candidate.toLowerCase();
    if (!pool.names.has(candidateKey)) {
      pool.names.add(candidateKey);
      pool.nextSuffix.set(key, i + 1);
      return candidate;
    }
  }
};

const uniqueLibraryName = (preferred: string, siblings: LibraryItem[]): string =>
  reserveLibraryName(preferred, {
    names: new Set(siblings.map((item) => item.name.toLowerCase())),
    nextSuffix: new Map(),
  });

export const getUniqueLibraryItemName = (
  preferred: string,
  items: LibraryItem[],
  parentId: string | null,
  excludeId?: string
): string => {
  const normalizedParentId = parentId ?? null;
  const siblings = items.filter(
    (item) => item.id !== excludeId && (item.parentId ?? null) === normalizedParentId
  );
  return uniqueLibraryName(preferred.trim() || 'Untitled', siblings);
};

/** Name a completed import against the latest state, once per batch. */
export const prependLibraryImports = (
  items: readonly LibraryItem[],
  imported: readonly LibraryItem[]
): LibraryItem[] => {
  const pools = new Map<string | null, LibraryNamePool>();
  const poolFor = (parentId: string | null): LibraryNamePool => {
    let pool = pools.get(parentId);
    if (!pool) {
      pool = { names: new Set(), nextSuffix: new Map() };
      pools.set(parentId, pool);
    }
    return pool;
  };
  for (const item of items) poolFor(item.parentId ?? null).names.add(item.name.toLowerCase());
  const named = imported.map((item) => {
    const name = reserveLibraryName(item.name.trim() || 'Untitled', poolFor(item.parentId ?? null));
    return name === item.name ? item : { ...item, name };
  });
  return [...named, ...items];
};

/**
 * A file holding several games, as a folder named after it with one Library
 * game per game inside, in the file's order. Stored whole, a collection opened
 * at its first game and nothing on screen reached the others. Any other item
 * comes back as it was.
 */
export const splitLibraryCollection = (item: LibraryItem): LibraryItem[] => {
  if (item.type !== 'file') return [item];
  const games = splitSgfGames(item.sgf);
  if (games.length < 2) return [item];
  const folder: LibraryFolder = {
    ...createLibraryFolder(item.name, item.parentId ?? null),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
  const numbered = (index: number, sgf: string): string => {
    const named = suggestLibraryItemNameFromSgf(sgf, '');
    return named && named !== 'Untitled' ? `${index + 1}. ${named}` : `Game ${index + 1}`;
  };
  return [
    folder,
    // A millisecond apart, newest first, so the Library's default "recent"
    // order is the file's order too.
    ...games.map((sgf, index) => createLibraryItem(numbered(index, sgf), sgf, folder.id, item.updatedAt - index)),
  ];
};

/**
 * Puts every game of a collection opened from a file into the Library, in a
 * folder named after the file, and says where. Opening the same file again
 * finds that folder rather than making another.
 */
export const importSgfCollectionToLibrary = async (
  sgf: string,
  name: string
): Promise<{ folderName: string; games: number } | null> => {
  const games = splitSgfGames(sgf);
  if (games.length < 2) return null;
  const result = await updateStoredLibrary((items) => {
    const wanted = [...games].sort();
    const existing = items.find((folder) => {
      if (folder.type !== 'folder' || folder.parentId) return false;
      const held = items
        .filter((item): item is LibraryFile => item.type === 'file' && item.parentId === folder.id)
        .map((item) => item.sgf)
        .sort();
      return held.length === wanted.length && held.every((text, index) => text === wanted[index]);
    });
    if (existing) return { items, result: { folderName: existing.name, games: games.length } };
    const split = splitLibraryCollection(createLibraryItem(name, sgf, null));
    const next = prependLibraryImports(items, split);
    return { items: next, result: { folderName: next[0]!.name, games: games.length } };
  });
  announceLibraryChange();
  return result;
};

const libraryChildrenByParent = (items: readonly LibraryItem[]): Map<string, LibraryItem[]> => {
  const children = new Map<string, LibraryItem[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    const siblings = children.get(item.parentId);
    if (siblings) siblings.push(item);
    else children.set(item.parentId, [item]);
  }
  return children;
};

export const duplicateLibraryItem = (
  items: LibraryItem[],
  id: string,
  timestamp = Date.now()
): DuplicateLibraryItemResult => {
  const source = items.find((item) => item.id === id);
  if (!source) return { items, duplicated: null, duplicatedIds: [] };

  const copies: LibraryItem[] = [];
  const duplicatedIds: string[] = [];
  const idMap = new Map<string, string>();
  const siblings = items.filter((item) => (item.parentId ?? null) === (source.parentId ?? null) && item.id !== source.id);
  const rootCopyName = uniqueLibraryName(createCopyName(source.name), siblings);

  const copyOne = (item: LibraryItem, parentId: string | null, name: string): LibraryItem => {
    const newId = createId();
    idMap.set(item.id, newId);
    duplicatedIds.push(newId);
    if (isLibraryFile(item)) {
      // A saved record also contains tags, favorites, and metadata that may
      // not be present in its SGF. Preserve it without reparsing unchanged SGF.
      return {
        ...item,
        id: newId,
        name,
        parentId,
        createdAt: timestamp,
        updatedAt: timestamp,
        metadata: { ...item.metadata },
        ...(item.tags ? { tags: [...item.tags] } : {}),
      };
    }
    return {
      id: newId,
      name,
      createdAt: timestamp,
      updatedAt: timestamp,
      parentId,
      type: 'folder',
    };
  };

  const rootCopy = copyOne(source, source.parentId ?? null, rootCopyName);
  copies.push(rootCopy);

  if (source.type === 'folder') {
    const children = libraryChildrenByParent(items);
    const pending = [...(children.get(source.id) ?? [])].reverse();
    while (pending.length > 0) {
      const item = pending.pop()!;
      if (idMap.has(item.id)) continue;
      const copiedParentId = item.parentId ? idMap.get(item.parentId) : undefined;
      if (!copiedParentId) continue;
      copies.push(copyOne(item, copiedParentId, item.name));
      const descendants = children.get(item.id) ?? [];
      for (let i = descendants.length - 1; i >= 0; i--) {
        pending.push(descendants[i]!);
      }
    }
  }

  return {
    items: [...copies, ...items],
    duplicated: rootCopy,
    duplicatedIds,
  };
};

export const duplicateLibraryItems = (
  items: LibraryItem[],
  ids: Iterable<string>,
  timestamp = Date.now()
): DuplicateLibraryItemResult => {
  const selectedIds = Array.from(ids);
  const selectedIdSet = new Set(selectedIds);
  const parentById = new Map(items.map((item) => [item.id, item.parentId ?? null]));
  const rootSelectedIds = selectedIds.filter((id) => {
    let parentId = parentById.get(id) ?? null;
    while (parentId) {
      if (selectedIdSet.has(parentId)) return false;
      parentId = parentById.get(parentId) ?? null;
    }
    return true;
  });

  let nextItems = items;
  const duplicatedIds: string[] = [];
  let firstDuplicated: LibraryItem | null = null;
  for (const id of rootSelectedIds) {
    const result = duplicateLibraryItem(nextItems, id, timestamp);
    nextItems = result.items;
    if (!firstDuplicated) firstDuplicated = result.duplicated;
    duplicatedIds.push(...result.duplicatedIds);
  }
  return { items: nextItems, duplicated: firstDuplicated, duplicatedIds };
};

const isLibraryFile = (item: LibraryItem): item is LibraryFile => item.type === 'file';

type LibraryItemUpdates = Partial<Pick<LibraryItem, 'name' | 'parentId'>>;

export const updateLibraryItem = (
  items: LibraryItem[],
  id: string,
  updates: LibraryItemUpdates,
  timestamp = Date.now()
): LibraryItem[] => {
  return items.map((item) => (item.id === id ? { ...item, ...updates, updatedAt: timestamp } : item));
};

const normalizeTagList = (tags: Iterable<string>): string[] =>
  Array.from(
    new Set(
      Array.from(tags)
        .map((tag) => tag.trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

export const toggleLibraryFileFavorite = (
  items: LibraryItem[],
  id: string,
  timestamp = Date.now()
): LibraryItem[] =>
  items.map((item) =>
    item.id === id && isLibraryFile(item)
      ? { ...item, favorite: !item.favorite, updatedAt: timestamp }
      : item
  );

export const setLibraryFileTags = (
  items: LibraryItem[],
  id: string,
  tags: Iterable<string>,
  timestamp = Date.now()
): LibraryItem[] => {
  const normalized = normalizeTagList(tags);
  return items.map((item) =>
    item.id === id && isLibraryFile(item)
      ? { ...item, tags: normalized, updatedAt: timestamp }
      : item
  );
};

export const getAllLibraryTags = (items: LibraryItem[]): string[] =>
  normalizeTagList(items.flatMap((item) => (isLibraryFile(item) ? item.tags ?? [] : [])));

const libraryParentById = (items: LibraryItem[]): Map<string, string | null> =>
  new Map(items.map((item) => [item.id, item.parentId ?? null]));

const libraryItemIsDescendantOf = (
  parentById: Map<string, string | null>,
  candidateId: string | null,
  ancestorId: string
): boolean => {
  if (!candidateId) return false;
  let current = parentById.get(candidateId) ?? null;
  while (current) {
    if (current === ancestorId) return true;
    current = parentById.get(current) ?? null;
  }
  return false;
};

export const moveLibraryItems = (
  items: LibraryItem[],
  ids: Iterable<string>,
  targetParentId: string | null,
  timestamp = Date.now()
): MoveLibraryItemsResult => {
  const selectedIds = new Set(ids);
  if (selectedIds.size === 0) return { items, movedIds: [], skippedIds: [] };

  const targetId = targetParentId ?? null;
  const targetIsValid = targetId === null || items.some((item) => item.type === 'folder' && item.id === targetId);
  const existingSelectedIds = items.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
  if (!targetIsValid) return { items, movedIds: [], skippedIds: existingSelectedIds };

  const parentById = libraryParentById(items);
  // An item inside a selected folder travels with that folder, as it does
  // for delete, duplicate and export. Moved on its own it was pulled out:
  // Select all, then Move, emptied every folder into the target.
  const hasSelectedAncestor = (id: string): boolean => {
    let parentId = parentById.get(id) ?? null;
    // Bounded, so a corrupt parent cycle cannot hang the move.
    for (let steps = 0; parentId && steps < items.length; steps++) {
      if (selectedIds.has(parentId)) return true;
      parentId = parentById.get(parentId) ?? null;
    }
    return false;
  };
  // Names stay unique within a folder, as creating, renaming, importing and
  // duplicating keep them; a move was the one way to end up with two "Game"s.
  const targetNames: LibraryNamePool = {
    names: new Set(items.filter((item) => (item.parentId ?? null) === targetId).map((item) => item.name.toLowerCase())),
    nextSuffix: new Map(),
  };
  const movedIds: string[] = [];
  const skippedIds: string[] = [];
  const nextItems = items.map((item) => {
    if (!selectedIds.has(item.id)) return item;
    if (hasSelectedAncestor(item.id)) return item;
    if ((item.parentId ?? null) === targetId) {
      skippedIds.push(item.id);
      return item;
    }
    if (targetId && (item.id === targetId || libraryItemIsDescendantOf(parentById, targetId, item.id))) {
      skippedIds.push(item.id);
      return item;
    }
    movedIds.push(item.id);
    const name = reserveLibraryName(item.name, targetNames);
    return { ...item, name, parentId: targetId, updatedAt: timestamp };
  });

  return {
    items: movedIds.length > 0 ? nextItems : items,
    movedIds,
    skippedIds,
  };
};

/** Existing selected items and all descendants, each included once. */
export const getLibrarySelectionIds = (items: readonly LibraryItem[], ids: Iterable<string>): Set<string> => {
  const selected = new Set(ids);
  const included = new Set<string>();
  if (selected.size === 0) return included;
  const pending = items.filter(item => selected.has(item.id)).map(item => item.id);
  if (pending.length === 0) return included;
  const children = libraryChildrenByParent(items);
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (included.has(id)) continue;
    included.add(id);
    for (const child of children.get(id) ?? []) {
      if (!included.has(child.id)) pending.push(child.id);
    }
  }
  return included;
};

export const deleteLibraryItems = (items: LibraryItem[], ids: Iterable<string>): LibraryItem[] => {
  const removed = getLibrarySelectionIds(items, ids);
  return removed.size > 0 ? items.filter(item => !removed.has(item.id)) : items;
};

export const deleteLibraryItem = (items: LibraryItem[], id: string): LibraryItem[] =>
  deleteLibraryItems(items, [id]);

export const createLibraryBackup = (items: LibraryItem[]): string => {
  const backup: LibraryBackup = {
    version: 2,
    exportedAt: new Date().toISOString(),
    app: 'web-katrain',
    items: normalizeLibraryItems(items),
  };
  return JSON.stringify(backup, null, 2);
};

/**
 * Reads a backup for restoring, and refuses one that cannot be what it says.
 *
 * Normalising repairs old names, ids and folder links, but it also drops
 * primitives and turns any object into a folder: an unrelated JSON file became
 * a library of empty folders, damaged entries vanished without a word, and a
 * foreign or newer-version backup could replace every game. A backup with no
 * items is still a backup, and restores as an empty library.
 */
export const parseLibraryBackup = (raw: string): LibraryItem[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new Error('Invalid library backup. Choose a Web KaTrain JSON backup.');
  }
  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)) {
    const backup = parsed as { app?: unknown; version?: unknown; items: unknown[] };
    if (backup.app !== undefined && backup.app !== 'web-katrain') {
      throw new Error('This file is not a Web KaTrain library backup.');
    }
    if (backup.version !== undefined && backup.version !== 1 && backup.version !== 2) {
      throw new Error('This library backup version is not supported.');
    }
    items = backup.items;
  } else {
    throw new Error('Invalid library backup. Choose a Web KaTrain JSON backup.');
  }
  for (const [index, item] of items.entries()) {
    const record = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : null;
    const isFolderRecord = record?.type === 'folder';
    const isFileRecord = !!record && (record.type === undefined || record.type === 'file')
      && typeof record.sgf === 'string' && record.sgf.trim().length > 0;
    if (!isFolderRecord && !isFileRecord) {
      throw new Error(`Invalid library backup item ${index + 1}. No games were replaced.`);
    }
  }
  return normalizeLibraryItems(items);
};


/** The file row already shows the date in its metadata. Keep the complete
 * name in the tooltip, screen-reader label, searches, and exports. */
export function libraryDisplayName(name: string, date?: string | null): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return name;
  const suffix = ` (${date})`;
  return name.length > suffix.length && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}
