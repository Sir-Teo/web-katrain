// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';

const SHEETS = ['src/index.css', 'src/components/dashboard/dashboard.css'] as const;

const sheets = SHEETS.map((path) => ({ path, css: readFileSync(path, 'utf8') }));
const cascade = await appStylesheet();

/** Classes the app actually switches off, i.e. ones that style `:disabled`. */
const disabledClasses = (css: string): string[] =>
  [...new Set([...css.matchAll(/\.([a-z0-9_-]+):disabled/g)].map((m) => m[1]!))].sort();

const hovered = { ...DESKTOP, states: [':hover'] };

const element = (html: string): Element => {
  document.body.innerHTML = html;
  return document.body.querySelector('[data-subject]')!;
};

describe('hovering a control', () => {
  it('leaves a disabled control as it was', () => {
    for (const name of ['panel-action-button', 'analysis-command-bar__button', 'panel-icon-button']) {
      const button = element(`<button type="button" class="${name}" data-subject disabled>x</button>`);
      for (const property of ['background', 'color']) {
        expect(cascade.value(button, property, hovered), `${name} ${property}`)
          .toBe(cascade.value(button, property, DESKTOP));
      }
    }
  });

  it('keeps an active or danger control in its own colour', () => {
    // `:not()` takes its argument's specificity, so `.x:hover:not(:disabled)`
    // outweighed the `.x.active` and `.x.danger` rules written below it.
    // Measured in Chromium against the built stylesheet: hovering an active
    // analysis-command-bar toggle, an active manual-score method tab, or a
    // danger panel-action button turned all three from their accent or danger
    // colour to plain --ui-text. `:where()` contributes no specificity, so
    // source order decides again and the modifiers win.
    const cases: Array<[string, string]> = [
      ['<button type="button" class="analysis-command-bar__button active" data-subject>x</button>', 'var(--ui-accent)'],
      ['<div class="manual-score-method"><button type="button" class="active" data-subject>x</button></div>', 'var(--ui-accent)'],
      ['<button type="button" class="panel-action-button danger" data-subject>x</button>', 'var(--ui-danger)'],
    ];
    for (const [html, colour] of cases) {
      const control = element(html);
      expect(cascade.value(control, 'color', hovered), html).toBe(colour);
    }
  });
});

describe('code rule: hover rules on controls that can be disabled', () => {
  it('code rule: every hover rule whose class has a disabled state is guarded with :where(:not(:disabled))', () => {
    const offenders = sheets.flatMap(({ path, css }) =>
      disabledClasses(css).flatMap((cls) =>
        [...css.matchAll(new RegExp(`\\.${cls}(?:\\.[a-z-]+)?:hover(?!:where\\(:not\\(:disabled\\)\\))`, 'g'))]
          .map((m) => `${path}:${css.slice(0, m.index).split('\n').length} ${m[0]}`),
      ),
    );

    // The PWA install buttons are the exception the loop still allows: their
    // :disabled rule sets `filter: none`, undoing the only thing their hover
    // rule sets, and it is written after it at equal specificity.
    expect(offenders.filter((o) => !o.includes('pwa-install'))).toEqual([]);
  });

  it('code rule: no stylesheet guards a hover with a bare :not(:disabled)', () => {
    // The specificity trap the test above shows the effect of, for every
    // class rather than the three that were measured.
    const offenders = sheets
      .filter(({ css }) => /:hover:not\(:disabled\)/.test(css))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });

  it('code rule: the sweep finds the guards it is meant to be watching', () => {
    // Without this the two rules above pass on a stylesheet where the
    // pattern stopped occurring, including one a bad regex cannot see.
    const guards = sheets.reduce(
      (total, { css }) => total + (css.match(/:hover:where\(:not\(:disabled\)\)/g) ?? []).length,
      0,
    );

    expect(guards).toBeGreaterThanOrEqual(15);
  });
});
