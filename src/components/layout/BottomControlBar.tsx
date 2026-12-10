import React, { useEffect, useRef, useState } from 'react';
import {
  FaCheckCircle,
  FaExclamationTriangle,
  FaStepBackward,
  FaFastBackward,
  FaChevronLeft,
  FaChevronRight,
  FaChevronUp,
  FaChevronDown,
  FaFastForward,
  FaStepForward,
  FaSyncAlt,
  FaEllipsisH,
  FaUndo,
  FaLevelUpAlt,
  FaRobot,
  FaFlag,
  FaEdit,
  FaCalculator,
} from 'react-icons/fa';
import type { Player } from '../../types';
import { IconButton } from './ui';
import { STONE_SIZE } from './types';
import { publicUrl } from '../../utils/publicUrl';
import { useShortcutLabels } from '../../hooks/useShortcutLabels';
import { formatGameInfoPlayer } from '../../utils/gameInfoDisplay';
import { restoreFocusIfUnclaimed } from '../../utils/focusRestore';
import { getResizeObserverConstructor } from '../../utils/resizeObserver';
import { parseIntegerDraft } from '../../utils/numberDraft';
import type { BranchInfo } from '../../utils/branchNavigation';
import { getSaveStatusDisplay, type AutoSaveStatus } from '../../utils/saveStatusDisplay';
import { useBackGestureToClose } from '../../hooks/useEscapeToClose';
import { useDocumentFlag } from '../../hooks/useDocumentFlag';
import { useT } from '../../i18n/useT';

const BOTTOM_CONTROL_SHORTCUT_IDS = [
  'pass',
  'nav-back',
  'nav-forward',
  'nav-start',
  'nav-end',
  'nav-back-10',
  'nav-forward-10',
  'branch-prev',
  'branch-next',
  'prev-mistake',
  'next-mistake',
  'rotate-board',
] as const;

type BottomControlShortcutId = (typeof BOTTOM_CONTROL_SHORTCUT_IDS)[number];

interface BottomControlBarProps {
  passTurn: () => void;
  navigateBack: () => void;
  navigateForward: () => void;
  canNavigateBack?: boolean;
  canNavigateForward?: boolean;
  navigateToMove: (moveNumber: number) => void;
  navigateStart: () => void;
  navigateEnd: () => void;
  branchInfo?: BranchInfo | null;
  switchBranch?: (direction: 1 | -1) => void;
  switchToBranchIndex?: (index: number) => void;
  findMistake: (dir: 'undo' | 'redo') => void;
  canFindPreviousMistake?: boolean;
  canFindNextMistake?: boolean;
  rotateBoard: () => void;
  currentPlayer: Player;
  currentMoveNumber: number;
  totalMovesInCurrentLine: number;
  boardSize: number;
  handicap: number;
  blackName?: string;
  whiteName?: string;
  blackRank?: string;
  whiteRank?: string;
  capturedBlack?: number;
  capturedWhite?: number;
  isInsertMode: boolean;
  passPolicyColor: string | null;
  passPv: { idx: number; player: Player } | null;
  jumpBack: (n: number) => void;
  jumpForward: (n: number) => void;
  isMobile?: boolean;
  onUndo?: () => void;
  onAiMove?: () => void;
  /** The colour the engine is currently playing, or null when it is not. */
  engineOpponent?: 'black' | 'white' | null;
  /** Hand the position on screen to the engine, or take it back. */
  onPlayFromHere?: () => void;
  onResign?: () => void;
  unsavedChanges?: boolean;
  autoSaveStatus?: AutoSaveStatus | null;
  isEditMode?: boolean;
  scoringMode?: boolean;
  onToggleEdit?: () => void;
  onToggleScore?: () => void;
  editDisabled?: boolean;
  scoreDisabled?: boolean;
  editShortcut?: string;
  scoreShortcut?: string;
  /**
   * Edit and Score as icons in the bar itself. The Simple layout turns this
   * off and they sit in the More sheet instead, as they already do on the
   * narrowest phones.
   */
  modeActionsInline?: boolean;
}

export const BottomControlBar: React.FC<BottomControlBarProps> = ({
  passTurn,
  navigateBack,
  navigateForward,
  canNavigateBack = true,
  canNavigateForward = true,
  navigateToMove,
  navigateStart,
  navigateEnd,
  branchInfo = null,
  switchBranch,
  switchToBranchIndex,
  findMistake,
  canFindPreviousMistake = true,
  canFindNextMistake = true,
  rotateBoard,
  currentPlayer,
  currentMoveNumber,
  totalMovesInCurrentLine,
  boardSize,
  handicap,
  blackName = '',
  whiteName = '',
  blackRank = '',
  whiteRank = '',
  capturedBlack = 0,
  capturedWhite = 0,
  isInsertMode,
  passPolicyColor,
  passPv,
  jumpBack,
  jumpForward,
  isMobile = false,
  onUndo,
  onAiMove,
  engineOpponent,
  onPlayFromHere,
  onResign,
  unsavedChanges = false,
  autoSaveStatus = null,
  isEditMode = false,
  scoringMode = false,
  onToggleEdit,
  onToggleScore,
  editDisabled = false,
  scoreDisabled = false,
  editShortcut,
  scoreShortcut,
  modeActionsInline = true,
}) => {
  const passBtnRef = useRef<HTMLButtonElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const moreCloseRef = useRef<HTMLButtonElement>(null);
  const [passBtnHeight, setPassBtnHeight] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  // The install card yields to the More Controls sheet (index.css).
  useDocumentFlag('bottom-more-sheet', isMobile && moreOpen ? 'open' : null);
  const [suppressMoreTriggerFocusRing, setSuppressMoreTriggerFocusRing] = useState(false);
  const moreSheetId = React.useId();
  const moreSheetTitleId = React.useId();
  const [isMoveNumberEditing, setIsMoveNumberEditing] = useState(false);
  const [moveNumberDraft, setMoveNumberDraft] = useState('');
  const skipMoveNumberBlurCommit = useRef(false);
  const [isBranchIndexEditing, setIsBranchIndexEditing] = useState(false);
  const [branchIndexDraft, setBranchIndexDraft] = useState('');
  const skipBranchIndexBlurCommit = useRef(false);
  // Enter and Escape blur the field, which then unmounts; without a hand-back
  // focus fell to <body> and the next Tab started from the top of the page.
  const moveNumberButtonRef = useRef<HTMLButtonElement>(null);
  const branchIndexButtonRef = useRef<HTMLButtonElement>(null);
  const t = useT();
  const shortcutLabels = useShortcutLabels(BOTTOM_CONTROL_SHORTCUT_IDS);
  const withShortcut = (label: string, id: BottomControlShortcutId) =>
    t('shortcut.title', { label, shortcut: shortcutLabels[id] });
  const showBranchControl = !!branchInfo?.hasBranches && !!switchBranch && !!switchToBranchIndex;
  const branchDepthLabel = showBranchControl && branchInfo && !branchInfo.isAtFork ? `+${branchInfo.depthFromBranchRoot}` : null;
  const branchTitle = showBranchControl && branchInfo
    ? branchInfo.isAtFork
      ? t('bottomBar.branchOf', { index: branchInfo.currentIndex, total: branchInfo.totalBranches })
      : t.plural('bottomBar.branchDepth', branchInfo.depthFromBranchRoot, {
          index: branchInfo.currentIndex,
          total: branchInfo.totalBranches,
          count: branchInfo.depthFromBranchRoot,
        })
    : '';
  const blackPlayerLabel = formatGameInfoPlayer(blackName, blackRank, t('common.black'));
  const whitePlayerLabel = formatGameInfoPlayer(whiteName, whiteRank, t('common.white'));
  const blackCaptures = capturedWhite;
  const whiteCaptures = capturedBlack;
  const currentPlayerLabel = currentPlayer === 'black' ? blackPlayerLabel : whitePlayerLabel;
  const currentCaptureCount = currentPlayer === 'black' ? blackCaptures : whiteCaptures;
  const matchupSummary = t(currentPlayer === 'black' ? 'bottomBar.matchup.blackToPlay' : 'bottomBar.matchup.whiteToPlay', {
    black: blackPlayerLabel,
    blackCaptures,
    white: whitePlayerLabel,
    whiteCaptures,
  });
  const metaDividerClass = 'mobile-bottom-meta-divider text-[var(--ui-text-faint)]';
  const activePlayerClass = 'text-[var(--ui-accent)] font-semibold';
  const inactivePlayerClass = 'text-[var(--ui-text-faint)]';
  const mobileSaveStatus = getSaveStatusDisplay(unsavedChanges, autoSaveStatus, t.locale);
  const mobileSaveStatusClass = mobileSaveStatus
    ? mobileSaveStatus.tone === 'danger'
      ? 'border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]'
      : mobileSaveStatus.tone === 'success'
        ? 'border-[var(--ui-success)] bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
        : mobileSaveStatus.tone === 'accent'
          ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
          : 'border-[var(--ui-warning)] bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]'
    : '';
  const mobileSaveStatusIcon = mobileSaveStatus
    ? mobileSaveStatus.state === 'saved'
      ? <FaCheckCircle size={9} aria-hidden="true" />
      : mobileSaveStatus.state === 'pending'
        ? <FaSyncAlt size={9} aria-hidden="true" className="animate-spin" />
        : <FaExclamationTriangle size={9} aria-hidden="true" />
    : null;
  const editPositionTitle = editShortcut
    ? t('shortcut.title', { label: t('bottomBar.editPosition'), shortcut: editShortcut })
    : t('bottomBar.editPosition');
  const scorePositionTitle = scoreShortcut
    ? t('shortcut.title', { label: t('bottomBar.scorePosition'), shortcut: scoreShortcut })
    : t('bottomBar.scorePosition');
  const mobileMoreActionClass = 'w-full min-h-12 px-2.5 py-2 text-left hover:bg-[var(--ui-surface-2)] active:bg-[var(--ui-surface-2)] rounded-lg flex items-center gap-2 transition-colors';

  useEffect(() => {
    const el = passBtnRef.current;
    if (!el) return;
    const update = () => setPassBtnHeight(el.getBoundingClientRect().height);
    update();
    const ResizeObserverConstructor = getResizeObserverConstructor();
    if (!ResizeObserverConstructor) return;
    const obs = new ResizeObserverConstructor(() => update());
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const closeMoreControls = React.useCallback((inputMode: 'pointer' | 'keyboard' = 'keyboard') => {
    setMoreOpen(false);
    setSuppressMoreTriggerFocusRing(inputMode === 'pointer');
    if (typeof window !== 'undefined') {
      window.setTimeout(() => restoreFocusIfUnclaimed(moreTriggerRef.current), 0);
    }
  }, []);

  const closeMoreControlsFromAction = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    closeMoreControls(event.detail === 0 ? 'keyboard' : 'pointer');
  }, [closeMoreControls]);

  /**
   * This sheet only exists on touch, which is the one place the back gesture is
   * the expected way out -- and it was the one modal here that did not answer
   * it, so back closed the installed app instead of the sheet. The key handler
   * below cannot ask for it: it listens in the capture phase to outrank
   * Layout's Escape handlers, so it cannot use `useEscapeToClose`, which is the
   * only other route into `overlayBackStack`. 'pointer' because a gesture is
   * not a keyboard, so the trigger should come back without a focus ring.
   */
  useBackGestureToClose(React.useCallback(() => closeMoreControls('pointer'), [closeMoreControls]), moreOpen);

  useEffect(() => {
    if (!suppressMoreTriggerFocusRing) return;
    const trigger = moreTriggerRef.current;
    if (!trigger) return;
    const clearSuppression = () => setSuppressMoreTriggerFocusRing(false);
    trigger.addEventListener('blur', clearSuppression);
    document.addEventListener('keydown', clearSuppression, true);
    return () => {
      trigger.removeEventListener('blur', clearSuppression);
      document.removeEventListener('keydown', clearSuppression, true);
    };
  }, [suppressMoreTriggerFocusRing]);

  useEffect(() => {
    if (!moreOpen) return;
    const focusableSelector = [
      'a[href]:not([tabindex="-1"])',
      'button:not([disabled]):not([tabindex="-1"])',
      'input:not([disabled]):not([tabindex="-1"])',
      'select:not([disabled]):not([tabindex="-1"])',
      'textarea:not([disabled]):not([tabindex="-1"])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const focusCloseButton = window.requestAnimationFrame(() => {
      moreCloseRef.current?.focus({ preventScroll: true });
    });
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-bottom-more]')) return;
      closeMoreControls('pointer');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMoreControls('keyboard');
        return;
      }
      if (event.key !== 'Tab' || event.defaultPrevented) return;

      const sheet = moreSheetRef.current;
      if (!sheet) return;
      const focusableElements = Array.from(sheet.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }

      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || !sheet.contains(activeElement))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (activeElement === last || !sheet.contains(activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(focusCloseButton);
      window.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [closeMoreControls, moreOpen]);

  const openMoveNumberEditor = () => {
    if (isInsertMode) return;
    setMoveNumberDraft(String(currentMoveNumber));
    setIsMoveNumberEditing(true);
  };

  const commitMoveNumberEdit = () => {
    const parsed = parseIntegerDraft(moveNumberDraft);
    if (parsed != null) {
      navigateToMove(parsed);
    } else {
      setMoveNumberDraft(String(currentMoveNumber));
    }
    setIsMoveNumberEditing(false);
  };

  const cancelMoveNumberEdit = () => {
    skipMoveNumberBlurCommit.current = true;
    setMoveNumberDraft(String(currentMoveNumber));
    setIsMoveNumberEditing(false);
  };

  const handleMoveNumberKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === 'Escape') {
      if (event.key === 'Escape') cancelMoveNumberEdit();
      event.currentTarget.blur();
      window.setTimeout(() => restoreFocusIfUnclaimed(moveNumberButtonRef.current), 0);
    }
  };

  const handleMoveNumberBlur = () => {
    if (skipMoveNumberBlurCommit.current) {
      skipMoveNumberBlurCommit.current = false;
      return;
    }
    commitMoveNumberEdit();
  };

  const openBranchIndexEditor = () => {
    if (!showBranchControl || !branchInfo || isInsertMode) return;
    setBranchIndexDraft(String(branchInfo.currentIndex));
    setIsBranchIndexEditing(true);
  };

  const commitBranchIndexEdit = () => {
    if (showBranchControl && branchInfo && switchToBranchIndex) {
      const parsed = parseIntegerDraft(branchIndexDraft);
      if (parsed != null && parsed >= 1) {
        switchToBranchIndex(parsed);
      } else {
        setBranchIndexDraft(String(branchInfo.currentIndex));
      }
    }
    setIsBranchIndexEditing(false);
  };

  const cancelBranchIndexEdit = () => {
    skipBranchIndexBlurCommit.current = true;
    if (branchInfo?.hasBranches) setBranchIndexDraft(String(branchInfo.currentIndex));
    setIsBranchIndexEditing(false);
  };

  const handleBranchIndexKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === 'Escape') {
      if (event.key === 'Escape') cancelBranchIndexEdit();
      event.currentTarget.blur();
      window.setTimeout(() => restoreFocusIfUnclaimed(branchIndexButtonRef.current), 0);
    }
  };

  const handleBranchIndexBlur = () => {
    if (skipBranchIndexBlurCommit.current) {
      skipBranchIndexBlurCommit.current = false;
      return;
    }
    commitBranchIndexEdit();
  };

  const renderBranchIndexButton = (compact = false) => {
    if (!showBranchControl || !branchInfo) return null;
    // Only the full-size control edits; the chip opens More Controls. Both used
    // to swap in an autofocused field, and the chip's -- hidden by CSS on
    // phones -- took focus first, lost it to the sheet's, and its blur commit
    // closed both before a digit could be typed.
    if (isBranchIndexEditing && !compact) {
      return (
        <span className={compact ? 'inline-flex items-center gap-0.5' : 'inline-flex items-center gap-1'}>
          <span className="ui-text-faint">{compact ? t('bottomBar.branchShort') : t('tree.branch')}</span>
          <input
            type="number"
            value={branchIndexDraft}
            onChange={(event) => setBranchIndexDraft(event.target.value)}
            onKeyDown={handleBranchIndexKeyDown}
            onBlur={handleBranchIndexBlur}
            onFocus={(event) => event.currentTarget.select()}
            aria-label={t('bottomBar.branchNumber')}
            inputMode="numeric"
            min={1}
            max={branchInfo.totalBranches}
            className={compact ? 'w-5 bg-transparent p-0 text-right text-[var(--ui-text)] outline-none' : 'w-6 bg-transparent p-0 text-right font-mono text-[var(--ui-text)] outline-none'}
            autoFocus
          />
          <span className="font-mono ui-text-faint">/{branchInfo.totalBranches}</span>
          {branchDepthLabel && <span className="font-mono text-[var(--ui-accent)]">{branchDepthLabel}</span>}
        </span>
      );
    }

    return (
      <button
        type="button"
        ref={compact ? undefined : branchIndexButtonRef}
        className={[
          compact
            ? 'inline-flex min-w-0 items-center gap-0.5 rounded px-1 font-mono not-disabled:hover:bg-[var(--ui-surface-2)] disabled:opacity-50'
            : 'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-left not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50',
        ].join(' ')}
        title={branchTitle}
        aria-label={branchTitle}
        onClick={compact ? () => setMoreOpen(true) : openBranchIndexEditor}
        disabled={isInsertMode}
        data-bottom-branch-chip={compact ? 'true' : undefined}
      >
        <span className="ui-text-faint">{compact ? t('bottomBar.branchShort') : t('tree.branch')}</span>
        <span className="font-mono text-[var(--ui-text)]">{branchInfo.currentIndex}/{branchInfo.totalBranches}</span>
        {branchDepthLabel && <span className="font-mono text-[var(--ui-accent)]">{branchDepthLabel}</span>}
      </button>
    );
  };

  if (isMobile) {
    return (
      // A landmark so the primary game controls are reachable without tabbing
      // the whole page: this bar is fixed outside <main>, so on mobile it was
      // the only control cluster sitting in no landmark at all. The label
      // matches the "Board controls" toggle that shows and hides it.
      <div
        role="region"
        aria-label={t('topBar.boardControls')}
        className="mobile-bottom-controls ui-bar ui-bar-height ui-bar-pad border-t flex items-center gap-1.5 sm:gap-2 select-none"
      >
        <div className="relative">
          {passPolicyColor && (
            <div
              className="absolute inset-y-0 left-1/2 -translate-x-1/2 pointer-events-none rounded-full"
              style={{ height: '100%', aspectRatio: '1 / 1', backgroundColor: passPolicyColor }}
            />
          )}
          <button type="button"
            ref={passBtnRef}
            className="relative min-h-11 min-w-11 px-2.5 py-1.5 sm:px-3 sm:py-2 bg-transparent hover:bg-[var(--ui-surface-2)] rounded-md text-[0.6875rem] sm:text-xs font-medium text-[var(--ui-text)] transition-colors"
            onClick={passTurn}
            aria-label={t('bottomBar.passTurn')}
            title={withShortcut(t('nav.pass'), 'pass')}
          >
            {t('nav.pass')}
          </button>
          {passPv && (
            <div
              className="absolute pointer-events-none flex items-center justify-center"
              style={{
                left: '100%',
                top: '50%',
                width: passBtnHeight > 0 ? passBtnHeight : 32,
                height: passBtnHeight > 0 ? passBtnHeight : 32,
                transform: 'translate(0, -50%)',
                zIndex: 20,
              }}
            >
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage: `url('${publicUrl(`katrain/${passPv.player === 'black' ? 'B_stone.png' : 'W_stone.png'}`)}')`,
                  backgroundSize: 'contain',
                  backgroundPosition: 'center',
                  backgroundRepeat: 'no-repeat',
                }}
              />
              <div
                className="font-bold"
                style={{
                  color: passPv.player === 'black' ? 'white' : 'black',
                  fontSize: passBtnHeight > 0 ? passBtnHeight / (2 * STONE_SIZE * 1.55) : 12,
                  lineHeight: 1,
                }}
              >
                {passPv.idx}
              </div>
            </div>
          )}
        </div>

        <div className="mobile-bottom-navigation flex-1 min-w-0 flex items-center justify-center gap-1">
          <IconButton title={withShortcut(t('nav.back'), 'nav-back')} onClick={navigateBack} disabled={isInsertMode || !canNavigateBack}>
            <FaChevronLeft />
          </IconButton>
          <div
            className="mobile-bottom-meta min-w-0 max-w-full overflow-hidden px-2 py-1 text-[0.625rem] sm:text-xs font-mono text-[var(--ui-text-muted)] flex items-center gap-1"
            title={matchupSummary}
            aria-label={matchupSummary}
          >
            <span className="mobile-bottom-turn-chip inline-flex min-w-0 items-center gap-1" data-mobile-turn-chip="true">
              <span
                className={['mobile-bottom-stone', currentPlayer === 'black' ? 'mobile-bottom-stone-black' : 'mobile-bottom-stone-white'].join(' ')}
                aria-hidden="true"
              />
              <span className="mobile-bottom-current-player min-w-0 truncate font-sans font-semibold text-[var(--ui-text)]">
                {currentPlayerLabel}
              </span>
              {currentCaptureCount > 0 ? (
                <span className="mobile-bottom-current-captures text-[var(--ui-text-faint)]">
                  {t('gamestrip.captured', { count: currentCaptureCount })}
                </span>
              ) : null}
            </span>
            <span className={`${metaDividerClass} mx-1`}>|</span>
            <span className="mobile-bottom-board-size ui-text-faint">{boardSize}×{boardSize}</span>
            {handicap > 0 && (
              <>
                <span className={metaDividerClass}>·</span>
                <span className="mobile-bottom-handicap ui-text-faint">{t('gamestrip.handicap', { count: handicap })}</span>
              </>
            )}
            <span className={`${metaDividerClass} mx-1`}>|</span>
            {isMoveNumberEditing ? (
              <span className="mobile-bottom-move-editor inline-flex items-center gap-0.5">
                <span className="ui-text-faint">#</span>
                <input
                  type="number"
                  value={moveNumberDraft}
                  onChange={(event) => setMoveNumberDraft(event.target.value)}
                  onKeyDown={handleMoveNumberKeyDown}
                  onBlur={handleMoveNumberBlur}
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={t('nav.moveNumber')}
                  inputMode="numeric"
                  min={0}
                  max={totalMovesInCurrentLine}
                  className="w-8 border-b border-[var(--ui-border-strong)] bg-transparent p-0 text-right text-[var(--ui-text)] outline-none focus:border-[var(--ui-accent)]"
                  autoFocus
                />
                <span className="mobile-bottom-move-total ui-text-faint" aria-hidden="true">
                  /{totalMovesInCurrentLine}
                </span>
              </span>
            ) : (
              <button
                type="button"
                className="mobile-bottom-move-button inline-flex min-h-11 min-w-11 items-center justify-center rounded px-2 font-mono text-[var(--ui-text-muted)] not-disabled:hover:bg-[var(--ui-surface-2)] not-disabled:hover:text-[var(--ui-text)] disabled:opacity-50"
                ref={moveNumberButtonRef}
                title={t('bottomBar.setMoveNumber')}
                aria-label={t('bottomBar.moveOfTap', { move: currentMoveNumber, total: totalMovesInCurrentLine })}
                onClick={openMoveNumberEditor}
                disabled={isInsertMode}
              >
                <span className="mobile-bottom-move-hash">#</span>{currentMoveNumber}
                <span className="mobile-bottom-move-button-total">/{totalMovesInCurrentLine}</span>
              </button>
            )}
            {showBranchControl && (
              <>
                <span className={metaDividerClass}>·</span>
                {renderBranchIndexButton(true)}
              </>
            )}
            {mobileSaveStatus && (
              <>
                <span className={metaDividerClass}>·</span>
                <span
                  className={[
                    'inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wide',
                    mobileSaveStatusClass,
                  ].join(' ')}
                  title={mobileSaveStatus.title}
                  data-mobile-save-status="true"
                  data-mobile-save-state={mobileSaveStatus.state}
                >
                  {mobileSaveStatusIcon}
                  {/* aria-label on a plain span is not read, so the full status
                      is text for assistive tech and the short label is not. */}
                  <span className="mobile-bottom-save-status-label" aria-hidden="true">{mobileSaveStatus.compactLabel}</span>
                  <span className="sr-only">{mobileSaveStatus.title}</span>
                </span>
              </>
            )}
          </div>
          <IconButton title={withShortcut(t('nav.forward'), 'nav-forward')} onClick={navigateForward} disabled={isInsertMode || !canNavigateForward}>
            <FaChevronRight />
          </IconButton>
        </div>

        {/* An active mode keeps its icon in the bar whatever the layout, so
            the way back out is where the way in was. */}
        {(onToggleEdit || onToggleScore) && (modeActionsInline || isEditMode || scoringMode) && (
          <div className="mobile-bottom-mode-actions flex items-center gap-1 sm:gap-1.5">
            {onToggleEdit && (
              <button
                type="button"
                onClick={onToggleEdit}
                disabled={editDisabled}
                aria-pressed={isEditMode}
                aria-label={editPositionTitle}
                title={editPositionTitle}
                data-bottom-edit-toggle="true"
                className={[
                  'min-h-11 min-w-11 flex items-center justify-center rounded-md border-b-2 transition-colors touch-manipulation',
                  isEditMode
                    ? 'border-[var(--ui-accent)] text-[var(--ui-accent)]'
                    : 'border-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                  editDisabled ? 'opacity-40 cursor-not-allowed' : '',
                ].join(' ')}
              >
                <FaEdit size={15} />
              </button>
            )}
            {onToggleScore && (
              <button
                type="button"
                onClick={onToggleScore}
                disabled={scoreDisabled}
                aria-pressed={scoringMode}
                aria-label={scorePositionTitle}
                title={scorePositionTitle}
                data-bottom-score-toggle="true"
                className={[
                  'min-h-11 min-w-11 flex items-center justify-center rounded-md border-b-2 transition-colors touch-manipulation',
                  scoringMode
                    ? 'border-[var(--ui-accent)] text-[var(--ui-accent)]'
                    : 'border-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                  scoreDisabled ? 'opacity-40 cursor-not-allowed' : '',
                ].join(' ')}
              >
                <FaCalculator size={15} />
              </button>
            )}
          </div>
        )}

        <div
          className="relative"
          data-bottom-more
          data-bottom-more-focus-origin={suppressMoreTriggerFocusRing ? 'pointer' : 'keyboard'}
        >
          <IconButton
            title={t('bottomBar.more')}
            onClick={() => {
              setSuppressMoreTriggerFocusRing(false);
              setMoreOpen((prev) => !prev);
            }}
            ariaControls={moreSheetId}
            ariaExpanded={moreOpen}
            ariaHasPopup="dialog"
            suppressFocusTooltip={suppressMoreTriggerFocusRing}
            buttonRef={moreTriggerRef}
            className={suppressMoreTriggerFocusRing ? 'mobile-more-trigger-pointer-focus' : ''}
          >
            <FaEllipsisH />
          </IconButton>
          {moreOpen && (
            <>
              {/* Backdrop */}
              <div
                className="fixed inset-0 bg-black/50 z-40 transition-opacity backdrop-blur-[2px]"
                onClick={() => closeMoreControls('pointer')}
                aria-hidden="true"
              />
              {/* Bottom Sheet */}
              <div
                ref={moreSheetRef}
                id={moreSheetId}
                role="dialog"
                aria-modal="true"
                aria-labelledby={moreSheetTitleId}
                data-bottom-more-sheet="true"
                className="fixed bottom-[var(--mobile-tabbar-height,60px)] left-0 right-0 max-h-[70dvh] ui-panel border-t rounded-t-2xl shadow-[0_-10px_40px_rgba(0,0,0,0.3)] overflow-y-auto z-50 overscroll-contain pb-safe animate-slide-up select-none touch-manipulation"
              >
                <div className="sticky top-0 bg-[var(--ui-surface)]/95 backdrop-blur-md border-b border-[var(--ui-border)] px-4 py-2 flex items-center justify-between z-10">
                  <h2 id={moreSheetTitleId} className="m-0 text-sm font-semibold">{t('bottomBar.moreTitle')}</h2>
                  <button type="button"
                    ref={moreCloseRef}
                    onClick={(event) => closeMoreControls(event.detail === 0 ? 'keyboard' : 'pointer')}
                    aria-label={t('bottomBar.closeMore')}
                    title={t('bottomBar.closeMore')}
                    data-bottom-more-close="true"
                    className="-mr-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] touch-manipulation"
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M13 1L1 13M1 1L13 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 p-2" data-bottom-more-grid="true">
                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      navigateStart();
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canNavigateBack}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                      <FaStepBackward size={14} />
                    </div>
                    <div className="flex-1 font-medium">{t('bottomBar.startOfGame')}</div>
                  </button>

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      jumpBack(10);
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canNavigateBack}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                      <FaFastBackward size={14} />
                    </div>
                    <div className="flex-1 font-medium">{t('bottomBar.back10Moves')}</div>
                  </button>

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      jumpForward(10);
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canNavigateForward}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                      <FaFastForward size={14} />
                    </div>
                    <div className="flex-1 font-medium">{t('bottomBar.forward10Moves')}</div>
                  </button>

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      navigateEnd();
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canNavigateForward}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                      <FaStepForward size={14} />
                    </div>
                    <div className="flex-1 font-medium">{t('bottomBar.endOfGame')}</div>
                  </button>

                  <div className="col-span-2 h-px bg-[var(--ui-border)] mx-2 my-1" />

                  {showBranchControl && branchInfo && switchBranch && (
                    <>
                      <div className="col-span-2 px-3 pt-1 pb-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ui-text-faint">
                        {t('bottomBar.variation')}
                      </div>
                      <button type="button"
                        className={mobileMoreActionClass}
                        onClick={(event) => {
                          switchBranch(-1);
                          closeMoreControlsFromAction(event);
                        }}
                        disabled={isInsertMode}
                      >
                        <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                          <FaChevronUp size={14} />
                        </div>
                        <div className="flex-1 font-medium">{t('tree.previousBranch')}</div>
                        <div className="text-xs ui-text-faint">{shortcutLabels['branch-prev']}</div>
                      </button>

                      <button type="button"
                        className={mobileMoreActionClass}
                        onClick={(event) => {
                          switchBranch(1);
                          closeMoreControlsFromAction(event);
                        }}
                        disabled={isInsertMode}
                      >
                        <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                          <FaChevronDown size={14} />
                        </div>
                        <div className="flex-1 font-medium">{t('tree.nextBranch')}</div>
                        <div className="text-xs ui-text-faint">{shortcutLabels['branch-next']}</div>
                      </button>

                      <div
                        className="col-span-2 mx-2 px-3 py-2.5 rounded-lg bg-[var(--ui-surface)] border border-[var(--ui-border)] flex items-center justify-between gap-3"
                        data-bottom-branch-control="true"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold ui-text-faint uppercase tracking-wide">{t('bottomBar.currentBranch')}</div>
                          <div className="text-sm text-[var(--ui-text)]">{branchTitle}</div>
                        </div>
                        <div className="shrink-0 text-sm">{renderBranchIndexButton(false)}</div>
                      </div>

                      <div className="col-span-2 h-px bg-[var(--ui-border)] mx-2 my-1" />
                    </>
                  )}

                  {onUndo && (
                    <button type="button"
                      className={mobileMoreActionClass}
                      onClick={(event) => {
                        onUndo();
                        closeMoreControlsFromAction(event);
                      }}
                      disabled={!canNavigateBack}
                      title={canNavigateBack ? t('bottomBar.undoLastMove') : t('play.noUndo')}
                    >
                      <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                        <FaUndo size={14} />
                      </div>
                      <div className="flex-1 font-medium">{t('bottomBar.undoLastMove')}</div>
                    </button>
                  )}

                  {onAiMove && (
                    <button type="button"
                      className={mobileMoreActionClass}
                      onClick={(event) => {
                        onAiMove();
                        closeMoreControlsFromAction(event);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-accent)]">
                        <FaRobot size={14} />
                      </div>
                      <div className="flex-1 font-medium text-[var(--ui-accent)]">{t('bottomBar.requestAiMove')}</div>
                    </button>
                  )}

                  {/* The desktop review row carries this as a toggle; on a
                      phone the sheet is where the same action belongs. */}
                  {onPlayFromHere && (
                    <button type="button"
                      className={mobileMoreActionClass}
                      aria-pressed={!!engineOpponent}
                      /* The visible label is short on purpose: this grid is two
                         169px columns at 360px, and the full phrasing wrapped to
                         a second line, growing its row -- and its row partner --
                         from 48px to 60px. The sentence lives here instead. */
                      title={engineOpponent
                        ? t(engineOpponent === 'black' ? 'play.stopEngineBlack' : 'play.stopEngineWhite')
                        : t('bottomBar.playOnTitle')}
                      onClick={(event) => {
                        onPlayFromHere();
                        closeMoreControlsFromAction(event);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-accent)]">
                        <FaLevelUpAlt size={14} />
                      </div>
                      <div className="flex-1 font-medium text-[var(--ui-accent)]">
                        {engineOpponent ? t('bottomBar.stopEngine') : t('bottomBar.playFromHere')}
                      </div>
                    </button>
                  )}

                  {onResign && (
                    <button type="button"
                      className={`${mobileMoreActionClass} hover:bg-[var(--ui-danger-soft)] active:bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]`}
                      onClick={(event) => {
                        onResign();
                        closeMoreControlsFromAction(event);
                      }}
                    >
                      <div className="w-8 h-8 rounded-full bg-[var(--ui-danger-soft)] flex items-center justify-center text-[var(--ui-danger)]">
                        <FaFlag size={14} />
                      </div>
                      <div className="flex-1 font-medium">{t('play.resign')}</div>
                    </button>
                  )}

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      rotateBoard();
                      closeMoreControlsFromAction(event);
                    }}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                      <FaSyncAlt size={14} />
                    </div>
                    <div className="flex-1 font-medium">{t('tools.rotateBoard')}</div>
                  </button>

                  {(onToggleEdit || onToggleScore) && (
                    <div
                      className={[
                        'mobile-bottom-overflow-mode-actions col-span-2 grid-cols-2 gap-1.5',
                        modeActionsInline ? '' : 'mobile-bottom-overflow-mode-actions--shown',
                      ].filter(Boolean).join(' ')}
                    >
                      {onToggleEdit && (
                        <button type="button"
                          className={mobileMoreActionClass}
                          onClick={(event) => {
                            onToggleEdit();
                            closeMoreControlsFromAction(event);
                          }}
                          disabled={editDisabled}
                          aria-pressed={isEditMode}
                        >
                          <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                            <FaEdit size={14} />
                          </div>
                          <div className="flex-1 font-medium">{t('bottomBar.editPosition')}</div>
                        </button>
                      )}

                      {onToggleScore && (
                        <button type="button"
                          className={mobileMoreActionClass}
                          onClick={(event) => {
                            onToggleScore();
                            closeMoreControlsFromAction(event);
                          }}
                          disabled={scoreDisabled}
                          aria-pressed={scoringMode}
                        >
                          <div className="w-8 h-8 rounded-full bg-[var(--ui-surface-2)] flex items-center justify-center text-[var(--ui-text)]">
                            <FaCalculator size={14} />
                          </div>
                          <div className="flex-1 font-medium">{t('bottomBar.scorePosition')}</div>
                        </button>
                      )}
                    </div>
                  )}

                  <div className="col-span-2 h-px bg-[var(--ui-border)] mx-2 my-1" />

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      findMistake('undo');
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canFindPreviousMistake}
                    title={canFindPreviousMistake ? t('nav.previousMistake') : t('nav.noPreviousMistake')}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface)] flex items-center justify-center">
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <FaChevronLeft size={9} />
                        <span className="h-2 w-2 rounded-full bg-[var(--eval-mistake)]" />
                      </span>
                    </div>
                    <div className="flex-1 font-medium">{t('nav.previousMistake')}</div>
                  </button>

                  <button type="button"
                    className={mobileMoreActionClass}
                    onClick={(event) => {
                      findMistake('redo');
                      closeMoreControlsFromAction(event);
                    }}
                    disabled={isInsertMode || !canFindNextMistake}
                    title={canFindNextMistake ? t('nav.nextMistake') : t('nav.noNextMistake')}
                  >
                    <div className="w-8 h-8 rounded-full bg-[var(--ui-surface)] flex items-center justify-center">
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="h-2 w-2 rounded-full bg-[var(--eval-mistake)]" />
                        <FaChevronRight size={9} />
                      </span>
                    </div>
                    <div className="flex-1 font-medium">{t('nav.nextMistake')}</div>
                  </button>

                  {/* Bottom padding for safe area */}
                  <div className="col-span-2 h-2" />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="ui-bar ui-bar-height ui-bar-pad border-t flex items-center gap-3 select-none">
      <div className="relative">
        {passPolicyColor && (
          <div
            className="absolute inset-y-0 left-1/2 -translate-x-1/2 pointer-events-none rounded-full"
            style={{ height: '100%', aspectRatio: '1 / 1', backgroundColor: passPolicyColor }}
          />
        )}
        <button type="button"
          ref={passBtnRef}
          className="relative px-4 py-2 bg-[var(--ui-surface-2)] hover:brightness-110 rounded-lg text-sm font-medium text-[var(--ui-text)] transition-colors"
          onClick={passTurn}
          aria-label={t('bottomBar.passTurn')}
          title={withShortcut(t('nav.pass'), 'pass')}
        >
          {t('nav.pass')}
        </button>
        {passPv && (
          <div
            className="absolute pointer-events-none flex items-center justify-center"
            style={{
              left: '100%',
              top: '50%',
              width: passBtnHeight > 0 ? passBtnHeight : 32,
              height: passBtnHeight > 0 ? passBtnHeight : 32,
              transform: 'translate(0, -50%)',
              zIndex: 20,
            }}
          >
            <div
              className="absolute inset-0"
              style={{
                backgroundImage: `url('${publicUrl(`katrain/${passPv.player === 'black' ? 'B_stone.png' : 'W_stone.png'}`)}')`,
                backgroundSize: 'contain',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
              }}
            />
            <div
              className="font-bold"
              style={{
                color: passPv.player === 'black' ? 'white' : 'black',
                fontSize: passBtnHeight > 0 ? passBtnHeight / (2 * STONE_SIZE * 1.45) : 14,
                lineHeight: 1,
              }}
            >
              {passPv.idx}
            </div>
          </div>
        )}
      </div>

      {/* Navigation controls */}
      <div className="flex-1 flex items-center justify-center gap-1">
        <IconButton
          title={canFindPreviousMistake ? withShortcut(t('nav.previousMistake'), 'prev-mistake') : t('nav.noPreviousMistake')}
          onClick={() => findMistake('undo')}
          disabled={isInsertMode || !canFindPreviousMistake}
        >
          <span className="inline-flex items-center gap-1" aria-hidden="true">
            <FaChevronLeft size={9} />
            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--eval-mistake)]" />
          </span>
        </IconButton>

        <div className="h-6 w-px bg-[var(--ui-border)] mx-0.5" />

        <IconButton title={withShortcut(t('bottomBar.start'), 'nav-start')} onClick={navigateStart} disabled={isInsertMode || !canNavigateBack}>
          <FaStepBackward />
        </IconButton>
        <IconButton title={withShortcut(t('nav.back10'), 'nav-back-10')} onClick={() => jumpBack(10)} disabled={isInsertMode || !canNavigateBack}>
          <FaFastBackward />
        </IconButton>
        <IconButton title={withShortcut(t('nav.back'), 'nav-back')} onClick={navigateBack} disabled={!canNavigateBack}>
          <FaChevronLeft />
        </IconButton>

        {/* Move counter */}
        <div
          className="px-3 py-1.5 rounded-md bg-[var(--ui-surface)] border border-[var(--ui-border)] text-sm text-[var(--ui-text-muted)] font-mono flex items-center gap-2 min-w-[138px] justify-center"
          title={matchupSummary}
          aria-label={matchupSummary}
        >
          <span className={currentPlayer === 'black' ? activePlayerClass : inactivePlayerClass} title={t('bottomBar.side.black', { name: blackPlayerLabel, count: blackCaptures })}>{t('bottomBar.b')}</span>
          <span className="text-[var(--ui-text-faint)]">·</span>
          <span className={currentPlayer === 'white' ? activePlayerClass : inactivePlayerClass} title={t('bottomBar.side.white', { name: whitePlayerLabel, count: whiteCaptures })}>{t('bottomBar.w')}</span>
          <span className="text-[var(--ui-text-faint)] mx-1">|</span>
          {isMoveNumberEditing ? (
            <span className="inline-flex items-center gap-1">
              <span className="ui-text-faint">{t('nav.move')}</span>
              <input
                type="number"
                value={moveNumberDraft}
                onChange={(event) => setMoveNumberDraft(event.target.value)}
                onKeyDown={handleMoveNumberKeyDown}
                onBlur={handleMoveNumberBlur}
                onFocus={(event) => event.currentTarget.select()}
                aria-label={t('nav.moveNumber')}
                inputMode="numeric"
                min={0}
                max={totalMovesInCurrentLine}
                className="w-7 bg-transparent p-0 text-right font-semibold text-[var(--ui-text)] outline-none"
                autoFocus
              />
              <span className="ui-text-faint">/{totalMovesInCurrentLine}</span>
            </span>
          ) : (
            <button
              type="button"
              ref={moveNumberButtonRef}
              className="inline-flex min-h-11 items-center gap-1 rounded px-2 text-left not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
              title={t('bottomBar.setMoveNumber')}
              onClick={openMoveNumberEditor}
              disabled={isInsertMode}
            >
              <span className="ui-text-faint">{t('nav.move')}</span>
              <span className="text-[var(--ui-text)] font-semibold">{currentMoveNumber}</span>
              <span className="ui-text-faint">/{totalMovesInCurrentLine}</span>
            </button>
          )}
        </div>

        {showBranchControl && branchInfo && switchBranch && (
          <div
            className="flex items-center gap-0.5 rounded-md bg-[var(--ui-surface)] border border-[var(--ui-border)] px-1 py-0.5 text-xs text-[var(--ui-text-muted)]"
            data-bottom-branch-control="true"
          >
            <button
              type="button"
              className="ui-control flex items-center justify-center rounded not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40"
              title={withShortcut(t('tree.previousBranch'), 'branch-prev')}
              aria-label={withShortcut(t('tree.previousBranch'), 'branch-prev')}
              onClick={() => switchBranch(-1)}
              disabled={isInsertMode}
            >
              <FaChevronUp size={10} />
            </button>
            {renderBranchIndexButton(false)}
            <button
              type="button"
              className="ui-control flex items-center justify-center rounded not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-40"
              title={withShortcut(t('tree.nextBranch'), 'branch-next')}
              aria-label={withShortcut(t('tree.nextBranch'), 'branch-next')}
              onClick={() => switchBranch(1)}
              disabled={isInsertMode}
            >
              <FaChevronDown size={10} />
            </button>
          </div>
        )}

        <IconButton title={withShortcut(t('nav.forward'), 'nav-forward')} onClick={navigateForward} disabled={isInsertMode || !canNavigateForward}>
          <FaChevronRight />
        </IconButton>
        <IconButton title={withShortcut(t('nav.forward10'), 'nav-forward-10')} onClick={() => jumpForward(10)} disabled={isInsertMode || !canNavigateForward}>
          <FaFastForward />
        </IconButton>
        <IconButton title={withShortcut(t('bottomBar.end'), 'nav-end')} onClick={navigateEnd} disabled={isInsertMode || !canNavigateForward}>
          <FaStepForward />
        </IconButton>

        <div className="h-6 w-px bg-[var(--ui-border)] mx-0.5" />

        <IconButton
          title={canFindNextMistake ? withShortcut(t('nav.nextMistake'), 'next-mistake') : t('nav.noNextMistake')}
          onClick={() => findMistake('redo')}
          disabled={isInsertMode || !canFindNextMistake}
        >
          <span className="inline-flex items-center gap-1" aria-hidden="true">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--eval-mistake)]" />
            <FaChevronRight size={9} />
          </span>
        </IconButton>
        <IconButton title={withShortcut(t('bottomBar.rotate'), 'rotate-board')} onClick={rotateBoard}>
          <FaSyncAlt />
        </IconButton>
      </div>

    </div>
  );
};
