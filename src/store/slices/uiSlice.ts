/**
 * UI and settings: the stored settings and the one place they change, the
 * toast slot with the queue behind it, and the board's rotation.
 *
 * A settings change that alters what the engine would answer drops every
 * stored evaluation and stops the work in flight, so `updateSettings` reaches
 * into the analysis, AI and game-analysis state as well as its own.
 */
import type { StateCreator, StoreApi } from 'zustand';
import type { GameSettings } from '../../types';
import { setKataGoEngineSource } from '../../engine/katago/engineSource';
import { analysisQueue } from '../../utils/analysisQueue';
import {
  admitNotification,
  autoDismissDelay,
  dismissNotification,
  emptyNotificationQueue,
} from '../../utils/notificationQueue';
import { saveStoredSettings } from '../settingsPersistence';
import { clearAnalysisInSubtree, rulesToSgfRu } from '../gameTree';
import { pushEditHistory } from './shared/editHistory';
import { initialSettings } from './shared/initialState';
import { runTokens } from './shared/runState';
import type { GameStore, StoreNotification } from './types';

export interface UiSlice {
  boardRotation: 0 | 1 | 2 | 3; // 0,90,180,270 degrees clockwise (KaTrain rotate)
  /**
   * `undoable` is set by the edit actions that push onto the edit history, so
   * the toast can offer to take the change straight back — these fire from a
   * single click on the board and are easy to trigger by accident.
   */
  notification: { message: string, type: 'info' | 'error' | 'success', copyText?: string, undoable?: boolean, operationId?: string } | null;
  settings: GameSettings;
  clearNotification: () => void;
  updateSettings: (newSettings: Partial<GameSettings>) => void;
  rotateBoard: () => void;
}

export const createUiSlice: StateCreator<GameStore, [], [], UiSlice> = (set) => ({
  boardRotation: 0,
  notification: null,
  settings: initialSettings,
  clearNotification: () => set({ notification: null }),

  updateSettings: (newSettings) =>
    set((state) => {
      const nextSettings: GameSettings = { ...state.settings, ...newSettings };
      saveStoredSettings(nextSettings);
      const engineKeys: Array<keyof GameSettings> = [
        'katagoTuning',
        'katagoModelUrl',
        'katagoBackend',
        'katagoVisits',
        'katagoMaxTimeMs',
        'katagoBatchSize',
        'katagoMaxChildren',
        'katagoTopK',
        'katagoOwnershipMode',
        'katagoWideRootNoise',
        'katagoRootPolicyTemperature',
        'katagoFillDameBeforePass',
        'katagoAnalysisPvLen',
        'katagoNnRandomize',
        'katagoConservativePass',
        'gameRules',
        'humanSlEnabled',
        'humanSlModelUrl',
        'humanSlProfile',
        'humanSlBotStyle',
        'engineSource',
        'embeddedMode',
        'embeddedThreads',
        'embeddedGpu',
        'embeddedCleanup',
        'embeddedOverrides',
        'embeddedPlay',
      ];

      setKataGoEngineSource(nextSettings.engineSource, nextSettings.localEngineUrl, nextSettings);
      // The bridge URL only decides anything while the native engine is selected,
      // so editing it with the browser engine in use keeps the analysis.
      const localEngineChanged = nextSettings.engineSource === 'local'
        && nextSettings.localEngineUrl.trim() !== state.settings.localEngineUrl.trim();
      const embeddedHumanChanged = nextSettings.engineSource === 'embedded'
        && (nextSettings.aiStrategy === 'human') !== (state.settings.aiStrategy === 'human');
      const engineChanged = localEngineChanged || embeddedHumanChanged
        || engineKeys.some((k) => newSettings[k] !== undefined && newSettings[k] !== state.settings[k]);
      if (!engineChanged) return { settings: nextSettings };
      runTokens.analysisRevision++;

      runTokens.continuous++;
      runTokens.selfplay++;
      runTokens.gameAnalysis++;
      analysisQueue.cancelWhere(() => true, 'Analysis settings changed');
      analysisQueue.clearCache();

      clearAnalysisInSubtree(state.rootNode);

      const rulesChanged = newSettings.gameRules !== undefined && newSettings.gameRules !== state.settings.gameRules;
      const history = rulesChanged ? pushEditHistory(state) : {};
      if (rulesChanged) {
        state.rootNode.properties = state.rootNode.properties ?? {};
        state.rootNode.properties['RU'] = [rulesToSgfRu(nextSettings.gameRules)];
      }

      return {
        settings: nextSettings,
        analysisData: null,
        engineStatus: 'idle',
        engineError: null,
        engineBackend: null,
        engineModelName: null,
        analysisCacheSize: 0,
        isContinuousAnalysis: false,
        isSelfplayToEnd: false,
        setupPositionProgress: null,
        isGameAnalysisRunning: false,
        gameAnalysisType: null,
        gameAnalysisPhase: null,
        ...history,
        // Every node's analysis was just nulled in place; the graph, the tree
        // markers and the report key their reads on treeVersion and kept
        // showing the wiped data until something else bumped it.
        treeVersion: state.treeVersion + 1,
      };
    }),

  rotateBoard: () =>
    set((state) => ({
      boardRotation: (((state.boardRotation ?? 0) + 1) % 4) as 0 | 1 | 2 | 3,
    })),
});

let notificationAutoDismissTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
// The store field is the single visible slot; this holds what is waiting behind
// it. Call sites keep writing `notification` directly and this subscriber acts
// as the funnel, so an error is never pushed off screen by the next "Added
// label" confirmation before it can be read or copied.
let notificationState = emptyNotificationQueue<StoreNotification>();
// The store the queue was installed on; see `queueNotifications`.
let notificationStore: StoreApi<GameStore> | null = null;

const showNotification = (next: StoreNotification | null) => {
  // Marks the write as ours so the subscriber does not treat it as an arrival.
  notificationState = { ...notificationState, displayed: next };
  notificationStore?.setState({ notification: next });
};

// Set while the toast is hovered or focused. A message that someone is reading
// — or reaching across to copy — should not time out under the pointer.
let notificationHeld = false;

const scheduleNotificationDismiss = () => {
  if (notificationAutoDismissTimer) {
    globalThis.clearTimeout(notificationAutoDismissTimer);
    notificationAutoDismissTimer = null;
  }
  if (notificationHeld) return;
  const notification = notificationState.displayed;
  const delay = autoDismissDelay(notification);
  if (!notification || delay === null) return;
  notificationAutoDismissTimer = globalThis.setTimeout(() => {
    if (notificationState.displayed !== notification) return;
    notificationState = dismissNotification(notificationState);
    showNotification(notificationState.displayed);
    scheduleNotificationDismiss();
  }, delay);
};

/** Puts the toast queue behind the store's `notification` slot; once, on the composed store. */
export const queueNotifications = (store: StoreApi<GameStore>): void => {
  notificationStore = store;
  store.subscribe((state, previousState) => {
    if (state.notification === previousState.notification) return;
    if (state.notification === notificationState.displayed) return; // our own write

    if (state.notification === null) {
      // Dismissed from the UI — promote whatever was waiting behind it.
      notificationState = dismissNotification(notificationState);
      if (notificationState.displayed) showNotification(notificationState.displayed);
    } else {
      notificationState = admitNotification(notificationState, state.notification);
      // An arrival behind an error must not be left showing in the slot.
      if (state.notification !== notificationState.displayed) showNotification(notificationState.displayed);
    }
    scheduleNotificationDismiss();
  });
};

/** Hold or release the visible toast's dismissal timer (hover and focus). */
export const setNotificationHeld = (held: boolean) => {
  if (notificationHeld === held) return;
  notificationHeld = held;
  scheduleNotificationDismiss();
};
