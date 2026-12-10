import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/messages/en';

const collectSourceFiles = (dir: string): string[] => {
  const files: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectSourceFiles(path));
    else if (/\.tsx?$/.test(path) && !path.endsWith('.test.ts')) files.push(path);
  }

  return files;
};

/**
 * Index of the quote closing the literal that opens at `start`.
 *
 * Template literals nest: `Pasted ${n} of ${c} nodes -- ${d === 1 ? '1 move is'
 * : `${d} moves are`} not legal here.` contains a second backtick literal
 * inside an interpolation. Stopping at the next backtick cuts that message in
 * half and reports it as missing the full stop it plainly has.
 */
const literalEnd = (source: string, start: number): number => {
  const stack: string[] = [source[start]!];

  for (let i = start + 1; i < source.length; i += 1) {
    const char = source[i]!;
    if (char === '\\') { i += 1; continue; }
    const top = stack[stack.length - 1]!;

    if (top === "'" || top === '"') {
      if (char === top) stack.pop();
    } else if (top === '`') {
      if (char === '`') stack.pop();
      else if (char === '$' && source[i + 1] === '{') { stack.push('{'); i += 1; }
    } else if (char === '}') stack.pop();
    else if (char === '`' || char === "'" || char === '"' || char === '{') stack.push(char);

    if (stack.length === 0) return i;
  }

  return -1;
};

// The ways a notification's text is written: passed to toast() or Layout's
// toastOpen(), or set as the `message` of a queued notification.
const MESSAGE_OPENERS = [/toast(?:Open)?\(\s*(['`])/g, /message:\s*(['`])/g];

type Message = { where: string; text: string };

/**
 * The notifications that moved into the English catalog: the toasts
 * (`toast.*`, `<surface>.toast.*`) and the store's messages (`store.*`).
 * A `{value}` slot is read as the `${value}` it replaced, so the rules below
 * see the same message either way.
 */
const NOTIFICATION_KEY = /^(?:toast|store)\.|\.toast\./;
// Not messages but the words that go into one or around it: a toast's kind,
// its buttons, the names and labels a message quotes, and a reason it carries.
const FRAGMENT_KEY =
  /\.(?:kind|name|collection|dropOverlay|move)\.|^toast\.(?:copy|copied|copyFailedLabel|copiedShort|copyFailedShort|dismiss|undo)$|^store\.(?:gameAnalysis\.unknownError|setupPosition\.even)$/;

const catalogMessages = (): Message[] =>
  Object.entries(en)
    .filter(([key]) => NOTIFICATION_KEY.test(key) && !FRAGMENT_KEY.test(key))
    .map(([key, text]) => ({ where: `src/i18n/messages/en.ts ${key}`, text: text.replace(/\{(\w+)\}/g, '${$1}') }));

const inlineMessages = (): Message[] =>
  collectSourceFiles('src').flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    return MESSAGE_OPENERS.flatMap((pattern) =>
      [...source.matchAll(pattern)].flatMap((match) => {
        const open = match.index! + match[0].length - 1;
        const end = literalEnd(source, open);
        if (end < 0) return [];
        return [{
          where: `${path}:${source.slice(0, open).split('\n').length}`,
          text: source.slice(open + 1, end),
        }];
      }),
    );
  });

/**
 * A message ending in an interpolation carries whatever punctuation the value
 * brings -- "Analysis error: ${msg}" would read "...timed out.." if this file
 * insisted on a full stop. Only messages whose last characters are literal are
 * this check's business.
 */
const endsInValue = (text: string): boolean => /\$\{[^{}]*\}$/.test(text.trim());

/** Messages whose literal end lacks a full stop, question or exclamation mark. */
const unfinished = (messages: Message[]): string[] =>
  messages
    .filter(({ text }) => text.trim())
    .filter(({ text }) => !endsInValue(text))
    .filter(({ text }) => !/[.!?…]$/.test(text.trim()))
    .map(({ where, text }) => `${where} "${text.slice(0, 60)}"`);

/** Messages opening in lower case, or with a double space inside. */
const untidy = (messages: Message[]): string[] =>
  messages
    .filter(({ text }) => text.trim())
    .filter(({ text }) => /^[a-z]/.test(text) || / {2}/.test(text.replace(/\n\s*/g, ' ')))
    .map(({ where, text }) => `${where} "${text.slice(0, 60)}"`);

describe('notification copy in the catalog', () => {
  // Most notifications are catalog keys now (src/i18n/messages/en.ts), the
  // store's among them (store.*): the English a user reads, as data.
  it('finds the messages it is checking', () => {
    expect(catalogMessages().length).toBeGreaterThanOrEqual(150);
  });

  it('ends every message it can see the end of', () => {
    // 141 of 145 already ended in a full stop. The exceptions were the five
    // extra-analysis readouts and a teaching-undo line in gameStore, plus "Set
    // as main branch" -- while Layout wrote the same shape the other way,
    // "Board theme: Kaya." and "Live analysis depth: 500 visits (Balanced)."
    // Two files, each consistent with itself, disagreeing with each other.
    expect(unfinished(catalogMessages())).toEqual([]);
  });

  it('leaves a message that ends in a value alone', () => {
    // Present so the rule above is not quietly widened into doubling the full
    // stop on an error string that already has one.
    const valued = catalogMessages().filter(({ text }) => endsInValue(text));

    expect(valued.length).toBeGreaterThanOrEqual(2);
    // The store's "Analysis error: {reason}" reads as the template it replaced.
    expect(endsInValue('Analysis error: ${msg}')).toBe(true);
  });

  it('starts each message with a capital and single-spaces it', () => {
    expect(untidy(catalogMessages())).toEqual([]);
  });

  it('reads a message past a template nested inside it', () => {
    // The subtle half of the source scanner below, and the reason it replaced
    // a regex: stopping at the next backtick cuts the paste message at its
    // inner literal and reports it as unpunctuated when it ends "not legal
    // here." (The store's copy is a catalog key now, so it is quoted here.)
    const source = "message: `Pasted ${nodes} of ${copied} nodes — ${dropped === 1 ? '1 move is' : `${dropped} moves are`} not legal here.`,";
    const open = source.indexOf('`');
    const pasted = { text: source.slice(open + 1, literalEnd(source, open)) };

    expect(pasted?.text).toContain('moves are');
    expect(pasted?.text.trim().endsWith('not legal here.')).toBe(true);
  });
});

/*
 * A few messages are still written where they are raised, such as the engine
 * worker's notice when its GPU device is lost and the toast when a branch is
 * promoted to the main line: reached only when a device fails or a branch is
 * promoted. Until they move into the catalog, the code is the one place they
 * all can be read.
 */
describe('notification copy written in code', () => {
  it('code rule: finds the messages still written where they are raised', () => {
    expect(inlineMessages().length).toBeGreaterThanOrEqual(1);
  });

  it('code rule: ends every message written in code that it can see the end of', () => {
    expect(unfinished(inlineMessages())).toEqual([]);
  });

  it('code rule: starts each message written in code with a capital and single-spaces it', () => {
    expect(untidy(inlineMessages())).toEqual([]);
  });
});
