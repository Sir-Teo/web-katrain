import React from 'react';
import { parseKomiInput } from '../utils/komiInput';
import {
  FaArrowsAltH,
  FaArrowsAltV,
  FaCamera,
  FaEraser,
  FaExchangeAlt,
  FaFolderOpen,
  FaLayerGroup,
  FaMagic,
  FaPlay,
  FaRedo,
  FaTimes,
  FaTrash,
  FaUndo,
} from 'react-icons/fa';
import type { BoardSize, BoardState, Player } from '../types';
import { useT } from '../i18n/useT';
import type { Translator } from '../i18n/translate';
import { BOARD_SIZES } from '../utils/boardSize';
import {
  PHOTO_BOARD_IMAGE_ACCEPT,
  buildPhotoBoardSetupSgf,
  computePhotoBoardDelta,
  findPhotoBoardMoveDelta,
  getPhotoBoardTracePaintValue,
  isPhotoBoardImageFile,
  photoBoardPointLabel,
  type PhotoBoardDeltaStone,
  photoBoardStonesFromBoard,
  resizePhotoBoardStones,
  summarizePhotoBoardDelta,
  swapPhotoBoardStoneColors,
  transformPhotoBoardStones,
  type PhotoBoardMoveDelta,
  type PhotoBoardStone,
  type PhotoBoardTraceTransform,
  type PhotoBoardTraceTool,
} from '../utils/photoBoard';
import {
  DEFAULT_PHOTO_BOARD_RECOGNITION_SENSITIVITY,
  getPhotoBoardRecognitionOptionsForSensitivity,
  recognizePhotoBoardFromImageUrl,
} from '../utils/photoBoardRecognition';
import { createObjectUrl, revokeObjectUrl } from '../utils/objectUrl';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { isTextEntryTarget } from '../utils/keyboardTarget';
import { detectCameraAvailability, type CameraAvailability } from '../utils/cameraAvailability';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import {
  areCornersUsable,
  CORNER_LABELS,
  cornerFractionFromPointer,
  cornerFractionToElementPoint,
  cornersToImagePixels,
  defaultCornerFractions,
  type CornerFractions,
} from '../utils/photoBoardCorners';
import { CameraCaptureModal } from './CameraCaptureModal';

interface PhotoBoardModalProps {
  onClose: () => void;
  onImportSgf: (sgf: string) => void | Promise<void>;
  onAddSetupStones?: (stones: Array<{ x: number; y: number; player: Player }>, boardSize: BoardSize) => void | Promise<void>;
  onPlayMove?: (x: number, y: number) => void | Promise<void>;
  defaultBoardSize: BoardSize;
  defaultKomi: number;
  currentBoard?: BoardState;
  currentPlayer?: Player;
  initialPhotoFile?: File | null;
  returnFocus?: HTMLElement | null;
}

type TraceTool = PhotoBoardTraceTool;
type PhotoFit = 'cover' | 'contain';
type MobilePhotoBoardTab = 'photo' | 'trace';

const makeEmptyStones = (boardSize: BoardSize): PhotoBoardStone[] =>
  Array.from({ length: boardSize * boardSize }, () => null);

const pointName = (t: Translator, point: string, stone: PhotoBoardStone): string => {
  if (stone === 'black') return t('photo.point.black', { point });
  if (stone === 'white') return t('photo.point.white', { point });
  return t('photo.point.empty', { point });
};

/** Order is top-left, top-right, bottom-right, bottom-left, as `CORNER_LABELS`. */
const CORNER_LABEL_KEYS = [
  'photo.corner.topLeft',
  'photo.corner.topRight',
  'photo.corner.bottomRight',
  'photo.corner.bottomLeft',
] as const;

const DELTA_COUNT_KEYS = {
  added: { black: 'photo.diff.countAddedBlack', white: 'photo.diff.countAddedWhite' },
  removed: { black: 'photo.diff.countRemovedBlack', white: 'photo.diff.countRemovedWhite' },
} as const;

const DELTA_TITLE_KEYS = {
  added: { black: 'photo.diff.addedBlackTitle', white: 'photo.diff.addedWhiteTitle' },
  removed: { black: 'photo.diff.removedBlackTitle', white: 'photo.diff.removedWhiteTitle' },
} as const;

const boardSizeText = (size: number | null | undefined): string => `${size ?? '?'}x${size ?? '?'}`;

const gtpPoint = (index: number, boardSize: BoardSize): string =>
  photoBoardPointLabel(index % boardSize, Math.floor(index / boardSize), boardSize);

const TRACE_TOOL_KEY_HINTS: Record<TraceTool, string> = {
  black: '1, B',
  white: '2, W',
  erase: '3, E',
};

export const PhotoBoardModal: React.FC<PhotoBoardModalProps> = ({
  onClose,
  onImportSgf,
  onAddSetupStones,
  onPlayMove,
  defaultBoardSize,
  defaultKomi,
  currentBoard,
  currentPlayer,
  initialPhotoFile = null,
  returnFocus,
}) => {
  const t = useT();
  const galleryInputRef = React.useRef<HTMLInputElement>(null);
  const cameraInputRef = React.useRef<HTMLInputElement>(null);
  const photoUrlRef = React.useRef<string | null>(null);
  const traceBoardRef = React.useRef<HTMLDivElement>(null);
  const isTracePaintingRef = React.useRef(false);
  const tracePaintValueRef = React.useRef<PhotoBoardStone>(null);
  const lastTracePaintIndexRef = React.useRef<number | null>(null);
  const ignoreNextTraceClickRef = React.useRef(false);
  const initialTraceTool = currentPlayer ?? 'black';
  const toolRef = React.useRef<TraceTool>(initialTraceTool);
  const [boardSize, setBoardSize] = React.useState<BoardSize>(defaultBoardSize);
  // Held as typed, for the same reason as New Game: Number('') is 0.
  const [komiText, setKomiText] = React.useState(() => String(defaultKomi));
  const komi = parseKomiInput(komiText);
  const [nextPlayer, setNextPlayer] = React.useState<Player>(() => currentPlayer ?? 'black');
  const [tool, setToolState] = React.useState<TraceTool>(initialTraceTool);
  const [stones, setStones] = React.useState<PhotoBoardStone[]>(() => makeEmptyStones(defaultBoardSize));
  const [photoUrl, setPhotoUrl] = React.useState<string | null>(null);
  const [photoName, setPhotoName] = React.useState<string>('');
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  const [photoUnderlay, setPhotoUnderlay] = React.useState(true);
  const [photoOpacity, setPhotoOpacity] = React.useState(0.45);
  const [photoFit, setPhotoFit] = React.useState<PhotoFit>('cover');
  const [photoZoom, setPhotoZoom] = React.useState(1);
  const [photoOffsetX, setPhotoOffsetX] = React.useState(0);
  const [photoOffsetY, setPhotoOffsetY] = React.useState(0);
  const [photoRotation, setPhotoRotation] = React.useState(0);
  const [mobileTab, setMobileTab] = React.useState<MobilePhotoBoardTab>('photo');
  const [showDeltaOverlay, setShowDeltaOverlay] = React.useState(true);
  const [cameraAvailability, setCameraAvailability] = React.useState<CameraAvailability>('unknown');
  const [liveCameraSupported, setLiveCameraSupported] = React.useState(false);
  const [cameraCaptureOpen, setCameraCaptureOpen] = React.useState(false);
  const [isAutoTracing, setIsAutoTracing] = React.useState(false);
  const [autoTraceStatus, setAutoTraceStatus] = React.useState<string | null>(null);
  const [autoTraceSensitivity, setAutoTraceSensitivity] = React.useState(DEFAULT_PHOTO_BOARD_RECOGNITION_SENSITIVITY);
  const photoImgRef = React.useRef<HTMLImageElement | null>(null);
  const [photoNatural, setPhotoNatural] = React.useState<{ width: number; height: number } | null>(null);
  const [cornerFractions, setCornerFractions] = React.useState<CornerFractions | null>(null);
  const [draggingCorner, setDraggingCorner] = React.useState<number | null>(null);
  useEscapeToClose(onClose, !cameraCaptureOpen);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { returnFocus });

  const currentBoardSize = React.useMemo<BoardSize | null>(() => {
    const size = currentBoard?.length;
    return BOARD_SIZES.includes(size as BoardSize) ? (size as BoardSize) : null;
  }, [currentBoard]);

  const currentBoardStones = React.useMemo<PhotoBoardStone[] | null>(() => {
    if (!currentBoard || !currentBoardSize) return null;
    try {
      return photoBoardStonesFromBoard(currentBoard, currentBoardSize);
    } catch {
      return null;
    }
  }, [currentBoard, currentBoardSize]);

  const currentBoardStoneCount = React.useMemo(
    () => currentBoardStones?.reduce((sum, stone) => sum + (stone ? 1 : 0), 0) ?? 0,
    [currentBoardStones]
  );
  const canUseCurrentBoard = currentBoardStoneCount > 0;

  const playMoveDelta = React.useMemo<PhotoBoardMoveDelta | null>(() => {
    if (!onPlayMove || !currentBoard || !currentPlayer) return null;
    return findPhotoBoardMoveDelta({ currentBoard, boardSize, stones, currentPlayer });
  }, [boardSize, currentBoard, currentPlayer, onPlayMove, stones]);

  const traceDelta = React.useMemo<PhotoBoardDeltaStone[]>(() => {
    if (!currentBoard) return [];
    return computePhotoBoardDelta({ currentBoard, boardSize, stones });
  }, [boardSize, currentBoard, stones]);

  const traceDeltaByIndex = React.useMemo(() => {
    const byIndex = new Map<number, PhotoBoardDeltaStone[]>();
    for (const item of traceDelta) {
      const index = item.y * boardSize + item.x;
      const existing = byIndex.get(index);
      if (existing) existing.push(item);
      else byIndex.set(index, [item]);
    }
    return byIndex;
  }, [boardSize, traceDelta]);

  const deltaCounts = React.useMemo(() => {
    const countsByType = {
      addedBlack: 0,
      addedWhite: 0,
      removedBlack: 0,
      removedWhite: 0,
    };
    for (const item of traceDelta) {
      if (item.type === 'added' && item.player === 'black') countsByType.addedBlack += 1;
      else if (item.type === 'added' && item.player === 'white') countsByType.addedWhite += 1;
      else if (item.type === 'removed' && item.player === 'black') countsByType.removedBlack += 1;
      else if (item.type === 'removed' && item.player === 'white') countsByType.removedWhite += 1;
    }

    return {
      ...countsByType,
      total: traceDelta.length,
    };
  }, [traceDelta]);
  const deltaSummary = React.useMemo(
    () => summarizePhotoBoardDelta(traceDelta, boardSize, 8, t.locale),
    [boardSize, traceDelta, t.locale]
  );
  const canCompareCurrentBoard = !!currentBoard && currentBoardSize === boardSize;

  React.useEffect(() => {
    return () => {
      revokeObjectUrl(photoUrlRef.current);
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    void detectCameraAvailability().then((availability) => {
      if (!cancelled) setCameraAvailability(availability);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    const mediaDevices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    setLiveCameraSupported(typeof mediaDevices?.getUserMedia === 'function');
  }, []);

  const counts = React.useMemo(() => {
    let black = 0;
    let white = 0;
    for (const stone of stones) {
      if (stone === 'black') black += 1;
      else if (stone === 'white') white += 1;
    }
    return { black, white, total: black + white };
  }, [stones]);

  const tracedSetupStones = React.useMemo(
    () =>
      stones.flatMap((stone, index) => {
        if (!stone) return [];
        return [{ x: index % boardSize, y: Math.floor(index / boardSize), player: stone }];
      }),
    [boardSize, stones]
  );

  const canAddToCurrent = !!onAddSetupStones && counts.total > 0 && currentBoardSize === boardSize;
  const canClearBoard = counts.total > 0;
  const canTransformTrace = counts.total > 0;
  const photoAlignmentDisabled = !photoUrl || !photoUnderlay;
  const hasPhotoAlignmentChanges =
    photoZoom !== 1 || photoOffsetX !== 0 || photoOffsetY !== 0 || photoRotation !== 0;
  const cameraUnavailable = cameraAvailability === 'unavailable' && !liveCameraSupported;
  const cameraButtonTitle = cameraUnavailable ? t('photo.camera.notDetected') : t('photo.camera.take');
  const clearBoardTitle = canClearBoard ? t('photo.clear.title') : t('photo.clear.disabled');
  const transformTraceTitle = canTransformTrace ? t('photo.transform.title') : t('photo.transform.disabled');
  const importBoardTitle = counts.total === 0
    ? t('photo.import.empty')
    : komi === null
      ? t('photo.import.needKomi')
      : t('photo.import.title');
  const addToCurrentTitle =
    counts.total === 0
      ? t('photo.add.empty')
      : currentBoardSize !== boardSize
        ? t('photo.add.sizeMismatch', { current: boardSizeText(currentBoardSize), size: boardSizeText(boardSize) })
        : t('photo.add.title');

  const choosePhoto = React.useCallback((file: File | undefined) => {
    if (!file) return;
    revokeObjectUrl(photoUrlRef.current);
    photoUrlRef.current = null;
    if (!isPhotoBoardImageFile(file)) {
      setPhotoName('');
      setPhotoUrl(null);
      setPhotoError(t('photo.unsupportedImage'));
      return;
    }

    const objectUrl = createObjectUrl(file);
    setPhotoError(null);
    if (!objectUrl) {
      setPhotoName('');
      setPhotoUrl(null);
      setPhotoError(t('photo.previewUnavailable'));
      return;
    }
    photoUrlRef.current = objectUrl;
    setPhotoName(file.name || t('photo.cameraPhotoName'));
    setPhotoUrl(objectUrl);
    setPhotoUnderlay(true);
    setPhotoZoom(1);
    setPhotoOffsetX(0);
    setPhotoOffsetY(0);
    setPhotoRotation(0);
    setAutoTraceStatus(null);
    // Land on the photo you just chose, not on the empty grid beside it. This
    // read 'trace' from when the photo panel was only a preview; it now holds
    // the corner handles, which is the step that comes before tracing and the
    // one a phone photo actually needs. Auto trace still moves to the grid
    // afterwards, so the order is choose, align, trace, review.
    setMobileTab('photo');
  }, [t]);

  const handlePhotoInputChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    choosePhoto(event.target.files?.[0]);
    event.currentTarget.value = '';
  }, [choosePhoto]);

  const openCameraSource = React.useCallback(() => {
    if (liveCameraSupported) {
      setCameraCaptureOpen(true);
      return;
    }
    cameraInputRef.current?.click();
  }, [liveCameraSupported]);

  const handleCameraCapture = React.useCallback((file: File) => {
    setCameraCaptureOpen(false);
    choosePhoto(file);
  }, [choosePhoto]);

  React.useEffect(() => {
    choosePhoto(initialPhotoFile ?? undefined);
  }, [choosePhoto, initialPhotoFile]);

  const updateBoardSize = (next: BoardSize) => {
    if (next === boardSize) return;
    setBoardSize(next);
    setStones((prev) => resizePhotoBoardStones(prev, boardSize, next));
  };

  const setStoneAt = React.useCallback((index: number, value: PhotoBoardStone) => {
    setStones((prev) => {
      if (index < 0 || index >= prev.length) return prev;
      if ((prev[index] ?? null) === value) return prev;
      const next = [...prev];
      next[index] = value;
      return next;
    });
  }, []);

  const traceIndexFromPoint = React.useCallback((clientX: number, clientY: number): number | null => {
    const root = traceBoardRef.current;
    if (!root) return null;
    const target = root.ownerDocument.elementFromPoint(clientX, clientY);
    const point = target?.closest<HTMLElement>('[data-photo-board-point="true"]');
    if (!point || !root.contains(point)) return null;
    const index = Number(point.dataset.photoBoardIndex);
    return Number.isInteger(index) && index >= 0 && index < stones.length ? index : null;
  }, [stones.length]);

  const paintTraceIndex = React.useCallback((index: number) => {
    if (lastTracePaintIndexRef.current === index) return;
    lastTracePaintIndexRef.current = index;
    setStoneAt(index, tracePaintValueRef.current);
  }, [setStoneAt]);

  const setTraceTool = React.useCallback((nextTool: TraceTool) => {
    toolRef.current = nextTool;
    setToolState(nextTool);
  }, []);

  const beginTracePaint = React.useCallback((index: number, target?: HTMLElement, pointerId?: number) => {
    const paintValue = getPhotoBoardTracePaintValue(stones[index] ?? null, toolRef.current);
    isTracePaintingRef.current = true;
    tracePaintValueRef.current = paintValue;
    lastTracePaintIndexRef.current = null;
    paintTraceIndex(index);
    if (target && pointerId !== undefined && target.setPointerCapture) {
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Pointer capture can fail if the browser has already ended the gesture.
      }
    }
  }, [paintTraceIndex, stones]);

  const endTracePaint = React.useCallback(() => {
    isTracePaintingRef.current = false;
    lastTracePaintIndexRef.current = null;
    window.setTimeout(() => {
      ignoreNextTraceClickRef.current = false;
    }, 0);
  }, []);

  const handleTracePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!isTracePaintingRef.current) return;
    const index = traceIndexFromPoint(event.clientX, event.clientY);
    if (index != null) paintTraceIndex(index);
    event.preventDefault();
  }, [paintTraceIndex, traceIndexFromPoint]);

  React.useEffect(() => {
    const stop = () => endTracePaint();
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [endTracePaint]);

  React.useEffect(() => {
    if (cameraCaptureOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextEntryTarget(event.target)) return;
      const key = event.key.toLowerCase();
      const nextTool =
        key === '1' || key === 'b'
          ? 'black'
          : key === '2' || key === 'w'
            ? 'white'
            : key === '3' || key === 'e'
              ? 'erase'
              : null;
      if (!nextTool) return;
      event.preventDefault();
      event.stopPropagation();
      setTraceTool(nextTool);
      setMobileTab('trace');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cameraCaptureOpen, setTraceTool]);

  const clearBoard = () => setStones(makeEmptyStones(boardSize));

  const useCurrentBoard = () => {
    if (!currentBoardSize || !currentBoardStones || !canUseCurrentBoard) return;
    setBoardSize(currentBoardSize);
    setStones(currentBoardStones);
  };

  const transformTrace = (transform: PhotoBoardTraceTransform) => {
    if (!canTransformTrace) return;
    setStones((prev) => transformPhotoBoardStones(prev, boardSize, transform));
  };

  const swapTraceColors = () => {
    if (!canTransformTrace) return;
    setStones((prev) => swapPhotoBoardStoneColors(prev));
  };

  // A new photo invalidates the old quad; the handles reappear on the sampler's
  // own default rect once the image reports its natural size.
  React.useEffect(() => {
    setPhotoNatural(null);
    setCornerFractions(null);
  }, [photoUrl]);

  const handlePhotoLoad = React.useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    if (!img.naturalWidth || !img.naturalHeight) return;
    setPhotoNatural({ width: img.naturalWidth, height: img.naturalHeight });
    setCornerFractions((current) => current ?? defaultCornerFractions(img.naturalWidth, img.naturalHeight));
  }, []);

  const moveCorner = React.useCallback((index: number, clientX: number, clientY: number) => {
    const img = photoImgRef.current;
    if (!img || !photoNatural) return;
    const rect = img.getBoundingClientRect();
    const next = cornerFractionFromPointer(
      clientX - rect.left,
      clientY - rect.top,
      rect.width,
      rect.height,
      photoNatural.width,
      photoNatural.height
    );
    setCornerFractions((current) => {
      const base = current ?? defaultCornerFractions(photoNatural.width, photoNatural.height);
      const updated = base.map((corner, i) => (i === index ? next : corner)) as unknown as CornerFractions;
      // A drag that would turn the quad inside out is simply not applied, so the
      // handle stops at the last shape that still describes a board.
      return areCornersUsable(updated) ? updated : current;
    });
  }, [photoNatural]);

  const [photoBox, setPhotoBox] = React.useState<{ width: number; height: number } | null>(null);
  React.useEffect(() => {
    const img = photoImgRef.current;
    if (!img) return;
    const update = () => setPhotoBox({ width: img.clientWidth, height: img.clientHeight });
    update();
    const ResizeObserverConstructor = getResizeObserverConstructor();
    const observer = ResizeObserverConstructor ? new ResizeObserverConstructor(update) : null;
    observer?.observe(img);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [photoUrl, photoNatural]);

  const resetCorners = React.useCallback(() => {
    if (!photoNatural) return;
    setCornerFractions(defaultCornerFractions(photoNatural.width, photoNatural.height));
  }, [photoNatural]);

  const autoTracePhoto = React.useCallback(async () => {
    if (!photoUrl) return;
    setIsAutoTracing(true);
    setAutoTraceStatus(t('photo.autoTrace.reading'));
    try {
      const corners =
        cornerFractions && photoNatural && areCornersUsable(cornerFractions)
          ? cornersToImagePixels(cornerFractions, photoNatural.width, photoNatural.height)
          : undefined;
      const result = await recognizePhotoBoardFromImageUrl(photoUrl, boardSize, {
        ...getPhotoBoardRecognitionOptionsForSensitivity(autoTraceSensitivity),
        ...(corners ? { corners } : {}),
      });
      setStones(result.stones);
      setMobileTab('trace');
      setAutoTraceStatus(
        result.total > 0
          ? t.plural('photo.autoTrace.done', result.total, { count: result.total })
          : t('photo.autoTrace.none')
      );
    } catch (error) {
      // The recognizer's own reasons (an undecodable image, no canvas) stay English.
      setAutoTraceStatus(error instanceof Error ? error.message : t('photo.autoTrace.failed'));
    } finally {
      setIsAutoTracing(false);
    }
  }, [autoTraceSensitivity, boardSize, cornerFractions, photoNatural, photoUrl, t]);

  const updateAutoTraceSensitivity = (value: number) => {
    const next = Math.max(0, Math.min(100, Number.isFinite(value) ? value : DEFAULT_PHOTO_BOARD_RECOGNITION_SENSITIVITY));
    setAutoTraceSensitivity(next);
    setAutoTraceStatus(null);
  };

  const rotatePhoto = (degrees: number) => {
    if (photoAlignmentDisabled) return;
    setPhotoRotation((current) => (current + degrees + 360) % 360);
  };

  const resetPhotoAlignment = () => {
    setPhotoZoom(1);
    setPhotoOffsetX(0);
    setPhotoOffsetY(0);
    setPhotoRotation(0);
  };

  const importBoard = () => {
    if (komi === null) return;
    const sgf = buildPhotoBoardSetupSgf({
      boardSize,
      stones,
      komi,
      nextPlayer,
      sourceName: photoName,
    });
    void onImportSgf(sgf);
  };

  const addToCurrent = () => {
    if (!onAddSetupStones || !canAddToCurrent) return;
    void onAddSetupStones(tracedSetupStones, boardSize);
  };

  const playMove = () => {
    if (!onPlayMove || !playMoveDelta) return;
    void onPlayMove(playMoveDelta.x, playMoveDelta.y);
  };

  const toolButtonClass = (active: boolean) => [
    'min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors',
    active
      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
      : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
  ].join(' ');
  const mobileTabClass = (tab: MobilePhotoBoardTab) => [
    'flex min-h-12 flex-1 items-center justify-center gap-2 border-b-2 px-2 text-sm font-semibold transition-colors',
    mobileTab === tab
      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
      : 'border-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
  ].join(' ');
  const deltaChipClass = (tone: 'added' | 'removed' | 'matched' | 'move') => [
    'rounded-full border px-2 py-1 text-[0.6875rem] font-semibold',
    tone === 'added'
      ? 'border-[var(--ui-success)] bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
      : tone === 'removed'
        ? 'border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]'
        : tone === 'move'
          ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
          : 'border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)]',
  ].join(' ');
  const deltaCountLabel = (type: PhotoBoardDeltaStone['type'], player: Player, count: number) =>
    t(DELTA_COUNT_KEYS[type][player], { count });
  const deltaOverlayToggleClass = (active: boolean) => [
    'min-h-11 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 desktop-shell:min-h-8',
    active
      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
      : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
  ].join(' ');
  const traceTransformButtonClass = [
    'min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-xs font-semibold text-[var(--ui-text-muted)] transition-colors not-disabled:hover:bg-[var(--ui-surface-2)] not-disabled:hover:text-[var(--ui-text)] disabled:cursor-not-allowed disabled:opacity-50',
  ].join(' ');
  const deltaMarkerClass = (type: PhotoBoardDeltaStone['type']) => [
    'pointer-events-none absolute z-20 grid h-4 w-4 place-items-center rounded-full border text-[0.5625rem] font-black leading-none shadow',
    type === 'added'
      ? 'right-0.5 top-0.5 border-[var(--ui-success)] bg-[var(--ui-success)] text-white'
      : 'bottom-0.5 left-0.5 border-[var(--ui-danger)] bg-[var(--ui-danger)] text-white',
  ].join(' ');
  const deltaLegendMarkerClass = (type: PhotoBoardDeltaStone['type']) => [
    'grid h-4 w-4 place-items-center rounded-full border text-[0.5625rem] font-black leading-none shadow-sm',
    type === 'added'
      ? 'border-[var(--ui-success)] bg-[var(--ui-success)] text-white'
      : 'border-[var(--ui-danger)] bg-[var(--ui-danger)] text-white',
  ].join(' ');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-0 mobile-safe-inset mobile-safe-area-bottom md:p-2 lg:p-4">
      {cameraCaptureOpen && (
        <CameraCaptureModal
          onCapture={handleCameraCapture}
          onClose={() => setCameraCaptureOpen(false)}
        />
      )}
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex h-full max-h-none w-full max-w-5xl flex-col overflow-hidden rounded-none border shadow-xl md:max-h-[94vh] md:rounded-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="photo-board-title"
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-3 py-2 sm:px-4 sm:py-3">
          <h2 id="photo-board-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('photo.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('photo.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="grid border-b border-[var(--ui-border)] bg-[var(--ui-bar)] md:hidden" data-photo-board-mobile-tabs="true">
          <div className="grid grid-cols-2">
            <button
              type="button"
              className={mobileTabClass('photo')}
              onClick={() => setMobileTab('photo')}
              aria-pressed={mobileTab === 'photo'}
              aria-controls="photo-board-photo-panel"
              data-photo-board-mobile-tab="photo"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--ui-surface)] text-[0.6875rem]">1</span>
              <span>{t('photo.tab.photo')}</span>
              {photoUrl && <span className="rounded-full bg-[var(--ui-success-soft)] px-1.5 py-0.5 text-[0.625rem] text-[var(--ui-success)]">{t('photo.tab.set')}</span>}
            </button>
            <button
              type="button"
              className={mobileTabClass('trace')}
              onClick={() => setMobileTab('trace')}
              aria-pressed={mobileTab === 'trace'}
              aria-controls="photo-board-trace-panel"
              data-photo-board-mobile-tab="trace"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--ui-surface)] text-[0.6875rem]">2</span>
              <span>{t('photo.tab.trace')}</span>
              <span className="rounded-full bg-[var(--ui-surface)] px-1.5 py-0.5 text-[0.625rem] text-[var(--ui-text-muted)]">{counts.total}</span>
            </button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 md:gap-4 md:p-4 lg:grid-cols-[minmax(260px,0.75fr)_minmax(360px,1fr)]">
          <section
            id="photo-board-photo-panel"
            className={[mobileTab === 'photo' ? 'space-y-3' : 'hidden space-y-3 md:block'].join(' ')}
            data-photo-board-panel="photo"
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={openCameraSource}
                disabled={cameraUnavailable}
                aria-label={cameraUnavailable ? t('photo.camera.notDetectedLabel') : t('photo.camera.take')}
                title={cameraButtonTitle}
                data-photo-board-camera-state={cameraAvailability}
                data-photo-board-live-camera={liveCameraSupported}
              >
                <span className="flex items-center justify-center gap-2">
                  <FaCamera /> {cameraUnavailable ? t('photo.camera.none') : t('photo.camera')}
                </span>
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
                onClick={() => galleryInputRef.current?.click()}
                aria-label={t('photo.choose')}
                title={t('photo.choose')}
              >
                <span className="flex items-center justify-center gap-2"><FaFolderOpen /> {t('photo.tab.photo')}</span>
              </button>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handlePhotoInputChange}
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept={PHOTO_BOARD_IMAGE_ACCEPT}
                className="hidden"
                onChange={handlePhotoInputChange}
              />
            </div>
            {cameraUnavailable && (
              <div
                className="rounded-lg border border-[var(--ui-warning)] bg-[var(--ui-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--ui-warning)]"
                data-photo-board-camera-unavailable="true"
              >
                {t('photo.camera.notDetectedNotice')}
              </div>
            )}

            <div className="overflow-hidden rounded-lg border border-[var(--ui-border)] bg-black/20">
              {photoUrl ? (
                <div className="relative" data-photo-board-aligner="true">
                  <img
                    ref={photoImgRef}
                    src={photoUrl}
                    alt={photoName || t('photo.alt')}
                    onLoad={handlePhotoLoad}
                    className="h-auto max-h-[42dvh] w-full object-contain"
                  />
                  {cornerFractions && photoNatural && photoBox ? (
                    <>
                      {/* The quad, so the alignment is readable at a glance
                          rather than only through the four dots. */}
                      <svg
                        className="pointer-events-none absolute inset-0 h-full w-full"
                        aria-hidden="true"
                      >
                        <polygon
                          points={cornerFractions
                            .map((corner) => {
                              const point = cornerFractionToElementPoint(
                                corner,
                                photoBox.width,
                                photoBox.height,
                                photoNatural.width,
                                photoNatural.height
                              );
                              return `${point.x},${point.y}`;
                            })
                            .join(' ')}
                          fill="rgba(56,189,248,0.12)"
                          stroke="rgb(56,189,248)"
                          strokeWidth={2}
                        />
                      </svg>
                      {cornerFractions.map((corner, index) => {
                        const point = cornerFractionToElementPoint(
                          corner,
                          photoBox.width,
                          photoBox.height,
                          photoNatural.width,
                          photoNatural.height
                        );
                        return (
                          <button
                            key={CORNER_LABELS[index]}
                            type="button"
                            /* 44px of grab area with an 18px dot inside it: the
                               dot has to stay small enough to see the
                               intersection under it, and the target big enough
                               to hit with a thumb. */
                            className="absolute grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
                            style={{ left: point.x, top: point.y, touchAction: 'none' }}
                            data-photo-board-corner={index}
                            aria-label={t(CORNER_LABEL_KEYS[index]!)}
                            onPointerDown={(event) => {
                              event.preventDefault();
                              // Capture keeps the drag alive when the pointer
                              // leaves the 44px target, which it does almost at
                              // once. It throws if the pointer is already gone.
                              try {
                                event.currentTarget.setPointerCapture(event.pointerId);
                              } catch {
                                // Drag still works, it just ends at the edge.
                              }
                              setDraggingCorner(index);
                            }}
                            onPointerMove={(event) => {
                              if (draggingCorner !== index) return;
                              moveCorner(index, event.clientX, event.clientY);
                            }}
                            onPointerUp={(event) => {
                              try {
                                event.currentTarget.releasePointerCapture(event.pointerId);
                              } catch {
                                // Already released.
                              }
                              setDraggingCorner(null);
                            }}
                            onPointerCancel={() => setDraggingCorner(null)}
                            onKeyDown={(event) => {
                              const step = event.shiftKey ? 0.05 : 0.005;
                              const deltas: Record<string, [number, number]> = {
                                ArrowLeft: [-step, 0],
                                ArrowRight: [step, 0],
                                ArrowUp: [0, -step],
                                ArrowDown: [0, step],
                              };
                              const delta = deltas[event.key];
                              if (!delta) return;
                              event.preventDefault();
                              event.stopPropagation();
                              const rect = photoImgRef.current?.getBoundingClientRect();
                              if (!rect) return;
                              const next = cornerFractionToElementPoint(
                                { x: corner.x + delta[0], y: corner.y + delta[1] },
                                photoBox.width,
                                photoBox.height,
                                photoNatural.width,
                                photoNatural.height
                              );
                              moveCorner(index, rect.left + next.x, rect.top + next.y);
                            }}
                          >
                            <span className="pointer-events-none block h-[18px] w-[18px] rounded-full border-2 border-white bg-sky-400 shadow" />
                          </button>
                        );
                      })}
                    </>
                  ) : null}
                </div>
              ) : (
                <div
                  className="grid aspect-video place-items-center bg-[var(--ui-surface)] text-sm ui-text-muted md:aspect-[4/3]"
                  data-photo-board-empty-source="true"
                >
                  <div className="grid place-items-center gap-2 text-center">
                    <FaCamera size={28} aria-hidden="true" />
                    <span>{t('photo.empty')}</span>
                  </div>
                </div>
              )}
            </div>
            {photoError && (
              <div
                id="photo-board-photo-error"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-[var(--ui-danger)]"
                role="alert"
                aria-live="assertive"
                aria-atomic="true"
                data-photo-board-photo-error="true"
              >
                <span className="sr-only">{t('photo.errorPrefix')} </span>
                {photoError}
              </div>
            )}
            {photoUrl && cornerFractions ? (
              <p className="text-xs ui-text-muted" data-photo-board-corner-hint="true">
                {t('photo.cornerHint')}
              </p>
            ) : null}
            {photoUrl && photoName ? (
              <div
                className="flex min-w-0 items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-xs"
                data-photo-board-source-name="true"
              >
                <span className="shrink-0 font-semibold text-[var(--ui-text-muted)]">{t('photo.source')}</span>
                <span className="min-w-0 truncate font-mono text-[var(--ui-text)]" title={photoName}>
                  {photoName}
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm">
                <span className="ui-text-muted">{t('photo.board')}</span>
                <select
                  value={boardSize}
                  onChange={(event) => updateBoardSize(Number(event.target.value) as BoardSize)}
                  className="min-h-11 w-full rounded-lg border ui-input px-3 py-2 text-[var(--ui-text)]"
                >
                  {BOARD_SIZES.map((size) => (
                    <option key={size} value={size}>{size}x{size}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="ui-text-muted">{t('photo.komi')}</span>
                <input
                  type="number"
                  step="0.5"
                  value={komiText}
                  onChange={(event) => setKomiText(event.target.value)}
                  aria-invalid={komi === null}
                  className="min-h-11 w-full rounded-lg border ui-input px-3 py-2 text-[var(--ui-text)]"
                />
                {komi === null && (
                  <span className="block text-[0.6875rem] text-[var(--ui-danger)]">{t('photo.komiHint')}</span>
                )}
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('photo.nextPlayer')}>
              {(['black', 'white'] as Player[]).map((player) => (
                <button
                  key={player}
                  type="button"
                  aria-pressed={nextPlayer === player}
                  className={toolButtonClass(nextPlayer === player)}
                  onClick={() => setNextPlayer(player)}
                >
                  {player === 'black' ? t('photo.blackNext') : t('photo.whiteNext')}
                </button>
              ))}
            </div>
          </section>

          <section
            id="photo-board-trace-panel"
            className={[mobileTab === 'trace' ? 'min-w-0 space-y-3' : 'hidden min-w-0 space-y-3 md:block'].join(' ')}
            data-photo-board-panel="trace"
          >
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={t('photo.traceTool')}>
              <button
                type="button"
                aria-pressed={tool === 'black'}
                className={toolButtonClass(tool === 'black')}
                onClick={() => setTraceTool('black')}
                title={t('photo.tool.blackTitle', { keys: TRACE_TOOL_KEY_HINTS.black })}
                aria-keyshortcuts="1 B"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 rounded-full bg-black ring-1 ring-white/30" aria-hidden="true" /> {t('common.black')}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={tool === 'white'}
                className={toolButtonClass(tool === 'white')}
                onClick={() => setTraceTool('white')}
                title={t('photo.tool.whiteTitle', { keys: TRACE_TOOL_KEY_HINTS.white })}
                aria-keyshortcuts="2 W"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 rounded-full bg-white ring-1 ring-black/25" aria-hidden="true" /> {t('common.white')}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={tool === 'erase'}
                className={toolButtonClass(tool === 'erase')}
                onClick={() => setTraceTool('erase')}
                title={t('photo.tool.eraseTitle', { keys: TRACE_TOOL_KEY_HINTS.erase })}
                aria-keyshortcuts="3 E"
              >
                <span className="inline-flex items-center gap-2"><FaEraser /> {t('photo.tool.erase')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!photoUrl || isAutoTracing}
                onClick={() => void autoTracePhoto()}
                title={photoUrl ? t('photo.autoTrace.title') : t('photo.autoTrace.needPhoto')}
                data-photo-board-auto-trace="true"
              >
                <span className="inline-flex items-center gap-2">
                  <FaMagic aria-hidden="true" /> {isAutoTracing ? t('photo.autoTrace.running') : t('photo.autoTrace')}
                </span>
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!photoUrl || !photoNatural}
                onClick={resetCorners}
                title={t('photo.resetCorners.title')}
                data-photo-board-reset-corners="true"
              >
                {t('photo.resetCorners')}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!canUseCurrentBoard}
                onClick={useCurrentBoard}
                title={
                  canUseCurrentBoard
                    ? t.plural('photo.useCurrent.title', currentBoardStoneCount, { count: currentBoardStoneCount })
                    : t('photo.useCurrent.none')
                }
              >
                <span className="inline-flex items-center gap-2">
                  <FaLayerGroup aria-hidden="true" /> {t('photo.useCurrent')}
                </span>
              </button>
              <label className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)]">
                <span>{t('photo.sensitivity')}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={autoTraceSensitivity}
                  onChange={(event) => updateAutoTraceSensitivity(Number.parseInt(event.target.value || '0', 10))}
                  className="min-h-11 w-28 accent-[var(--ui-accent)]"
                  aria-label={t('photo.sensitivity.label')}
                  title={t('photo.sensitivity.title')}
                  data-photo-board-auto-trace-sensitivity="true"
                />
                <span className="w-8 text-right text-xs ui-text-faint" data-photo-board-auto-trace-sensitivity-value="true">
                  {autoTraceSensitivity}%
                </span>
              </label>
              {currentBoardStoneCount > 0 && (
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                  {t.plural('photo.currentStones', currentBoardStoneCount, { count: currentBoardStoneCount })}
                </span>
              )}
              {autoTraceStatus && (
                <span className="basis-full text-xs font-medium text-[var(--ui-text-muted)]" data-photo-board-auto-trace-status="true">
                  {autoTraceStatus}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('photo.transforms')}>
              <button
                type="button"
                className={traceTransformButtonClass}
                disabled={!canTransformTrace}
                onClick={() => transformTrace('rotate-left')}
                title={transformTraceTitle}
                aria-label={t('photo.rotateLeft.label')}
                data-photo-board-transform="rotate-left"
              >
                <span className="inline-flex items-center gap-1.5"><FaUndo aria-hidden="true" /> {t('photo.rotateLeft')}</span>
              </button>
              <button
                type="button"
                className={traceTransformButtonClass}
                disabled={!canTransformTrace}
                onClick={() => transformTrace('rotate-right')}
                title={transformTraceTitle}
                aria-label={t('photo.rotateRight.label')}
                data-photo-board-transform="rotate-right"
              >
                <span className="inline-flex items-center gap-1.5"><FaRedo aria-hidden="true" /> {t('photo.rotateRight')}</span>
              </button>
              <button
                type="button"
                className={traceTransformButtonClass}
                disabled={!canTransformTrace}
                onClick={() => transformTrace('flip-horizontal')}
                title={transformTraceTitle}
                aria-label={t('photo.flipH.label')}
                data-photo-board-transform="flip-horizontal"
              >
                <span className="inline-flex items-center gap-1.5"><FaArrowsAltH aria-hidden="true" /> {t('photo.flipH')}</span>
              </button>
              <button
                type="button"
                className={traceTransformButtonClass}
                disabled={!canTransformTrace}
                onClick={() => transformTrace('flip-vertical')}
                title={transformTraceTitle}
                aria-label={t('photo.flipV.label')}
                data-photo-board-transform="flip-vertical"
              >
                <span className="inline-flex items-center gap-1.5"><FaArrowsAltV aria-hidden="true" /> {t('photo.flipV')}</span>
              </button>
              <button
                type="button"
                className={traceTransformButtonClass}
                disabled={!canTransformTrace}
                onClick={swapTraceColors}
                title={canTransformTrace ? t('photo.swap.title') : t('photo.swap.disabled')}
                aria-label={t('photo.swap.label')}
                data-photo-board-transform="swap-colors"
              >
                <span className="inline-flex items-center gap-1.5"><FaExchangeAlt aria-hidden="true" /> {t('photo.swap')}</span>
              </button>
            </div>

            {currentBoard && (
              <div
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2"
                data-photo-board-delta-summary="true"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-[0.6875rem] font-semibold uppercase tracking-wide ui-text-faint">
                    {t('photo.diff.title')}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-xs ui-text-faint">
                      {canCompareCurrentBoard
                        ? t.plural('photo.diff.changes', deltaCounts.total, { count: deltaCounts.total })
                        : t('photo.diff.sizeMismatch')}
                    </div>
                    <button
                      type="button"
                      className={deltaOverlayToggleClass(showDeltaOverlay)}
                      onClick={() => setShowDeltaOverlay((value) => !value)}
                      disabled={!canCompareCurrentBoard || deltaCounts.total === 0}
                      aria-pressed={showDeltaOverlay}
                      title={showDeltaOverlay ? t('photo.diff.hide') : t('photo.diff.show')}
                      data-photo-board-delta-toggle="true"
                    >
                      {showDeltaOverlay ? t('photo.diff.overlayOn') : t('photo.diff.overlayOff')}
                    </button>
                  </div>
                </div>
                {canCompareCurrentBoard ? (
                  <div className="grid gap-2">
                    <div
                      className="flex flex-wrap items-center gap-2 text-[0.6875rem] font-medium text-[var(--ui-text-muted)]"
                      aria-label={t('photo.diff.legend')}
                      data-photo-board-delta-legend="true"
                    >
                      <span className="inline-flex items-center gap-1">
                        <span className={deltaLegendMarkerClass('added')} aria-hidden="true">+</span>
                        {t('photo.diff.added')}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className={deltaLegendMarkerClass('removed')} aria-hidden="true">-</span>
                        {t('photo.diff.missing')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {deltaCounts.total === 0 && (
                        <span className={deltaChipClass('matched')}>{t('photo.diff.matched')}</span>
                      )}
                      {deltaCounts.addedBlack > 0 && (
                        <span className={deltaChipClass('added')}>{deltaCountLabel('added', 'black', deltaCounts.addedBlack)}</span>
                      )}
                      {deltaCounts.addedWhite > 0 && (
                        <span className={deltaChipClass('added')}>{deltaCountLabel('added', 'white', deltaCounts.addedWhite)}</span>
                      )}
                      {deltaCounts.removedBlack > 0 && (
                        <span className={deltaChipClass('removed')}>{deltaCountLabel('removed', 'black', deltaCounts.removedBlack)}</span>
                      )}
                      {deltaCounts.removedWhite > 0 && (
                        <span className={deltaChipClass('removed')}>{deltaCountLabel('removed', 'white', deltaCounts.removedWhite)}</span>
                      )}
                      {playMoveDelta && (
                        <span className={deltaChipClass('move')}>
                          {t(playMoveDelta.player === 'black' ? 'photo.diff.moveBlack' : 'photo.diff.moveWhite', {
                            point: gtpPoint(playMoveDelta.y * boardSize + playMoveDelta.x, boardSize),
                          })}
                        </span>
                      )}
                    </div>
                    {deltaSummary.items.length > 0 && (
                      <div
                        className="flex flex-wrap gap-1"
                        aria-label={t('photo.diff.changed')}
                        data-photo-board-delta-list="true"
                      >
                        {deltaSummary.items.map((item, index) => (
                          <span
                            key={`${item.type}-${item.player}-${item.x}-${item.y}-${index}`}
                            className={deltaChipClass(item.type)}
                            title={t(DELTA_TITLE_KEYS[item.type][item.player], { point: item.pointLabel })}
                            data-photo-board-delta-list-item={item.type}
                            data-photo-board-delta-list-player={item.player}
                          >
                            {item.label}
                          </span>
                        ))}
                        {deltaSummary.hiddenCount > 0 && (
                          <span className={deltaChipClass('matched')} data-photo-board-delta-list-more="true">
                            {t('photo.diff.more', { count: deltaSummary.hiddenCount })}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-[var(--ui-text-muted)]">
                    {t('photo.diff.currentSize', { size: boardSizeText(currentBoardSize) })}
                  </div>
                )}
              </div>
            )}

            <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--ui-text)] desktop-shell:min-h-6">
                  <input
                    type="checkbox"
                    checked={!!photoUrl && photoUnderlay}
                    disabled={!photoUrl}
                    onChange={(event) => setPhotoUnderlay(event.target.checked)}
                    className="h-4 w-4 accent-[var(--ui-accent)] disabled:opacity-50"
                  />
                  {t('photo.underlay')}
                </label>
                <label className="ml-auto flex items-center gap-2 text-sm">
                  <span className="ui-text-muted">{t('photo.fit')}</span>
                  <select
                    value={photoFit}
                    onChange={(event) => setPhotoFit(event.target.value as PhotoFit)}
                    disabled={!photoUrl || !photoUnderlay}
                    className="min-h-11 ui-input rounded border px-2 py-1 text-sm text-[var(--ui-text)] disabled:opacity-50 desktop-shell:min-h-0"
                    aria-label={t('photo.fit.label')}
                  >
                    <option value="cover">{t('photo.fit.cover')}</option>
                    <option value="contain">{t('photo.fit.contain')}</option>
                  </select>
                </label>
              </div>
              <label className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_3rem] items-center gap-2 text-xs">
                <span className="ui-text-muted">{t('photo.opacity')}</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={photoOpacity}
                  disabled={!photoUrl || !photoUnderlay}
                  onChange={(event) => setPhotoOpacity(Number(event.target.value))}
                  className="h-11 w-full accent-[var(--ui-accent)] disabled:opacity-50 lg:h-6"
                  aria-label={t('photo.opacity.label')}
                />
                <span className="text-right font-mono text-[var(--ui-text-muted)]">
                  {Math.round(photoOpacity * 100)}%
                </span>
              </label>
              <div className="mt-3 grid gap-2" data-photo-board-photo-align="true">
                <label className="grid grid-cols-[auto_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs">
                  <span className="ui-text-muted">{t('photo.zoom')}</span>
                  <input
                    type="range"
                    min={1}
                    max={3}
                    step={0.05}
                    value={photoZoom}
                    disabled={photoAlignmentDisabled}
                    onChange={(event) => setPhotoZoom(Number(event.target.value))}
                    className="h-11 w-full accent-[var(--ui-accent)] disabled:opacity-50 lg:h-6"
                    aria-label={t('photo.zoom.label')}
                    data-photo-board-photo-zoom="true"
                  />
                  <span className="text-right font-mono text-[var(--ui-text-muted)]">
                    {photoZoom.toFixed(2)}x
                  </span>
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="grid grid-cols-[auto_minmax(0,1fr)_3rem] items-center gap-2 text-xs">
                    <span className="ui-text-muted">X</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={photoOffsetX}
                      disabled={photoAlignmentDisabled}
                      onChange={(event) => setPhotoOffsetX(Number(event.target.value))}
                      className="h-11 w-full accent-[var(--ui-accent)] disabled:opacity-50 lg:h-6"
                      aria-label={t('photo.offsetX.label')}
                      data-photo-board-photo-offset-x="true"
                    />
                    <span className="text-right font-mono text-[var(--ui-text-muted)]">
                      {photoOffsetX}%
                    </span>
                  </label>
                  <label className="grid grid-cols-[auto_minmax(0,1fr)_3rem] items-center gap-2 text-xs">
                    <span className="ui-text-muted">Y</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={photoOffsetY}
                      disabled={photoAlignmentDisabled}
                      onChange={(event) => setPhotoOffsetY(Number(event.target.value))}
                      className="h-11 w-full accent-[var(--ui-accent)] disabled:opacity-50 lg:h-6"
                      aria-label={t('photo.offsetY.label')}
                      data-photo-board-photo-offset-y="true"
                    />
                    <span className="text-right font-mono text-[var(--ui-text-muted)]">
                      {photoOffsetY}%
                    </span>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={traceTransformButtonClass}
                    disabled={photoAlignmentDisabled}
                    onClick={() => rotatePhoto(-90)}
                    title={t('photo.rotatePhotoLeft')}
                    aria-label={t('photo.rotatePhotoLeft')}
                    data-photo-board-photo-rotate="left"
                  >
                    <span className="inline-flex items-center gap-1.5"><FaUndo aria-hidden="true" /> {t('photo.rotateLeft')}</span>
                  </button>
                  <button
                    type="button"
                    className={traceTransformButtonClass}
                    disabled={photoAlignmentDisabled}
                    onClick={() => rotatePhoto(90)}
                    title={t('photo.rotatePhotoRight')}
                    aria-label={t('photo.rotatePhotoRight')}
                    data-photo-board-photo-rotate="right"
                  >
                    <span className="inline-flex items-center gap-1.5"><FaRedo aria-hidden="true" /> {t('photo.rotateRight')}</span>
                  </button>
                  <button
                    type="button"
                    className={traceTransformButtonClass}
                    disabled={photoAlignmentDisabled || !hasPhotoAlignmentChanges}
                    onClick={resetPhotoAlignment}
                    title={t('photo.resetAlign')}
                    aria-label={t('photo.resetAlign')}
                    data-photo-board-photo-reset="true"
                  >
                    {t('photo.reset')}
                  </button>
                  <span
                    className="ml-auto text-xs font-mono text-[var(--ui-text-muted)]"
                    data-photo-board-photo-rotation="true"
                  >
                    {t('photo.rotation', { degrees: photoRotation })}
                  </span>
                </div>
              </div>
            </div>

            <div className="mx-auto w-full max-w-[min(78vh,640px)] rounded-lg border border-[var(--ui-border)] bg-[#c89a55] p-2 shadow-inner">
              <div
                className="relative overflow-hidden rounded border border-black/35 bg-[#d7ad68]"
                aria-label={t('photo.traceBoard', { size: boardSize })}
              >
                {photoUrl && photoUnderlay && (
                  <img
                    src={photoUrl}
                    alt=""
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    style={{
                      opacity: photoOpacity,
                      objectFit: photoFit,
                      objectPosition: `${50 + photoOffsetX}% ${50 + photoOffsetY}%`,
                      transform: `scale(${photoZoom}) rotate(${photoRotation}deg)`,
                      transformOrigin: 'center',
                    }}
                  />
                )}
                <div
                  ref={traceBoardRef}
                  className="relative z-10 grid"
                  style={{ gridTemplateColumns: `repeat(${boardSize}, minmax(0, 1fr))` }}
                  onPointerMove={handleTracePointerMove}
                  onPointerUp={endTracePaint}
                  onPointerCancel={endTracePaint}
                  onPointerLeave={endTracePaint}
                  data-photo-board-trace-grid="true"
                >
                  {stones.map((stone, index) => {
                    const deltaOverlay = traceDeltaByIndex.get(index) ?? [];
                    return (
                      <button
                        key={`${boardSize}-${index}`}
                        type="button"
                        data-photo-board-point="true"
                        data-photo-board-index={index}
                        className={[
                          'relative aspect-square touch-none select-none border border-black/25 focus:z-10 focus:outline-none focus:ring-2 focus:ring-[var(--ui-accent)]',
                          photoUrl && photoUnderlay
                            ? 'bg-[#d7ad68]/45 hover:bg-[#e5bd78]/60'
                            : 'bg-[#d7ad68] hover:bg-[#e5bd78]',
                        ].join(' ')}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          event.preventDefault();
                          const activeElement = event.currentTarget.ownerDocument.activeElement;
                          if (activeElement instanceof HTMLElement && activeElement !== event.currentTarget) {
                            activeElement.blur();
                          }
                          event.currentTarget.focus({ preventScroll: true });
                          ignoreNextTraceClickRef.current = true;
                          beginTracePaint(index, event.currentTarget, event.pointerId);
                        }}
                        onClick={() => {
                          if (ignoreNextTraceClickRef.current) {
                            ignoreNextTraceClickRef.current = false;
                            return;
                          }
                          setStoneAt(index, getPhotoBoardTracePaintValue(stones[index] ?? null, toolRef.current));
                        }}
                        aria-label={pointName(t, gtpPoint(index, boardSize), stone)}
                      >
                        {stone && (
                          <span
                            aria-hidden="true"
                            className={[
                              'absolute left-1/2 top-1/2 block h-[72%] w-[72%] -translate-x-1/2 -translate-y-1/2 rounded-full shadow-md',
                              stone === 'black'
                                ? 'bg-gradient-to-br from-zinc-700 to-black'
                                : 'bg-gradient-to-br from-white to-zinc-200 ring-1 ring-black/20',
                            ].join(' ')}
                          />
                        )}
                        {showDeltaOverlay && deltaOverlay.length > 0 && (
                          <span
                            aria-hidden="true"
                            data-photo-board-delta-overlay={deltaOverlay.map((item) => item.type).join(' ')}
                          >
                            {deltaOverlay.map((item) => (
                              <span
                                key={`${item.type}-${item.player}`}
                                className={deltaMarkerClass(item.type)}
                                data-photo-board-delta-marker={item.type}
                                data-photo-board-delta-player={item.player}
                              >
                                {item.type === 'added' ? '+' : '-'}
                              </span>
                            ))}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-[var(--ui-surface)] px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('common.black')}</div>
                <div className="text-sm font-semibold">{counts.black}</div>
              </div>
              <div className="rounded-lg bg-[var(--ui-surface)] px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('common.white')}</div>
                <div className="text-sm font-semibold">{counts.white}</div>
              </div>
              <div className="rounded-lg bg-[var(--ui-surface)] px-2 py-2">
                <div className="text-[0.6875rem] uppercase tracking-wide ui-text-faint">{t('photo.total')}</div>
                <div className="text-sm font-semibold">{counts.total}</div>
              </div>
            </div>
          </section>
        </div>

        <div
          className="ui-bar grid grid-cols-2 gap-2 border-t border-[var(--ui-border)] px-3 py-2 sm:px-4 sm:py-3 md:flex md:flex-wrap md:items-center md:justify-between"
          data-photo-board-footer="true"
          data-photo-board-empty={counts.total === 0 ? 'true' : 'false'}
        >
          <button
            type="button"
            className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text-muted)] not-disabled:hover:bg-[var(--ui-surface-2)] not-disabled:hover:text-[var(--ui-text)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canClearBoard}
            onClick={clearBoard}
            title={clearBoardTitle}
            data-photo-board-clear="true"
          >
            <span className="inline-flex items-center gap-2"><FaTrash /> {t('photo.clear')}</span>
          </button>
          <div className="contents md:flex md:flex-wrap md:items-center md:justify-end md:gap-2">
            <button
              type="button"
              className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
              onClick={onClose}
            >
              {t('common.cancel')}
            </button>
            {onPlayMove && (
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!playMoveDelta}
                onClick={playMove}
                title={
                  playMoveDelta
                    ? t(playMoveDelta.player === 'black' ? 'photo.play.black' : 'photo.play.white', {
                        point: gtpPoint(playMoveDelta.y * boardSize + playMoveDelta.x, boardSize),
                      })
                    : t('photo.play.disabled')
                }
              >
                <span className="inline-flex items-center gap-2">
                  <FaPlay aria-hidden="true" /> {t('photo.play')}
                </span>
              </button>
            )}
            {onAddSetupStones && (
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!canAddToCurrent}
                onClick={addToCurrent}
                title={addToCurrentTitle}
              >
                <span className="inline-flex items-center gap-2">
                  <FaLayerGroup aria-hidden="true" /> {t('photo.add')}
                </span>
              </button>
            )}
            <button
              type="button"
              className="col-span-2 min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-4 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] disabled:cursor-not-allowed disabled:opacity-50 md:col-span-1"
              disabled={counts.total === 0 || komi === null}
              onClick={importBoard}
              title={importBoardTitle}
              data-photo-board-import="true"
            >
              {t('photo.import')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

PhotoBoardModal.displayName = 'PhotoBoardModal';
