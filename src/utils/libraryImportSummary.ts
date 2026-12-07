import { joinSentences, translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId } from '../types';
import { stripUnsafeFilenameControls } from './filename';
import { withFailureReason } from './importSummary';
import { PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE } from './photoBoard';
import { MAX_SGF_IMPORT_LABEL } from './sgfImportLimits';

export interface LibraryImportCounts {
  /** Everything added, files and folders alike; a ZIP can bring in folders. */
  importedEntries: number;
  /** Games, which is what the message counts. */
  importedFiles: number;
  openedPhotoBoard: boolean;
  skippedUnsupportedPhotoImages: number;
  skippedOversizedSgfFiles: number;
  skippedInvalidSgfFiles: number;
  /** Threw while being read: an unreadable file, a corrupt ZIP. */
  unreadableFiles: number;
  /** Recognized game entries rejected inside ZIPs, counted independently of loose files. */
  skippedArchiveGames?: number;
  /**
   * Imported files that held more than one game. Each became a folder named
   * after the file with its games inside (see `splitLibraryCollection`), so
   * the message says where they went.
   */
  collectionFiles?: number;
  /** The games those files held, all told. */
  collectionGames?: number;
  /** Keep just the first actionable example, not an unbounded list of errors. */
  firstFailure?: string;
}

interface LibraryImportReport {
  message: string;
  tone: 'success' | 'error' | 'info';
}


/**
 * What to tell someone after a drag-and-drop or file-picker import.
 *
 * This lives outside the panel because getting it wrong is invisible. Import
 * skips a file for four separate reasons and counts three of them, but the
 * message that runs when anything at all was imported -- the usual case --
 * mentioned only two: drop five SGFs with two over the size limit and it said
 * "Imported 3 files." and nothing else, even though the code had the number in
 * hand. Files that *threw* while being read were not counted at all, so a
 * corrupt ZIP could take its whole contents away in silence.
 *
 * Every count now has to appear in the message, which a test can check and a
 * reader can see at a glance.
 */
function describeImportCounts(counts: LibraryImportCounts, locale: AppLocaleId): LibraryImportReport {
  const {
    importedEntries,
    importedFiles,
    openedPhotoBoard,
    skippedUnsupportedPhotoImages,
    skippedOversizedSgfFiles,
    skippedInvalidSgfFiles,
    unreadableFiles,
    skippedArchiveGames = 0,
    collectionFiles = 0,
    collectionGames = 0,
  } = counts;

  const unreadable = translatePlural(locale, 'libraryImport.unreadable', unreadableFiles, { count: unreadableFiles });
  const skipped = [
    skippedUnsupportedPhotoImages > 0
      ? translatePlural(locale, 'libraryImport.skippedImages', skippedUnsupportedPhotoImages, { count: skippedUnsupportedPhotoImages })
      : null,
    skippedOversizedSgfFiles > 0
      ? translatePlural(locale, 'libraryImport.skippedOversized', skippedOversizedSgfFiles, {
          count: skippedOversizedSgfFiles,
          limit: MAX_SGF_IMPORT_LABEL,
        })
      : null,
    skippedInvalidSgfFiles > 0
      ? translatePlural(locale, 'libraryImport.skippedInvalid', skippedInvalidSgfFiles, { count: skippedInvalidSgfFiles })
      : null,
    skippedArchiveGames > 0
      ? translatePlural(locale, 'libraryImport.skippedArchive', skippedArchiveGames, { count: skippedArchiveGames })
      : null,
    unreadableFiles > 0 ? unreadable : null,
  ].filter((sentence): sentence is string => sentence !== null);

  // Not a skip: every game is stored, one Library game each. The sentence
  // says where they went, since they are not where the file was dropped.
  const collections =
    collectionFiles === 1
      ? collectionGames > 1
        ? translate(locale, 'libraryImport.collectionOne', { count: collectionGames })
        : translate(locale, 'libraryImport.collectionOneSeveral')
      : collectionFiles > 1
        ? translate(locale, 'libraryImport.collectionMany', { count: collectionFiles })
        : null;

  if (importedEntries === 0) {
    const failureKinds = [skippedUnsupportedPhotoImages, skippedOversizedSgfFiles, skippedInvalidSgfFiles, skippedArchiveGames, unreadableFiles]
      .filter((count) => count > 0).length;
    if (skippedArchiveGames > 0 || failureKinds > 1 || (openedPhotoBoard && failureKinds > 0)) {
      return {
        message: joinSentences(locale, [
          translate(locale, openedPhotoBoard ? 'libraryImport.openedPhoto' : 'libraryImport.noneImported'),
          ...skipped,
        ]),
        tone: 'error',
      };
    }
    if (openedPhotoBoard) return { message: translate(locale, 'libraryImport.openedPhoto'), tone: 'info' };
    if (skippedUnsupportedPhotoImages > 0) {
      return { message: PHOTO_BOARD_UNSUPPORTED_IMAGE_MESSAGE, tone: 'error' };
    }
    if (skippedOversizedSgfFiles > 0) {
      return {
        message: translatePlural(locale, 'libraryImport.tooLarge', skippedOversizedSgfFiles, {
          count: skippedOversizedSgfFiles,
          limit: MAX_SGF_IMPORT_LABEL,
        }),
        tone: 'error',
      };
    }
    if (skippedInvalidSgfFiles > 0) return { message: translate(locale, 'libraryImport.noValid'), tone: 'error' };
    if (unreadableFiles > 0) return { message: unreadable, tone: 'error' };
    return { message: translate(locale, 'libraryImport.nothing'), tone: 'info' };
  }

  const imported = translatePlural(
    locale,
    openedPhotoBoard ? 'libraryImport.importedWithPhoto' : 'libraryImport.imported',
    importedFiles,
    { count: importedFiles }
  );
  return {
    message: joinSentences(locale, [imported, ...skipped, collections]),
    // Losing files is not a success, and the empty case already says so.
    tone: skipped.length > 0 ? 'error' : 'success',
  };
}

/** A filename and recovery reason that fit a notification, with full counts above it. */
export function describeLibraryImportFailure(name: string, error: unknown, locale: AppLocaleId = 'en'): string {
  const cleanName = stripUnsafeFilenameControls(name);
  const label = cleanName.length > 120 ? `${cleanName.slice(0, 117)}…` : cleanName;
  const reason = error instanceof Error ? error.message.trim() : '';
  const shortReason = reason.length > 360 ? `${reason.slice(0, 357)}…` : reason;
  return withFailureReason(translate(locale, 'libraryImport.couldNotImport', { name: label }), new Error(shortReason));
}

export function describeLibraryImport(counts: LibraryImportCounts, locale: AppLocaleId = 'en'): LibraryImportReport {
  const report = describeImportCounts(counts, locale);
  if (counts.firstFailure) return { message: joinSentences(locale, [report.message, counts.firstFailure]), tone: 'error' };
  return report;
}
