import { createFrameThrottle } from './animationFrame';
import { getVisualViewport } from './visualViewport';

/**
 * Fixed backdrops usually follow the layout viewport. Phone keyboards can
 * instead shrink and pan just the visual viewport. Restrict the dialog to
 * that rectangle without resizing the game or interfering with pinch zoom.
 */
export function trackDialogViewport(dialog: HTMLElement) {
  const host = dialog.parentElement;
  const viewport = getVisualViewport();
  if (!host?.matches('.fixed.inset-0') || !viewport) return;

  function reset() {
    if (!host?.hasAttribute('data-dialog-keyboard')) return;
    delete host.dataset.dialogKeyboard;
    host.style.removeProperty('--dialog-top');
    host.style.removeProperty('--dialog-height');
  }
  const update = () => {
    const height = Math.floor(viewport.height ?? window.innerHeight);
    const top = Math.max(0, Math.round(viewport.offsetTop ?? 0));
    if ((viewport.scale ?? 1) !== 1 || !Number.isFinite(top) || !(height > 0 && height < window.innerHeight - 1)) {
      reset();
      return;
    }
    host.dataset.dialogKeyboard = '';
    host.style.setProperty('--dialog-top', top + 'px');
    host.style.setProperty('--dialog-height', height + 'px');
    const field = document.activeElement;
    if (field instanceof HTMLElement && dialog.contains(field) && field.matches('input, textarea, [contenteditable]')) {
      field.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  };
  const frame = createFrameThrottle(update);
  update();
  viewport.addEventListener('resize', frame.schedule);
  viewport.addEventListener('scroll', frame.schedule);
  window.addEventListener('resize', frame.schedule);
  dialog.addEventListener('focusin', frame.schedule);
  return () => {
    frame.cancel();
    viewport.removeEventListener('resize', frame.schedule);
    viewport.removeEventListener('scroll', frame.schedule);
    window.removeEventListener('resize', frame.schedule);
    dialog.removeEventListener('focusin', frame.schedule);
    reset();
  };
}
