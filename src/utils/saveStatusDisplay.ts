import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';
import { AUTO_SAVE_MAX_LABEL } from './autoSave';

export type AutoSaveStatus = {
  state: 'pending' | 'saved' | 'failed' | 'too-large';
  savedAt?: number;
};

type SaveStatusDisplayState = AutoSaveStatus['state'] | 'dirty';

interface SaveStatusDisplay {
  state: SaveStatusDisplayState;
  label: string;
  compactLabel: string;
  detail?: string;
  title: string;
  tone: 'warning' | 'success' | 'danger' | 'accent';
  role: 'status' | 'alert';
  ariaLive: 'polite' | 'assertive';
}

function formatSaveStatusTime(savedAt: number): string {
  return new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function getSaveStatusDisplay(
  unsavedChanges: boolean,
  autoSaveStatus: AutoSaveStatus | null = null,
  locale: AppLocaleId = 'en',
): SaveStatusDisplay | null {
  if (!unsavedChanges) return null;

  if (!autoSaveStatus) {
    return {
      state: 'dirty',
      label: translate(locale, 'bottomBar.save.unsaved'),
      compactLabel: translate(locale, 'bottomBar.save.unsaved'),
      title: translate(locale, 'bottomBar.save.unsavedTitle'),
      tone: 'warning',
      role: 'status',
      ariaLive: 'polite',
    };
  }

  if (autoSaveStatus.state === 'pending') {
    return {
      state: 'pending',
      label: translate(locale, 'bottomBar.save.pending'),
      compactLabel: translate(locale, 'bottomBar.save.pendingShort'),
      title: translate(locale, 'bottomBar.save.pendingTitle'),
      tone: 'accent',
      role: 'status',
      ariaLive: 'polite',
    };
  }

  if (autoSaveStatus.state === 'saved') {
    const detail = autoSaveStatus.savedAt ? formatSaveStatusTime(autoSaveStatus.savedAt) : undefined;
    return {
      state: 'saved',
      label: translate(locale, 'bottomBar.save.saved'),
      // Keep the compact badge short and fixed-width; the save time stays in
      // the detail/title so narrow bottom bars never clip it mid-string.
      compactLabel: translate(locale, 'bottomBar.save.savedShort'),
      detail,
      title: detail
        ? translate(locale, 'bottomBar.save.savedAtTitle', { time: detail })
        : translate(locale, 'bottomBar.save.savedTitle'),
      tone: 'success',
      role: 'status',
      ariaLive: 'polite',
    };
  }

  if (autoSaveStatus.state === 'too-large') {
    return {
      state: 'too-large',
      label: translate(locale, 'bottomBar.save.tooLarge'),
      compactLabel: translate(locale, 'bottomBar.save.tooLargeShort'),
      title: translate(locale, 'toast.autoSaveTooLarge', { max: AUTO_SAVE_MAX_LABEL }),
      tone: 'warning',
      role: 'alert',
      ariaLive: 'assertive',
    };
  }

  return {
    state: 'failed',
    label: translate(locale, 'bottomBar.save.failed'),
    compactLabel: translate(locale, 'bottomBar.save.failedShort'),
    title: translate(locale, 'bottomBar.save.failedTitle'),
    tone: 'danger',
    role: 'alert',
    ariaLive: 'assertive',
  };
}
