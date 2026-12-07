import { readFileSync } from 'node:fs';

/*
 * The app's own stylesheets, applied to happy-dom, so a test can render a
 * component and ask what the cascade makes of it: is this hidden below that
 * width, does that element scroll, what colour is this text.
 *
 * What happy-dom can apply is the app's hand-written CSS. Tailwind's utilities
 * are generated at build time and are not here, and Tailwind's own at-rules
 * (`@import 'tailwindcss'`, `@custom-variant`) mean nothing to it, so those
 * are dropped and the `@layer` wrappers unwrapped -- the layers only order
 * the app's rules after Tailwind's, which are absent.
 *
 * happy-dom evaluates media queries when it computes a style and keeps that
 * style until the DOM changes, so set the viewport before rendering.
 *
 * The files are read rather than imported because Vitest hands a test an
 * empty string for any CSS import, `?raw` included.
 */

const STYLESHEETS = ['src/index.css', 'src/components/dashboard/dashboard.css'];

const unwrapLayers = (css: string): string => {
  let out = css.replace(/@import[^;]+;/g, '').replace(/@custom-variant[^;]+;/g, '');
  for (;;) {
    const at = out.search(/@layer\s+[\w-]+\s*\{/);
    if (at < 0) return out;
    const open = out.indexOf('{', at);
    let depth = 1;
    let index = open + 1;
    for (; index < out.length && depth > 0; index += 1) {
      if (out[index] === '{') depth += 1;
      else if (out[index] === '}') depth -= 1;
    }
    out = out.slice(0, at) + out.slice(open + 1, index - 1) + out.slice(index);
  }
};

/** Add the stylesheets to the document; returns a function that takes them out. */
export const applyAppStylesheets = (): (() => void) => {
  const style = document.createElement('style');
  style.dataset.appStylesheets = 'true';
  style.textContent = STYLESHEETS.map((path) => unwrapLayers(readFileSync(path, 'utf8'))).join('\n');
  document.head.appendChild(style);
  return () => style.remove();
};
