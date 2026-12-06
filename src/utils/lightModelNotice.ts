/**
 * The "Using the light model" card on the Review surfaces is shown on one
 * visit, not on every one.
 *
 * The first page load that would show it marks it seen; it stays up for the
 * rest of that visit (so it does not vanish between panel switches) unless
 * dismissed, and later visits leave it to Settings and the engine details.
 */
export const LIGHT_MODEL_NOTICE_KEY = 'web-katrain:light-model-notice:v1';

type NoticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

let noticeState: 'unknown' | 'showing' | 'hidden' = 'unknown';

/** Whether the card belongs on screen this visit; the first call decides. */
export function claimLightModelNotice(storage: NoticeStorage | null): boolean {
  if (noticeState === 'unknown') {
    let seen = false;
    try {
      seen = storage?.getItem(LIGHT_MODEL_NOTICE_KEY) === 'seen';
      if (!seen) storage?.setItem(LIGHT_MODEL_NOTICE_KEY, 'seen');
    } catch {
      // Without storage the card shows once per visit.
    }
    noticeState = seen ? 'hidden' : 'showing';
  }
  return noticeState === 'showing';
}

/** "Got it": gone for the rest of the visit too. */
export function dismissLightModelNotice(): void {
  noticeState = 'hidden';
}

/** For tests: forget this visit's decision. */
export function resetLightModelNoticeForTests(): void {
  noticeState = 'unknown';
}
