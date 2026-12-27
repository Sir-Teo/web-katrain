import { useEffect } from 'react';
import { useStableCallback } from './useStableCallback';
import { mediaQueryMatches } from '../utils/mediaQuery';
import { overlayBackStack } from '../utils/overlayBackStack';
import { isComposingKeyEvent } from '../utils/keyboardComposition';

/**
 * Dismissal by the platform's back gesture, for overlays that handle Escape
 * themselves.
 *
 * This is the half of `useEscapeToClose` that has nothing to do with the
 * keyboard, split out because a few dialogs cannot use the Escape half. They
 * listen in the *capture* phase and stop the event, deliberately: Layout keeps
 * window-level Escape handlers for scoring mode and focus mode that do not
 * check `defaultPrevented`, so a bubble-phase listener would close the dialog
 * *and* drop out of scoring. Those dialogs were therefore written without
 * `useEscapeToClose` -- and silently lost the back gesture with it, which is
 * the one `overlayBackStack` exists to provide. A back press with them open did
 * what that module's own notes describe: left the page, and closed the app
 * outright when installed.
 *
 * Back is kept to coarse pointers. On Android it is how anything on top is
 * dismissed. On a desktop, back means navigate, and this app is often the only
 * page in its tab, so redefining it there would surprise for no gain.
 */
export function useBackGestureToClose(onClose: () => void, active = true): void {
  const close = useStableCallback(onClose);
  useEffect(() => {
    if (!active) return;
    if (!mediaQueryMatches('(pointer: coarse)')) return;
    const stack = overlayBackStack();
    if (!stack) return;
    const id = stack.open(close);
    return () => stack.release(id);
  }, [active, close]);
}

// Window listeners run oldest first, which closed the underlying dialog
// when a confirmation opened on top. Follow the back gesture's opening
// order, keeping that order even when a caller passes a new inline callback.
const escapeStack: Array<() => void> = [];

function handleEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || isComposingKeyEvent(event)) return;
  event.preventDefault();
  event.stopPropagation();
  escapeStack.at(-1)?.();
}

export function useEscapeToClose(onClose: () => void, active = true): void {
  const close = useStableCallback(onClose);
  useEffect(() => {
    if (!active) return;
    escapeStack.push(close);
    if (escapeStack.length === 1) window.addEventListener('keydown', handleEscape);
    return () => {
      escapeStack.splice(escapeStack.indexOf(close), 1);
      if (!escapeStack.length) window.removeEventListener('keydown', handleEscape);
    };
  }, [active, close]);

  useBackGestureToClose(onClose, active);
}
