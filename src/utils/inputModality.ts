/**
 * Whether the person last used a pointer (mouse, pen, finger) or the keyboard.
 *
 * `:focus-visible` cannot answer this for a focus set from code: with nothing
 * focused before, browsers call it keyboard focus even after a tap.
 */
let pointerWasLast = false;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerWasLast = true; }, { capture: true, passive: true });
  window.addEventListener('keydown', (event) => {
    if (!MODIFIER_KEYS.has(event.key)) pointerWasLast = false;
  }, { capture: true });
}

export const lastInputWasPointer = (): boolean => pointerWasLast;
