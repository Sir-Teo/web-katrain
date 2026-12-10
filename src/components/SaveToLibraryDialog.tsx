import React, { useRef, useState } from 'react';
import { FaSave, FaTimes } from 'react-icons/fa';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { formatLibraryFolderOptionLabel, type LibraryFolderOption } from '../utils/library';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { useT } from '../i18n/useT';

interface SaveToLibraryDialogProps {
  open: boolean;
  initialName: string;
  folderOptions: LibraryFolderOption[];
  initialFolderId: string | null;
  onClose: () => void;
  onSave: (name: string, folderId: string | null) => boolean | Promise<boolean>;
  returnFocus?: HTMLElement | null;
}

const NAME_INPUT_ID = 'save-to-library-name';
const FOLDER_SELECT_ID = 'save-to-library-folder';

export const SaveToLibraryDialog: React.FC<SaveToLibraryDialogProps> = ({
  open,
  initialName,
  folderOptions,
  initialFolderId,
  onClose,
  onSave,
  returnFocus,
}) => {
  const t = useT();
  const [name, setName] = useState(initialName);
  const [folderId, setFolderId] = useState<string | null>(initialFolderId);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmedName = name.trim();
  useEscapeToClose(onClose, open && !saving);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(open, { initialFocusRef: inputRef, returnFocus });

  if (!open) return null;

  const submit = async () => {
    if (!trimmedName || saving) return;
    setSaving(true);
    const saved = await onSave(trimmedName, folderId);
    if (saved) onClose();
    else setSaving(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-to-library-title"
        aria-busy={saving}
        className="ui-panel border rounded-lg shadow-xl w-full max-w-sm overflow-hidden"
      >
        <div className="ui-bar border-b border-[var(--ui-border)] px-4 py-3 flex items-center justify-between">
          <h2 id="save-to-library-title" className="text-base font-semibold text-[var(--ui-text)]">
            {t('saveCopy.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] not-disabled:hover:bg-[var(--ui-surface-2)] not-disabled:hover:text-[var(--ui-text)] disabled:cursor-wait disabled:opacity-50"
            aria-label={t('saveCopy.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="block space-y-1">
            <label htmlFor={NAME_INPUT_ID} className="block text-sm font-medium text-[var(--ui-text-muted)]">
              {t('library.dialog.name')}
            </label>
            <input
              id={NAME_INPUT_ID}
              ref={inputRef}
              disabled={saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (isComposingKeyEvent(event.nativeEvent)) return;
                if (event.key === 'Enter') {
                  // Or the same Enter reaches the button focus returns to.
                  event.preventDefault();
                  void submit();
                }
                if (event.key === 'Escape') onClose();
              }}
              placeholder={t('library.dialog.gameName')}
              className="min-h-11 w-full ui-input border rounded px-3 py-2 text-sm text-[var(--ui-text)] focus:border-[var(--ui-accent)] outline-none disabled:cursor-wait disabled:opacity-60 desktop-shell:min-h-0"
            />
          </div>
          <div className="block space-y-1">
            <label htmlFor={FOLDER_SELECT_ID} className="block text-sm font-medium text-[var(--ui-text-muted)]">
              {t('library.dialog.saveToFolder')}
            </label>
            <select
              id={FOLDER_SELECT_ID}
              disabled={saving}
              value={folderId ?? ''}
              onChange={(event) => setFolderId(event.target.value || null)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Escape') onClose();
              }}
              className="min-h-11 w-full ui-input border rounded px-3 py-2 text-sm text-[var(--ui-text)] focus:border-[var(--ui-accent)] outline-none disabled:cursor-wait disabled:opacity-60 desktop-shell:min-h-0"
            >
              <option value="">{t('library.root')}</option>
              {folderOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {formatLibraryFolderOptionLabel(option, t.locale)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {/* Wrap rather than overflow: with justify-end and nowrap these two
            buttons ran off the start edge once the reader enlarged their
            text — at 200% Cancel sat at x=-32, partly off-screen. */}
        <div className="ui-bar flex flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] px-4 py-3">
          <button
            type="button"
            className="min-h-11 rounded border border-[var(--ui-border)] bg-[var(--ui-surface-2)] px-4 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:brightness-110 disabled:cursor-wait disabled:opacity-50"
            onClick={onClose}
            disabled={saving}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="min-h-11 rounded px-4 text-sm font-semibold ui-accent-bg not-disabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void submit()}
            disabled={!trimmedName || saving}
          >
            <span className="inline-flex items-center gap-2">
              <FaSave aria-hidden="true" />
              {saving ? t('saveCopy.saving') : t('saveCopy.save')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

SaveToLibraryDialog.displayName = 'SaveToLibraryDialog';
