import { readFileSync } from 'node:fs';
import postcss, { type AtRule, type ChildNode } from 'postcss';

/*
 * The app's own stylesheets in a happy-dom document, so a test can render a
 * component and ask what the browser would compute for it at a given window
 * size, pointer and motion preference -- rather than reading the CSS for a
 * line. Start the test file with `// @vitest-environment happy-dom`.
 *
 * happy-dom drops `@layer` blocks and knows nothing of Tailwind's at-rules, so
 * the sheets are prepared first: Tailwind's own at-rules go, and the layers are
 * unwrapped in cascade order (base, components, utilities, then unlayered
 * rules), which keeps their precedence for normal declarations. Tailwind's
 * utility classes are not generated: what a test sees is the app's own CSS.
 * Container queries are not evaluated (nothing is laid out), except by
 * `containerStyle`, which is told each container's width.
 */

export const APP_STYLESHEETS = ['src/index.css', 'src/components/dashboard/dashboard.css'] as const;

const TAILWIND_AT_RULES = new Set(['import', 'custom-variant', 'theme', 'plugin', 'source', 'utility', 'variant', 'apply', 'config', 'tailwind']);
const LAYER_ORDER = ['theme', 'base', 'components', 'utilities'];

/** A media query list's queries: `a, b` -> [`a`, `b`]; commas inside brackets stay. */
const splitQueryList = (params: string): string[] => {
  const queries: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < params.length; i += 1) {
    const char = params[i];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      queries.push(params.slice(start, i).trim());
      start = i + 1;
    }
  }
  queries.push(params.slice(start).trim());
  return queries.filter(Boolean);
};

const prepare = (css: string): string => {
  const root = postcss.parse(css);
  root.walkAtRules((rule) => {
    if (TAILWIND_AT_RULES.has(rule.name)) rule.remove();
  });
  // happy-dom applies `@media a, b` only when every query in the list
  // matches, where a browser needs one. The same block under each query on
  // its own, in place, reads the same to a browser and right to happy-dom.
  root.walkAtRules('media', (rule) => {
    const queries = splitQueryList(rule.params);
    if (queries.length < 2) return;
    let anchor: ChildNode = rule;
    for (const query of queries) {
      const copy = rule.clone({ params: query });
      anchor.after(copy);
      anchor = copy;
    }
    rule.remove();
  });
  const layered = new Map<string, ChildNode[]>();
  const unlayered: ChildNode[] = [];
  for (const node of [...root.nodes]) {
    if (node.type === 'atrule' && (node as AtRule).name === 'layer') {
      const layer = node as AtRule;
      if (!layer.nodes) continue; // `@layer a, b;` declares an order only
      const name = layer.params.trim();
      layered.set(name, [...(layered.get(name) ?? []), ...layer.nodes.map((child) => child.clone())]);
    } else {
      unlayered.push(node.clone());
    }
  }
  const names = [...LAYER_ORDER, ...[...layered.keys()].filter((name) => !LAYER_ORDER.includes(name))];
  const ordered = postcss.root();
  for (const name of names) ordered.append(...(layered.get(name) ?? []));
  ordered.append(...unlayered);
  return ordered.toString();
};

const prepared = new Map<string, string>();
const preparedSheet = (path: string): string => {
  let css = prepared.get(path);
  if (css === undefined) {
    css = prepare(readFileSync(path, 'utf8'));
    prepared.set(path, css);
  }
  return css;
};

type HappyDomWindow = Window & {
  happyDOM: {
    setViewport: (viewport: { width?: number; height?: number }) => void;
    settings: { device: { prefersReducedMotion: string; prefersColorScheme: string } };
  };
};

export type AppStyleEnvironment = {
  /** Window size; computed styles are taken at this size. Default 1280x800. */
  viewport?: { width: number; height: number };
  /** A touch screen: `(pointer: coarse)` and `(hover: none)` match. Default false. */
  touch?: boolean;
  /** `prefers-reduced-motion: reduce`. Default false. */
  reducedMotion?: boolean;
};

let installed: HTMLStyleElement[] = [];

/**
 * Put the app's stylesheets into the document and set the window up as asked.
 * Call before rendering: happy-dom caches computed styles until the DOM
 * changes, so a viewport change alone does not reach elements already read.
 * Returns a cleanup that takes the sheets out again.
 */
export function installAppStylesheets(environment: AppStyleEnvironment = {}): () => void {
  const win = window as unknown as HappyDomWindow;
  win.happyDOM.setViewport(environment.viewport ?? { width: 1280, height: 800 });
  win.happyDOM.settings.device.prefersReducedMotion = environment.reducedMotion ? 'reduce' : 'no-preference';
  Object.defineProperty(window.navigator, 'maxTouchPoints', {
    configurable: true,
    get: () => (environment.touch ? 5 : 0),
  });
  if (installed.length === 0) {
    installed = APP_STYLESHEETS.map((path) => {
      const style = document.createElement('style');
      style.dataset.appStylesheet = path;
      style.textContent = preparedSheet(path);
      document.head.appendChild(style);
      return style;
    });
  }
  return () => {
    for (const style of installed) style.remove();
    installed = [];
  };
}

/** A computed style property of an element, as the browser would report it. */
export const computed = (element: Element, property: string): string =>
  getComputedStyle(element).getPropertyValue(property).trim();

/**
 * A property of one of an element's pseudo-elements (`::-webkit-search-cancel-button`,
 * `::before`), which happy-dom does not compute: the value from the last rule
 * in the installed sheets that targets this pseudo-element on this element,
 * under media that match now. Source order decides; specificity is not weighed.
 */
export function pseudoElementStyle(element: Element, pseudo: string, property: string): string {
  let value = '';
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (window.matchMedia(rule.conditionText).matches) visit(rule.cssRules);
      } else if (rule instanceof CSSStyleRule) {
        const targets = rule.selectorText.split(',').map((selector) => selector.trim());
        const matches = targets.some(
          (selector) => selector.endsWith(pseudo) && element.matches(selector.slice(0, -pseudo.length) || '*'),
        );
        const declared = rule.style.getPropertyValue(property).trim();
        if (matches && declared) value = declared;
      }
    }
  };
  for (const style of installed) if (style.sheet) visit(style.sheet.cssRules);
  return value;
}

/**
 * A property happy-dom does not parse at all (`-webkit-touch-callout`), as
 * declared for an element: the value from the last rule in the installed
 * sheets' text whose selector matches the element, under media that match now.
 * Source order decides; specificity is not weighed.
 *
 * With `state` (`':active'`), only selectors naming that state count, and they
 * are matched as if the element were in it: happy-dom never is.
 */
export function declaredStyle(element: Element, property: string, state?: string): string {
  return lastDeclared(element, property, state);
}

/**
 * Whether a `@container` query holds, given the inline size of each named size
 * container: `boardcol (max-width: 940px)`, with `and` between conditions. A
 * query on an unnamed or unlisted container, or one this cannot read, does not.
 */
const containerQueryHolds = (params: string, containers: Record<string, number>): boolean => {
  const query = /^([A-Za-z_][\w-]*)\s+(.+)$/.exec(params.trim());
  if (!query) return false;
  const width = containers[query[1]!];
  if (width === undefined) return false;
  return query[2]!.split(/\s+and\s+/).every((condition) => {
    const bound = /^\((min|max)-width:\s*([\d.]+)px\)$/.exec(condition.trim());
    if (!bound) return false;
    const limit = Number(bound[2]);
    return bound[1] === 'max' ? width <= limit : width >= limit;
  });
};

/**
 * `declaredStyle` with container queries evaluated, which happy-dom does not
 * do (it lays nothing out): `containers` gives the inline size in px of each
 * named size container the element sits in, `{ boardcol: 909 }`.
 */
export function containerStyle(element: Element, property: string, containers: Record<string, number>): string {
  return lastDeclared(element, property, undefined, containers);
}

function lastDeclared(element: Element, property: string, state?: string, containers?: Record<string, number>): string {
  let value = '';
  const inMatchingMedia = (node: ChildNode): boolean => {
    for (let parent = node.parent as ChildNode | undefined; parent && parent.type === 'atrule'; parent = parent.parent as ChildNode | undefined) {
      const atRule = parent as AtRule;
      if (atRule.name === 'media' && !window.matchMedia(atRule.params).matches) return false;
      if (containers && atRule.name === 'container' && !containerQueryHolds(atRule.params, containers)) return false;
    }
    return true;
  };
  for (const style of installed) {
    postcss.parse(style.textContent ?? '').walkDecls(property, (declaration) => {
      const rule = declaration.parent;
      if (!rule || rule.type !== 'rule' || !inMatchingMedia(rule as ChildNode)) return;
      const matches = (rule as unknown as { selectors: string[] }).selectors.some((selector) => {
        if (state && !selector.includes(state)) return false;
        try {
          return element.matches(state ? selector.split(state).join('') : selector);
        } catch {
          return false;
        }
      });
      if (matches) value = declaration.value;
    });
  }
  return value;
}
