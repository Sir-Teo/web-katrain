import { analysisDetails } from '../utils/analysisDetails';
import React, { useMemo } from 'react';
import { FaEdit, FaSave, FaStickyNote, FaTh, FaTimes, FaMinus, FaPlus } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import type { CandidateMove, FloatArray, GameNode, Move, Player } from '../types';
import { formatRootInfoText } from '../utils/gameInfoText';
import { parseNoteBlocks, parseNoteInlinePreview, type NoteInlineSegment, type NoteTableAlignment } from '../utils/notePreview';
import { mediaQueryMatches } from '../utils/mediaQuery';
import { getVisualKeyboardInset, getVisualViewport } from '../utils/visualViewport';
import { getMoveInsight, getMoveInsightCoach } from '../utils/moveInsight';
import { getNoteEditorKeyAction } from '../utils/noteEditorKeys';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { getNoteDraftRescue, getNoteEditorSyncDecision } from '../utils/noteEditorState';
import { GAME_DRAFT_COMMITTED_EVENT } from '../utils/gameDrafts';
import { useGameDraftLifecycle } from '../hooks/useGameDraftLifecycle';
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { appendNoteBlock, formatShapeCoachNoteBlock } from '../utils/shapeCoachNote';
import { formatBoardNoteBlock } from '../utils/boardTextDiagram';
import { getCurrentLineMoveNumber, isGameNodeStep } from '../utils/branchNavigation';
import { describeHumanProfile } from '../utils/humanProfileLabel';
import { formatBoardMoveLabel } from '../lib/gtp';
import { areEngineHintsHidden } from '../utils/readFirst';
import { useT } from '../i18n/useT';
import type { Translator } from '../i18n/translate';

/**
 * A device with no hover and only a coarse pointer has no keys to press, so
 * "or press C" and "(Shift+A to enable)" are instructions it cannot follow. Read
 * once per mount rather than subscribed: input capability does not change
 * under a running panel, and this one re-renders on every move.
 */
const TOUCH_ONLY_MEDIA = '(pointer: coarse) and (hover: none)';

const NOTE_SHORTCUT_IDS = ['edit-note'] as const;

const NOTE_FONT_SCALE_MIN = 0.8;
const NOTE_FONT_SCALE_MAX = 1.5;
const NOTE_FONT_SCALE_STEP = 0.1;
const clampNoteFontScale = (value: number): number => {
  if (!Number.isFinite(value)) return 1;
  return Math.min(NOTE_FONT_SCALE_MAX, Math.max(NOTE_FONT_SCALE_MIN, Math.round(value * 100) / 100));
};

/** A point's name, with a pass named in the reader's language. */
function pointLabel(point: Pick<Move, 'x' | 'y'>, boardSize: number, t: Translator): string {
  if (point.x < 0 || point.y < 0) return t('nav.pass');
  return formatBoardMoveLabel(point, boardSize);
}

function moveToLabel(move: Move | null, boardSize: number, t: Translator): string {
  if (!move) return t('notes.panel.root');
  return pointLabel(move, boardSize, t);
}

function noMoveNodeLabel(currentNode: GameNode, t: Translator): string {
  if (!currentNode.parent) return t('notes.panel.root');
  if (isGameNodeStep(currentNode)) return t('notes.panel.setup', { number: getCurrentLineMoveNumber(currentNode) });
  return t('notes.panel.node');
}

function playerToShort(player: Player, t: Translator): string {
  return player === 'black' ? t('bottomBar.b') : t('bottomBar.w');
}

const formatPercent = (probability: number): string => (probability * 100).toFixed(2);

function bestMoveFromCandidates(moves: CandidateMove[] | undefined): CandidateMove | null {
  if (!moves || moves.length === 0) return null;
  return moves.find((m) => m.order === 0) ?? moves[0] ?? null;
}

type PolicyMove = { prob: number; x: number; y: number; isPass: boolean };
function policyRanking(policy: FloatArray, boardSize: number): PolicyMove[] {
  const out: PolicyMove[] = [];
  for (let y = 0; y < boardSize; y++) {
    for (let x = 0; x < boardSize; x++) {
      const p = policy[y * boardSize + x] ?? -1;
      if (p > 0) out.push({ prob: p, x, y, isPass: false });
    }
  }
  const pass = policy[boardSize * boardSize] ?? -1;
  if (pass > 0) out.push({ prob: pass, x: -1, y: -1, isPass: true });
  out.sort((a, b) => b.prob - a.prob);
  return out;
}

type NotesPanelProps = {
  showInfo: boolean;
  detailed: boolean;
  showNotes: boolean;
  showShapeCoach?: boolean;
  focusRequest?: number;
};

function NoteInlinePreview({ segments }: { segments: NoteInlineSegment[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        const key = `${segment.type}-${index}`;
        if (segment.type === 'strong') return <strong key={key} className="font-semibold text-[var(--ui-text)]">{segment.text}</strong>;
        if (segment.type === 'code') {
          return (
            <code key={key} className="rounded bg-[var(--ui-surface-2)] px-1 py-0.5 font-mono text-[0.92em] text-[var(--ui-text)]">
              {segment.text}
            </code>
          );
        }
        if (segment.type === 'link') {
          return (
            <a
              key={key}
              href={segment.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className="text-[var(--ui-accent)] underline decoration-[var(--ui-accent)]/50 underline-offset-2 hover:decoration-[var(--ui-accent)]"
            >
              {segment.text}
            </a>
          );
        }
        return <React.Fragment key={key}>{segment.text}</React.Fragment>;
      })}
    </>
  );
}

function noteTableAlignClass(alignment: NoteTableAlignment): string {
  if (alignment === 'center') return 'text-center';
  if (alignment === 'right') return 'text-right';
  return 'text-left';
}

function NotePreview({ note }: { note: string }) {
  const blocks = parseNoteBlocks(note);
  return (
    <div className="space-y-1.5">
      {blocks.map((block, index) => {
        if (block.type === 'blank') return <div key={`blank-${index}`} className="h-2" aria-hidden="true" />;
        if (block.type === 'heading') {
          const headingClass =
            block.level === 1
              ? 'text-sm font-semibold text-[var(--ui-text)]'
              : block.level === 2
                ? 'text-[0.8125rem] font-semibold text-[var(--ui-text)]'
                : 'text-xs font-semibold uppercase tracking-wide text-[var(--ui-text-muted)]';
          return (
            <div key={`line-${index}`} className={headingClass} data-note-block="heading">
              <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <div
              key={`line-${index}`}
              className="border-l-2 border-[var(--ui-accent)]/70 pl-2 italic text-[var(--ui-text-muted)]"
              data-note-block="quote"
            >
              <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
            </div>
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={`line-${index}`}
              className="overflow-x-auto rounded border border-[var(--ui-border)] bg-[var(--ui-surface-2)] p-2 font-mono text-[0.6875rem] leading-5 text-[var(--ui-text)]"
              data-note-block="code"
            >
              <code>{block.text || ' '}</code>
            </pre>
          );
        }
        if (block.type === 'table') {
          return (
            <div
              key={`line-${index}`}
              className="overflow-x-auto rounded border border-[var(--ui-border)] bg-[var(--ui-surface)]"
              data-note-block="table"
            >
              <table className="min-w-full border-collapse text-[0.6875rem] leading-5">
                <thead className="bg-[var(--ui-surface-2)] text-[var(--ui-text)]">
                  <tr>
                    {block.headers.map((header, cellIndex) => (
                      <th
                        key={`head-${cellIndex}`}
                        scope="col"
                        className={[
                          'border-b border-[var(--ui-border)] px-2 py-1 font-semibold',
                          noteTableAlignClass(block.alignments[cellIndex] ?? 'left'),
                        ].join(' ')}
                      >
                        <NoteInlinePreview segments={parseNoteInlinePreview(header)} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={`row-${rowIndex}`}>
                      {block.headers.map((_, cellIndex) => (
                        <td
                          key={`cell-${rowIndex}-${cellIndex}`}
                          className={[
                            'border-t border-[var(--ui-border)]/70 px-2 py-1 align-top text-[var(--ui-text-muted)]',
                            noteTableAlignClass(block.alignments[cellIndex] ?? 'left'),
                          ].join(' ')}
                        >
                          <NoteInlinePreview segments={parseNoteInlinePreview(row[cellIndex] ?? '')} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'task') {
          return (
            <div key={`line-${index}`} className="flex gap-2" data-note-block="task">
              <span
                className={[
                  'mt-[0.22em] grid h-3.5 w-3.5 flex-none place-items-center rounded-sm border text-[0.5625rem] font-bold leading-none',
                  block.checked
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-accent-contrast)]'
                    : 'border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-transparent',
                ].join(' ')}
                aria-hidden="true"
              >
                {block.checked ? 'x' : ''}
              </span>
              <span className={['min-w-0', block.checked ? 'opacity-80 line-through' : ''].join(' ')}>
                <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
              </span>
            </div>
          );
        }
        if (block.type === 'ordered') {
          return (
            <div key={`line-${index}`} className="flex gap-2" data-note-block="ordered">
              <span className="w-5 flex-none text-right font-mono text-[var(--ui-text-muted)]">{block.number}.</span>
              <span className="min-w-0">
                <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
              </span>
            </div>
          );
        }
        if (block.type === 'bullet') {
          return (
            <div key={`line-${index}`} className="flex gap-2" data-note-block="bullet">
              <span className="mt-[0.45em] h-1.5 w-1.5 flex-none rounded-full bg-[var(--ui-text-muted)]" aria-hidden="true" />
              <span className="min-w-0">
                <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
              </span>
            </div>
          );
        }
        return (
          <p key={`line-${index}`} className="min-w-0" data-note-block="paragraph">
            <NoteInlinePreview segments={parseNoteInlinePreview(block.text)} />
          </p>
        );
      })}
    </div>
  );
}

const NotesPanelView: React.FC<NotesPanelProps> = ({ showInfo, detailed, showNotes, showShapeCoach = true, focusRequest = 0 }) => {
  const t = useT();
  const {
    rootNode,
    currentNode,
    setCurrentNodeNote,
    setNodeNote,
    treeVersion,
    hasAnalysis,
    gameRules,
    isAnalysisMode,
    engineStatus,
    engineError,
    noteFontScale,
    humanSlProfile,
    analysisExperience,
    drillHidesAnswer,
    updateSettings,
  } = useGameStore(
    (state) => ({
      rootNode: state.rootNode,
      currentNode: state.currentNode,
      setCurrentNodeNote: state.setCurrentNodeNote,
      setNodeNote: state.setNodeNote,
      treeVersion: state.treeVersion,
      // Whether this position has been read yet flips on the first progress
      // report, before the search settles and the tree's version moves.
      hasAnalysis: !!state.currentNode.analysis,
      gameRules: state.settings.gameRules,
      isAnalysisMode: state.isAnalysisMode,
      engineStatus: state.engineStatus,
      engineError: state.engineError,
      noteFontScale: state.settings.noteFontScale,
      humanSlProfile: state.settings.humanSlProfile,
      analysisExperience: state.settings.analysisExperience,
      drillHidesAnswer: areEngineHintsHidden(
        { mistakeDrill: state.mistakeDrill, punishQuizArmedNodeId: state.punishQuizArmedNodeId, readFirst: state.readFirst },
        state.currentNode.id
      ),
      updateSettings: state.updateSettings,
    }),
    shallow
  );
  const fontScale = clampNoteFontScale(noteFontScale ?? 1);
  const adjustNoteFontScale = (delta: number) => {
    updateSettings({ noteFontScale: clampNoteFontScale(fontScale + delta) });
  };
  void treeVersion;
  void hasAnalysis;

  const move = currentNode.move;
  const boardSize = currentNode.gameState.board.length;
  const parentBoard = currentNode.parent?.gameState.board ?? null;
  const moveInsight = useMemo(() => getMoveInsight(move, boardSize, parentBoard), [boardSize, move, parentBoard]);
  const moveInsightCoach = useMemo(() => (moveInsight ? getMoveInsightCoach(moveInsight) : null), [moveInsight]);
  const showProDetails = detailed && analysisExperience === 'pro' && !drillHidesAnswer;
  const shapeCoachNoteBlock = useMemo(
    () => (moveInsight && moveInsightCoach ? formatShapeCoachNoteBlock(moveInsight, moveInsightCoach) : ''),
    [moveInsight, moveInsightCoach]
  );
  const parent = currentNode.parent;
  const parentPolicy = parent?.analysis?.policy;
  const parentHumanPolicy = parent?.analysis?.humanPolicy;
  const humanProfileLabel = describeHumanProfile(humanSlProfile, t.locale);
  const depth = getCurrentLineMoveNumber(currentNode);
  const label = moveToLabel(move, boardSize, t);
  const currentNoMoveLabel = noMoveNodeLabel(currentNode, t);
  const policyStats = useMemo(() => {
    if (!showProDetails) return null;
    if (!move || !parentPolicy) return null;
    const policy = parentPolicy;
    const rankList = policyRanking(policy, boardSize);
    if (rankList.length === 0) return null;

    const idx = move.x < 0 || move.y < 0 ? boardSize * boardSize : move.y * boardSize + move.x;
    const prob = policy[idx] ?? -1;
    if (!(prob > 0)) return null;

    const rank =
      rankList.findIndex((m) =>
        move.x < 0 || move.y < 0 ? m.isPass : !m.isPass && m.x === move.x && m.y === move.y
      ) + 1;
    const best = rankList[0] ?? null;
    return { rank: rank > 0 ? rank : null, prob, best };
  }, [boardSize, move, parentPolicy, showProDetails]);

  // How often a player of the configured rank plays the move that was actually
  // played, from KataGo's human network. This is the number that tells a reviewer
  // whether a move was a normal choice at their level or an unusual one.
  const humanStats = useMemo(() => {
    if (!showProDetails || !move || !parentHumanPolicy) return null;
    const idx = move.x < 0 || move.y < 0 ? boardSize * boardSize : move.y * boardSize + move.x;
    const prob = parentHumanPolicy[idx] ?? -1;
    if (!(prob >= 0)) return null;
    const rankList = policyRanking(parentHumanPolicy, boardSize);
    const rank =
      rankList.findIndex((m) =>
        move.x < 0 || move.y < 0 ? m.isPass : !m.isPass && m.x === move.x && m.y === move.y
      ) + 1;
    return { prob, rank: rank > 0 ? rank : null, best: rankList[0] ?? null };
  }, [boardSize, move, parentHumanPolicy, showProDetails]);

  const topMove = useMemo(() => bestMoveFromCandidates(parent?.analysis?.moves), [parent?.analysis?.moves]);
  const topMoveLabel = topMove?.x == null ? null : pointLabel(topMove, boardSize, t);

  const showInfoBlock = showInfo || detailed;
  const showNotesBlock = showNotes;
  const hasShapeCoach = Boolean(showShapeCoach && moveInsight && moveInsightCoach);
  const shortcutLabels = useShortcutLabels(NOTE_SHORTCUT_IDS);
  const currentNote = currentNode.note ?? '';
  const noteHasContent = currentNote.trim().length > 0;
  const noteActionLabel = noteHasContent ? t('notes.panel.editNote') : t('notes.panel.addNote');
  const noteShortcutLabel = shortcutLabels['edit-note'];
  const noteActionTitle =
    noteShortcutLabel === 'Disabled'
      ? noteActionLabel
      : t('shortcut.title', { label: noteActionLabel, shortcut: noteShortcutLabel });
  const [isEditingNote, setIsEditingNote] = React.useState(false);
  const [noteDraft, setNoteDraft] = React.useState(currentNote);
  const noteTextareaRef = React.useRef<HTMLTextAreaElement>(null);
  const shouldFocusNoteRef = React.useRef(false);
  const previousNoteNodeIdRef = React.useRef(currentNode.id);
  // The navigation effect reads the latest editor text without rerunning on
  // every keystroke.
  const noteDraftRef = React.useRef(currentNote);
  const pendingNoteRef = React.useRef<{ nodeId: string; note: string } | null>(null);
  const previousNoteTextRef = React.useRef(currentNote);
  const lastFocusRequestRef = React.useRef(0);
  const [keyboardInset, setKeyboardInset] = React.useState(0);

  const preservePendingNote = React.useCallback(() => {
    const pending = pendingNoteRef.current;
    pendingNoteRef.current = null;
    if (!pending) return false;
    const before = useGameStore.getState().treeVersion;
    setNodeNote(pending.nodeId, pending.note);
    if (useGameStore.getState().treeVersion === before) return false;
    window.dispatchEvent(new Event(GAME_DRAFT_COMMITTED_EVENT));
    return true;
  }, [setNodeNote]);

  const scrollNoteEditorIntoView = React.useCallback(() => {
    const editor = noteTextareaRef.current;
    if (!editor) return;
    window.setTimeout(() => {
      try {
        editor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch {
        // Best effort for browsers with partial scrollIntoView support.
      }
    }, 0);
  }, []);

  const focusNoteEditor = React.useCallback(() => {
    const editor = noteTextareaRef.current;
    if (!editor) return false;
    editor.focus();
    const cursor = editor.value.length;
    editor.setSelectionRange(cursor, cursor);
    scrollNoteEditorIntoView();
    return true;
  }, [scrollNoteEditorIntoView]);

  const requestNoteEditorFocus = React.useCallback(() => {
    shouldFocusNoteRef.current = true;
    window.setTimeout(() => {
      if (!shouldFocusNoteRef.current) return;
      if (focusNoteEditor()) shouldFocusNoteRef.current = false;
    }, 0);
  }, [focusNoteEditor]);

  React.useEffect(() => {
    noteDraftRef.current = noteDraft;
  }, [noteDraft]);

  React.useEffect(() => {
    // A new node initially renders with the previous editor's draft. Wait for
    // the sync below before assigning that text to the arriving node.
    if (previousNoteNodeIdRef.current !== currentNode.id) return;
    pendingNoteRef.current = isEditingNote && noteDraft !== currentNote
      ? { nodeId: currentNode.id, note: noteDraft }
      : null;
  }, [currentNode.id, currentNote, isEditingNote, noteDraft]);

  React.useEffect(() => {
    // Keep what was typed before the sync below replaces it with the arriving
    // node's note. It belongs to the node being left.
    const rescue = getNoteDraftRescue({
      previousNodeId: previousNoteNodeIdRef.current,
      currentNodeId: currentNode.id,
      isEditing: isEditingNote,
      draft: noteDraftRef.current,
      previousNote: previousNoteTextRef.current,
    });
    if (rescue) {
      pendingNoteRef.current = null;
      setNodeNote(rescue.nodeId, rescue.note);
    }

    const sync = getNoteEditorSyncDecision({
      previousNodeId: previousNoteNodeIdRef.current,
      currentNodeId: currentNode.id,
      currentNote,
      isEditing: isEditingNote,
    });
    previousNoteNodeIdRef.current = currentNode.id;
    previousNoteTextRef.current = currentNote;
    if (!sync) return;
    setNoteDraft(sync.draft);
    setIsEditingNote(sync.editing);
  }, [currentNode.id, currentNote, isEditingNote, setNodeNote]);

  useGameDraftLifecycle(preservePendingNote, () => setIsEditingNote(false));

  React.useEffect(() => {
    if (!isEditingNote || !shouldFocusNoteRef.current) return;
    if (focusNoteEditor()) shouldFocusNoteRef.current = false;
  }, [focusNoteEditor, isEditingNote]);

  React.useEffect(() => {
    if (!isEditingNote) {
      setKeyboardInset(0);
      return;
    }
    const visualViewport = getVisualViewport();
    if (!visualViewport) return;
    const updateForKeyboard = () => {
      const inset = getVisualKeyboardInset();
      setKeyboardInset(inset);
      if (inset > 0) scrollNoteEditorIntoView();
    };
    updateForKeyboard();
    visualViewport.addEventListener('resize', updateForKeyboard);
    visualViewport.addEventListener('scroll', updateForKeyboard);
    return () => {
      visualViewport.removeEventListener('resize', updateForKeyboard);
      visualViewport.removeEventListener('scroll', updateForKeyboard);
    };
  }, [isEditingNote, scrollNoteEditorIntoView]);

  const startNoteEdit = React.useCallback(() => {
    noteDraftRef.current = currentNote;
    pendingNoteRef.current = null;
    setNoteDraft(currentNote);
    requestNoteEditorFocus();
    setIsEditingNote(true);
  }, [currentNote, requestNoteEditorFocus]);

  React.useEffect(() => {
    if (!showNotesBlock || focusRequest <= 0 || focusRequest === lastFocusRequestRef.current) return;
    lastFocusRequestRef.current = focusRequest;
    startNoteEdit();
  }, [focusRequest, showNotesBlock, startNoteEdit]);

  const changeNoteDraft = (draft: string) => {
    if (useGameStore.getState().currentNode.id !== currentNode.id) return;
    // A page-hide event can arrive before a render's passive effects.
    noteDraftRef.current = draft;
    pendingNoteRef.current = draft !== currentNote ? { nodeId: currentNode.id, note: draft } : null;
    setNoteDraft(draft);
  };

  const saveNote = () => {
    preservePendingNote();
    setIsEditingNote(false);
  };

  const shapeCoachNoteSource = isEditingNote ? noteDraft : currentNote;
  const hasShapeCoachNoteBlock = Boolean(shapeCoachNoteBlock && shapeCoachNoteSource.includes(shapeCoachNoteBlock));

  const addShapeCoachToNote = () => {
    if (!shapeCoachNoteBlock || hasShapeCoachNoteBlock) return;
    if (isEditingNote) {
      changeNoteDraft(appendNoteBlock(noteDraftRef.current, shapeCoachNoteBlock));
      requestNoteEditorFocus();
      return;
    }

    setCurrentNodeNote(appendNoteBlock(currentNote, shapeCoachNoteBlock));
    setIsEditingNote(false);
  };

  /**
   * The board as it stands, dropped into the note as a fenced diagram.
   *
   * A note is saved into the SGF comment, so this travels with the file: a
   * variation can carry the position it is about rather than describing it.
   */
  const boardNoteBlock = React.useMemo(
    () => formatBoardNoteBlock({
      board: currentNode.gameState.board,
      lastMove: currentNode.move,
      toPlay: currentNode.gameState.currentPlayer,
      moveNumber: depth,
    }),
    [currentNode, depth],
  );
  const hasBoardNoteBlock = noteDraft.includes(boardNoteBlock);

  const addBoardToNote = () => {
    if (hasBoardNoteBlock) return;
    changeNoteDraft(appendNoteBlock(noteDraftRef.current, boardNoteBlock));
    requestNoteEditorFocus();
  };

  const cancelNoteEdit = () => {
    pendingNoteRef.current = null;
    noteDraftRef.current = currentNote;
    setNoteDraft(currentNote);
    setIsEditingNote(false);
  };

  const handleNoteKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    const action = getNoteEditorKeyAction({
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      isComposing: isComposingKeyEvent(event.nativeEvent),
    });
    if (action === 'cancel') {
      event.preventDefault();
      cancelNoteEdit();
    } else if (action === 'save') {
      event.preventDefault();
      saveNote();
    }
  };

  const touchOnly = useMemo(() => mediaQueryMatches(TOUCH_ONLY_MEDIA), []);
  // The empty note is a button showing "Add a note" and the way to start one.
  // Its name starts with the words it shows, so a voice command reading them
  // finds it; the shortcut follows where the hint prints it too.
  const emptyNoteShowsShortcut = noteShortcutLabel !== 'Disabled' && !touchOnly;
  const emptyNoteLabel = emptyNoteShowsShortcut
    ? t('shortcut.title', { label: t('notes.panel.emptyTitle'), shortcut: noteShortcutLabel })
    : t('notes.panel.emptyTitle');

  const analysisStatusText = useMemo(() => {
    if (!isAnalysisMode) return touchOnly ? t('notes.panel.analysisOff') : t('notes.panel.analysisOffTab');
    if (engineStatus === 'error') {
      return engineError ? t('notes.panel.engineErrorDetail', { error: engineError }) : t('notes.panel.engineError');
    }
    // Turning analysis on before the engine is up left this saying "Analyzing
    // move..." while a ~30MB model was still downloading and compiling —
    // nothing was being analyzed, and the wait reads as a stall. Say what the
    // header pill says, from the same constant, rather than a third wording.
    if (engineStatus === 'loading') return `${t('engine.activity.loading')}…`;
    return t('notes.panel.analyzing');
  }, [engineError, engineStatus, isAnalysisMode, t, touchOnly]);

  const infoText = (() => {
    if (!showInfoBlock) return '';

    if (!parent) {
      return formatRootInfoText({ rootNode, currentNode, gameRules }, t.locale);
    }

    if (!move) {
      return `${currentNoMoveLabel}\n${t('notes.panel.toPlay', { player: playerToShort(currentNode.gameState.currentPlayer, t) })}`;
    }

    // The move line needs nothing from the engine — it is the move that was
    // played — but it sat behind the analysis check, so anyone reading a game
    // with analysis off got a status string where the move should be, under a
    // heading that already says the analysis is off. Lead with the move either
    // way and let the status follow it.
    const moveLine = `${t('notes.panel.moveLine', { number: depth, player: playerToShort(move.player, t), move: label })}\n`;

    if (!currentNode.analysis) return `${moveLine}${analysisStatusText}`;

    let text = moveLine;

    if (showProDetails && topMove && topMoveLabel) {
      const topScore = typeof topMove.scoreLead === 'number' ? `${topMove.scoreLead > 0 ? '+' : ''}${topMove.scoreLead.toFixed(1)}` : '?';
      if (topMoveLabel !== label) text += `${t('notes.panel.topMove', { move: topMoveLabel, score: topScore })}\n`;
      else text += `${t('notes.panel.bestMove')}\n`;
      if (topMove.pv && topMove.pv.length > 0) {
        text += `${t('notes.panel.pv', { player: playerToShort(move.player, t), moves: topMove.pv.join(' ') })}\n`;
      }
    }

    if (showProDetails && policyStats?.rank) {
      text += `${t('notes.panel.policyRank', { rank: policyStats.rank, percent: formatPercent(policyStats.prob) })}\n`;
      if (policyStats.rank !== 1 && policyStats.best) {
        const bestLabel = pointLabel(policyStats.best, boardSize, t);
        text += `${t('notes.panel.policyBest', { move: bestLabel, percent: formatPercent(policyStats.best.prob) })}\n`;
      }
    }

    if (showProDetails && humanStats) {
      const percent = formatPercent(humanStats.prob);
      text += `${
        humanStats.rank
          ? t('notes.panel.humanRanked', { profile: humanProfileLabel, rank: humanStats.rank, percent })
          : t('notes.panel.human', { profile: humanProfileLabel, percent })
      }\n`;
      if (humanStats.rank !== 1 && humanStats.best) {
        const bestLabel = pointLabel(humanStats.best, boardSize, t);
        text += `${t('notes.panel.humanPick', { move: bestLabel, percent: formatPercent(humanStats.best.prob) })}\n`;
      }
    }

    if (showProDetails && currentNode.aiThoughts) text += `\n${t('notes.panel.aiThoughts', { text: currentNode.aiThoughts })}`;

    return text;
  })();

  if (!showInfoBlock && !showNotesBlock) return null;

  return (
    <div className="flex flex-col min-h-0">
      {showInfoBlock && (
        <div
          className={[
            showNotesBlock ? 'max-h-32' : 'max-h-56',
            'p-2 text-xs text-[var(--ui-text-muted)] whitespace-pre-wrap font-mono overflow-y-auto',
          ].join(' ')}
        >
          {currentNode.analysis?.engineWarning && <div role="status" className="mb-2 font-semibold">{currentNode.analysis.engineWarning}</div>}
          {infoText || (currentNode.analysis ? '' : analysisStatusText)}
          {showProDetails && currentNode.analysis && (
            <details className="mt-2">
              <summary className="cursor-pointer">{t('notes.engineDetails')}</summary>
              <div>{t('notes.searchDepth', { actual: currentNode.analysis.rootVisits ?? '–', requested: currentNode.analysisVisitsRequested ?? '–' })}</div>
              <div>{t(currentNode.analysis.ownershipMode === 'tree' ? 'notes.ownershipTree'
                : currentNode.analysis.ownershipMode === 'root' ? 'notes.ownershipDirect' : 'notes.ownershipNone')}</div>
              {Object.entries(analysisDetails(currentNode.analysis)).map(([name, value]) =>
                name !== 'engineWarning' && value != null && <div className="break-all" key={name}>{name} {typeof value === 'number' ? Number(value.toPrecision(6)) : value}</div>)}
            </details>
          )}
        </div>
      )}

      {showShapeCoach && moveInsight && moveInsightCoach && (
        <div
          className={[
            showInfoBlock ? 'border-t border-[var(--ui-border)]' : '',
            showNotesBlock ? 'border-b border-[var(--ui-border)]' : '',
            'px-2 py-2 text-xs',
          ].join(' ')}
          data-shape-coach={moveInsight.tone}
        >
          <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">{t('notes.panel.shapeCoach')}</div>
              {/* The shape library and its coaching are written in English. */}
              <div className="truncate font-semibold text-[var(--ui-text)]" lang="en">{moveInsight.label}</div>
            </div>
            <span className="shrink-0 rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-1.5 py-0.5 text-[0.625rem] font-semibold capitalize text-[var(--ui-accent)]">
              {t(`notes.panel.tone.${moveInsight.tone}`)}
            </span>
          </div>
          <div className="grid gap-1.5">
            <div>
              <span className="font-semibold text-[var(--ui-text)]">
                {t('notes.panel.beginner')}
                {t.sentenceGap}
              </span>
              <span className="ui-text-muted" lang="en">{moveInsightCoach.beginner}</span>
            </div>
            {showProDetails && (
              <div>
                <span className="font-semibold text-[var(--ui-text)]">
                  {t('notes.panel.pro')}
                  {t.sentenceGap}
                </span>
                <span className="ui-text-muted" lang="en">{moveInsightCoach.pro}</span>
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-1" lang="en">
            {moveInsightCoach.checks.map((check) => (
              <span key={check} className="rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] px-1.5 py-0.5 text-[0.625rem] ui-text-faint">
                {check}
              </span>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="panel-action-button"
              onClick={addShapeCoachToNote}
              disabled={hasShapeCoachNoteBlock}
              title={hasShapeCoachNoteBlock ? t('notes.panel.coachInNoteTitle') : t('notes.panel.coachAddTitle')}
              aria-label={hasShapeCoachNoteBlock
                ? t('notes.panel.coachInNoteLabel', { shape: moveInsight.label })
                : t('notes.panel.coachAddLabel', { shape: moveInsight.label })}
            >
              <FaStickyNote size={11} aria-hidden="true" />
              <span>{hasShapeCoachNoteBlock ? t('notes.panel.inNote') : t('notes.panel.addToNote')}</span>
            </button>
            {moveInsight.learnMoreUrl ? (
              <a
                href={moveInsight.learnMoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="panel-action-button font-semibold text-[var(--ui-accent)]"
                aria-label={t('notes.panel.learnMoreAbout', { shape: moveInsight.label })}
              >
                {t('notes.panel.learnMore')}
              </a>
            ) : null}
          </div>
        </div>
      )}

      {showNotesBlock && (
        <div
          className={[
            showInfoBlock && !hasShapeCoach ? 'border-t border-[var(--ui-border)]' : '',
            'p-2 flex flex-col gap-2 min-h-0',
          ].join(' ')}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="text-xs font-semibold ui-text-faint" title={t('notes.panel.noteTitle')}>{t('notes.panel.note')}</div>
              {/* Nothing to size until there is text: the steppers only stood
                  next to an empty placeholder. */}
              {(noteHasContent || isEditingNote) && (
              <div className="flex items-center rounded border border-[var(--ui-border)] bg-[var(--ui-surface)]" role="group" aria-label={t('notes.panel.textSize')}>
                <button
                  type="button"
                  className="grid h-11 w-11 place-items-center text-[var(--ui-text-muted)] not-disabled:hover:text-[var(--ui-text)] disabled:opacity-40 desktop-shell:h-7 desktop-shell:w-7"
                  onClick={() => adjustNoteFontScale(-NOTE_FONT_SCALE_STEP)}
                  disabled={fontScale <= NOTE_FONT_SCALE_MIN + 0.001}
                  title={t('notes.panel.smallerTitle')}
                  aria-label={t('notes.panel.smallerTitle')}
                >
                  <FaMinus size={9} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="grid h-11 w-11 place-items-center text-[var(--ui-text-muted)] not-disabled:hover:text-[var(--ui-text)] disabled:opacity-40 desktop-shell:h-7 desktop-shell:w-7"
                  onClick={() => adjustNoteFontScale(NOTE_FONT_SCALE_STEP)}
                  disabled={fontScale >= NOTE_FONT_SCALE_MAX - 0.001}
                  title={t('notes.panel.largerTitle')}
                  aria-label={t('notes.panel.largerTitle')}
                >
                  <FaPlus size={9} aria-hidden="true" />
                </button>
              </div>
              )}
            </div>
            {isEditingNote ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="panel-action-button"
                  onClick={addBoardToNote}
                  disabled={hasBoardNoteBlock}
                  title={hasBoardNoteBlock ? t('notes.panel.boardInNoteTitle') : t('notes.panel.addBoardTitle')}
                  aria-label={hasBoardNoteBlock ? t('notes.panel.boardInNoteTitle') : t('notes.panel.addBoardTitle')}
                  data-note-add-board="true"
                >
                  <FaTh size={11} aria-hidden="true" />
                  <span>{hasBoardNoteBlock ? t('notes.panel.boardInNote') : t('notes.panel.addBoard')}</span>
                </button>
                <button
                  type="button"
                  className="panel-action-button"
                  onClick={saveNote}
                  title={t('shortcut.title', { label: t('notes.panel.saveNote'), shortcut: 'Enter, Ctrl+S, Cmd+S' })}
                  aria-label={t('shortcut.keyboardLabel', {
                    label: t('notes.panel.saveNote'),
                    shortcut: t('notes.panel.saveKeysSpoken'),
                  })}
                  data-note-save="true"
                >
                  <FaSave size={11} aria-hidden="true" />
                  <span>{t('notes.panel.save')}</span>
                </button>
                <button
                  type="button"
                  className="panel-action-button"
                  onClick={cancelNoteEdit}
                  title={t('shortcut.title', { label: t('notes.panel.cancelEdit'), shortcut: 'Escape' })}
                  aria-label={t('shortcut.keyboardLabel', { label: t('notes.panel.cancelEdit'), shortcut: 'Escape' })}
                  data-note-cancel="true"
                >
                  <FaTimes size={11} aria-hidden="true" />
                  <span>{t('common.cancel')}</span>
                </button>
              </div>
            ) : noteHasContent ? (
              <button
                type="button"
                className="panel-action-button"
                onClick={startNoteEdit}
                title={noteActionTitle}
                aria-label={
                  noteShortcutLabel === 'Disabled'
                    ? noteActionLabel
                    : t('shortcut.keyboardLabel', { label: noteActionLabel, shortcut: noteShortcutLabel })
                }
                data-note-edit="true"
              >
                <FaEdit size={11} aria-hidden="true" />
                <span>{t('notes.panel.edit')}</span>
                {noteShortcutLabel !== 'Disabled' && (
                  <kbd className="font-mono text-[0.625rem] ui-text-faint">{noteShortcutLabel}</kbd>
                )}
              </button>
            ) : null}
          </div>
          {isEditingNote ? (
            <textarea
              ref={noteTextareaRef}
              value={noteDraft}
              onChange={(e) => changeNoteDraft(e.target.value)}
              onKeyDown={handleNoteKeyDown}
              onFocus={scrollNoteEditorIntoView}
              aria-label={t('notes.panel.userNote')}
              aria-keyshortcuts="Enter Control+S Meta+S Escape"
              data-note-editor="true"
              data-note-keyboard-aware="true"
              placeholder={t('notes.panel.placeholder')}
              className="w-full min-h-[88px] max-h-44 ui-input rounded p-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono resize-y"
              style={{
                fontSize: `${fontScale * 0.875}rem`,
                scrollMarginBlockEnd: `calc(${keyboardInset}px + var(--mobile-tabbar-height, 0px) + var(--mobile-bottom-controls-height, 0px) + 24px)`,
              }}
            />
          ) : (
            <div
              className="min-h-[88px] max-h-44 cursor-text overflow-y-auto rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] p-2 text-sm leading-6 text-[var(--ui-text-muted)]"
              data-note-preview="true"
              style={{ fontSize: `${fontScale * 0.875}rem` }}
              onClick={startNoteEdit}
              role={noteHasContent ? undefined : 'button'}
              tabIndex={noteHasContent ? undefined : 0}
              aria-label={noteHasContent ? undefined : emptyNoteLabel}
              onKeyDown={noteHasContent ? undefined : (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                startNoteEdit();
              }}
            >
              {noteHasContent ? (
                <NotePreview note={currentNote} />
              ) : (
                <div className="flex h-full min-h-[4.5rem] flex-col items-center justify-center text-xs ui-text-faint">
                  <span className="font-semibold text-[var(--ui-text-muted)]">{t('notes.panel.emptyTitle')}</span>
                  <span>
                    {emptyNoteShowsShortcut
                      ? t('notes.panel.emptySelectOrPress', { shortcut: noteShortcutLabel })
                      : t('notes.panel.emptySelect')}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const NotesPanel = React.memo(NotesPanelView);
