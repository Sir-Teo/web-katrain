import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile, optimize } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import postcss, { type Container } from 'postcss';

/*
 * The app's stylesheet as the browser gets it, and the cascade over it.
 *
 * A test asks what an element is given -- "on a short landscape phone the
 * strip is display: none, and it beats the utility on it" -- rather than how a
 * rule is spelled, so moving a rule, merging selectors or rewriting a value in
 * an equivalent form does not break it, and a rule that stops reaching the
 * element does.
 *
 * index.css goes through Tailwind as the build does (utilities generated from
 * the classes used in src/, @apply and @custom-variant expanded, then
 * optimized), and dashboard.css, which DesktopDashboard imports, follows it
 * unchanged. The cascade covers layers, !important, specificity, order,
 * @media and @container; it does not lay anything out or inherit values, so
 * it answers for declared properties on the element asked about. Run in a
 * DOM environment: selectors are matched with Element.matches.
 */

export interface Media {
  width: number;
  height: number;
  hover?: 'hover' | 'none';
  pointer?: 'fine' | 'coarse' | 'none';
  reducedMotion?: boolean;
  forcedColors?: boolean;
}

export const DESKTOP: Media = { width: 1440, height: 900, hover: 'hover', pointer: 'fine' };
export const PHONE: Media = { width: 390, height: 844, hover: 'none', pointer: 'coarse' };
/** A phone on its side: short enough for the app's short-landscape rules. */
export const PHONE_LANDSCAPE: Media = { width: 844, height: 390, hover: 'none', pointer: 'coarse' };

export interface StyleQuery extends Media {
  /** Inline size of each query container by name; `''` is the nearest unnamed one. */
  containers?: Record<string, number>;
  /** Ask about a pseudo-element of the element, e.g. `'::-webkit-outer-spin-button'`. */
  pseudo?: string;
  /** Pseudo-classes to treat as holding, e.g. `[':hover']`. */
  states?: string[];
}

export interface Cascaded {
  value: string;
  important: boolean;
}

export interface AppStylesheet {
  /** What the cascade gives `property` on `element`, or undefined when no rule sets it. */
  cascaded(element: Element, property: string, query: StyleQuery): Cascaded | undefined;
  /** The value alone. */
  value(element: Element, property: string, query: StyleQuery): string | undefined;
  /** Every declaration that reached the element, the winner last: for a failing test. */
  explain(element: Element, property: string, query: StyleQuery): string[];
}

type Condition = (query: StyleQuery) => boolean;

interface Entry {
  selectors: { text: string; specificity: number }[];
  value: string;
  important: boolean;
  layer: number;
  order: number;
  when: Condition[];
}

const ROOT = process.cwd();
const INDEX_CSS = resolve(ROOT, 'src/index.css');
const DASHBOARD_CSS = resolve(ROOT, 'src/components/dashboard/dashboard.css');

const builtCss = async (): Promise<string> => {
  const compiler = await compile(readFileSync(INDEX_CSS, 'utf8'), {
    base: resolve(ROOT, 'src'),
    onDependency: () => undefined,
  });
  const scanner = new Scanner({ sources: [{ base: resolve(ROOT, 'src'), pattern: '**/*', negated: false }] });
  const index = optimize(compiler.build(scanner.scan()), { minify: false }).code;
  return `${index}\n${readFileSync(DASHBOARD_CSS, 'utf8')}`;
};

let loaded: Promise<AppStylesheet> | null = null;

/** The stylesheet, built once per test file. */
export const appStylesheet = (): Promise<AppStylesheet> => {
  loaded ??= builtCss().then(cascadeOver);
  return loaded;
};

// --- media and container conditions -----------------------------------------

const px = (value: string): number => {
  const match = /^(-?[\d.]+)(px|rem|em)?$/.exec(value.trim());
  if (!match) throw new Error(`cannot read a length from "${value}"`);
  const n = Number(match[1]);
  return match[2] === 'rem' || match[2] === 'em' ? n * 16 : n;
};

const splitTopLevel = (text: string, separator: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
};

/** One `(feature: value)` or `(feature <= value)` against a size and the media flags. */
const feature = (text: string, size: { width: number; height: number }, query: StyleQuery): boolean => {
  const inner = text.trim().replace(/^\(|\)$/g, '').trim();
  const range = /^(width|height)\s*(<=|>=|<|>|=)\s*(.+)$/.exec(inner);
  if (range) {
    const actual = size[range[1] as 'width' | 'height'];
    const limit = px(range[3]!);
    switch (range[2]) {
      case '<=': return actual <= limit;
      case '>=': return actual >= limit;
      case '<': return actual < limit;
      case '>': return actual > limit;
      default: return actual === limit;
    }
  }
  const [name, raw] = inner.split(':').map((part) => part.trim()) as [string, string | undefined];
  switch (name) {
    case 'min-width': return size.width >= px(raw!);
    case 'max-width': return size.width <= px(raw!);
    case 'min-height': return size.height >= px(raw!);
    case 'max-height': return size.height <= px(raw!);
    case 'orientation': return raw === (size.height >= size.width ? 'portrait' : 'landscape');
    case 'hover':
    case 'any-hover': return raw === undefined ? query.hover === 'hover' : (query.hover ?? 'hover') === raw;
    case 'pointer':
    case 'any-pointer': return raw === undefined ? query.pointer !== 'none' : (query.pointer ?? 'fine') === raw;
    case 'prefers-reduced-motion': return raw === 'reduce' ? Boolean(query.reducedMotion) : !query.reducedMotion;
    case 'forced-colors': return raw === 'active' ? Boolean(query.forcedColors) : !query.forcedColors;
    case 'prefers-color-scheme': return raw === 'dark';
    case 'display-mode': return raw === 'browser';
    default: throw new Error(`no answer for the media feature "${inner}"`);
  }
};

const mediaCondition = (params: string): Condition => {
  const queries = splitTopLevel(params, ',');
  return (query) =>
    queries.some((text) => {
      let rest = text.trim();
      let negate = false;
      if (/^not\s/i.test(rest)) {
        negate = true;
        rest = rest.slice(4).trim();
      }
      rest = rest.replace(/^only\s+/i, '');
      const parts = rest.split(/\s+and\s+/i);
      const holds = parts.every((part) => {
        if (/^(all|screen)$/i.test(part)) return true;
        if (/^print$/i.test(part)) return false;
        return feature(part, query, query);
      });
      return negate ? !holds : holds;
    });
};

const containerCondition = (params: string): Condition => {
  const match = /^([a-zA-Z_][\w-]*)?\s*(.*)$/.exec(params.trim())!;
  const name = match[1] ?? '';
  const conditions = match[2]!.split(/\s+and\s+/i);
  return (query) => {
    const width = query.containers?.[name];
    if (width === undefined) return false;
    return conditions.every((part) => feature(part, { width, height: Number.POSITIVE_INFINITY }, query));
  };
};

// --- selectors ----------------------------------------------------------------

const LEGACY_PSEUDO_ELEMENTS = /:(before|after|first-line|first-letter)$/;

/** Selector specificity as one comparable number (ids, classes, types). */
export const specificity = (selector: string): number => {
  let ids = 0;
  let classes = 0;
  let types = 0;
  let i = 0;
  const s = selector;
  const ident = () => {
    let out = '';
    while (i < s.length) {
      const ch = s[i]!;
      if (ch === '\\') {
        out += s.slice(i, i + 2);
        i += 2;
      } else if (/[\w-]/.test(ch) || ch.charCodeAt(0) > 127) {
        out += ch;
        i += 1;
      } else {
        break;
      }
    }
    return out;
  };
  const argument = () => {
    // s[i] is '('; returns the text inside the matching ')'.
    let depth = 0;
    const start = i + 1;
    for (; i < s.length; i++) {
      if (s[i] === '(') depth += 1;
      else if (s[i] === ')' && --depth === 0) break;
    }
    i += 1;
    return s.slice(start, i - 1);
  };
  const maxOf = (list: string) => Math.max(0, ...splitTopLevel(list, ',').map(specificity));
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '#') {
      i += 1;
      ident();
      ids += 1;
    } else if (ch === '.') {
      i += 1;
      ident();
      classes += 1;
    } else if (ch === '[') {
      while (i < s.length && s[i] !== ']') {
        if (s[i] === '"' || s[i] === "'") {
          const quote = s[i];
          i += 1;
          while (i < s.length && s[i] !== quote) i += 1;
        }
        i += 1;
      }
      i += 1;
      classes += 1;
    } else if (ch === ':') {
      const element = s[i + 1] === ':';
      i += element ? 2 : 1;
      const name = ident().toLowerCase();
      const args = s[i] === '(' ? argument() : null;
      if (element || ['before', 'after', 'first-line', 'first-letter'].includes(name)) {
        types += 1;
      } else if (name === 'where') {
        // contributes nothing
      } else if (['is', 'not', 'has', 'matches', '-webkit-any'].includes(name) && args !== null) {
        const n = maxOf(args);
        ids += Math.floor(n / 1_000_000);
        classes += Math.floor(n / 1000) % 1000;
        types += n % 1000;
      } else {
        classes += 1;
      }
    } else if (ch === '*') {
      i += 1;
    } else if (/[\w-]/.test(ch) || ch === '\\') {
      ident();
      types += 1;
    } else {
      i += 1;
    }
  }
  return ids * 1_000_000 + classes * 1000 + types;
};

/** The pseudo-element a selector ends in, if any, and the selector without it. */
const pseudoElementOf = (selector: string): { base: string; pseudo: string | null } => {
  const modern = /::([\w-]+)$/.exec(selector);
  if (modern) return { base: selector.slice(0, modern.index) || '*', pseudo: `::${modern[1]}` };
  const legacy = LEGACY_PSEUDO_ELEMENTS.exec(selector);
  if (legacy) return { base: selector.slice(0, legacy.index) || '*', pseudo: `::${legacy[1]}` };
  return { base: selector, pseudo: null };
};

/*
 * happy-dom remembers what `matches` answered for an element and selector,
 * and forgets only when that element changes -- not when an ancestor does, so
 * `:root[data-ui-density='large'] .x` kept its answer after the attribute
 * was set. A selector made unique per lookup never meets a stale answer.
 */
let lookup = 0;

const matches = (element: Element, selector: string, query: StyleQuery): boolean => {
  const { base, pseudo } = pseudoElementOf(selector);
  if (pseudo !== (query.pseudo ?? null)) return false;
  let text = base;
  for (const state of query.states ?? []) {
    text = text.split(state).join('');
  }
  try {
    return element.matches(`${text}:not([data-cascade-lookup="${lookup}"])`);
  } catch {
    return false;
  }
};

// --- shorthands ----------------------------------------------------------------

const BOX_SIDES = ['top', 'right', 'bottom', 'left'] as const;

const boxValue = (value: string, side: number): string => {
  const parts = splitTopLevel(value.replace(/\s+/g, ' '), ' ');
  const [a, b = a, c = a, d = b] = parts;
  return [a, b, c, d][side]!;
};

const pairValue = (value: string, second: boolean): string => {
  const parts = splitTopLevel(value.replace(/\s+/g, ' '), ' ');
  return second ? parts[1] ?? parts[0]! : parts[0]!;
};

/** For a longhand, the shorthands that also set it and how to read it out of them. */
const SHORTHANDS: Record<string, Array<[string, (value: string) => string]>> = {};
for (const box of ['padding', 'margin']) {
  BOX_SIDES.forEach((side, index) => {
    const axis = side === 'top' || side === 'bottom' ? 'block' : 'inline';
    const start = side === 'top' || side === 'left';
    SHORTHANDS[`${box}-${side}`] = [
      [box, (value) => boxValue(value, index)],
      [`${box}-${axis}`, (value) => pairValue(value, !start)],
      [`${box}-${axis}-${start ? 'start' : 'end'}`, (value) => value],
    ];
  });
}
BOX_SIDES.forEach((side, index) => {
  const axis = side === 'top' || side === 'bottom' ? 'block' : 'inline';
  const start = side === 'top' || side === 'left';
  SHORTHANDS[side] = [
    ['inset', (value) => boxValue(value, index)],
    [`inset-${axis}`, (value) => pairValue(value, !start)],
    [`inset-${axis}-${start ? 'start' : 'end'}`, (value) => value],
  ];
});
SHORTHANDS['overflow-x'] = [['overflow', (value) => pairValue(value, false)]];
SHORTHANDS['overflow-y'] = [['overflow', (value) => pairValue(value, true)]];
SHORTHANDS['row-gap'] = [['gap', (value) => pairValue(value, false)]];
SHORTHANDS['column-gap'] = [['gap', (value) => pairValue(value, true)]];

// --- the cascade -----------------------------------------------------------------

const compareKeys = (a: number[], b: number[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
};

const cascadeOver = (css: string): AppStylesheet => {
  const byProperty = new Map<string, Entry[]>();
  const layers: string[] = [];
  let order = 0;
  let anonymous = 0;

  const layerRank = (name: string): number => {
    if (!layers.includes(name)) layers.push(name);
    return layers.indexOf(name);
  };

  const walk = (container: Container, layer: string | null, when: Condition[]) => {
    container.each((node) => {
      if (node.type === 'atrule') {
        const name = node.name.toLowerCase();
        if (name === 'layer') {
          const qualify = (part: string) => (layer ? `${layer}.${part}` : part);
          if (!node.nodes) {
            for (const part of node.params.split(',')) layerRank(qualify(part.trim()));
            return;
          }
          const full = qualify(node.params.trim() || `anonymous-${anonymous++}`);
          layerRank(full);
          walk(node, full, when);
        } else if (name === 'media') {
          walk(node, layer, [...when, mediaCondition(node.params)]);
        } else if (name === 'container') {
          walk(node, layer, [...when, containerCondition(node.params)]);
        } else if (name === 'supports') {
          walk(node, layer, when);
        }
        // @keyframes, @font-face, @property and the like style no element.
        return;
      }
      if (node.type !== 'rule') return;
      const selectors = node.selectors.map((text) => ({ text, specificity: specificity(text) }));
      node.each((child) => {
        if (child.type === 'rule' || child.type === 'atrule') {
          throw new Error(`nested CSS under "${node.selector}" is not flattened`);
        }
        if (child.type !== 'decl') return;
        const property = child.prop.startsWith('--') ? child.prop : child.prop.toLowerCase();
        const entry: Entry = {
          selectors,
          value: child.value.trim(),
          important: Boolean(child.important),
          layer: layer === null ? Number.POSITIVE_INFINITY : layerRank(layer),
          order: order++,
          when,
        };
        const list = byProperty.get(property);
        if (list) list.push(entry);
        else byProperty.set(property, [entry]);
      });
    });
  };

  walk(postcss.parse(css), null, []);

  /** Every declaration of `property` that reaches `element`, losers first. */
  const candidates = (element: Element, property: string, query: StyleQuery) => {
    if (!element) throw new Error(`asked for ${property} on no element`);
    lookup += 1;
    const sources: Array<[Entry[], (value: string) => string]> = [[byProperty.get(property) ?? [], (value) => value]];
    for (const [shorthand, read] of SHORTHANDS[property] ?? []) sources.push([byProperty.get(shorthand) ?? [], read]);

    const found: Array<{ key: number[]; value: string; important: boolean; selector: string }> = [];
    for (const [entries, read] of sources) {
      for (const entry of entries) {
        if (!entry.when.every((holds) => holds(query))) continue;
        let spec = -1;
        let selector = '';
        for (const candidate of entry.selectors) {
          if (candidate.specificity > spec && matches(element, candidate.text, query)) {
            spec = candidate.specificity;
            selector = candidate.text;
          }
        }
        if (spec < 0) continue;
        // Normal declarations: later layers win and unlayered ones beat all
        // layers. Important ones reverse the layer order.
        const key = entry.important
          ? [1, -entry.layer, spec, entry.order]
          : [0, entry.layer, spec, entry.order];
        found.push({ key, value: read(entry.value), important: entry.important, selector });
      }
    }
    return found.sort((a, b) => compareKeys(a.key, b.key));
  };

  const cascaded = (element: Element, property: string, query: StyleQuery): Cascaded | undefined => {
    const winner = candidates(element, property, query).at(-1);
    return winner ? { value: winner.value, important: winner.important } : undefined;
  };

  return {
    cascaded,
    value: (element, property, query) => cascaded(element, property, query)?.value,
    explain: (element, property, query) =>
      candidates(element, property, query).map(({ selector, value, important }) =>
        `${selector} { ${property}: ${value}${important ? ' !important' : ''} }`),
  };
};

// --- lengths --------------------------------------------------------------------

/**
 * A length the cascade gives `element`, in px. Custom properties are looked up
 * on the element and then its ancestors, as they inherit, so Tailwind's
 * `calc(var(--spacing) * 11)` reads as 44. Only px, rem, em and plain numbers
 * are understood: a percentage or viewport unit depends on layout and throws.
 */
export const lengthPx = (
  sheet: AppStylesheet,
  element: Element,
  property: string,
  query: StyleQuery,
): number | undefined => {
  const raw = sheet.value(element, property, query);
  if (raw === undefined) return undefined;

  const custom = (name: string): string | undefined => {
    for (let el: Element | null = element; el; el = el.parentElement) {
      const found = sheet.value(el, name, query);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  let text = raw;
  for (let guard = 0; /var\(/.test(text); guard += 1) {
    if (guard > 20) throw new Error(`custom properties in "${raw}" do not resolve`);
    text = text.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, name: string, fallback?: string) => {
      const found = custom(name) ?? fallback;
      if (found === undefined) throw new Error(`${name} is not set for "${raw}"`);
      return found;
    });
  }

  const tokens = text.replace(/calc\(/g, '(').match(/-?\d*\.?\d+[a-z%]*|[-+*/()]/gi) ?? [];
  let i = 0;
  const atom = (): number => {
    const token = tokens[i++];
    if (token === '(') {
      const value = sum();
      i += 1;
      return value;
    }
    const match = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(token ?? '');
    if (!match) throw new Error(`cannot read a length from "${raw}"`);
    const n = Number(match[1]);
    if (match[2] === '' || match[2] === 'px') return n;
    if (match[2] === 'rem' || match[2] === 'em') return n * 16;
    throw new Error(`"${raw}" depends on layout (${match[2]})`);
  };
  const product = (): number => {
    let value = atom();
    while (tokens[i] === '*' || tokens[i] === '/') value = tokens[i++] === '*' ? value * atom() : value / atom();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[i] === '+' || tokens[i] === '-') value = tokens[i++] === '+' ? value + product() : value - product();
    return value;
  };
  return sum();
};
