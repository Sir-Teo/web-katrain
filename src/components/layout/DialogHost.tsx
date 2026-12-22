import React, { Suspense } from 'react';
import { LazyModalBoundary, LazyModalFallback } from '../LazyModalBoundary';
import { AutoSaveRecoveryModal } from '../AutoSaveRecoveryModal';
import { AboutDialog } from '../AboutDialog';
import { FeedbackDialog } from '../FeedbackDialog';
import { FirstRunChooser } from '../FirstRunChooser';
import { UnsavedChangesModal, type UnsavedChangesChoice } from '../UnsavedChangesModal';
import { ResignConfirmModal } from '../ResignConfirmModal';
import { AnalysisCacheClearConfirmModal } from '../AnalysisCacheClearConfirmModal';
import type { CommandPaletteCommand } from '../CommandPaletteModal';
import type { AiConfigValues, GameInfoValues, TimerConfigValues } from '../NewGameModal';
import {
  CommandPaletteModal,
  GameAnalysisModal,
  GameNotesSearchModal,
  GameReportModal,
  GuessMoveModal,
  KeyboardHelpModal,
  KifuPrintModal,
  LessonsModal,
  NewGameModal,
  PasteSgfModal,
  PhotoBoardModal,
  PracticeModal,
  ProblemModal,
  ProGamesModal,
  SaveToLibraryDialog,
  ScoreQuizModal,
  SettingsModal,
  TournamentModal,
  TsumegoFrameModal,
} from './dialogChunks';
import { closeDialog, openDialog, useDialogStore, type DialogEntry, type DialogPropsById } from '../../store/dialogStore';
import { useGameStore } from '../../store/gameStore';
import { useT } from '../../i18n/useT';
import { isStaleBuildError } from '../../utils/errorReporting';
import { normalizeBoardSize } from '../../utils/boardSize';
import type { FirstRunChoice } from '../../utils/firstRun';
import type { LadderState } from '../../utils/tournament';
import type { GauntletState } from '../../utils/gauntlet';
import { DEFAULT_BOARD_SIZE, type CandidateMove, type GameNode, type Player } from '../../types';

type NewGameStart = Parameters<React.ComponentProps<typeof NewGameModal>['onStart']>[0];
type PhotoBoardProps = React.ComponentProps<typeof PhotoBoardModal>;

/** What the dialogs need from the shell: its handlers, and the values only it holds. */
export interface DialogHostActions {
  toast: (message: string, type: 'info' | 'success' | 'error') => void;
  /** Return to the phone's home screen, for dialogs opened from it. */
  returnHome: () => void;
  /** The shell's hidden file input: open an SGF from disk. */
  openSgfFile: () => void;
  openShortcutSettings: () => void;
  setReportHoverMove: (move: CandidateMove | null) => void;
  /** Built when the palette is open, from the shell's state at that moment. */
  getCommandPaletteCommands: () => CommandPaletteCommand[];
  restoreAutoSave: () => void;
  discardAutoSave: () => void;
  unsavedSaveTarget: 'library' | 'download';
  chooseUnsavedChanges: (choice: UnsavedChangesChoice) => void;
  playTournamentGame: (ladder: LadderState) => void | Promise<void>;
  playGauntletGame: (gauntlet: GauntletState) => void | Promise<void>;
  loadProGame: (sgf: string, name: string) => void | Promise<void>;
  importPhotoSgf: PhotoBoardProps['onImportSgf'];
  addPhotoSetupStones: PhotoBoardProps['onAddSetupStones'];
  playPhotoMove: PhotoBoardProps['onPlayMove'];
  submitPastedSgf: React.ComponentProps<typeof PasteSgfModal>['onSubmit'];
  saveToLibrary: (name: string, folderId: string | null) => Promise<boolean>;
  newGameDefaults: (preset: DialogPropsById['newGame']['preset']) => {
    info: GameInfoValues;
    aiConfig: AiConfigValues;
    timerConfig: TimerConfigValues;
  };
  startNewGame: (start: NewGameStart) => void;
  chooseFirstRunLevel: (choice: FirstRunChoice) => void;
  skipFirstRun: () => void;
  confirmResign: (player: Player) => void;
  confirmClearAnalysisCache: () => void;
}

/**
 * Renders the open dialogs, in the order they were opened, from the dialog
 * stack (`store/dialogStore`). Layout used to hold a flag per dialog and a
 * three-hundred-line block of `{isXOpen && <X />}`; it now opens and closes
 * them by id, and this is the one place that knows how each is drawn.
 *
 * Each dialog gets its own error and Suspense boundaries, so a lazy one still
 * loading does not blank another already on screen, and one whose chunk fails
 * to load is taken off the stack -- with a toast -- instead of leaving an
 * invisible dialog that keeps the gamepad parked and every later dialog blank.
 * Rendered last in the shell, so a dialog paints over the board and the panels
 * it was opened from.
 */
export const DialogHost: React.FC<{ actions: DialogHostActions }> = ({ actions }) => {
  const stack = useDialogStore((state) => state.stack);
  const t = useT();
  const { toast } = actions;
  if (stack.length === 0) return null;
  const reportLoadFailure = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    // A deploy is news, not a fault; only a genuine load failure is an error.
    const stale = isStaleBuildError(message);
    toast(
      stale ? t('dialog.updated') : t('dialog.loadFailed'),
      stale ? 'info' : 'error'
    );
  };
  return (
    <>
      {stack.map((entry) => (
        <LazyModalBoundary
          key={entry.id}
          onError={(error) => {
            reportLoadFailure(error);
            closeDialog(entry.id);
          }}
        >
          <Suspense fallback={<LazyModalFallback />}>
            <DialogView entry={entry} actions={actions} />
          </Suspense>
        </LazyModalBoundary>
      ))}
    </>
  );
};

/** One open dialog, drawn from its stack entry. Exported for its tests. */
export const DialogView: React.FC<{ entry: DialogEntry; actions: DialogHostActions }> = ({ entry, actions }) => {
  const t = useT();
  switch (entry.id) {
    case 'settings':
      return (
        <SettingsModal
          focusModel={!!entry.props.focusModel}
          onClose={() => closeDialog('settings')}
          onChooseLevel={() => {
            closeDialog('settings');
            openDialog('firstRun', { reason: 'reopened' });
          }}
        />
      );
    case 'about':
      return <AboutDialog onClose={() => closeDialog('about')} returnFocus={entry.props.returnFocus ?? null} />;
    case 'feedback':
      return <FeedbackDialog onClose={() => closeDialog('feedback')} returnFocus={entry.props.returnFocus ?? null} />;
    case 'autoSaveRecovery':
      return (
        <AutoSaveRecoveryModal
          snapshot={entry.props.snapshot}
          onRestore={actions.restoreAutoSave}
          onDiscard={actions.discardAutoSave}
        />
      );
    case 'unsavedChanges':
      return <UnsavedChangesModal onChoice={actions.chooseUnsavedChanges} saveTarget={actions.unsavedSaveTarget} />;
    case 'gameAnalysis':
      return <GameAnalysisModal onClose={() => closeDialog('gameAnalysis')} />;
    case 'tsumegoFrame':
      return <TsumegoFrameDialog />;
    case 'kifuPrint':
      return <KifuPrintModal onClose={() => closeDialog('kifuPrint')} />;
    case 'gameReport':
      return (
        <GameReportModal
          onClose={() => {
            closeDialog('gameReport');
            actions.setReportHoverMove(null);
          }}
          setReportHoverMove={actions.setReportHoverMove}
        />
      );
    case 'commandPalette':
      return (
        <CommandPaletteModal
          commands={actions.getCommandPaletteCommands()}
          onClose={() => closeDialog('commandPalette')}
        />
      );
    case 'keyboardHelp':
      return (
        <KeyboardHelpModal
          onClose={() => closeDialog('keyboardHelp')}
          onOpenShortcutSettings={actions.openShortcutSettings}
          returnFocus={entry.props.returnFocus ?? null}
        />
      );
    case 'gameNotesSearch':
      return (
        <GameNotesSearchModal
          onClose={() => closeDialog('gameNotesSearch')}
          returnFocus={entry.props.returnFocus ?? null}
          onSelectNode={(node: GameNode) => {
            if (useGameStore.getState().isInsertMode) {
              actions.toast(t('toast.finishInserting'), 'error');
              return;
            }
            useGameStore.getState().jumpToNode(node);
            closeDialog('gameNotesSearch');
          }}
        />
      );
    case 'scoreQuiz':
      return <ScoreQuizModal onClose={() => closeDialog('scoreQuiz')} />;
    case 'tournament':
      return (
        <TournamentModal
          onClose={() => closeDialog('tournament')}
          onPlayGame={actions.playTournamentGame}
          onPlayGauntletGame={actions.playGauntletGame}
        />
      );
    case 'proGames':
      return <ProGamesModal onClose={() => closeDialog('proGames')} onLoadGame={actions.loadProGame} />;
    case 'lessons': {
      const { returnHome } = entry.props;
      return (
        <LessonsModal onClose={() => {
          closeDialog('lessons');
          if (returnHome) actions.returnHome();
        }} />
      );
    }
    case 'guessMove':
      return (
        <GuessMoveModal
          onClose={() => closeDialog('guessMove')}
          onBrowseProGames={() => {
            closeDialog('guessMove');
            openDialog('proGames');
          }}
          onOpenSgf={() => {
            closeDialog('guessMove');
            actions.openSgfFile();
          }}
        />
      );
    case 'practice': {
      const { returnHome } = entry.props;
      return (
        <PracticeModal onClose={() => {
          closeDialog('practice');
          if (returnHome) actions.returnHome();
        }} />
      );
    }
    case 'problem':
      return <ProblemModal onClose={() => closeDialog('problem')} onOpenSgf={actions.openSgfFile} />;
    case 'photoBoard':
      return <PhotoBoardDialog props={entry.props} actions={actions} />;
    case 'pasteSgf': {
      const { returnFocus = null } = entry.props;
      return (
        <PasteSgfModal
          onClose={() => closeDialog('pasteSgf')}
          onSubmit={actions.submitPastedSgf}
          onOpenPhotoBoard={() => {
            closeDialog('pasteSgf');
            openDialog('photoBoard', { file: null, returnFocus });
          }}
          returnFocus={returnFocus}
        />
      );
    }
    case 'saveToLibrary':
      return (
        <SaveToLibraryDialog
          open
          initialName={entry.props.initialName}
          folderOptions={entry.props.folderOptions}
          initialFolderId={entry.props.initialFolderId}
          onClose={() => closeDialog('saveToLibrary')}
          onSave={actions.saveToLibrary}
          returnFocus={entry.props.returnFocus ?? null}
        />
      );
    case 'newGame':
      return <NewGameDialog preset={entry.props.preset ?? null} actions={actions} />;
    case 'firstRun':
      return (
        <FirstRunChooser
          reopened={entry.props.reason === 'reopened'}
          onChoose={actions.chooseFirstRunLevel}
          onSkip={actions.skipFirstRun}
        />
      );
    case 'resign': {
      const { player } = entry.props;
      return (
        <ResignConfirmModal
          player={player}
          onCancel={() => closeDialog('resign')}
          onConfirm={() => actions.confirmResign(player)}
        />
      );
    }
    case 'clearAnalysisCache':
      return <ClearAnalysisCacheDialog onConfirm={actions.confirmClearAnalysisCache} />;
  }
};

const TsumegoFrameDialog: React.FC = () => {
  const margin = useGameStore((state) => state.settings.tsumegoFrameMargin);
  const koAllowed = useGameStore((state) => state.settings.tsumegoFrameKoAllowed);
  return (
    <TsumegoFrameModal
      defaultMargin={margin}
      defaultKoAllowed={koAllowed}
      onClose={() => closeDialog('tsumegoFrame')}
      onApply={({ margin: nextMargin, koAllowed: nextKoAllowed }) => {
        const store = useGameStore.getState();
        store.updateSettings({ tsumegoFrameMargin: nextMargin, tsumegoFrameKoAllowed: nextKoAllowed });
        store.frameAsTsumego({ margin: nextMargin, koAllowed: nextKoAllowed });
        closeDialog('tsumegoFrame');
      }}
    />
  );
};

const PhotoBoardDialog: React.FC<{ props: DialogPropsById['photoBoard']; actions: DialogHostActions }> = ({ props, actions }) => {
  const board = useGameStore((state) => state.board);
  const komi = useGameStore((state) => state.komi);
  const currentPlayer = useGameStore((state) => state.currentPlayer);
  return (
    <PhotoBoardModal
      onClose={() => closeDialog('photoBoard')}
      onImportSgf={actions.importPhotoSgf}
      onAddSetupStones={actions.addPhotoSetupStones}
      onPlayMove={actions.playPhotoMove}
      defaultBoardSize={normalizeBoardSize(board.length, DEFAULT_BOARD_SIZE)}
      defaultKomi={komi}
      currentBoard={board}
      currentPlayer={currentPlayer}
      initialPhotoFile={props.file ?? null}
      returnFocus={props.returnFocus ?? null}
    />
  );
};

const NewGameDialog: React.FC<{ preset: DialogPropsById['newGame']['preset']; actions: DialogHostActions }> = ({ preset, actions }) => {
  const isTeachMode = useGameStore((state) => state.isTeachMode);
  const settings = useGameStore((state) => state.settings);
  const komi = useGameStore((state) => state.komi);
  const boardSize = useGameStore((state) => normalizeBoardSize(state.board.length, DEFAULT_BOARD_SIZE));
  const defaults = actions.newGameDefaults(preset);
  return (
    <NewGameModal
      teachModeOn={isTeachMode}
      onClose={() => closeDialog('newGame')}
      defaultSetupPosition={{
        enabled: false,
        untilMove: settings.setupPositionMove,
        targetAdvantage: settings.setupPositionAdvantage,
      }}
      onStart={(start) => {
        actions.startNewGame(start);
        closeDialog('newGame');
      }}
      defaultKomi={komi}
      defaultRules={settings.gameRules}
      // The board in front of the reader, not the saved default: opening
      // a 13x13 and then New Game should still offer 13x13. That used to
      // work because `loadGame` wrote the file's size into the settings,
      // which dragged the file's *handicap* in with it. Reading the live
      // board keeps the convenience without touching the setting.
      defaultBoardSize={preset?.boardSize ?? boardSize}
      defaultHandicap={preset?.handicap ?? settings.defaultHandicap}
      defaultInfo={defaults.info}
      defaultAiConfig={defaults.aiConfig}
      defaultPersonaId={preset?.personaId ?? null}
      defaultTimerConfig={defaults.timerConfig}
    />
  );
};

const ClearAnalysisCacheDialog: React.FC<{ onConfirm: () => void }> = ({ onConfirm }) => {
  const count = useGameStore((state) => state.analysisCacheSize);
  return (
    <AnalysisCacheClearConfirmModal
      count={count}
      onCancel={() => closeDialog('clearAnalysisCache')}
      onConfirm={onConfirm}
    />
  );
};
