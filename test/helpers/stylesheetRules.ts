import { readFileSync } from 'node:fs';

/*
 * The app's stylesheets as rules: selector, the at-rules around it, and its
 * declarations. For the few stylesheet rules no DOM in a unit test can apply
 * -- browser-specific pseudo-elements, print media, container queries -- and
 * for rules about the stylesheets themselves (every hover rule is guarded).
 * Anything happy-dom can apply is better asked of a rendered element through
 * `applyAppStylesheets` (appStylesheet.ts).
 *
 * Written here rather than imported from the build so a test does not share a
 * bug with the thing it checks; a stylesheet is brace-nested and
 * comment-bearing, and nothing else.
 */

export const APP_STYLESHEETS = ['src/index.css', 'src/components/dashboard/dashboard.css'] as const;

export interface StyleRule {
  /** Selector list, whitespace collapsed. */
  selector: string;
  /** The at-rule preludes enclosing it, outermost first, whitespace collapsed. */
  context: string[];
  /** Property -> value, later declarations winning, `!important` kept in the value. */
  declarations: Record<string, string>;
  /** file:line, for a failure message that says which stylesheet. */
  where: string;
}

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ');
const squash = (text: string) => stripComments(text).replace(/\s+/g, ' ').trim();

const parseDeclarations = (body: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const part of stripComments(body).split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim();
    if (!name || /[{}]/.test(name)) continue;
    out[name] = part.slice(colon + 1).replace(/\s+/g, ' ').trim();
  }
  return out;
};

export function parseStylesheet(source: string, file: string): StyleRule[] {
  const out: StyleRule[] = [];
  const open: Array<{ prelude: string; kind: 'at' | 'rule'; bodyStart: number; line: number; rule?: StyleRule }> = [];
  let preludeStart = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    const c = source[i];
    if (c === '{') {
      const prelude = source.slice(preludeStart, i);
      const kind = stripComments(prelude).trimStart().startsWith('@') ? 'at' : 'rule';
      const line = source.slice(0, i).split('\n').length;
      const entry: (typeof open)[number] = { prelude, kind, bodyStart: i + 1, line };
      if (kind === 'rule') {
        entry.rule = {
          selector: squash(prelude),
          context: open.filter((b) => b.kind === 'at').map((b) => squash(b.prelude)),
          declarations: {},
          where: `${file}:${line}`,
        };
        out.push(entry.rule);
      }
      open.push(entry);
      preludeStart = i + 1;
    } else if (c === '}') {
      const closed = open.pop();
      if (closed?.rule) closed.rule.declarations = parseDeclarations(source.slice(closed.bodyStart, i));
      preludeStart = i + 1;
    } else if (c === ';' && (open.length === 0 || open[open.length - 1]!.kind === 'at')) {
      preludeStart = i + 1;
    }
  }
  return out;
}

let cached: StyleRule[] | null = null;

/** Every style rule in the app's stylesheets. */
export const appStyleRules = (): StyleRule[] => {
  cached ??= APP_STYLESHEETS.flatMap((file) => parseStylesheet(readFileSync(file, 'utf8'), file));
  return cached;
};

const normalize = (text: string) => text.replace(/\s+/g, '').replace(/"/g, "'");

/**
 * The rules whose selector list includes `selector`, optionally only those
 * inside an at-rule whose prelude contains `within` (e.g. "@media print").
 */
export const rulesFor = (selector: string, within?: string): StyleRule[] =>
  appStyleRules().filter(
    (rule) =>
      rule.selector.split(',').some((part) => normalize(part) === normalize(selector)) &&
      (within === undefined || rule.context.some((context) => normalize(context).includes(normalize(within)))),
  );

/** The value the stylesheets declare last for `property` on `selector`. */
export const declaredValue = (selector: string, property: string, within?: string): string | undefined =>
  rulesFor(selector, within)
    .map((rule) => rule.declarations[property])
    .filter((value): value is string => value !== undefined)
    .at(-1);
