// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';

const sheet = await appStylesheet();

const control = (html: string): Element => {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
};

const cursor = (html: string) => sheet.value(control(html), 'cursor', DESKTOP);

describe('disabled control cursor', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('states the cursor once for every disabled control', () => {
    // Four component classes had answered this one at a time; the Tailwind
    // controls had no rule at all. The base rule is what makes the state read
    // the same whichever button it lands on.
    for (const html of [
      '<button type="button" disabled>Go</button>',
      '<input disabled>',
      '<select disabled></select>',
      '<textarea disabled></textarea>',
      '<button type="button" class="rounded-lg px-3 py-2 text-sm" disabled>Go</button>',
    ]) {
      expect(cursor(html), html).toBe('not-allowed');
    }
    expect(cursor('<button type="button">Go</button>')).not.toBe('not-allowed');
  });

  it('covers the roles that stand in for a disabled button', () => {
    // aria-disabled is how a menu item or tab says the same thing; :disabled
    // does not match them.
    for (const role of ['button', 'menuitem', 'tab']) {
      expect(cursor(`<div role="${role}" aria-disabled="true">x</div>`), role).toBe('not-allowed');
      expect(cursor(`<div role="${role}" aria-disabled="false">x</div>`), role).not.toBe('not-allowed');
    }
  });

  it('keeps it on the component buttons that style their own disabled state', () => {
    // These set a background or opacity in the same block as their cursor;
    // whichever rule wins there must still say not-allowed.
    for (const name of ['panel-icon-button', 'panel-action-button', 'analysis-command-bar__button', 'manual-score-launch']) {
      expect(cursor(`<button type="button" class="${name}" disabled>x</button>`), name).toBe('not-allowed');
      expect(cursor(`<button type="button" class="${name}">x</button>`), name).not.toBe('not-allowed');
    }
  });
});
