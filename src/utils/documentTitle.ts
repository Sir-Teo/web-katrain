export const APP_NAME = 'Web KaTrain';

/** Longest a name may be before the title elides it. Browsers truncate a tab
    to a few words anyway; the point is to keep the app name from being pushed
    out of a title bar by an SGF that carries a paragraph in PB. */
const MAX_SUBJECT = 60;

const clean = (value: string | null | undefined): string =>
  (value ?? '').replace(/\s+/g, ' ').trim();

const elide = (value: string): string =>
  value.length <= MAX_SUBJECT ? value : `${value.slice(0, MAX_SUBJECT - 1).trimEnd()}…`;

type GameNaming = {
  fileName?: string | null;
  blackName?: string | null;
  whiteName?: string | null;
  gameName?: string | null;
};

/**
 * What to call the game: its players, its SGF game name when nobody is named,
 * or the file it came from.
 *
 * The file came first, and files from game databases are named for the
 * database, not the reader: Gu Li against Lee Sedol arrived as
 * "__go4go_20051019_Gu-Li_Lee-Sedol". The players are what someone looks for.
 * Players count only when at least one is named: "Black vs White" is what an
 * empty board already looks like.
 */
export function gameSubject(game: GameNaming): string {
  const fileName = clean(game.fileName);
  const black = clean(game.blackName);
  const white = clean(game.whiteName);
  const gameName = clean(game.gameName);
  const players = black || white ? `${black || 'Black'} vs ${white || 'White'}` : '';
  return players || gameName || fileName;
}

/**
 * What the browser tab should say.
 *
 * It said "Web KaTrain" and nothing else, for every game and every tab. This
 * app invites having several open -- a game under review, a bot game, a
 * position being drilled -- and they were indistinguishable in the tab strip.
 *
 * The game's subject names the tab (see gameSubject), and a leading dot marks
 * unsaved work the way an editor does.
 */
export function buildDocumentTitle(game: GameNaming & { dirty?: boolean }): string {
  const subject = elide(gameSubject(game));
  if (!subject) return APP_NAME;
  return `${game.dirty ? '• ' : ''}${subject} — ${APP_NAME}`;
}
