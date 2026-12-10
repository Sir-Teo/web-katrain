import { describe, expect, it } from 'vitest';
import { appStyleRules, rulesFor, type StyleRule } from './helpers/stylesheetRules';

/*
 * Stylesheet rules about the stylesheets themselves: they hold for every
 * rule, and no rendered component could show that a rule nobody renders is
 * guarded.
 */

const rules = appStyleRules();
const selectorParts = (rule: StyleRule) => rule.selector.split(',').map((p) => p.trim()).filter(Boolean);
const isHoverGuard = (context: string) => context.replace(/\s/g, '') === '@media(hover:hover)';

describe('hover styling is for pointers that hover', () => {
  it('stylesheet rule: parses the stylesheet it is checking', () => {
    expect(rules.length).toBeGreaterThan(500);
    expect(rules.some((r) => r.selector === 'body')).toBe(true);
    // Both stylesheets, not just the big one: the dashboard is the desktop
    // shell, which a tablet reaches with a finger at 1024x500 and up.
    expect(rules.some((r) => r.where.startsWith('src/components/dashboard/'))).toBe(true);
  });

  it('stylesheet rule: guards every hover selector in the file', () => {
    // A touch tap in Chrome puts :hover on what it hit and every ancestor, and
    // leaves it there until the next tap somewhere else -- measured on
    // .panel-section-header, which stayed in its hover fill after a tap so a
    // collapsed section read as a selected one.
    const unguarded = rules
      .filter((r) => selectorParts(r).some((p) => p.includes(':hover')))
      .filter((r) => !r.selector.includes('scrollbar'))
      .filter((r) => !r.context.some(isHoverGuard))
      .map((r) => `${r.selector} (${r.where})`);
    expect(unguarded, `unguarded hover rules:\n${unguarded.join('\n')}`).toEqual([]);
  });

  it('stylesheet rule: kept the keyboard half of the rules it split out of the guard', () => {
    // Splitting is what makes the blanket guard above safe: a rule that listed
    // :hover next to :focus-visible or a state class would otherwise have taken
    // the focus ring away from a tablet with a keyboard.
    const guarded = rules.filter((r) => r.context.some(isHoverGuard));
    // Nothing inside the guard may mention anything but hover...
    for (const rule of guarded) {
      for (const part of selectorParts(rule)) {
        expect(part, `${rule.selector} (${rule.where})`).toContain(':hover');
        expect(part, `${rule.selector} (${rule.where})`).not.toContain(':focus');
      }
    }
    // ...and the halves that were split off are still in the file.
    for (const selector of [
      ".settings-modal .settings-search-result[aria-selected='true']",
      '.move-tree-control-button.active',
      '.candidate-list-head .cl-detail-toggle.is-on',
      '.candidate-row:focus-visible',
      '.library-tree-node:focus-within .library-tree-node-actions',
    ]) {
      expect(rulesFor(selector).length, selector).toBeGreaterThan(0);
    }
  });

  it('stylesheet rule: leaves a scrollbar thumb unguarded, since no finger reaches one', () => {
    const thumbs = rules.filter((r) => r.selector.includes('scrollbar') && r.selector.includes(':hover'));
    expect(thumbs.length).toBeGreaterThan(0);
    for (const rule of thumbs) {
      expect(rule.context.some(isHoverGuard), `${rule.selector} (${rule.where})`).toBe(false);
    }
  });

});
