import { readdirSync, readFileSync } from 'node:fs';

/*
 * Source text for tests that check wiring by reading code. Layout builds the
 * command palette's list in its own module, and the store keeps its tree
 * helpers and settings persistence apart, so a check for "the layout offers
 * X" or "the store does Y" reads them together.
 */

const read = (path: string) => readFileSync(path, 'utf8');

export const LAYOUT_PATH = 'src/components/Layout.tsx';
export const COMMAND_PALETTE_COMMANDS_PATH = 'src/components/layout/commandPaletteCommands.ts';

/** The palette's command list: the body of buildCommandPaletteCommands. */
export const commandPaletteSource = (): string => read(COMMAND_PALETTE_COMMANDS_PATH);

export const DIALOG_HOST_PATH = 'src/components/layout/DialogHost.tsx';
export const DIALOG_CHUNKS_PATH = 'src/components/layout/dialogChunks.ts';

/** The dialogs: how each is drawn (DialogHost) and the lazy chunks they load from. */
export const dialogSource = (): string => `${read(DIALOG_HOST_PATH)}\n${read(DIALOG_CHUNKS_PATH)}`;

/** Layout, the command list it builds, and the dialogs it opens. */
export const layoutSource = (): string => `${read(LAYOUT_PATH)}\n${commandPaletteSource()}\n${dialogSource()}`;

export const STORE_SLICES_DIR = 'src/store/slices';

/** The slices `useGameStore` is composed from, and the modules they share. */
const storeSliceFiles = (): string[] =>
  readdirSync(STORE_SLICES_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .sort()
    .map((file) => `${STORE_SLICES_DIR}/${file}`);

/** The store, its slices, and the modules it was split into. */
export const storeSource = (): string =>
  ['src/store/gameStore.ts', ...storeSliceFiles(), 'src/store/gameTree.ts', 'src/store/settingsPersistence.ts']
    .map(read)
    .join('\n');
