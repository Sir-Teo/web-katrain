import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MOBILE_TAB_PANEL_IDS, mobileTabId } from './layout/mobileTabs';
import { commitPendingGameDrafts } from '../utils/gameDrafts';
import {
  FaTimes,
  FaFolderOpen,
  FaSave,
  FaTrash,
  FaPen,
  FaSearch,
  FaChevronLeft,
  FaChevronRight,
  FaDownload,
  FaUpload,
  FaCheckSquare,
  FaRegSquare,
  FaPlus,
  FaArrowUp,
  FaFileAlt,
  FaFileArchive,
  FaCopy,
  FaPlay,
  FaCloudDownloadAlt,
  FaStar,
  FaRegStar,
  FaTag,
  FaEllipsisH,
  FaTasks,
} from 'react-icons/fa';
import {
  LIBRARY_CURRENT_FOLDER_STORAGE_KEY,
  createLibraryBackup,
  createLibraryEditSaver,
  createLibraryFolder,
  createLibraryItem,
  deleteLibraryItem,
  deleteLibraryItems,
  duplicateLibraryItem,
  duplicateLibraryItems,
  formatLibrarySize,
  formatLibraryFolderOptionLabel,
  libraryNameRepeatsPlayers,
  libraryDisplayName,
  getLibraryFileMoveSortCount,
  getLibraryFileMoveSummary,
  getLibraryFolderOptions,
  getLibraryStats,
  getLibrarySelectionIds,
  getUniqueLibraryItemName,
  libraryItemMatchesQuery,
  librarySgfDownloadFilename,
  updateStoredLibrary,
  nextLibraryGameSaveRequestId,
  moveLibraryItems,
  prependLibraryImports,
  splitLibraryCollection,
  parseLibraryBackup,
  saveLibrary,
  loadLibrary,
  subscribeToLibraryChanges,
  suggestLibraryItemNameFromSgf,
  updateLibraryFileSgf,
  updateLibraryItem,
  toggleLibraryFileFavorite,
  setLibraryFileTags,
  getAllLibraryTags,
  type LibraryItem,
  type LibraryFile,
  type LibraryFolder,
  nextUntitledGameName,
  compareLibraryNames,
} from '../utils/library';
import { applyLibraryChanges, getLibraryChanges, type LibraryEditBatch } from '../utils/libraryEdits';
import { OPEN_GAME_NOTIFICATION } from '../utils/notificationQueue';
import { withFailureReason } from '../utils/importSummary';
import { tagsFromResult } from '../utils/narrativeTags';

/**
 * Narrative tags that say nothing the result string has not already said:
 * `W+R` is a resignation, `W+T` a timeout, and a draw prints as such.
 */
const RESULT_RESTATING_TAGS = new Set(['resign', 'time', 'draw']);
import { createLibraryZipBlob, importLibraryItemsFromZip } from '../utils/libraryZip';
import { assertValidLibrarySgfImport } from '../utils/libraryImportValidation';
import { describeLibraryImport, describeLibraryImportFailure } from '../utils/libraryImportSummary';
import { describeLibraryClear, describeLibraryReplacement } from '../utils/libraryPrompts';
import { stripUnsafeFilenameControls } from '../utils/filename';
import {
  PHOTO_BOARD_IMAGE_ACCEPT,
  isPhotoBoardImageFile,
  isUnsupportedPhotoBoardImageFile,
} from '../utils/photoBoard';
import { SectionHeader } from './layout/ui';
import { panelCardBase, panelCardClosed, panelCardOpen } from './layout/ui-utils';
import { getIndexedDB, readLocalStorage, writeLocalStorage } from '../utils/storage';
import { isMobileLayoutViewport } from '../utils/responsiveLayout';
import { downloadBlob as downloadBlobFile } from '../utils/objectUrl';
import { getDroppedSgfOrOgsText, hasPotentialGameImportDrag } from '../utils/dragImport';
import { createLibraryItemFromSgfOrOgsText } from '../utils/libraryTextImport';
import { ogsSyncFileName, ogsSyncFolderName, type OgsSyncedGame } from '../utils/ogsSync';
import { mergeOgsLibraryImports } from '../utils/libraryOgsImport';
import { OgsSyncModal } from './OgsSyncModal';
import {
  getLibraryMenuNavigationIndex,
  getLibraryRowKeyAction,
  isLibraryMenuCloseKey,
} from '../utils/libraryKeyboard';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { MAX_SEARCH_QUERY_LENGTH } from '../utils/searchTerms';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { getLibraryFolderPath } from '../utils/libraryNavigation';
import { MobilePanelRegion } from './layout/MobilePanelRegion';
import { RecentGamesSection } from './RecentGamesSection';
import type { RecentGame } from '../utils/recentGames';
import { getSgfImportSizeError } from '../utils/sgfImportLimits';
import { normalizeSgfUtf8 } from '../utils/sgfEncoding';
import { splitSgfGames } from '../utils/sgfScan';
import { GAME_RECORD_ACCEPT, GAME_RECORD_EXTENSION, isGameRecordFile, readGameRecordFile, type LegacyGameEncoding } from '../utils/gameRecordImport';
import { usePracticeStore } from '../store/practiceStore';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { describeBatchQueued } from '../utils/batchReviewQueue';
import type { ZipPracticeCardsResult } from '../utils/libraryZip';
import type { PracticeCard } from '../utils/practiceCards';
import { useT } from '../i18n/useT';

/** Library rows mounted before "Show more". Matches web-chess and web-xiangqi. */
const LIBRARY_PAGE_SIZE = 100;

type LibraryItemsState = { items: LibraryItem[]; revision: number; edits: LibraryEditBatch[] };
type LibraryItemsAction =
  | { type: 'edit' | 'sync'; update: React.SetStateAction<LibraryItem[]> }
  | { type: 'saved'; items: LibraryItem[]; revision: number }
  | { type: 'external'; items: LibraryItem[] };
const reduceLibraryItems = (state: LibraryItemsState, action: LibraryItemsAction): LibraryItemsState => {
  // Another tab's save: show it, with this panel's unsaved edits still on top.
  if (action.type === 'external') {
    return { ...state, items: state.edits.reduce((current, batch) => applyLibraryChanges(current, batch.changes), action.items) };
  }
  if (action.type === 'saved') {
    const edits = state.edits.filter(batch => batch.revision > action.revision);
    const items = edits.reduce((current, batch) => applyLibraryChanges(current, batch.changes), action.items);
    return { ...state, items, edits };
  }
  const items = typeof action.update === 'function' ? action.update(state.items) : action.update;
  if (items === state.items) return state;
  if (action.type === 'sync') return { ...state, items };
  const revision = state.revision + 1;
  return { items, revision, edits: [...state.edits, { revision, changes: getLibraryChanges(state.items, items) }] };
};

const isFolder = (item: LibraryItem): item is LibraryFolder => item.type === 'folder';

const LIBRARY_FOLDERS_EXPANDED_STORAGE_KEY = 'web-katrain:library_folders_expanded:v1';
// Preserve the true depth in ARIA while keeping names and controls inside a
// narrow panel. Unlimited indentation pushed deeply nested rows off-screen.
const libraryTreeIndent = (depth: number): string => `min(${12 + depth * 16}px, 12%)`;
const isFile = (item: LibraryItem): item is LibraryFile => item.type === 'file';
const safeDownloadName = (name: string, fallback: string): string =>
  stripUnsafeFilenameControls(name)
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+$/, '') || fallback;
const libraryImportAccept = [
  GAME_RECORD_ACCEPT,
  '.zip',
  'application/zip',
  'application/x-zip-compressed',
  PHOTO_BOARD_IMAGE_ACCEPT,
].join(',');

type LibraryTextDialogState = {
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel: string;
  allowEmpty?: boolean;
  folderSelect?: {
    label: string;
    rootLabel: string;
    initialFolderId: string | null;
    options: Array<{ id: string; name: string; depth: number }>;
  };
  onSubmit: (value: string, folderId?: string | null) => void;
};

type LibraryConfirmDialogState = {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
};

type LibraryContextMenuState = {
  x: number;
  y: number;
  itemId: string | null;
};

const LibraryTextDialog: React.FC<{
  dialog: LibraryTextDialogState;
  onClose: () => void;
}> = ({ dialog, onClose }) => {
  const t = useT();
  const [value, setValue] = useState(dialog.initialValue);
  const [folderId, setFolderId] = useState<string | null>(dialog.folderSelect?.initialFolderId ?? null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const canSubmit = dialog.allowEmpty === true || trimmed.length > 0;
  useEscapeToClose(onClose);
  // Declared before the effect below: the hook reads document.activeElement when
  // it runs, so anything that moves focus first would be recorded as the element
  // to restore to, and the trigger behind the dialog would be lost.
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { focusContainer: false });

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = () => {
    if (!canSubmit) return;
    dialog.onSubmit(trimmed, dialog.folderSelect ? folderId : undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-text-dialog-title"
        className="ui-panel border rounded-lg shadow-xl w-full max-w-sm overflow-hidden"
      >
        <div className="ui-bar border-b border-[var(--ui-border)] px-4 py-3 flex items-center justify-between">
          <h2 id="library-text-dialog-title" className="text-base font-semibold text-[var(--ui-text)]">
            {dialog.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('common.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-[var(--ui-text-muted)]">{dialog.label}</span>
            <input
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (isComposingKeyEvent(e.nativeEvent)) return;
                if (e.key === 'Enter') {
                  // Unhandled, the same Enter went on to the button focus
                  // returns to and opened the dialog again: a second Enter
                  // saved a duplicate game.
                  e.preventDefault();
                  submit();
                }
                if (e.key === 'Escape') onClose();
              }}
              placeholder={dialog.placeholder}
              className="min-h-11 w-full ui-input border rounded px-3 py-2 text-sm text-[var(--ui-text)] focus:border-[var(--ui-accent)] outline-none desktop-shell:min-h-0"
            />
          </label>
          {dialog.folderSelect && (
            <label className="block space-y-1">
              <span className="text-sm font-medium text-[var(--ui-text-muted)]">{dialog.folderSelect.label}</span>
              <select
                value={folderId ?? ''}
                onChange={(e) => setFolderId(e.target.value || null)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') onClose();
                }}
                className="min-h-11 w-full ui-input border rounded px-3 py-2 text-sm text-[var(--ui-text)] focus:border-[var(--ui-accent)] outline-none desktop-shell:min-h-0"
              >
                <option value="">{dialog.folderSelect.rootLabel}</option>
                {dialog.folderSelect.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {formatLibraryFolderOptionLabel(option, t.locale)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="panel-action-button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="panel-action-button active"
              onClick={submit}
              disabled={!canSubmit}
            >
              {dialog.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const LibraryConfirmDialog: React.FC<{
  dialog: LibraryConfirmDialogState;
  onClose: () => void;
}> = ({ dialog, onClose }) => {
  const t = useT();
  useEscapeToClose(onClose);
  // `autoFocus` is applied during commit, before any effect, so the hook would
  // record Cancel as the element to restore to and the restore would quietly do
  // nothing. Placing the focus through the hook keeps both halves working.
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { initialFocusRef: cancelRef });

  const confirm = () => {
    dialog.onConfirm();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-confirm-dialog-title"
        className="ui-panel border rounded-lg shadow-xl w-full max-w-sm overflow-hidden"
      >
        <div className="ui-bar border-b border-[var(--ui-border)] px-4 py-3 flex items-center justify-between">
          <h2 id="library-confirm-dialog-title" className="text-base font-semibold text-[var(--ui-text)]">
            {dialog.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('common.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <p className="text-sm text-[var(--ui-text-muted)]">{dialog.message}</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="panel-action-button" onClick={onClose} ref={cancelRef}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={['panel-action-button', dialog.danger ? 'danger' : 'active'].join(' ')}
              onClick={confirm}
            >
              {dialog.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface LibraryPanelProps {
  legacyGameEncoding?: LegacyGameEncoding;
  open: boolean;
  docked?: boolean;
  width?: number;
  onClose: () => void;
  showCloseButtonOnDesktop?: boolean;
  isMobile?: boolean;
  getCurrentSgf: () => string;
  /** `itemId` names the Library game, so the host can reopen it where it was left. */
  onLoadSgf: (sgf: string, itemId?: string) => boolean | Promise<boolean>;
  onToast: (msg: string, type: 'info' | 'error' | 'success', copyText?: string, operationId?: string) => void;
  onOpenPhotoBoard?: (file: File) => void;
  onLibraryUpdated?: () => void;
  onCurrentSaved?: (sgf: string) => void;
  loadedFileId?: string | null;
  loadedFileDirty?: boolean;
  onLoadedFileChange?: (id: string | null, name?: string | null) => void;
  externalFileUpdate?: { id: string; sgf: string; updatedAt: number; requestId: number } | null;
  externalItemCreate?: { item: LibraryItem; updatedAt: number } | null;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  open,
  legacyGameEncoding = 'auto',
  docked = false,
  width,
  onClose,
  showCloseButtonOnDesktop = false,
  isMobile = false,
  getCurrentSgf,
  onLoadSgf,
  onToast,
  onOpenPhotoBoard,
  onLibraryUpdated,
  onCurrentSaved,
  loadedFileId = null,
  loadedFileDirty = false,
  onLoadedFileChange,
  externalFileUpdate = null,
  externalItemCreate = null,
}) => {
  const t = useT();
  const [{ items, revision: itemsRevision, edits }, dispatchItems] = useReducer(reduceLibraryItems, { items: [], revision: 0, edits: [] });
  const setItems = useCallback((update: React.SetStateAction<LibraryItem[]>) => dispatchItems({ type: 'edit', update }), []);
  const syncItems = useCallback((update: React.SetStateAction<LibraryItem[]>) => dispatchItems({ type: 'sync', update }), []);
  const saveStateRef = useRef({ items, edits, revision: itemsRevision });
  useLayoutEffect(() => { saveStateRef.current = { items, edits, revision: itemsRevision }; }, [items, edits, itemsRevision]);
  const saveEdits = useMemo(createLibraryEditSaver, []);
  const saveCallbacksRef = useRef({ getCurrentSgf, onCurrentSaved, onLoadedFileChange, onLibraryUpdated, onToast, t });
  useLayoutEffect(() => {
    saveCallbacksRef.current = { getCurrentSgf, onCurrentSaved, onLoadedFileChange, onLibraryUpdated, onToast, t };
  }, [getCurrentSgf, onCurrentSaved, onLoadedFileChange, onLibraryUpdated, onToast, t]);
  const [libraryStatus, setLibraryStatus] = useState<'loading' | 'ready' | 'saving' | 'readError' | 'error'>('loading');
  // A write failure leaves a real snapshot available for rescue exports.
  // Before the first read succeeds the empty list is only a placeholder.
  const hasLibrarySnapshot = libraryStatus !== 'loading' && libraryStatus !== 'readError';
  const libraryFailed = libraryStatus === 'readError' || libraryStatus === 'error';
  const [loadRetry, setLoadRetry] = useState(0);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [saveRetry, setSaveRetry] = useState(0);
  const localGameSaveRequestsRef = useRef(new Map<string, number>());
  const pendingGameSaveRef = useRef<{
    id: string;
    sgf: string;
    isNew: boolean;
    operationId: string;
  } | null>(null);
  const indexedDbAvailable = useMemo(() => getIndexedDB() !== null, []);
  const [query, setQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(() => {
    const raw = readLocalStorage(LIBRARY_CURRENT_FOLDER_STORAGE_KEY);
    return raw || null;
  });
  // A first-run library is one folder holding every shipped game, and nothing
  // expanded, so opening the panel showed a search box over 640px of nothing.
  // Only true until the reader collapses or expands something themselves.
  const [hadStoredFolderExpansion] = useState(
    () => readLocalStorage(LIBRARY_FOLDERS_EXPANDED_STORAGE_KEY) !== null
  );
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => {
    const raw = readLocalStorage(LIBRARY_FOLDERS_EXPANDED_STORAGE_KEY);
    if (!raw) return new Set();
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((id) => typeof id === 'string'));
    } catch {
      return new Set();
    }
  });
  const [bulkMoveTarget, setBulkMoveTarget] = useState<string>('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverRoot, setDragOverRoot] = useState(false);
  const [textDialog, setTextDialog] = useState<LibraryTextDialogState | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<LibraryConfirmDialogState | null>(null);
  const [showOgsSync, setShowOgsSync] = useState(false);
  /** The games the last OGS sync added, for its "Review these games". */
  const lastOgsImportRef = useRef<LibraryFile[]>([]);
  const [pendingOgsFileId, setPendingOgsFileId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<LibraryContextMenuState | null>(null);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuOpenerRef = useRef<HTMLElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const headerMenuButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const breadcrumbTrailRef = useRef<HTMLDivElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const didLoadLibraryRef = useRef(false);
  /**
   * Settles when the library's own first read has published its snapshot.
   *
   * Saving is gated on `didLoadLibraryRef`, but nothing gated *mutating*: an
   * import that landed before that first read finished was overwritten by the
   * snapshot and never written back, so the file vanished with no error. The
   * window is real -- the file input and the drop zone exist as soon as the
   * panel mounts, while the read is still going through the storage queue and
   * seeding the bundled games -- and it is what made the browser check for
   * this panel fail intermittently on CI and never on a fast machine.
   */
  const initialLoadRef = useRef<Promise<unknown> | null>(null);
  const lastExternalFileUpdateRef = useRef<string | null>(null);
  const lastExternalItemCreateRef = useRef<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const headerActionClass = 'panel-icon-button';
  const bulkActionClass = 'panel-icon-button';
  const bulkDangerActionClass = 'panel-icon-button ui-danger-soft';
  const [sortKey, setSortKey] = useState(() => {
    return readLocalStorage('web-katrain:library_sort:v1') ?? 'recent';
  });
  useEffect(() => {
    if (!pendingOgsFileId) return;
    const folderId = items.find((item) => item.id === pendingOgsFileId)?.parentId;
    if (!folderId) return;
    // Expand the destination chosen by the completed merge. Keep this UI
    // update outside the pure items updater, which React may evaluate twice.
    setExpandedFolderIds((prev) => new Set(prev).add(folderId));
    setPendingOgsFileId(null);
  }, [items, pendingOgsFileId]);
  useEffect(() => {
    let cancelled = false;
    setLibraryStatus('loading');
    setLibraryError(null);
    const initialLoad = updateStoredLibrary((loaded) => {
      // Keep the loaded snapshot available for Retry if initialization's
      // persistence fails; publishing it must not enqueue another write.
      if (!cancelled) {
        didLoadLibraryRef.current = true;
        syncItems(loaded);
      }
      return { items: loaded, result: loaded };
    });
    initialLoadRef.current = initialLoad;
    void initialLoad
      .then((loaded) => {
        if (cancelled) return;
        // Nothing is expanded until someone expands it, so a library whose
        // files all live in folders opened on an empty-looking tree. Show what
        // it holds the first time, and only when collapsing hides everything.
        if (!hadStoredFolderExpansion) {
          const hasVisibleFile = loaded.some((item) => !isFolder(item) && item.parentId === null);
          if (!hasVisibleFile) {
            const topLevelFolderIds = loaded
              .filter((item) => isFolder(item) && item.parentId === null)
              .map((item) => item.id);
            if (topLevelFolderIds.length > 0) setExpandedFolderIds(new Set(topLevelFolderIds));
          }
        }
        setLibraryStatus('ready');
        saveCallbacksRef.current.onLibraryUpdated?.();
      })
      .catch((error) => {
        if (cancelled) return;
        // A failed first read has no snapshot to save. Retry the read itself.
        setLibraryStatus(didLoadLibraryRef.current ? 'error' : 'readError');
        setLibraryError(error instanceof Error ? error.message : saveCallbacksRef.current.t('library.error.load'));
      });
    return () => {
      cancelled = true;
    };
  }, [hadStoredFolderExpansion, loadRetry, syncItems]);

  // Another tab -- the installed app beside a browser tab -- saved to the
  // library. Read it again, or this panel goes on showing, and then saving
  // edits against, a library that no longer exists.
  useEffect(() => subscribeToLibraryChanges(() => {
    if (!didLoadLibraryRef.current) return;
    void loadLibrary()
      .then((loaded) => {
        dispatchItems({ type: 'external', items: loaded });
        saveCallbacksRef.current.onLibraryUpdated?.();
      })
      .catch(() => undefined);
  }), []);

  useEffect(() => {
    if (!didLoadLibraryRef.current || (itemsRevision === 0 && saveRetry === 0)) return;
    let cancelled = false;
    const { items, edits } = saveStateRef.current;
    const pendingGameSave = pendingGameSaveRef.current;
    setLibraryStatus('saving');
    setLibraryError(null);
    // Initialization Retry has a loaded snapshot but no user edit batches.
    const saving = edits.length ? saveEdits(edits) : saveLibrary(items).then(() => ({ items, revision: itemsRevision }));
    void saving
      .then(({ items: savedItems, revision }) => {
        dispatchItems({ type: 'saved', items: savedItems, revision });
        if (cancelled) return;
        const { getCurrentSgf, onCurrentSaved, onLoadedFileChange, onLibraryUpdated, onToast, t } = saveCallbacksRef.current;
        setLibraryStatus('ready');
        onLibraryUpdated?.();
        if (pendingGameSave && pendingGameSaveRef.current === pendingGameSave) {
          pendingGameSaveRef.current = null;
          const savedItem = savedItems.find(item => item.id === pendingGameSave.id);
          if (!savedItem || !isFile(savedItem)) return;
          // Older Library files can still be collections. The editor saves
          // their first game and updateLibraryFileSgf preserves the rest.
          if (savedItem.sgf !== pendingGameSave.sgf && splitSgfGames(savedItem.sgf)[0] !== pendingGameSave.sgf) return;
          // The board can change while storage is writing. A saved older
          // snapshot must not clear recovery data for the current position.
          if (getCurrentSgf() === pendingGameSave.sgf) {
            if (pendingGameSave.isNew) onLoadedFileChange?.(savedItem.id, savedItem.name);
            onCurrentSaved?.(pendingGameSave.sgf);
          }
          onToast(
            t(pendingGameSave.isNew ? 'library.toast.saved' : 'library.toast.updated', { name: savedItem.name }),
            'success', undefined, pendingGameSave.operationId
          );
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setLibraryStatus('error');
        const { onToast, t } = saveCallbacksRef.current;
        setLibraryError(error instanceof Error ? error.message : t('library.error.save'));
        if (pendingGameSave && pendingGameSaveRef.current === pendingGameSave) {
          onToast(t('library.toast.saveFailed'), 'error', undefined, pendingGameSave.operationId);
        }
      });
    return () => {
      cancelled = true;
    };
    // Only local edits and Retry enqueue writes. Mirrors and callback changes
    // must not save old snapshots or cancel a pending acknowledgement.
  }, [itemsRevision, saveRetry, saveEdits]);

  useEffect(() => {
    if (!didLoadLibraryRef.current || !externalFileUpdate) return;
    const key = `${externalFileUpdate.id}:${externalFileUpdate.requestId}`;
    if (lastExternalFileUpdateRef.current === key) return;
    lastExternalFileUpdateRef.current = key;
    // Keep a newer panel Save/Update visible even if an older toolbar save
    // finishes later. Otherwise the next tag/star edit would persist old SGF.
    if ((localGameSaveRequestsRef.current.get(externalFileUpdate.id) ?? 0) > externalFileUpdate.requestId) return;
    syncItems((prev) =>
      updateLibraryFileSgf(prev, externalFileUpdate.id, externalFileUpdate.sgf, externalFileUpdate.updatedAt)
    );
  }, [externalFileUpdate, syncItems]);

  useEffect(() => {
    if (!didLoadLibraryRef.current || !externalItemCreate) return;
    const key = `${externalItemCreate.item.id}:${externalItemCreate.updatedAt}`;
    if (lastExternalItemCreateRef.current === key) return;
    lastExternalItemCreateRef.current = key;
    syncItems((prev) =>
      prev.some((item) => item.id === externalItemCreate.item.id)
        ? prev.map((item) => (item.id === externalItemCreate.item.id ? externalItemCreate.item : item))
        : [externalItemCreate.item, ...prev]
    );
  }, [externalItemCreate, syncItems]);

  const activeFolderId = useMemo(() => {
    if (!currentFolderId) return null;
    const exists = items.some((item) => isFolder(item) && item.id === currentFolderId);
    return exists ? currentFolderId : null;
  }, [currentFolderId, items]);

  const visibleSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const next = new Set<string>();
    for (const item of items) {
      if (selectedIds.has(item.id)) next.add(item.id);
    }
    return next;
  }, [items, selectedIds]);

  const visibleExpandedFolderIds = useMemo(() => {
    if (expandedFolderIds.size === 0) return expandedFolderIds;
    const next = new Set<string>();
    for (const item of items) {
      if (isFolder(item) && expandedFolderIds.has(item.id)) next.add(item.id);
    }
    return next;
  }, [expandedFolderIds, items]);

  useEffect(() => {
    if (hasLibrarySnapshot) writeLocalStorage(LIBRARY_CURRENT_FOLDER_STORAGE_KEY, activeFolderId ?? '');
  }, [activeFolderId, hasLibrarySnapshot]);

  useEffect(() => {
    if (!hasLibrarySnapshot) return;
    const arr = Array.from(visibleExpandedFolderIds.values());
    writeLocalStorage(LIBRARY_FOLDERS_EXPANDED_STORAGE_KEY, JSON.stringify(arr));
  }, [hasLibrarySnapshot, visibleExpandedFolderIds]);

  useEffect(() => {
    writeLocalStorage('web-katrain:library_sort:v1', String(sortKey));
  }, [sortKey]);

  useEffect(() => {
    if (!contextMenu) return;

    const close = () => setContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    // The menu scrolls itself when it is taller than the space below the row
    // -- a game's menu on a 568px phone -- and scrolling it to reach Duplicate
    // or Delete closed it before they could be tapped.
    const closeOnScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && contextMenuRef.current?.contains(target)) return;
      close();
    };

    // Capture, so a scroll inside any of the panel's own scrollers closes the
    // menu too -- scroll does not bubble. Passive because it never prevents
    // anything: a blocking listener on window in the capture phase applies to
    // every scroller in the app, and takes scrolling off the compositor's fast
    // path for as long as the menu is open.
    const scrollOptions = { capture: true, passive: true } as const;
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', closeOnScroll, scrollOptions);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', closeOnScroll, { capture: true });
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!headerMenuOpen) return;

    const frame = window.requestAnimationFrame(() => {
      headerMenuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
        ?.focus({ preventScroll: true });
    });
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (headerMenuRef.current?.contains(target) || headerMenuButtonRef.current?.contains(target)) return;
      setHeaderMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (!isLibraryMenuCloseKey(event.key)) return;
      event.preventDefault();
      setHeaderMenuOpen(false);
      headerMenuButtonRef.current?.focus({ preventScroll: true });
    };

    // A local closer: the bare `close` this listened with was window.close,
    // so resizing with the menu open tried to close the tab -- and did, in a
    // tab opened without history such as an installed app's window.
    const closeMenu = () => setHeaderMenuOpen(false);
    window.addEventListener('pointerdown', closeOnOutsidePointer);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('pointerdown', closeOnOutsidePointer);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [headerMenuOpen]);

  useEffect(() => {
    if (!contextMenu) return;

    const frame = window.requestAnimationFrame(() => {
      contextMenuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
        ?.focus();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [contextMenu]);

  const availableTags = useMemo(() => getAllLibraryTags(items), [items]);

  // Drop a stale active tag once no file carries it anymore.
  useEffect(() => {
    if (activeTag && !availableTags.includes(activeTag)) setActiveTag(null);
  }, [activeTag, availableTags]);

  const filteredItems = useMemo(() => {
    const q = query.trim();
    if (!q && !favoritesOnly && !activeTag) return items;
    return items.filter((item) => {
      if (favoritesOnly || activeTag) {
        if (!isFile(item)) return false;
        if (favoritesOnly && !item.favorite) return false;
        if (activeTag && !(item.tags ?? []).includes(activeTag)) return false;
      }
      if (q && !libraryItemMatchesQuery(item, query)) return false;
      return true;
    });
  }, [items, query, favoritesOnly, activeTag]);

  const isSearching = query.trim().length > 0 || favoritesOnly || activeTag != null;

  const sortedItems = useMemo(() => {
    const arr = [...filteredItems];
    switch (sortKey) {
      case 'name':
        arr.sort((a, b) => compareLibraryNames(a.name, b.name));
        break;
      case 'moves':
        arr.sort(
          (a, b) =>
            (isFile(b) ? getLibraryFileMoveSortCount(b) : 0) -
            (isFile(a) ? getLibraryFileMoveSortCount(a) : 0)
        );
        break;
      case 'size':
        arr.sort((a, b) => (isFile(b) ? b.size : 0) - (isFile(a) ? a.size : 0));
        break;
      case 'recent':
      default:
        arr.sort((a, b) => b.updatedAt - a.updatedAt);
        break;
    }
    return arr;
  }, [filteredItems, sortKey]);
  const libraryReady = libraryStatus !== 'loading' && !libraryFailed;
  const hasTreeItems = libraryReady && sortedItems.length > 0;

  /**
   * Rows mounted before "Show more". A library has no size cap and imports SGFs
   * in bulk from a ZIP, so "everything" is not a small number: a seeded library
   * of 1,200 games mounted 1,208 rows and about 35,000 DOM nodes at once, in
   * both the folder view and the search results. Both siblings already page
   * their libraries at 100.
   */
  // Keyed by folder id, with '' for the top level and for search results. A
  // single shared limit would make expanding one folder reveal more rows in
  // every other folder at once.
  const [visibleLimits, setVisibleLimits] = useState<Record<string, number>>({});
  // Only what changes the list itself. The current folder drives breadcrumbs
  // and where a save lands, not which rows are rendered, so moving between
  // folders must not collapse an expanded list back to one page.
  const viewKey = `${query.trim()}\u0000${sortKey}\u0000${favoritesOnly}\u0000${activeTag ?? ''}`;
  const [limitViewKey, setLimitViewKey] = useState(viewKey);
  // Adjusted during render rather than in an effect: an effect runs after paint,
  // so changing the search would paint every matching row before trimming it back.
  if (viewKey !== limitViewKey) {
    setLimitViewKey(viewKey);
    setVisibleLimits({});
  }

  const folderItems = useMemo(() => items.filter(isFolder), [items]);
  const folderOptions = useMemo(() => getLibraryFolderOptions(items), [items]);
  const currentFolder = folderItems.find((folder) => folder.id === activeFolderId) ?? null;
  const currentFolderName = currentFolder?.name ?? t('library.root');
  const libraryStats = useMemo(() => getLibraryStats(items), [items]);
  const loadedLibraryFile = useMemo(() => {
    if (!loadedFileId) return null;
    const item = items.find((candidate) => candidate.id === loadedFileId);
    return item && isFile(item) ? item : null;
  }, [items, loadedFileId]);
  const saveCurrentTitle = !libraryReady
    ? t('library.save.notReady')
    : loadedLibraryFile
      ? t('library.save.update', { name: loadedLibraryFile.name })
      : t('library.save.current');
  const libraryStorageBadge = libraryStatus === 'loading'
    ? t('library.badge.loading')
    : libraryStatus === 'saving'
      ? t('library.badge.saving')
      : libraryFailed
        ? t('library.badge.error')
        : indexedDbAvailable
          ? 'IndexedDB'
          : t('library.badge.local');
  const libraryStorageTitle = libraryError
    ?? (indexedDbAvailable ? t('library.storage.indexedDb') : t('library.storage.local'));
  const libraryStatsText = [
    t.plural('library.stats.games', libraryStats.files, { count: libraryStats.files }),
    t.plural('library.stats.folders', libraryStats.folders, { count: libraryStats.folders }),
    formatLibrarySize(libraryStats.size),
  ].join(' · ');
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const parentById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const item of items) map.set(item.id, item.parentId ?? null);
    return map;
  }, [items]);

  const breadcrumbs = useMemo(() => {
    return getLibraryFolderPath(itemById, activeFolderId);
  }, [activeFolderId, itemById]);

  const activeAncestorIds = useMemo(() => {
    return new Set(getLibraryFolderPath(itemById, loadedFileId).map(folder => folder.id));
  }, [loadedFileId, itemById]);

  useLayoutEffect(() => {
    const trail = breadcrumbTrailRef.current;
    if (trail) trail.scrollLeft = trail.scrollWidth;
  }, [activeFolderId, breadcrumbs.length, isSearching]);

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, LibraryItem[]>();
    for (const item of items) {
      const parent = item.parentId ?? null;
      const list = map.get(parent);
      if (list) list.push(item);
      else map.set(parent, [item]);
    }
    for (const [parent, list] of map.entries()) {
      list.sort((a, b) => {
        const aFolder = isFolder(a);
        const bFolder = isFolder(b);
        if (aFolder && !bFolder) return -1;
        if (!aFolder && bFolder) return 1;
        if (aFolder && bFolder) return compareLibraryNames(a.name, b.name);
        switch (sortKey) {
          case 'name':
            return compareLibraryNames(a.name, b.name);
          case 'moves':
            return (
              (isFile(b) ? getLibraryFileMoveSortCount(b) : 0) -
              (isFile(a) ? getLibraryFileMoveSortCount(a) : 0)
            );
          case 'size':
            return (isFile(b) ? b.size : 0) - (isFile(a) ? a.size : 0);
          case 'recent':
          default:
            return b.updatedAt - a.updatedAt;
        }
      });
      map.set(parent, list);
    }
    return map;
  }, [items, sortKey]);

  const isDescendantOf = (candidateId: string | null, ancestorId: string): boolean => {
    if (!candidateId) return false;
    let current = parentById.get(candidateId) ?? null;
    while (current) {
      if (current === ancestorId) return true;
      current = parentById.get(current) ?? null;
    }
    return false;
  };

  const contextMenuItem = contextMenu?.itemId ? (itemById.get(contextMenu.itemId) ?? null) : null;
  const contextMenuSelection = useMemo(() => {
    if (!contextMenuItem) return new Set<string>();
    if (visibleSelectedIds.has(contextMenuItem.id)) return visibleSelectedIds;
    return new Set([contextMenuItem.id]);
  }, [contextMenuItem, visibleSelectedIds]);

  const clampContextMenuPosition = (x: number, y: number): { x: number; y: number } => {
    if (typeof window === 'undefined') return { x, y };
    const menuWidth = 230;
    const menuHeight = 300;
    return {
      x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - menuWidth - 8)),
      y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - menuHeight - 8)),
    };
  };

  const openContextMenuAt = (x: number, y: number, item: LibraryItem | null, opener: HTMLElement) => {
    const position = clampContextMenuPosition(x, y);
    contextMenuOpenerRef.current = opener;
    setContextMenu({ ...position, itemId: item?.id ?? null });
  };

  const openContextMenu = (event: React.MouseEvent, item: LibraryItem | null) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenuAt(event.clientX, event.clientY, item, event.currentTarget as HTMLElement);
  };

  const openKeyboardContextMenu = (event: React.KeyboardEvent<HTMLElement>, item: LibraryItem | null) => {
    const rect = event.currentTarget.getBoundingClientRect();
    openContextMenuAt(
      rect.left + Math.min(32, rect.width / 2),
      rect.top + Math.min(32, rect.height / 2),
      item,
      event.currentTarget
    );
  };

  const openButtonContextMenu = (event: React.MouseEvent<HTMLButtonElement>, item: LibraryItem) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    openContextMenuAt(rect.right - 230, rect.bottom + 4, item, event.currentTarget);
  };

  const closeContextMenu = () => {
    setContextMenu(null);
    // Restore before an action mounts a dialog, so that dialog remembers a
    // durable opener and takes focus after it. Outside-pointer dismissal keeps
    // its separate closer and lets the newly clicked control receive focus.
    if (contextMenuOpenerRef.current?.isConnected) contextMenuOpenerRef.current.focus({ preventScroll: true });
  };

  const handleContextMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isLibraryMenuCloseKey(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu();
      return;
    }

    const menuItems = Array.from(
      contextMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
    );
    const currentIndex = menuItems.findIndex((item) => item === document.activeElement);
    const nextIndex = getLibraryMenuNavigationIndex({
      key: event.key,
      currentIndex,
      itemCount: menuItems.length,
    });
    if (nextIndex === null) return;

    event.preventDefault();
    event.stopPropagation();
    menuItems[nextIndex]?.focus();
  };

  const runContextAction = (action: () => void) => {
    closeContextMenu();
    action();
  };

  const handleHeaderMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const menuItems = Array.from(
      headerMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []
    );
    const currentIndex = menuItems.findIndex((item) => item === document.activeElement);
    const nextIndex = getLibraryMenuNavigationIndex({
      key: event.key,
      currentIndex,
      itemCount: menuItems.length,
    });
    if (nextIndex === null) return;

    event.preventDefault();
    event.stopPropagation();
    menuItems[nextIndex]?.focus();
  };

  const runHeaderAction = (action: () => void) => {
    setHeaderMenuOpen(false);
    action();
  };

  const activateFolderRow = (item: LibraryFolder) => {
    setCurrentFolderId(item.id);
    setExpandedFolderIds((prev) => new Set(prev).add(item.id));
  };

  const handleFileRowKeyDown = (item: LibraryFile) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || isComposingKeyEvent(event.nativeEvent)) return;
    const action = getLibraryRowKeyAction({ key: event.key, shiftKey: event.shiftKey, kind: 'file' });
    if (action === 'none') return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'activate') void handleLoad(item);
    else if (action === 'context-menu') openKeyboardContextMenu(event, item);
  };

  const handleFolderRowKeyDown = (
    item: LibraryFolder,
    isExpanded: boolean,
    hasChildren: boolean,
    allowChildren: boolean
  ) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || isComposingKeyEvent(event.nativeEvent)) return;
    const action = getLibraryRowKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      kind: 'folder',
      isExpanded,
      hasChildren,
      allowChildren,
    });
    if (action === 'none') return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'activate') activateFolderRow(item);
    else if (action === 'expand') setExpandedFolderIds((prev) => new Set(prev).add(item.id));
    else if (action === 'collapse') {
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    } else if (action === 'context-menu') {
      openKeyboardContextMenu(event, item);
    }
  };

  const handleSaveCurrent = () => {
    if (!libraryReady) {
      onToast(
        libraryStatus === 'loading' ? t('library.toast.stillLoading') : t('library.toast.unavailable'),
        libraryStatus === 'loading' ? 'info' : 'error'
      );
      return;
    }
    commitPendingGameDrafts();
    const sgf = getCurrentSgf();
    if (!sgf.trim()) {
      onToast(t('library.toast.nothingToSave'), 'info');
      return;
    }
    if (loadedLibraryFile) {
      const requestId = nextLibraryGameSaveRequestId();
      localGameSaveRequestsRef.current.set(loadedLibraryFile.id, requestId);
      pendingGameSaveRef.current = { id: loadedLibraryFile.id, sgf, isNew: false, operationId: `library-save:${requestId}` };
      setItems((prev) => updateLibraryFileSgf(prev, loadedLibraryFile.id, sgf));
      return;
    }
    setTextDialog({
      title: t('library.dialog.saveTitle'),
      label: t('library.dialog.name'),
      initialValue: suggestLibraryItemNameFromSgf(sgf, nextUntitledGameName(items)),
      placeholder: t('library.dialog.gameName'),
      confirmLabel: t('library.dialog.save'),
      folderSelect: {
        label: t('library.dialog.saveToFolder'),
        rootLabel: t('library.root'),
        initialFolderId: currentFolder?.id ?? null,
        options: folderOptions,
      },
      onSubmit: (name, targetFolderId) => {
        const parentId = targetFolderId ?? null;
        const uniqueName = getUniqueLibraryItemName(name, items, parentId);
        const newItem = createLibraryItem(uniqueName, sgf, parentId);
        const requestId = nextLibraryGameSaveRequestId();
        localGameSaveRequestsRef.current.set(newItem.id, requestId);
        pendingGameSaveRef.current = { id: newItem.id, sgf, isNew: true, operationId: `library-save:${requestId}` };
        setItems((prev) => [newItem, ...prev]);
      },
    });
  };

  const handleRename = (item: LibraryItem) => {
    setTextDialog({
      title: isFolder(item) ? t('library.dialog.renameFolder') : t('library.dialog.renameFile'),
      label: t('library.dialog.name'),
      initialValue: item.name,
      placeholder: isFolder(item) ? t('library.dialog.folderName') : t('library.dialog.gameName'),
      confirmLabel: t('library.dialog.rename'),
      onSubmit: (next) => {
        const uniqueName = getUniqueLibraryItemName(next, items, item.parentId ?? null, item.id);
        setItems((prev) => updateLibraryItem(prev, item.id, { name: uniqueName }));
        if (item.id === loadedFileId) onLoadedFileChange?.(item.id, uniqueName);
      },
    });
  };

  const handleToggleFavorite = (item: LibraryFile) => {
    setItems((prev) => toggleLibraryFileFavorite(prev, item.id));
  };

  const handleEditTags = (item: LibraryFile) => {
    setTextDialog({
      title: t('library.dialog.tagsTitle', { name: item.name }),
      label: t('library.dialog.tagsLabel'),
      initialValue: (item.tags ?? []).join(', '),
      placeholder: t('library.dialog.tagsPlaceholder'),
      confirmLabel: t('library.dialog.saveTags'),
      allowEmpty: true,
      onSubmit: (next) => {
        setItems((prev) => setLibraryFileTags(prev, item.id, next.split(',')));
      },
    });
  };

  const handleCreateFolder = (parentId: string | null = activeFolderId) => {
    // The header's button is live before the first read publishes, and a
    // folder made then was overwritten by it -- as Save current is, refuse.
    if (libraryStatus === 'loading') {
      onToast(t('library.toast.stillLoading'), 'info');
      return;
    }
    if (!didLoadLibraryRef.current) {
      onToast(t('library.toast.unavailable'), 'error');
      return;
    }
    setTextDialog({
      title: t('library.dialog.newFolderTitle'),
      label: t('library.dialog.name'),
      initialValue: t('library.dialog.newFolderName'),
      placeholder: t('library.dialog.folderName'),
      confirmLabel: t('library.dialog.create'),
      onSubmit: (name) => {
        const uniqueName = getUniqueLibraryItemName(name, items, parentId);
        const folder = createLibraryFolder(uniqueName, parentId);
        setItems((prev) => [folder, ...prev]);
        setExpandedFolderIds((prev) => new Set(prev).add(folder.id));
        setCurrentFolderId(folder.id);
        onToast(t('library.toast.folderCreated', { name: folder.name }), 'success');
      },
    });
  };

  /**
   * Hands games to Batch review, linked to their library items so a reviewed
   * game opens with its review, and shows the queue. The queue's code loads
   * on first use.
   */
  const queueForBatchReview = async (files: readonly LibraryFile[]) => {
    if (files.length === 0) {
      onToast(t('library.toast.nothingToReview'), 'info');
      return;
    }
    try {
      const { useBatchReviewStore } = await import('../store/batchReviewStore');
      const result = await useBatchReviewStore.getState().addSgfs(
        files.map((file) => ({ sgf: file.sgf, title: file.name, libraryItemId: file.id }))
      );
      const { message, type } = describeBatchQueued(result, t.locale);
      onToast(message, type);
      if (result.added > 0) useStudyDialogs.getState().openDialog('batch-review');
    } catch {
      onToast(t('library.toast.queueFailed'), 'error');
    }
  };

  /** The games among these items, folders' contents included, in library order. */
  const filesWithin = (ids: Iterable<string>): LibraryFile[] => {
    const included = getLibrarySelectionIds(items, ids);
    return items.filter((item): item is LibraryFile => isFile(item) && included.has(item.id));
  };

  const handleBulkReview = () => {
    if (visibleSelectedIds.size === 0) return;
    void queueForBatchReview(filesWithin(visibleSelectedIds));
  };

  const handleOgsSyncImport = (username: string, games: OgsSyncedGame[]) => {
    if (games.length === 0) return;
    const folderName = ogsSyncFolderName(username);
    const folder = createLibraryFolder(folderName, null);
    const files = games.map((game) => createLibraryItem(ogsSyncFileName(game.summary), game.sgf, folder.id));
    lastOgsImportRef.current = files;
    setItems((prev) => mergeOgsLibraryImports(prev, folder, files));
    setPendingOgsFileId(files[0]!.id);
    onToast(t.plural('library.toast.ogsSynced', games.length, { count: games.length, folder: folderName }), 'success');
  };

  const handleClearLibrary = () => {
    setConfirmDialog({
      title: t('library.dialog.clearTitle'),
      message: describeLibraryClear(items.length, t.locale),
      confirmLabel: t('library.dialog.clear'),
      danger: true,
      onConfirm: () => {
        setItems([]);
        setSelectedIds(new Set());
        onLoadedFileChange?.(null);
        setCurrentFolderId(null);
        onToast(t('library.toast.cleared'), 'info');
      },
    });
  };

  const handleGoUp = () => {
    if (!activeFolderId) return;
    const parentId = parentById.get(activeFolderId) ?? null;
    setCurrentFolderId(parentId);
  };

  const handleDelete = (item: LibraryItem) => {
    const isFolderItem = isFolder(item);
    const affectedIds = isFolderItem ? getLibrarySelectionIds(items, [item.id]) : new Set([item.id]);
    const descendantCount = Math.max(0, affectedIds.size - 1);
    const message = !isFolderItem
      ? t('library.confirm.deleteGame', { name: item.name })
      : descendantCount > 0
        ? t.plural('library.confirm.deleteFolderWithItems', descendantCount, { name: item.name, count: descendantCount })
        : t('library.confirm.deleteFolder', { name: item.name });
    setConfirmDialog({
      title: isFolderItem ? t('library.dialog.deleteFolderTitle') : t('library.dialog.deleteGameTitle'),
      message,
      confirmLabel: t('library.dialog.delete'),
      danger: true,
      onConfirm: () => {
        setItems((prev) => deleteLibraryItem(prev, item.id));
        if (loadedFileId && affectedIds.has(loadedFileId)) {
          onLoadedFileChange?.(null);
        }
      },
    });
  };

  const handleDuplicate = (item: LibraryItem) => {
    const result = duplicateLibraryItem(items, item.id);
    if (!result.duplicated) {
      onToast(t('library.toast.duplicateFailed'), 'error');
      return;
    }
    const duplicated = result.duplicated;
    setItems(result.items);
    setSelectedIds(new Set([duplicated.id]));
    if (isFolder(duplicated)) {
      setExpandedFolderIds((prev) => new Set(prev).add(duplicated.id));
    }
    onToast(t('library.toast.duplicated', { name: item.name }), 'success');
  };

  const handleDownload = (item: LibraryFile) => {
    const blob = new Blob([normalizeSgfUtf8(item.sgf)], { type: 'application/x-go-sgf' });
    if (!downloadBlobFile(blob, librarySgfDownloadFilename(item.name))) {
      onToast(t('library.toast.downloadFailed'), 'error');
      return;
    }
    onToast(t('library.toast.exported', { name: item.name }), 'success');
  };

  const handleBackupLibrary = () => {
    try {
      const blob = new Blob([createLibraryBackup(items)], { type: 'application/json' });
      if (!downloadBlobFile(blob, `webkatrain-library-${new Date().toISOString().slice(0, 10)}.json`)) {
        onToast(t('library.toast.backupDownloadFailed'), 'error');
        return;
      }
      onToast(t('library.toast.backupDownloaded'), 'success');
    } catch {
      onToast(t('library.toast.backupFailed'), 'error');
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    if (!downloadBlobFile(blob, filename)) {
      throw new Error('Download unavailable');
    }
  };

  const handleExportLibraryZip = async () => {
    try {
      // The whole library is the backup, so the practice cards ride along;
      // see PRACTICE_CARDS_ZIP_ENTRY.
      const practice = usePracticeStore.getState();
      await practice.load();
      const { blob, fileCount, practiceCardCount } = await createLibraryZipBlob(items, undefined, {
        practiceCards: usePracticeStore.getState().cards,
      });
      if (fileCount === 0 && practiceCardCount === 0) {
        onToast(t('library.toast.noSgfToExport'), 'info');
        return;
      }
      downloadBlob(blob, `webkatrain-library-${new Date().toISOString().slice(0, 10)}.zip`);
      onToast(
        practiceCardCount > 0
          ? t.plural('library.toast.zipExportedWithCards', fileCount, {
              count: fileCount,
              cards: t.plural('library.practiceCardCount', practiceCardCount, { count: practiceCardCount }),
            })
          : t.plural('library.toast.zipExported', fileCount, { count: fileCount }),
        'success'
      );
    } catch {
      onToast(t('library.toast.libraryZipFailed'), 'error');
    }
  };

  const handleExportFolderZip = async (item: LibraryFolder) => {
    try {
      const { blob, fileCount } = await createLibraryZipBlob(items, new Set([item.id]));
      if (fileCount === 0) {
        onToast(t('library.toast.folderEmpty', { name: item.name }), 'info');
        return;
      }
      downloadBlob(blob, `${safeDownloadName(item.name, 'folder')}.zip`);
      onToast(t.plural('library.toast.folderExported', fileCount, { name: item.name, count: fileCount }), 'success');
    } catch {
      onToast(t('library.toast.folderZipFailed'), 'error');
    }
  };

  /**
   * Restoring a backup replaces the library; it does not merge into it.
   *
   * Clear Library asks first -- "Clear all 8 library items? This cannot be
   * undone." -- and restore, which destroys exactly as much, asked nothing.
   * Measured by choosing a one-game backup against the bundled library: eight
   * items became one, with no dialog, no toast beforehand and nothing to undo
   * it with. Restore is the more dangerous of the two, because its name reads
   * as gaining games rather than losing them.
   *
   * The file is read and parsed before asking, so the question can name both
   * numbers. Nothing is written until the answer is yes.
   */
  const handleRestoreBackup = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    let restored: LibraryItem[];
    try {
      restored = parseLibraryBackup(await file.text());
    } catch (error) {
      onToast(withFailureReason(t('library.toast.restoreFailed'), error), 'error');
      if (backupInputRef.current) backupInputRef.current.value = '';
      return;
    }
    if (backupInputRef.current) backupInputRef.current.value = '';

    /**
     * Replaces the library with the backup. With `onlyIfEmpty` it does so only
     * if the stored library is empty, checked and written under the library's
     * cross-tab lock: a panel that shows nothing can be stale, another tab
     * having saved a game it has not displayed yet. Resolves 0 once restored,
     * the stored library's size when it was not empty (nothing written), and
     * null when the write failed.
     */
    const applyRestore = async (onlyIfEmpty = false): Promise<number | null> => {
      const restoreRevision = saveStateRef.current.revision;
      const pendingGameSave = pendingGameSaveRef.current;
      try {
        if (onlyIfEmpty) {
          const existing = await updateStoredLibrary((current) => ({
            items: current.length === 0 ? restored : current,
            result: current.length > 0 ? current : null,
          }));
          if (existing) {
            dispatchItems({ type: 'saved', items: existing, revision: 0 });
            return existing.length;
          }
        } else {
          await saveLibrary(restored);
        }
        didLoadLibraryRef.current = true;
        // Saves asked for while the replacement was pending run after it in
        // the storage queue: keep their rows and their acknowledgements. A
        // bare replace dropped the newer game's row and left its "unsaved"
        // prompt behind.
        dispatchItems({ type: 'saved', items: restored, revision: restoreRevision });
        if (pendingGameSaveRef.current === pendingGameSave) pendingGameSaveRef.current = null;
        setLibraryStatus('ready');
        setLibraryError(null);
        onLibraryUpdated?.();
        setSelectedIds(new Set());
        onLoadedFileChange?.(null);
        setCurrentFolderId(null);
        onToast(t.plural('library.toast.restored', restored.length, { count: restored.length }), 'success');
        return 0;
      } catch {
        onToast(t('library.toast.restoreFailed'), 'error');
        return null;
      }
    };

    // A save or import can finish while the file is read, so count the
    // library as it is now. With nothing to lose there is nothing to ask --
    // unless another tab saved meanwhile, which applyRestore finds and reports.
    let currentItemCount = saveStateRef.current.items.length;
    if (currentItemCount === 0) {
      const storedItemCount = await applyRestore(true);
      if (storedItemCount === null || storedItemCount === 0) return;
      currentItemCount = storedItemCount;
    }
    setConfirmDialog({
      title: t('library.dialog.restoreTitle'),
      message: describeLibraryReplacement(currentItemCount, restored.length, t.locale),
      confirmLabel: t('library.dialog.replace'),
      danger: true,
      onConfirm: () => void applyRestore(),
    });
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(sortedItems.map((item) => item.id)));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
    setBulkMoveTarget('');
  };

  const handleBulkDelete = () => {
    if (visibleSelectedIds.size === 0) return;
    const affectedIds = getLibrarySelectionIds(items, visibleSelectedIds);
    const affectedCount = affectedIds.size;
    setConfirmDialog({
      title: t('library.dialog.deleteSelectedTitle'),
      message: t.plural('library.confirm.deleteSelected', affectedCount, { count: affectedCount }),
      confirmLabel: t('library.dialog.delete'),
      danger: true,
      onConfirm: () => {
        setItems((prev) => deleteLibraryItems(prev, visibleSelectedIds));
        if (loadedFileId && affectedIds.has(loadedFileId)) {
          onLoadedFileChange?.(null);
        }
        setSelectedIds(new Set());
      },
    });
  };

  const handleBulkDuplicate = () => {
    if (visibleSelectedIds.size === 0) return;
    const selected = Array.from(visibleSelectedIds);
    const result = duplicateLibraryItems(items, selected);
    if (result.duplicatedIds.length === 0) {
      onToast(t('library.toast.noneDuplicated'), 'info');
      return;
    }
    setItems(result.items);
    setSelectedIds(result.duplicated ? new Set([result.duplicated.id]) : new Set());
    onToast(t.plural('library.toast.duplicatedSelected', selected.length, { count: selected.length }), 'success');
  };

  const handleBulkExport = async () => {
    if (visibleSelectedIds.size === 0) return;
    try {
      const { blob, fileCount } = await createLibraryZipBlob(items, visibleSelectedIds);
      if (fileCount === 0) {
        onToast(t('library.toast.noFilesSelected'), 'info');
        return;
      }
      downloadBlob(blob, `webkatrain-selection-${new Date().toISOString().slice(0, 10)}.zip`);
      onToast(t.plural('library.toast.selectedExported', fileCount, { count: fileCount }), 'success');
    } catch {
      onToast(t('library.toast.selectedExportFailed'), 'error');
      return;
    }
  };

  const handleBulkMove = () => {
    if (visibleSelectedIds.size === 0) return;
    if (!bulkMoveTarget) return;
    const targetId = bulkMoveTarget === 'root' ? null : bulkMoveTarget;
    const result = moveLibraryItems(items, visibleSelectedIds, targetId);
    setItems(result.items);
    setBulkMoveTarget('');
    if (result.movedIds.length === 0) {
      onToast(t('library.toast.noneMoved'), 'info');
      return;
    }
    if (result.skippedIds.length > 0) {
      onToast(
        t.plural('library.toast.movedSome', result.movedIds.length, {
          count: result.movedIds.length,
          skipped: result.skippedIds.length,
        }),
        'info',
      );
      return;
    }
    onToast(t.plural('library.toast.movedSelected', result.movedIds.length, { count: result.movedIds.length }), 'success');
  };

  const handleMoveToRoot = (item: LibraryItem) => {
    if (!item.parentId) return;
    // Through the shared move, so the name stays unique at Root.
    setItems((prev) => moveLibraryItems(prev, [item.id], null).items);
    onToast(t('library.toast.movedToRoot', { name: item.name }), 'success');
  };

  const handleOpenRecentGame = async (game: RecentGame) => {
    const name = game.name || t('library.untitledGame');
    // Linked only while the Library still holds it, so Save goes somewhere.
    const libraryFileId = game.libraryFileId && items.some((item) => item.id === game.libraryFileId)
      ? game.libraryFileId
      : null;
    try {
      const loaded = await onLoadSgf(game.sgf, libraryFileId ?? undefined);
      if (!loaded) return;
      onLoadedFileChange?.(libraryFileId, libraryFileId ? name : null);
      onToast(t('library.toast.loaded', { name }), 'success', undefined, OPEN_GAME_NOTIFICATION);
      if (isMobileLayoutViewport()) onClose();
    } catch {
      onToast(t('library.toast.recentOpenFailed'), 'error', undefined, OPEN_GAME_NOTIFICATION);
    }
  };

  const handleLoad = async (item: LibraryItem) => {
    if (!isFile(item)) return;
    try {
      const loaded = await onLoadSgf(item.sgf, item.id);
      if (!loaded) return;
      onLoadedFileChange?.(item.id, item.name);
      setCurrentFolderId(item.parentId ?? null);
      onToast(t('library.toast.loaded', { name: item.name }), 'success', undefined, OPEN_GAME_NOTIFICATION);
      if (isMobileLayoutViewport()) {
        onClose();
      }
    } catch {
      onToast(t('library.toast.loadFailed'), 'error', undefined, OPEN_GAME_NOTIFICATION);
    }
  };

  const handleImportFilesToFolder = async (files: FileList | null, folderId: string | null) => {
    if (!files || files.length === 0) return;
    // The browser may clear DataTransfer.files as soon as the drop handler
    // returns. Keep the files themselves across the initial storage read.
    const selected = Array.from(files);
    const imported: LibraryItem[] = [];
    let openedPhotoBoard = false;
    let skippedUnsupportedPhotoImages = 0;
    let skippedInvalidSgfFiles = 0;
    let skippedOversizedSgfFiles = 0;
    let unreadableFiles = 0;
    let skippedArchiveGames = 0;
    let collectionFiles = 0;
    let collectionGames = 0;
    let firstFailure: string | undefined;
    const archivePracticeCards: PracticeCard[] = [];
    let unreadablePracticeFiles = 0;
    const collectPracticeCards = (result: ZipPracticeCardsResult) => {
      if ('error' in result) unreadablePracticeFiles += 1;
      else archivePracticeCards.push(...result.cards);
    };
    const rememberFailure = (name: string, error: unknown) => {
      firstFailure ??= describeLibraryImportFailure(name, error, t.locale);
    };
    const addItem = (item: LibraryItem) => {
      // Treat a collection in a ZIP like the same file imported directly.
      const added = splitLibraryCollection(item);
      if (added.length > 1) {
        collectionFiles += 1;
        collectionGames += added.length - 1;
      }
      for (const part of added) imported.push(part);
    };
    for (const file of selected) {
      const name = file.name.toLowerCase();
      try {
        if (isPhotoBoardImageFile(file)) {
          if (!openedPhotoBoard && onOpenPhotoBoard) {
            onOpenPhotoBoard(file);
            openedPhotoBoard = true;
          }
          continue;
        }
        if (isUnsupportedPhotoBoardImageFile(file)) {
          skippedUnsupportedPhotoImages += 1;
          continue;
        }
        if (!didLoadLibraryRef.current && !(await waitForInitialLibraryLoad())) return;
        if (name.endsWith('.zip')) {
          const archiveItems = await importLibraryItemsFromZip(file, folderId, legacyGameEncoding, (name, error) => {
            skippedArchiveGames++;
            rememberFailure(`${file.name}/${name}`, error);
          }, collectPracticeCards);
          for (const item of archiveItems) addItem(item);
          continue;
        }
        if (!isGameRecordFile(file)) continue;
        const sizeError = getSgfImportSizeError(file.size);
        if (sizeError) {
          rememberFailure(file.name, new Error(sizeError));
          skippedOversizedSgfFiles += 1;
          continue;
        }
        const text = await readGameRecordFile(file, legacyGameEncoding);
        try {
          assertValidLibrarySgfImport(text);
        } catch (error) {
          rememberFailure(file.name, error);
          skippedInvalidSgfFiles += 1;
          continue;
        }
        addItem(createLibraryItem(file.name.replace(GAME_RECORD_EXTENSION, ''), text, folderId));
      } catch (error) {
        rememberFailure(file.name, error);
        // A file that throws here -- unreadable, or a ZIP that will not open --
        // used to vanish without a counter, so the summary reported only what
        // survived.
        unreadableFiles += 1;
      }
    }
    // A whole-library backup carries practice cards; they merge into the
    // player's own (newest progress wins) rather than replacing them.
    let practiceNote: string | null = null;
    let practiceFailed = false;
    if (archivePracticeCards.length > 0) {
      try {
        const merged = await usePracticeStore.getState().importCards(archivePracticeCards);
        const restored = merged.added + merged.updated;
        practiceNote = restored > 0
          ? t.plural('library.toast.practiceRestored', restored, { count: restored })
          : t('library.toast.practiceAlreadyHere');
      } catch {
        practiceNote = t('library.toast.practiceRestoreFailed');
        practiceFailed = true;
      }
    } else if (unreadablePracticeFiles > 0) {
      practiceNote = t('library.toast.practiceUnreadable');
      practiceFailed = true;
    }
    if (imported.length === 0 && practiceNote && !firstFailure) {
      onToast(practiceNote, practiceFailed ? 'error' : 'success');
      return;
    }
    if (imported.length === 0) {
      const report = describeLibraryImport({
        importedEntries: 0,
        importedFiles: 0,
        openedPhotoBoard,
        skippedUnsupportedPhotoImages,
        skippedOversizedSgfFiles,
        skippedInvalidSgfFiles,
        unreadableFiles,
        skippedArchiveGames,
        firstFailure,
      }, t.locale);
      onToast(t.sentences(report.message, practiceNote), report.tone);
      return;
    }
    // Reading files can outlive another import or edit. Reserve names against
    // the state at completion, without rescanning every sibling for each file.
    setItems((prev) => prependLibraryImports(prev, imported));
    const report = describeLibraryImport({
      importedEntries: imported.length,
      // Counted as the files they came from, with the collections' games told
      // apart below.
      importedFiles: imported.filter(isFile).length - collectionGames + collectionFiles,
      collectionFiles,
      collectionGames,
      openedPhotoBoard,
      skippedUnsupportedPhotoImages,
      skippedOversizedSgfFiles,
      skippedInvalidSgfFiles,
      unreadableFiles,
      skippedArchiveGames,
      firstFailure,
    }, t.locale);
    onToast(t.sentences(report.message, practiceNote), report.tone);
  };

  const handleImportFiles = async (files: FileList | null) =>
    handleImportFilesToFolder(files, activeFolderId);

  /** A failed first read leaves saving disabled. Never promise an import in that state. */
  const waitForInitialLibraryLoad = async (): Promise<boolean> => {
    if (didLoadLibraryRef.current) return true;
    try {
      await initialLoadRef.current;
    } catch {
      // Persistence can fail after a successful read. Its snapshot is usable.
    }
    if (didLoadLibraryRef.current) return true;
    onToast(t('library.toast.unavailable'), 'error');
    return false;
  };

  const handleImportDroppedTextToFolder = async (
    dataTransfer: DataTransfer,
    folderId: string | null
  ): Promise<boolean> => {
    const droppedText = getDroppedSgfOrOgsText(dataTransfer);
    if (!droppedText) return false;
    // Same window as the file input: the drop zone is live before the first
    // read publishes, and `items` below must already hold the snapshot.
    if (!(await waitForInitialLibraryLoad())) return true;
    try {
      const result = await createLibraryItemFromSgfOrOgsText(
        droppedText,
        folderId,
        nextUntitledGameName(items)
      );
      // Dropped text holding several games becomes a folder of them, as an
      // imported collection file does.
      const added = splitLibraryCollection({ ...result.item, name: t('library.droppedGames') });
      if (added.length > 1) {
        const named = prependLibraryImports(items, added);
        setItems((prev) => prependLibraryImports(prev, added));
        onToast(t('library.toast.droppedCollection', { count: added.length - 1, name: named[0]!.name }), 'success');
        return true;
      }
      const uniqueName = getUniqueLibraryItemName(result.item.name, items, result.item.parentId ?? null);
      const item = uniqueName === result.item.name ? result.item : { ...result.item, name: uniqueName };
      setItems((prev) => [item, ...prev]);
      onToast(
        result.source === 'ogs' && result.gameId
          ? t('library.toast.importedOgs', { id: result.gameId })
          : t('library.toast.imported', { name: item.name }),
        'success'
      );
    } catch {
      onToast(t('library.toast.dropFailed'), 'error');
    }
    return true;
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      await handleImportFiles(event.dataTransfer.files);
      return;
    }
    if (await handleImportDroppedTextToFolder(event.dataTransfer, activeFolderId)) return;
    if (draggingId) {
      const id = draggingId;
      setItems((prev) => moveLibraryItems(prev, [id], null).items);
      setDraggingId(null);
      setDragOverRoot(false);
    }
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!draggingId && (event.dataTransfer.types.includes('Files') || hasPotentialGameImportDrag(event.dataTransfer))) {
      setIsDragging(true);
    } else {
      setIsDragging(false);
    }
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleItemDragStart = (id: string) => (event: React.DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setData('text/plain', id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(id);
  };

  const handleItemDragEnd = () => {
    setDraggingId(null);
    setDragOverId(null);
    setDragOverRoot(false);
  };

  const handleDropOnFolder = (folderId: string) => async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    // This drop is the folder's. Bubbling on, it reached the tree's root drop
    // too -- which moved the game back out to Root -- and the panel's, which
    // imported a dropped file a second time into the open folder.
    event.stopPropagation();
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      await handleImportFilesToFolder(event.dataTransfer.files, folderId);
      setDragOverId(null);
      return;
    }
    if (await handleImportDroppedTextToFolder(event.dataTransfer, folderId)) {
      setDragOverId(null);
      return;
    }
    const id = draggingId || event.dataTransfer.getData('text/plain');
    if (!id || id === folderId) return;
    if (isDescendantOf(folderId, id)) return;
    setItems((prev) => moveLibraryItems(prev, [id], folderId).items);
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleRootDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setDragOverRoot(true);
  };

  const handleRootDragLeave = () => setDragOverRoot(false);

  const handleRootDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    if (await handleImportDroppedTextToFolder(event.dataTransfer, null)) {
      setDragOverRoot(false);
      return;
    }
    if (!draggingId) return;
    const id = draggingId;
    setItems((prev) => moveLibraryItems(prev, [id], null).items);
    setDraggingId(null);
    setDragOverRoot(false);
  };

  const limitFor = (key: string) => visibleLimits[key] ?? LIBRARY_PAGE_SIZE;

  /**
   * Reveals another page of one list. Selection deliberately still spans every
   * match rather than only the mounted rows, which is what it did before paging
   * and what the "Select all" label says.
   */
  const renderShowMore = (key: string, total: number, depth = 0) => {
    const hidden = total - limitFor(key);
    if (hidden <= 0) return null;
    const indent = libraryTreeIndent(depth);
    return (
      <button
        type="button"
        className="library-show-more"
        style={depth > 0 ? { marginLeft: indent, width: `calc(100% - ${indent} - 6px)` } : undefined}
        data-library-show-more={key}
        onClick={() =>
          setVisibleLimits((limits) => ({
            ...limits,
            [key]: limitFor(key) + LIBRARY_PAGE_SIZE,
          }))
        }
      >
        {t('library.showMore', { count: Math.min(hidden, LIBRARY_PAGE_SIZE), total })}
      </button>
    );
  };

  const renderFileRow = (item: LibraryFile, depth: number) => {
    const isSelected = visibleSelectedIds.has(item.id);
    const isLoaded = loadedFileId === item.id;
    const isLoadedDirty = isLoaded && loadedFileDirty;
    const named = { name: item.name };
    const selectFileLabel = isSelected ? t('library.row.deselect', named) : t('library.row.select', named);
    const duplicateFileLabel = t('library.row.duplicate', named);
    const downloadFileLabel = t('library.row.download', named);
    const renameFileLabel = t('library.row.rename', named);
    const deleteFileLabel = t('library.row.delete', named);
    const moreFileActionsLabel = t('library.row.more', named);
    const starLabel = item.favorite ? t('library.row.unstar', named) : t('library.row.star', named);
    const tagsLabel = t('library.row.editTags', named);
    const moveSummary = getLibraryFileMoveSummary(item, t.locale);
    const metaText = [
      (item.metadata.black || item.metadata.white) &&
      !libraryNameRepeatsPlayers(item.name, item.metadata.black, item.metadata.white)
        ? t('home.players', { black: item.metadata.black ?? t('common.black'), white: item.metadata.white ?? t('common.white') })
        : '',
      item.metadata.date ?? '',
      item.metadata.result ?? '',
      `${moveSummary} · ${(item.size / 1024).toFixed(1)} KB`,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <div
        key={item.id}
        className={[
          'library-tree-node',
          isSelected ? 'selected' : '',
          isLoaded ? 'loaded' : '',
          isLoadedDirty ? 'dirty' : '',
        ].join(' ')}
        style={{ paddingLeft: libraryTreeIndent(depth) }}
        role="treeitem"
        aria-level={depth + 1}
        tabIndex={0}
        aria-selected={isSelected}
        aria-current={isLoaded ? 'true' : undefined}
        aria-label={t(isLoadedDirty ? 'library.row.fileLabelUnsaved' : 'library.row.fileLabel', { name: item.name, moves: moveSummary })}
        data-library-row="file"
        data-library-depth={depth}
        data-library-row-name={item.name}
        data-library-loaded-dirty={isLoadedDirty ? 'true' : undefined}
        onClick={() => void handleLoad(item)}
        onKeyDown={handleFileRowKeyDown(item)}
        onContextMenu={(event) => openContextMenu(event, item)}
        draggable
        onDragStart={handleItemDragStart(item.id)}
        onDragEnd={handleItemDragEnd}
      >
        <button
          type="button"
          className={[
            'library-tree-node-select',
            isSelected ? 'is-visible' : '',
          ].join(' ')}
          onClick={(e) => {
            e.stopPropagation();
            handleToggleSelect(item.id);
          }}
          title={selectFileLabel}
          aria-label={selectFileLabel}
        >
          {isSelected ? <FaCheckSquare size={12} /> : <FaRegSquare size={12} />}
        </button>
        <span className="library-tree-node-icon">
          {item.favorite ? <FaStar size={12} className="text-[var(--ui-warning)]" /> : <FaFileAlt size={12} />}
        </span>
        {/* The panel is 191px of name at its default width and these run past
            460, so more than half of a tournament game's title is off the end.
            The row's aria-label already carries the whole thing; this is the
            same for a mouse, the way the game strip and the match strip label
            their own truncating names. */}
        <div className="library-tree-node-name" title={item.name}>{libraryDisplayName(item.name, item.metadata.date)}</div>
        {/* Built once and used twice. It clips by 10-23px on every row at the
            panel's docked width -- enough to take the file size with it -- and
            the row's aria-label names the game, not this line, so there was
            nothing behind it for a mouse either. */}
        <div className="library-tree-node-meta" title={metaText}>
          {metaText}
          {/* Tags that only restate the result are dropped now the result is
              shown: "W+R · Resignation" and "0 · Draw" spend the row's width
              saying one thing twice, and this line already truncates the name
              at phone widths -- the same concern `libraryNameRepeatsPlayers`
              exists for. Blowout, Close and the rest still say something the
              raw result does not. */}
          {tagsFromResult(item.metadata.result, t.locale)
            .filter((tag) => !(item.metadata.result && RESULT_RESTATING_TAGS.has(tag.id)))
            .map((tag) => (
              <span key={tag.id} className="ml-1 opacity-80" title={tag.title}>· {tag.label}</span>
            ))}
          {(item.tags ?? []).length > 0 && (
            <span className="ml-1 text-[var(--ui-accent)]">
              {' · '}
              {(item.tags ?? []).map((tag) => `#${tag}`).join(' ')}
            </span>
          )}
        </div>
        {isLoadedDirty && (
          <span
            className="library-dirty-indicator"
            title={t('library.unsavedChanges')}
            aria-label={t('library.unsavedChanges')}
            data-library-dirty-indicator="true"
          >
            {t('library.unsaved')}
          </span>
        )}
        <div className="library-tree-node-actions">
          <button
            type="button"
            className="library-tree-node-action"
            onClick={(e) => {
              e.stopPropagation();
              handleToggleFavorite(item);
            }}
            title={starLabel}
            aria-label={starLabel}
            aria-pressed={!!item.favorite}
          >
            {item.favorite ? <FaStar size={12} className="text-[var(--ui-warning)]" /> : <FaRegStar size={12} />}
          </button>
          <button
            type="button"
            className="library-tree-node-action"
            onClick={(e) => {
              e.stopPropagation();
              handleEditTags(item);
            }}
            title={tagsLabel}
            aria-label={tagsLabel}
          >
            <FaTag size={12} />
          </button>
          <button
            type="button"
            className="library-tree-node-action"
            onClick={(e) => {
              e.stopPropagation();
              handleDuplicate(item);
            }}
            title={duplicateFileLabel}
            aria-label={duplicateFileLabel}
          >
            <FaCopy size={12} />
          </button>
          <button
            type="button"
            className="library-tree-node-action"
            onClick={(e) => {
              e.stopPropagation();
              handleDownload(item);
            }}
            title={downloadFileLabel}
            aria-label={downloadFileLabel}
          >
            <FaDownload size={12} />
          </button>
          <button
            type="button"
            className="library-tree-node-action"
            onClick={(e) => {
              e.stopPropagation();
              handleRename(item);
            }}
            title={renameFileLabel}
            aria-label={renameFileLabel}
          >
            <FaPen size={12} />
          </button>
          <button
            type="button"
            className="library-tree-node-action danger"
            onClick={(e) => {
              e.stopPropagation();
              handleDelete(item);
            }}
            title={deleteFileLabel}
            aria-label={deleteFileLabel}
          >
            <FaTrash size={12} />
          </button>
        </div>
        {/* The same button a folder row has, for the same reason: the action
            strip above is display:none where there is no hover, which left a
            saved game's actions behind a long press that nothing advertises. */}
        <button
          type="button"
          className="library-tree-node-more"
          onClick={(event) => openButtonContextMenu(event, item)}
          title={moreFileActionsLabel}
          aria-label={moreFileActionsLabel}
          aria-haspopup="menu"
          aria-expanded={contextMenu?.itemId === item.id}
        >
          <FaEllipsisH size={14} />
        </button>
      </div>
    );
  };

  const renderFolderRow = (item: LibraryFolder, depth: number, allowChildren = true) => {
    const isExpanded = visibleExpandedFolderIds.has(item.id);
    const children = childrenMap.get(item.id) ?? [];
    const isSelected = visibleSelectedIds.has(item.id);
    const hasLoaded = activeAncestorIds.has(item.id);
    const hasDirtyLoaded = hasLoaded && loadedFileDirty;
    const named = { name: item.name };
    const toggleFolderLabel = isExpanded ? t('library.row.collapse', named) : t('library.row.expand', named);
    const selectFolderLabel = isSelected ? t('library.row.deselect', named) : t('library.row.select', named);
    const duplicateFolderLabel = t('library.row.duplicate', named);
    const exportFolderLabel = t('library.row.exportZip', named);
    const renameFolderLabel = t('library.row.rename', named);
    const deleteFolderLabel = t('library.row.delete', named);
    const moreFolderActionsLabel = t('library.row.more', named);
    return (
      <div key={item.id}>
        <div
          className={[
            'library-tree-node',
            isSelected ? 'selected' : '',
            activeFolderId === item.id ? 'selected' : '',
            hasLoaded ? 'has-loaded' : '',
            hasDirtyLoaded ? 'has-loaded-dirty' : '',
            dragOverId === item.id ? 'drop-target' : '',
          ].join(' ')}
          style={{ paddingLeft: libraryTreeIndent(depth) }}
          role="treeitem"
          aria-level={depth + 1}
          tabIndex={0}
          aria-selected={isSelected || activeFolderId === item.id}
          aria-expanded={allowChildren && children.length > 0 ? isExpanded : undefined}
          aria-label={t.plural(hasDirtyLoaded ? 'library.row.folderLabelUnsaved' : 'library.row.folderLabel', children.length, {
            name: item.name,
            count: children.length,
          })}
          data-library-row="folder"
          data-library-depth={depth}
          data-library-row-name={item.name}
          data-library-folder-loaded-dirty={hasDirtyLoaded ? 'true' : undefined}
          onClick={() => activateFolderRow(item)}
          onKeyDown={handleFolderRowKeyDown(item, isExpanded, children.length > 0, allowChildren)}
          onContextMenu={(event) => openContextMenu(event, item)}
          draggable
          onDragStart={handleItemDragStart(item.id)}
          onDragEnd={handleItemDragEnd}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDragOverId(item.id);
          }}
          onDragLeave={() => setDragOverId(null)}
          onDrop={handleDropOnFolder(item.id)}
        >
          <button
            type="button"
            className={['library-tree-node-arrow', isExpanded ? 'expanded' : ''].join(' ')}
            onClick={(e) => {
              e.stopPropagation();
              setExpandedFolderIds((prev) => {
                const next = new Set(prev);
                if (next.has(item.id)) next.delete(item.id);
                else next.add(item.id);
                return next;
              });
            }}
            title={toggleFolderLabel}
            aria-label={toggleFolderLabel}
          >
            <FaChevronRight size={12} />
          </button>
          <button
            type="button"
            className={[
              'library-tree-node-select',
              isSelected ? 'is-visible' : '',
            ].join(' ')}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleSelect(item.id);
            }}
            title={selectFolderLabel}
            aria-label={selectFolderLabel}
          >
            {isSelected ? <FaCheckSquare size={12} /> : <FaRegSquare size={12} />}
          </button>
          <span className="library-tree-node-icon">
            <FaFolderOpen size={12} />
          </span>
          <div className="library-tree-node-name" title={item.name}>{item.name}</div>
          <div className="library-tree-node-meta">{children.length}</div>
          <div className="library-tree-node-actions">
            <button
              type="button"
              className="library-tree-node-action"
              onClick={(e) => {
                e.stopPropagation();
                handleDuplicate(item);
              }}
              title={duplicateFolderLabel}
              aria-label={duplicateFolderLabel}
            >
              <FaCopy size={12} />
            </button>
            <button
              type="button"
              className="library-tree-node-action"
              onClick={(e) => {
                e.stopPropagation();
                void handleExportFolderZip(item);
              }}
              title={exportFolderLabel}
              aria-label={exportFolderLabel}
            >
              <FaDownload size={12} />
            </button>
            <button
              type="button"
              className="library-tree-node-action"
              onClick={(e) => {
                e.stopPropagation();
                handleRename(item);
              }}
              title={renameFolderLabel}
              aria-label={renameFolderLabel}
            >
              <FaPen size={12} />
            </button>
            <button
              type="button"
              className="library-tree-node-action danger"
              onClick={(e) => {
                e.stopPropagation();
                handleDelete(item);
              }}
              title={deleteFolderLabel}
              aria-label={deleteFolderLabel}
            >
              <FaTrash size={12} />
            </button>
          </div>
          <button
            type="button"
            className="library-tree-node-more"
            onClick={(event) => openButtonContextMenu(event, item)}
            title={moreFolderActionsLabel}
            aria-label={moreFolderActionsLabel}
            aria-haspopup="menu"
            aria-expanded={contextMenu?.itemId === item.id}
          >
            <FaEllipsisH size={14} />
          </button>
        </div>
        {allowChildren && isExpanded && children.length > 0 && (
          <div>
            {children.slice(0, limitFor(item.id)).map((child) =>
              isFolder(child) ? renderFolderRow(child, depth + 1, allowChildren) : renderFileRow(child, depth + 1)
            )}
            {renderShowMore(item.id, children.length, depth + 1)}
          </div>
        )}
      </div>
    );
  };

  const renderContextMenu = () => {
    if (!contextMenu) return null;
    const menuButtonClass = 'library-context-menu-item';
    const dangerMenuButtonClass = 'library-context-menu-item danger';

    return (
      <div
        ref={contextMenuRef}
        className="library-context-menu"
        style={{
          left: contextMenu.x,
          top: contextMenu.y,
          maxHeight: isMobile
            ? `calc(100dvh - ${contextMenu.y + 8}px - var(--mobile-tabbar-height) - env(safe-area-inset-bottom))`
            : `calc(100dvh - ${contextMenu.y + 8}px)`,
        }}
        role="menu"
        aria-label={t('library.menu.label')}
        onKeyDown={handleContextMenuKeyDown}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {!contextMenuItem ? (
          <button
            type="button"
            role="menuitem"
            className={menuButtonClass}
            onClick={() => runContextAction(() => handleCreateFolder())}
          >
            <FaPlus size={12} /> {t('library.menu.newFolder')}
          </button>
        ) : contextMenuSelection.size > 1 && contextMenuSelection.has(contextMenuItem.id) ? (
          <>
            <div className="library-context-menu-header">{t('library.menu.selected', { count: contextMenuSelection.size })}</div>
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(handleBulkDuplicate)}
            >
              <FaCopy size={12} /> {t('library.menu.duplicateSelected')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(() => void handleBulkExport())}
            >
              <FaDownload size={12} /> {t('library.menu.exportSelected')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(handleBulkReview)}
            >
              <FaTasks size={12} /> {t('library.menu.reviewSelected')}
            </button>
            <div className="library-context-menu-separator" />
            <button
              type="button"
              role="menuitem"
              className={dangerMenuButtonClass}
              onClick={() => runContextAction(handleBulkDelete)}
            >
              <FaTrash size={12} /> {t('library.menu.deleteSelected')}
            </button>
          </>
        ) : (
          <>
            {isFile(contextMenuItem) && (
              <button
                type="button"
                role="menuitem"
                className={menuButtonClass}
                onClick={() => runContextAction(() => void handleLoad(contextMenuItem))}
              >
                <FaPlay size={12} /> {t('library.menu.load')}
              </button>
            )}
            {isFolder(contextMenuItem) && (
              <button
                type="button"
                role="menuitem"
                className={menuButtonClass}
                onClick={() => runContextAction(() => handleCreateFolder(contextMenuItem.id))}
              >
                <FaPlus size={12} /> {t('library.menu.newFolderInside')}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(() => void queueForBatchReview(filesWithin([contextMenuItem.id])))}
            >
              <FaTasks size={12} /> {isFolder(contextMenuItem) ? t('library.menu.reviewFolder') : t('library.menu.addToBatch')}
            </button>
            {/* Starring and tagging a game were on the row's hover strip and
                nowhere else. That strip is display:none under `hover: none`,
                and this menu -- the only other way to a file's actions on a
                touch screen -- did not carry them, so on a phone the two were
                unreachable rather than merely hidden. */}
            {isFile(contextMenuItem) && (
              <button
                type="button"
                role="menuitem"
                className={menuButtonClass}
                onClick={() => runContextAction(() => handleToggleFavorite(contextMenuItem))}
              >
                {contextMenuItem.favorite
                  ? <><FaStar size={12} className="text-[var(--ui-warning)]" /> {t('library.menu.unstar')}</>
                  : <><FaRegStar size={12} /> {t('library.menu.star')}</>}
              </button>
            )}
            {isFile(contextMenuItem) && (
              <button
                type="button"
                role="menuitem"
                className={menuButtonClass}
                onClick={() => runContextAction(() => handleEditTags(contextMenuItem))}
              >
                <FaTag size={12} /> {t('library.menu.editTags')}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(() => handleRename(contextMenuItem))}
            >
              <FaPen size={12} /> {t('library.menu.rename')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(() => handleDuplicate(contextMenuItem))}
            >
              <FaCopy size={12} /> {t('library.menu.duplicate')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={menuButtonClass}
              onClick={() => runContextAction(() => {
                if (isFile(contextMenuItem)) handleDownload(contextMenuItem);
                else void handleExportFolderZip(contextMenuItem);
              })}
            >
              <FaDownload size={12} /> {isFile(contextMenuItem) ? t('library.menu.downloadSgf') : t('library.menu.exportFolder')}
            </button>
            {contextMenuItem.parentId && (
              <button
                type="button"
                role="menuitem"
                className={menuButtonClass}
                onClick={() => runContextAction(() => handleMoveToRoot(contextMenuItem))}
              >
                <FaArrowUp size={12} /> {t('library.menu.moveToRoot')}
              </button>
            )}
            <div className="library-context-menu-separator" />
            <button
              type="button"
              role="menuitem"
              className={dangerMenuButtonClass}
              onClick={() => runContextAction(() => handleDelete(contextMenuItem))}
            >
              <FaTrash size={12} /> {t('library.menu.delete')}
            </button>
          </>
        )}
      </div>
    );
  };

  if (!open) return null;

  const renderSection = (args: {
    title: string;
    open: boolean;
    onToggle: () => void;
    actions?: React.ReactNode;
    hideHeader?: boolean;
    wrapperClassName?: string;
    contentClassName?: string;
    children: React.ReactNode;
  }) => {
    const wrapperTone = args.open ? panelCardOpen : panelCardClosed;
    return (
      <div
        className={[
          panelCardBase,
          wrapperTone,
          args.wrapperClassName ?? '',
        ].join(' ')}
      >
        {!args.hideHeader && (
          <SectionHeader
            title={args.title}
            open={args.open}
            onToggle={args.onToggle}
            actions={args.actions}
          />
        )}
        {args.open ? (
          <div className={args.contentClassName ?? 'panel-section-content'}>
            {args.children}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {textDialog && <LibraryTextDialog dialog={textDialog} onClose={() => setTextDialog(null)} />}
      {confirmDialog && <LibraryConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />}
      {showOgsSync && (
        <OgsSyncModal
          items={items}
          onClose={() => setShowOgsSync(false)}
          onImport={handleOgsSyncImport}
          onReview={() => {
            setShowOgsSync(false);
            void queueForBatchReview(lastOgsImportRef.current);
          }}
        />
      )}
      <div className="fixed inset-0 bg-black/60 z-30 lg:hidden" onClick={onClose} />
      <MobilePanelRegion isMobile={isMobile} label={t('library.regionLabel')}>
      <div
        ref={panelRef}
        data-dropzone="library"
        data-layout-panel="library"
        {...(isMobile
          ? { role: 'tabpanel', id: MOBILE_TAB_PANEL_IDS.library, 'aria-labelledby': mobileTabId('library') }
          : {})}
        className={[
          'library-panel ui-panel border-r flex flex-col overflow-x-hidden relative',
          'fixed inset-y-0 left-0 z-40 w-full max-w-none sm:max-w-sm',
          'lg:static lg:z-auto',
          docked ? 'lg:max-w-none' : 'lg:w-80',
          isMobile ? 'flex-1 min-h-0 mobile-safe-bottom mobile-safe-inset' : '',
        ].join(' ')}
        style={docked && width ? { width } : undefined}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="ui-bar ui-bar-height ui-bar-pad relative border-b border-[var(--ui-border)] flex items-center gap-2">
          {/* Library is a tab in the mobile shell, reached and left the same way
              as Tree and Review, so it uses their back affordance rather than a
              dismiss cross — three sibling tabs should not need three different
              ways out. Docked on desktop it is a panel being closed, so the
              cross stays there. Shares RightPanel's classes so the two headers
              cannot drift; the tree-tab overrides on them are scoped to
              .mobile-panel-header, which this is not. */}
          {isMobile ? (
            <button
              type="button"
              className="mobile-panel-back h-11 min-h-11 min-w-11 shrink-0 px-3 flex items-center gap-2 rounded-md hover:bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition-colors"
              onClick={onClose}
              title={t('library.backToBoard')}
              aria-label={t('library.backToBoard')}
            >
              <FaChevronLeft size={12} aria-hidden="true" />
              <span className="mobile-panel-back-label text-sm font-medium">{t('library.board')}</span>
            </button>
          ) : (
            <button
              type="button"
              className={[
                showCloseButtonOnDesktop ? '' : 'lg:hidden',
                'h-9 w-9',
                'shrink-0 flex items-center justify-center rounded-lg hover:bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition-colors',
              ].join(' ')}
              onClick={onClose}
              title={t('library.close')}
              aria-label={t('library.close')}
            >
              <FaTimes />
            </button>
          )}
          <div className="text-sm font-semibold text-[var(--ui-text)]">{t('library.title')}</div>
          <div
            className={[
              'hidden sm:inline-flex px-2 py-0.5 rounded border text-[0.625rem] font-semibold uppercase tracking-wider',
              libraryFailed
                ? 'ui-danger-soft text-[var(--ui-danger)] border-[var(--ui-danger)]'
                : libraryStatus === 'saving'
                  ? 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)] border-[var(--ui-warning)]'
                  : !indexedDbAvailable
                    ? 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)] border-[var(--ui-warning)]'
                    : 'ui-success-soft text-[var(--ui-success)] border-[var(--ui-success)]',
            ].join(' ')}
            title={libraryStorageTitle}
            data-library-storage-badge="true"
          >
            {libraryStorageBadge}
          </div>
          <div className="flex flex-wrap items-center gap-1 ml-auto">
            <button
              type="button"
              className={`${headerActionClass} library-header-collapsible-action`}
              onClick={() => handleCreateFolder()}
              title={t('library.header.createFolder')}
              aria-label={t('library.header.createFolder')}
            >
              <FaPlus />
            </button>
            <button
              type="button"
              className={headerActionClass}
              onClick={handleSaveCurrent}
              disabled={!libraryReady}
              title={saveCurrentTitle}
              aria-label={loadedLibraryFile ? t('library.save.updateLoaded') : t('library.save.current')}
            >
              <FaSave />
            </button>
            <button
              type="button"
              className={`${headerActionClass} library-header-collapsible-action`}
              onClick={() => fileInputRef.current?.click()}
              title={t('library.header.import')}
              aria-label={t('library.header.import')}
            >
              <FaFolderOpen />
            </button>
            <button
              type="button"
              ref={headerMenuButtonRef}
              className={headerActionClass}
              onClick={() => setHeaderMenuOpen((prev) => !prev)}
              title={t('library.header.more')}
              aria-label={t('library.header.more')}
              aria-haspopup="menu"
              aria-expanded={headerMenuOpen}
            >
              <FaEllipsisH />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={libraryImportAccept}
              multiple
              onChange={(e) => {
                void handleImportFiles(e.target.files);
                // Allow another attempt with the same file after a failure.
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={backupInputRef}
              disabled={!hasLibrarySnapshot}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleRestoreBackup(e.target.files)}
              className="hidden"
            />
          </div>

          {headerMenuOpen && (
            <div
              ref={headerMenuRef}
              className="library-context-menu [&>button:disabled]:opacity-50"
              style={{
                position: 'absolute',
                right: 8,
                top: 'calc(100% - 4px)',
                left: 'auto',
                maxHeight: isMobile
                  ? 'calc(100dvh - var(--ui-bar-height) - var(--mobile-tabbar-height) - env(safe-area-inset-bottom) - 8px)'
                  : 'calc(100dvh - var(--ui-bar-height) - 8px)',
              }}
            role="menu"
            aria-label={t('library.header.more')}
            onKeyDown={handleHeaderMenuKeyDown}
            onPointerDown={(event) => event.stopPropagation()}
          >
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                onClick={() => runHeaderAction(() => handleCreateFolder())}
              >
                <FaPlus size={12} /> {t('library.header.createFolder')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                onClick={() => runHeaderAction(() => fileInputRef.current?.click())}
              >
                <FaFolderOpen size={12} /> {t('library.header.importFiles')}
              </button>
              <div className="library-context-menu-separator" />
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                disabled={!hasLibrarySnapshot}
                onClick={() => runHeaderAction(() => void handleExportLibraryZip())}
              >
                <FaFileArchive size={12} /> {t('library.header.exportZip')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                disabled={!hasLibrarySnapshot}
                onClick={() => runHeaderAction(() => setShowOgsSync(true))}
              >
                <FaCloudDownloadAlt size={12} /> {t('library.header.syncOgs')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                disabled={!hasLibrarySnapshot}
                onClick={() => runHeaderAction(handleBackupLibrary)}
              >
                <FaDownload size={12} /> {t('library.header.downloadBackup')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item"
                disabled={!hasLibrarySnapshot}
                onClick={() => runHeaderAction(() => backupInputRef.current?.click())}
              >
                <FaUpload size={12} /> {t('library.header.restoreBackup')}
              </button>
              <div className="library-context-menu-separator" />
              <button
                type="button"
                role="menuitem"
                className="library-context-menu-item danger"
                disabled={!hasLibrarySnapshot}
                onClick={() => runHeaderAction(handleClearLibrary)}
              >
                <FaTrash size={12} /> {t('library.header.clear')}
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="flex flex-col min-h-0">
            {!isSearching && <RecentGamesSection onOpen={(game) => void handleOpenRecentGame(game)} />}
            {renderSection({
              title: t('library.title'),
              open: true,
              onToggle: () => {},
              // The panel's own bar already says Library, and this is its only
              // section — collapsing it just blanked the panel, which the close
              // control does better. Both shells hide the repeated title.
              hideHeader: true,
              contentClassName: 'panel-section-content flex flex-col min-h-0 p-0',
              children: (
                <>
              <div className="panel-toolbar" data-library-toolbar="true">
                <div className="relative flex-1 min-w-[160px]">
                  <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 ui-text-faint text-xs" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('library.search')}
                    placeholder={t('library.searchPlaceholder')}
                    // Matching truncates past this anyway; stopping it at the
                    // input keeps a pasted record out of React state as well.
                    maxLength={MAX_SEARCH_QUERY_LENGTH}
                    data-library-search="true"
                    // The right padding clears the button below, which only
                    // exists while there is something to clear -- so an empty
                    // field was holding 36px for nothing, and holding it from
                    // the placeholder, which is the only text an empty field
                    // has. It cost the last word of "Search library…" once the
                    // touch font floor took the text to 16px.
                    className={[
                      'w-full ui-input border rounded pl-8 py-1 text-sm text-[var(--ui-text)] focus:border-[var(--ui-accent)]',
                      query ? 'pr-9' : 'pr-2',
                    ].join(' ')}
                  />
                  {query && (
                    <button
                      type="button"
                      className="library-search-clear absolute right-0 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label={t('library.clearSearch')}
                    >
                      <FaTimes aria-hidden="true" size={11} />
                    </button>
                  )}
                </div>
                <select
                  value={sortKey}
                  onChange={(e) => setSortKey(e.target.value)}
                  className="ui-input border rounded px-2 py-1 text-xs text-[var(--ui-text)]"
                  aria-label={t('library.sort.label')}
                  title={t('library.sort.title')}
                >
                  <option value="recent">{t('library.sort.recent')}</option>
                  <option value="name">{t('library.sort.name')}</option>
                  <option value="moves">{t('library.sort.moves')}</option>
                  <option value="size">{t('library.sort.size')}</option>
                </select>
                <button
                  type="button"
                  className="panel-icon-button"
                  onClick={() => setFavoritesOnly((prev) => !prev)}
                  aria-pressed={favoritesOnly}
                  title={favoritesOnly ? t('library.favorites.showAll') : t('library.favorites.only')}
                  aria-label={favoritesOnly ? t('library.favorites.showAll') : t('library.favorites.only')}
                  style={favoritesOnly ? { color: 'var(--ui-accent)' } : undefined}
                >
                  {favoritesOnly ? <FaStar size={12} className="text-[var(--ui-warning)]" /> : <FaRegStar size={12} />}
                </button>
                {availableTags.length > 0 && (
                  <select
                    value={activeTag ?? ''}
                    onChange={(e) => setActiveTag(e.target.value || null)}
                    className="ui-input border rounded px-2 py-1 text-xs text-[var(--ui-text)]"
                    aria-label={t('library.tagFilter')}
                    title={t('library.tagFilter')}
                  >
                    <option value="">{t('library.tagFilter.all')}</option>
                    {availableTags.map((tag) => (
                      <option key={tag} value={tag}>#{tag}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="panel-icon-button"
                  onClick={handleGoUp}
                  disabled={!activeFolderId}
                  title={t('library.parentFolder')}
                  aria-label={t('library.parentFolder')}
                >
                  <FaArrowUp size={12} />
                </button>
                <button
                  type="button"
                  className="panel-icon-button"
                  onClick={() => setCurrentFolderId(null)}
                  disabled={!activeFolderId}
                  title={activeFolderId ? t('library.rootFolder') : t('library.atRoot')}
                  aria-label={t('library.rootFolder')}
                >
                  <FaFolderOpen size={12} />
                </button>
                {/* The trail sat in a band of its own under a toolbar row that
                    was empty between the root button and the item count. It
                    reads as the same thing, so it shares the row. */}
                <nav
                  aria-label={t('library.path')}
                  className="flex min-w-0 max-w-full flex-nowrap items-center gap-1 whitespace-nowrap text-[0.6875rem] ui-text-faint"
                >
                  {/* Keep the static "Folder:" prefix anchored outside the scroll
                      container so scrolling deep paths to the right never clips it. */}
                  <span className="shrink-0">{t('library.folderLabel')}</span>
                  <div
                    ref={breadcrumbTrailRef}
                    className="library-breadcrumbs flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto overscroll-x-contain"
                  >
                    {isSearching || breadcrumbs.length === 0 ? (
                      <span>{currentFolderName}</span>
                    ) : (
                      breadcrumbs.map((crumb, index) => (
                        <button
                          key={crumb.id}
                          type="button"
                          className={[
                            'library-breadcrumb-button shrink-0 px-1.5 py-0.5 rounded hover:bg-[var(--ui-surface-2)]',
                            index === breadcrumbs.length - 1 ? 'font-semibold text-[var(--ui-text)]' : 'ui-text-faint',
                          ].join(' ')}
                          onClick={() => setCurrentFolderId(crumb.id)}
                          aria-label={t('library.openFolder', { name: crumb.name })}
                          aria-current={index === breadcrumbs.length - 1 ? 'location' : undefined}
                          title={crumb.name}
                        >
                          {index === 0 ? crumb.name : `/${crumb.name}`}
                        </button>
                      ))
                    )}
                  </div>
                </nav>
                {isDragging && (
                  <span className="ui-accent-soft border rounded px-2 py-0.5">
                    {t('library.dropHint')}
                  </span>
                )}
                <div className="ml-auto flex items-center gap-2 text-[0.6875rem] ui-text-faint">
                  <div>
                    {visibleSelectedIds.size > 0
                      ? t.plural('library.itemsShownSelected', sortedItems.length, {
                          count: sortedItems.length,
                          selected: visibleSelectedIds.size,
                        })
                      : t.plural('library.itemsShown', sortedItems.length, { count: sortedItems.length })}
                  </div>
                  {visibleSelectedIds.size > 0 ? (
                    <button
                      type="button"
                      className="library-select-all h-6 w-6 rounded hover:bg-[var(--ui-surface-2)] flex items-center justify-center"
                      onClick={handleClearSelection}
                      title={t('library.clearSelection')}
                      aria-label={t('library.clearSelection')}
                    >
                      <FaTimes size={12} />
                    </button>
                  ) : sortedItems.length > 0 ? (
                    <button
                      type="button"
                      className="library-select-all h-6 w-6 rounded hover:bg-[var(--ui-surface-2)] flex items-center justify-center"
                      onClick={handleSelectAll}
                      title={t('library.selectAll')}
                      aria-label={t('library.selectAll')}
                    >
                      <FaCheckSquare size={12} />
                    </button>
                  ) : null}
                </div>
              </div>
              {visibleSelectedIds.size > 0 && (
                <div className="panel-toolbar border-b border-[var(--ui-border)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]">
                  <button
                    type="button"
                    className={bulkActionClass}
                    onClick={handleBulkDuplicate}
                    title={t('library.menu.duplicateSelected')}
                    aria-label={t('library.menu.duplicateSelected')}
                  >
                    <FaCopy size={12} />
                  </button>
                  <button
                    type="button"
                    className={bulkActionClass}
                    onClick={() => void handleBulkExport()}
                    title={t('library.menu.exportSelected')}
                    aria-label={t('library.menu.exportSelected')}
                  >
                    <FaDownload size={12} />
                  </button>
                  <button
                    type="button"
                    className={bulkActionClass}
                    onClick={handleBulkReview}
                    title={t('library.menu.reviewSelected')}
                    aria-label={t('library.menu.reviewSelected')}
                  >
                    <FaTasks size={12} />
                  </button>
                  <button
                    type="button"
                    className={bulkDangerActionClass}
                    onClick={handleBulkDelete}
                    title={t('library.menu.deleteSelected')}
                    aria-label={t('library.menu.deleteSelected')}
                  >
                    <FaTrash size={12} />
                  </button>
                  <select
                    value={bulkMoveTarget}
                    onChange={(e) => setBulkMoveTarget(e.target.value)}
                    aria-label={t('library.moveSelectedTo')}
                    className="ml-1 ui-input border rounded px-2 py-1 text-xs text-[var(--ui-text)]"
                  >
                    <option value="">{t('library.moveTo')}</option>
                    <option value="root">{t('library.root')}</option>
                    {folderItems.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="panel-action-button"
                    onClick={handleBulkMove}
                    disabled={!bulkMoveTarget}
                    title={t('library.moveSelected')}
                    aria-label={t('library.moveSelected')}
                  >
                    {t('library.move')}
                  </button>
                </div>
              )}
              <div
                className={[
                  'library-tree panel-scroll-region',
                  isMobile ? 'max-h-[calc(100dvh-220px)]' : 'panel-compact-list',
                  dragOverRoot ? 'bg-[var(--ui-accent-soft)]' : '',
                ].join(' ')}
                role={hasTreeItems ? 'tree' : undefined}
                aria-label={hasTreeItems ? t('library.treeLabel') : undefined}
                aria-busy={libraryStatus === 'loading' || libraryStatus === 'saving'}
                aria-live={hasTreeItems ? undefined : 'polite'}
                onDragOver={handleRootDragOver}
                onDragLeave={handleRootDragLeave}
                onDrop={handleRootDrop}
                onContextMenu={(event) => {
                  if ((event.target as HTMLElement | null)?.closest?.('.library-tree-node')) return;
                  openContextMenu(event, null);
                }}
              >
                {libraryReady && isSearching ? (
                  sortedItems.length === 0 ? (
                    <div className="p-6 text-sm ui-text-faint">
                      <div className="font-semibold text-[var(--ui-text-muted)] mb-2">{t('library.noMatches')}</div>
                      <div>{t('library.noMatchesHint')}</div>
                    </div>
                  ) : (
                    <div>
                      {sortedItems.slice(0, limitFor('')).map((item) =>
                        isFolder(item) ? renderFolderRow(item, 0, false) : renderFileRow(item, 0)
                      )}
                      {renderShowMore('', sortedItems.length)}
                    </div>
                  )
                ) : libraryStatus === 'loading' ? (
                  <div className="p-6 text-sm ui-text-faint">
                    <div className="font-semibold text-[var(--ui-text-muted)] mb-2">{t('library.loadingTitle')}</div>
                    <div>{t('library.loadingBody')}</div>
                  </div>
                ) : libraryFailed ? (
                  <div className="p-6 text-sm ui-text-faint">
                    <div className="font-semibold text-[var(--ui-danger)] mb-2">{t('library.errorTitle')}</div>
                    <div>{libraryError ?? t('library.errorBody')}</div>
                    <button
                      type="button"
                      className="panel-action-button mt-3"
                      onClick={() => {
                        if (libraryStatus === 'readError') setLoadRetry(retry => retry + 1);
                        else setSaveRetry(retry => retry + 1);
                      }}
                    >
                      {t(libraryStatus === 'readError' ? 'library.retryLoad' : 'library.retrySave')}
                    </button>
                  </div>
                ) : items.length === 0 ? (
                  <div className="p-6 text-sm ui-text-faint">
                    <div className="font-semibold text-[var(--ui-text-muted)] mb-2">{t('library.emptyTitle')}</div>
                    <div>{t('library.emptyBody')}</div>
                    {/* The header's import button collapses out of sight below
                        430px of panel, so telling an empty library to "use the
                        import button" named a control a phone does not show.
                        The one state with nothing to act on is the one that
                        most needs something to press -- the storage-error
                        state above already works this way. */}
                    <button
                      type="button"
                      className="panel-action-button mt-3"
                      onClick={() => fileInputRef.current?.click()}
                      title={t('library.header.import')}
                      data-library-empty-import="true"
                    >
                      {t('library.header.importFiles')}
                    </button>
                  </div>
                ) : (
                  <div>
                    {(childrenMap.get(null) ?? []).slice(0, limitFor('')).map((item) =>
                      isFolder(item) ? renderFolderRow(item, 0) : renderFileRow(item, 0)
                    )}
                    {renderShowMore('', (childrenMap.get(null) ?? []).length)}
                  </div>
                )}
              </div>
              {items.length > 0 && (
                <div className="library-stats" aria-label={t('library.stats.label')}>
                  {libraryStatsText}
                </div>
              )}
                </>
              ),
            })}

          </div>
        </div>
      </div>
      {renderContextMenu()}
      </MobilePanelRegion>
    </>
  );
};
