import { extractOgsGameId } from './ogs';
import { decodeSgfFromShareUrl, sgfShareFragment } from './shareLink';
import { parseBoardTextDiagram } from './boardTextDiagram';
import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';

export type PasteSgfSubmitResult = 'loaded' | 'cancelled' | 'failed';

type PasteSgfInputKind = 'diagram' | 'empty' | 'ogs' | 'sgf' | 'share' | 'text' | 'url';

type PasteSgfInputInfo = {
  kind: PasteSgfInputKind;
  gameId?: string;
  helper: string;
  submitStatus: string;
  errorStatus: string;
};

const looksLikeUrl = (text: string): boolean => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return true;
  return /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/|\?|#|$)/i.test(text);
};

export const getDirectGameImportText = (text: string | null | undefined): string | null => {
  const trimmed = text?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed.startsWith('(') || extractOgsGameId(trimmed)) return trimmed;
  // The app's own share link, dropped or pasted onto the page: only the Paste
  // dialog read it, so a drop said "Drop SGF text or an Online-Go game URL".
  return decodeSgfFromShareUrl(trimmed);
};

export const getPasteSgfInputInfo = (text: string, locale: AppLocaleId = 'en'): PasteSgfInputInfo => {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      kind: 'empty',
      helper: translate(locale, 'pasteInfo.empty.helper'),
      submitStatus: translate(locale, 'pasteInfo.empty.submit'),
      errorStatus: translate(locale, 'pasteInfo.empty.error'),
    };
  }

  if (trimmed.startsWith('(')) {
    return {
      kind: 'sgf',
      helper: translate(locale, 'pasteInfo.sgf.helper'),
      submitStatus: translate(locale, 'pasteInfo.sgf.submit'),
      errorStatus: translate(locale, 'pasteInfo.sgf.error'),
    };
  }

  if (sgfShareFragment(trimmed)) {
    return {
      kind: 'share',
      helper: translate(locale, 'pasteInfo.share.helper'),
      submitStatus: translate(locale, 'pasteInfo.sgf.submit'),
      errorStatus: translate(locale, 'toast.shareLinkUnreadable'),
    };
  }

  const gameId = extractOgsGameId(trimmed) ?? undefined;
  if (gameId) {
    return {
      kind: 'ogs',
      gameId,
      helper: translate(locale, 'pasteInfo.ogs.helper', { id: gameId }),
      submitStatus: translate(locale, 'pasteInfo.ogs.submit', { id: gameId }),
      errorStatus: translate(locale, 'pasteInfo.ogs.error', { id: gameId }),
    };
  }

  const diagram = parseBoardTextDiagram(trimmed);
  if (diagram) {
    return {
      kind: 'diagram',
      helper: translate(locale, 'pasteInfo.diagram.helper', { size: diagram.length }),
      submitStatus: translate(locale, 'pasteInfo.diagram.submit'),
      errorStatus: translate(locale, 'pasteInfo.diagram.error'),
    };
  }

  if (looksLikeUrl(trimmed)) {
    const isOgsUrl = /^(?:https?:\/\/)?(?:www\.|beta\.)?online-go\.com(?:\/|\?|#|$)/i.test(trimmed);
    return {
      kind: 'url',
      helper: translate(locale, isOgsUrl ? 'pasteInfo.ogsInvalid.helper' : 'pasteInfo.url.helper'),
      submitStatus: translate(locale, 'pasteInfo.text.submit'),
      errorStatus: translate(locale, 'pasteInfo.text.error'),
    };
  }

  return {
    kind: 'text',
    helper: translate(locale, 'pasteInfo.text.helper'),
    submitStatus: translate(locale, 'pasteInfo.text.submit'),
    errorStatus: translate(locale, 'pasteInfo.text.error'),
  };
};
