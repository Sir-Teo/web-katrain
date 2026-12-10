/**
 * The store's shape: one state object, `GameStore`, built from the slices
 * in this folder and composed in `gameStore.ts`. Each slice declares its own
 * part; every slice creator is typed against the whole store, since actions
 * read and write across slices.
 */
import type { PlaySlice } from './playSlice';
import type { EditSlice } from './editSlice';
import type { LibrarySlice } from './librarySlice';
import type { UiSlice } from './uiSlice';
import type { AnalysisSlice } from './analysisSlice';
import type { GameAnalysisSlice } from './gameAnalysisSlice';
import type { AiSlice } from './aiSlice';
import type { StudySlice } from './studySlice';

export interface GameStore
  extends PlaySlice,
    EditSlice,
    LibrarySlice,
    UiSlice,
    AnalysisSlice,
    GameAnalysisSlice,
    AiSlice,
    StudySlice {}

export type StoreNotification = NonNullable<GameStore['notification']>;

export type GameStoreGet = () => GameStore;

export type GameStoreSet = (partial: Partial<GameStore> | ((state: GameStore) => Partial<GameStore>)) => void;

export type GameAnalysisType = NonNullable<GameStore['gameAnalysisType']>;
