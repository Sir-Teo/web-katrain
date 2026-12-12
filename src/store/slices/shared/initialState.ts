/**
 * What the store opens with: the stored settings over the defaults, and a new
 * game built from them. Read once, when the store is created; the engine
 * source is set from the same settings before anything can ask it for work.
 */
import type { GameState, GameSettings } from '../../../types';
import { setKataGoEngineSource } from '../../../engine/katago/engineSource';
import { createEmptyBoard } from '../../../utils/boardSize';
import { loadStoredSettings, defaultSettings } from '../../settingsPersistence';
import { EMPTY_MOVE_HISTORY } from '../../../utils/moveHistory';
import { detectBrowserLocale, readBrowserLanguages } from '../../../utils/locales';
import {
  applyHandicapStones,
  createNode,
  createRootNodeId,
  rulesToSgfRu,
  syncRootSetupPropertiesFromBoard,
} from '../../gameTree';

export const initialSettings: GameSettings = {
  ...defaultSettings,
  // A first visit opens in the browser's language when it is one of the
  // translated ones (zh, zh-TW, ja, ko) and in English otherwise; a stored
  // setting, English included, is the reader's own choice and wins. Guessing
  // every language marked a French system's English UI French, and screen
  // readers read it with French pronunciation (WCAG 3.1.1).
  appLocale: detectBrowserLocale(readBrowserLanguages()),
  ...(loadStoredSettings() ?? {}),
};
setKataGoEngineSource(initialSettings.engineSource, initialSettings.localEngineUrl, initialSettings);
// Construct the startup position after loading preferences, as New Game does.
// Building it before settings were read always opened an empty 19x19 board.
const initialBoardSize = initialSettings.defaultBoardSize;
const initialHandicap = initialSettings.defaultHandicap;
const initialBoard = createEmptyBoard(initialBoardSize);
if (initialHandicap > 0) applyHandicapStones(initialBoard, initialBoardSize, initialHandicap);
export const initialGameState: GameState = {
  board: initialBoard,
  currentPlayer: initialHandicap > 0 ? 'white' : 'black',
  moveHistory: EMPTY_MOVE_HISTORY,
  capturedBlack: 0,
  capturedWhite: 0,
  komi: 6.5,
};
export const initialRoot = createNode(null, null, initialGameState, createRootNodeId());
initialRoot.properties = { RU: [rulesToSgfRu(initialSettings.gameRules)], SZ: [String(initialBoardSize)] };
if (initialHandicap > 0) {
  initialRoot.properties.HA = [String(initialHandicap)];
  initialRoot.properties.PL = ['W'];
  syncRootSetupPropertiesFromBoard(initialRoot.properties, initialBoard, initialBoardSize, initialHandicap);
}
