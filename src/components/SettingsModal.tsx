import React from 'react';
import { MAX_SEARCH_QUERY_LENGTH } from '../utils/searchTerms';
import { AnalysisModelNotice } from './AnalysisModelNotice';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { FaBolt, FaCheck, FaChevronDown, FaGlobe, FaMicrochip, FaSearch, FaTimes } from 'react-icons/fa';
import type { GameSettings } from '../types';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from '../engine/katago/limits';
import {
    KATAGO_HUMAN_MODEL_SIZE,
    KATAGO_HUMAN_MODEL_URL,
    KATAGO_SMALL_MODEL_PATH,
} from '../engine/katago/modelDefaults';
import { KATAGO_HUMAN_PROFILES } from '../engine/katago/searchParams';
import { describeHumanProfile, humanProfileOptions } from '../utils/humanProfileLabel';
import { isLegacyGameEncoding, LEGACY_GAME_ENCODINGS } from '../utils/gameRecordImport';
import { publicUrl } from '../utils/publicUrl';
import { preferredScrollBehavior } from '../utils/mediaQuery';
import { BOARD_THEME_OPTIONS, getBoardTheme } from '../utils/boardThemes';
import { getEngineModelLabel } from '../utils/engineLabel';
import { UI_THEME_OPTIONS } from '../utils/uiThemes';
import { RULES_OPTIONS, rulesOf } from '../utils/goRules';
import { describeAiStrength, estimateAiRank, formatAiStrengthLabel } from '../utils/aiStrength';
import { AI_THINK_TIME_OPTIONS_MS, automaticAiThinkTimeMs, formatThinkTime, isPolicyOnlyAiStrategy } from '../utils/aiMoveBudget';
import {
  HANDICAP_PDA_LIMIT,
  automaticHandicapPda,
  clampHandicapPda,
  countRootHandicapStones,
  describeHandicapPda,
} from '../utils/handicapAi';
import { getUntranslatedStoredLocale, SWITCHER_LOCALE_OPTIONS } from '../utils/locales';
import { useT } from '../i18n/useT';
import { loadLocaleCatalog, resolveRenderedLocale, type PlainMessageKey } from '../i18n/translate';
import { BOARD_SIZES, getMaxHandicap } from '../utils/boardSize';
import { useShortcutLabels } from '../hooks/useShortcutLabels';
import { embeddedAvailable } from '../engine/katago/embeddedConfig';
import { engineSettingsIndex, searchAvailableSettings, type SettingsSearchEntry } from '../utils/settingsSearch';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { ShortcutSettingsPanel } from './ShortcutSettingsPanel';
import { POLICY_HEATMAP_METRIC_SELECT_OPTIONS, TOP_MOVE_METRIC_SELECT_OPTIONS } from '../utils/topMoveMetric';
import {
    clearUploadedModelUrl,
    createUploadedModelUrl,
    formatUploadedModelSize,
    getModelFileNameFromUrl,
    getUploadedModelInfo,
    isUploadedModelUrl,
    MAX_BROWSER_MODEL_UPLOAD_LABEL,
    MODEL_UPLOAD_ACCEPT,
    revokeUploadedModelUrl,
    savePersistedUploadedModel,
    syncUploadedModelUrl,
    type UploadedModelInfo,
    validateModelUploadFile,
} from '../utils/modelUpload';
import { copyTextToClipboard } from '../utils/clipboard';
import { OBJECT_URL_UNAVAILABLE_MESSAGE, createObjectUrl, revokeObjectUrl } from '../utils/objectUrl';
import { fetchBlobWithProgress } from '../utils/downloadProgress';
import {
    getNextSettingsTabId,
    readSettingsActiveTab,
    saveSettingsActiveTab,
    type SettingsTabId,
} from '../utils/settingsTabs';
import { formatEngineBackendLabel } from '../utils/engineStatusSummary';
import { isNativeKataGoBackend } from '../engine/katago/engineSource';
import { LocalEngineSettings } from './LocalEngineSettings';
import { describeModelDownloadError } from '../utils/modelDownloadError';
import { DEFAULT_EVAL_THRESHOLDS } from '../utils/nodeAnalysis';
import {
    formatEvalThreshold,
    formatStudentLevel,
    getEffectiveEvalThresholds,
    getEffectiveMistakeThreshold,
    isStudentLevel,
    REFERENCE_STUDENT_LEVEL,
    STUDENT_LEVELS,
    studentLevelScale,
} from '../utils/studentLevel';
import { moveQualityBandFloor } from '../utils/moveQuality';
import {
    detectWebGpuAvailability,
    isKataGoBackendAvailable,
    type BrowserBackendAvailability,
} from '../utils/backendAvailability';
import { DraftNumberInput } from './DraftNumberInput';
import { ModelTierPicker } from './ModelTierPicker';

const OFFICIAL_MODELS: Array<{
    label: PlainMessageKey;
    name: string;
    url: string;
    badge?: PlainMessageKey;
    uploaded: string;
    size: string;
    downloadAndLoad?: boolean;
    browserLoadable?: boolean;
}> = [
    {
        label: 'models.official.latestB40',
        name: 'kata1-zhizi-b40c768nbt-fdx6d',
        url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-zhizi-b40c768nbt-fdx6d.bin.gz',
        badge: 'models.badge.strongest',
        uploaded: '2026-05-02',
        size: '~824 MB',
        browserLoadable: false,
    },
    {
        label: 'models.official.strongestB28',
        name: 'kata1-zhizi-b28c512nbt-muonfd2',
        url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-zhizi-b28c512nbt-muonfd2.bin.gz',
        badge: 'models.badge.b28',
        uploaded: '2026-03-22',
        size: '~259 MB',
        browserLoadable: false,
    },
    {
        label: 'models.official.latestB28',
        name: 'kata1-b28c512nbt-s12763923712-d5805955894',
        url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b28c512nbt-s12763923712-d5805955894.bin.gz',
        badge: 'models.badge.latestB28',
        uploaded: '2026-03-28',
        size: '~259 MB',
        browserLoadable: false,
    },
    {
        label: 'models.official.adamB28',
        name: 'kata1-b28c512nbt-adam-s11387M-d5458M',
        url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b28c512nbt-adam-s11387M-d5458M.bin.gz',
        badge: 'models.badge.adam',
        uploaded: '2025-10-12',
        size: '~280 MB',
        browserLoadable: false,
    },
];

/**
 * A catalog sentence with identifiers set in code type. The tokens are the
 * values passed into the sentence (setting names, file names, paths); they are
 * the same in every language, so they can be found in the translated text.
 */
const monoTokens = (text: string, tokens: ReadonlyArray<string | null | undefined>): React.ReactNode[] => {
    const wanted = [...new Set(tokens.filter((token): token is string => !!token))].sort((a, b) => b.length - a.length);
    if (wanted.length === 0) return [text];
    const pattern = new RegExp(`(${wanted.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
    return text.split(pattern).map((part, index) =>
        index % 2 === 1 ? <span key={index} className="font-mono">{part}</span> : part
    );
};

const MIN_ANALYSIS_VISITS = 16;
const FAST_REVIEW_VISIT_PRESETS = [16, 25, 50, 100] as const;
const SETTINGS_TABS = [
    { id: 'general', label: 'General', compactLabel: 'General' },
    { id: 'analysis', label: 'Analysis', compactLabel: 'Analysis' },
    { id: 'ai', label: 'AI/Engine', compactLabel: 'Engine' },
    { id: 'shortcuts', label: 'Shortcuts', compactLabel: 'Keys' },
] as const satisfies ReadonlyArray<{ id: SettingsTabId; label: string; compactLabel: string }>;

/**
 * The engine's own ceilings, which the worker re-applies to every request it
 * receives (`src/engine/katago/worker.ts`). These drive both the input's
 * min/max attributes and the clamp on the way in, from one place.
 *
 * They were written twice: once as `max={...}` and once, without the ceiling,
 * in `onChange`. `max` only governs the spinner, so a typed 500 in Top K was
 * stored and displayed as 500 while every search kept using 50 -- the field
 * quietly disagreed with the engine, and the number went into the analysis
 * cache key, so editing it invalidated cached searches that would have been
 * identical.
 */
const ENGINE_FIELD_RANGE = {
    katagoMaxTimeMs: { min: 25, max: ENGINE_MAX_TIME_MS },
    katagoBatchSize: { min: 1, max: 64 },
    katagoMaxChildren: { min: 4, max: 361 },
    katagoTopK: { min: 1, max: 50 },
    katagoAnalysisPvLen: { min: 0, max: 60 },
} as const;

function clampEngineField(field: keyof typeof ENGINE_FIELD_RANGE, value: number): number {
    const { min, max } = ENGINE_FIELD_RANGE[field];
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampSettingsVisits(value: number): number {
    if (!Number.isFinite(value)) return MIN_ANALYSIS_VISITS;
    return Math.max(MIN_ANALYSIS_VISITS, Math.min(ENGINE_MAX_VISITS, Math.floor(value)));
}

interface SettingsModalProps {
    onClose: () => void;
    focusModel?: boolean;
    /** Asks the welcome question again: level, analysis detail and layout in one answer. */
    onChooseLevel?: () => void;
}

const ANALYSIS_OVERLAY_SHORTCUT_IDS = [
    'toggle-children',
    'toggle-eval',
    'toggle-hints',
    'toggle-policy',
    'cycle-policy-metric',
    'toggle-territory',
] as const;

const ADVANCED_ENGINE_SETTING_IDS = new Set([
    'settings-katago-max-time',
    'settings-katago-batch-size',
    'settings-katago-max-children',
    'settings-katago-top-moves',
    'settings-katago-wide-root-noise',
    'settings-katago-pv-len',
    'settings-katago-ownership',
    'settings-katago-reuse-tree',
    'settings-katago-randomize-symmetry',
    'settings-katago-conservative-pass',
    'settings-katago-fill-dame-before-pass',
]);

export const SettingsModal: React.FC<SettingsModalProps> = ({ onClose, focusModel = false, onChooseLevel }) => {
    useEscapeToClose(onClose);
    const dialogRef = useInitialDialogFocus<HTMLDivElement>();
    const t = useT();
    const { settings, updateSettings, engineBackend, engineModelName, komi, handicapStoneCount } = useGameStore(
        (state) => ({
            settings: state.settings,
            updateSettings: state.updateSettings,
            engineBackend: state.engineBackend,
            engineModelName: state.engineModelName,
            komi: state.komi,
            handicapStoneCount: countRootHandicapStones(state.rootNode),
        }),
        shallow
    );
    const engineModelLabel = getEngineModelLabel(engineModelName, settings.katagoModelUrl);
    // KaTrain shows what the current AI configuration is worth in rank terms.
    const aiStrength = React.useMemo(() => estimateAiRank(settings.aiStrategy, settings), [settings]);
    const modelUploadInputRef = React.useRef<HTMLInputElement>(null);
    const humanModelUploadInputRef = React.useRef<HTMLInputElement>(null);
    const humanBlobUrlRef = React.useRef<string | null>(null);
    const [copiedUrl, setCopiedUrl] = React.useState<string | null>(null);
    const [downloadingUrl, setDownloadingUrl] = React.useState<string | null>(null);
    const [downloadProgress, setDownloadProgress] = React.useState<number | null>(null);
    const [downloadError, setDownloadError] = React.useState<string | null>(null);
    const [modelUploadError, setModelUploadError] = React.useState<string | null>(null);
    const [humanModelError, setHumanModelError] = React.useState<string | null>(null);
    const [humanModelFileName, setHumanModelFileName] = React.useState<string | null>(null);
    const [uploadedModelInfo, setUploadedModelInfo] = React.useState<UploadedModelInfo | null>(() => getUploadedModelInfo());
    const [webGpuAvailability, setWebGpuAvailability] = React.useState<BrowserBackendAvailability>(() => detectWebGpuAvailability());
    const shortcutLabels = useShortcutLabels(ANALYSIS_OVERLAY_SHORTCUT_IDS);

    const [activeTab, setActiveTab] = React.useState<SettingsTabId>(() => {
        if (focusModel) return 'ai';
        if (typeof window === 'undefined') {
            return 'general';
        }
        return readSettingsActiveTab('general');
    });
    React.useEffect(() => {
        if (typeof window === 'undefined') {
            return;
        }
        saveSettingsActiveTab(activeTab);
    }, [activeTab]);
    const [officialModelsOpen, setOfficialModelsOpen] = React.useState(false);
    const [advancedEngineOpen, setAdvancedEngineOpen] = React.useState(false);

    // Set by a search result, cleared once the control has been revealed. The
    // target panel only mounts when the tab changes, so the reveal has to wait
    // for that render rather than guess at a frame or two.
    const [pendingReveal, setPendingReveal] = React.useState<string | null>(focusModel ? 'settings-katago-model-url' : null);
    const revealTimerRef = React.useRef<number | null>(null);

    // The four tabs share one scroller. Left where the last tab was, a switch
    // opened the next tab mid-way (or at its foot) with no heading in view.
    // Layout effect, so the reset lands before a search result's reveal runs.
    const contentRef = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        if (contentRef.current) contentRef.current.scrollTop = 0;
    }, [activeTab]);

    const goToSetting = (entry: SettingsSearchEntry) => {
        if (ADVANCED_ENGINE_SETTING_IDS.has(entry.id)) {
            setAdvancedEngineOpen(true);
        }
        setActiveTab(entry.tab);
        setPendingReveal(entry.id);
    };

    React.useEffect(() => {
        if (!pendingReveal) return;
        const label = document.querySelector<HTMLElement>(`label[for="${pendingReveal}"]`);
        const control = document.getElementById(pendingReveal);
        if (!label && !control) return;
        setPendingReveal(null);
        const disclosure = control?.closest('details');
        if (disclosure) disclosure.open = true;

        (label ?? control)?.scrollIntoView({ block: 'center', behavior: preferredScrollBehavior() });
        // Focused, not just scrolled to, so keyboard users land on the control
        // and can change it straight away.
        const focusTarget = control?.getAttribute('role') === 'radiogroup'
            ? control.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
            : control;
        const target = focusTarget?.matches(':disabled')
            ? focusTarget.closest('[role="radiogroup"]')?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]:enabled')
            : focusTarget;
        target?.focus({ preventScroll: true });
        const row = label?.closest<HTMLElement>('div') ?? control;
        if (!row) return;
        // A brief marker: in a panel this long, scrolling alone leaves it
        // unclear which row was the answer.
        row.dataset.settingsFound = 'true';
        // The timer is held in a ref rather than cleaned up by this effect:
        // clearing pendingReveal above re-runs it, and an effect cleanup would
        // cancel the timer it had just set, leaving the marker on for good.
        if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = window.setTimeout(() => {
            delete row.dataset.settingsFound;
            revealTimerRef.current = null;
        }, 1600);
    }, [pendingReveal, activeTab]);

    React.useEffect(() => () => {
        if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
    }, []);

    const focusSettingsTab = (tabId: SettingsTabId) => {
        window.requestAnimationFrame(() => {
            document.getElementById(`tab-${tabId}`)?.focus();
        });
    };
    const DEFAULT_SHOW_DOTS = [true, true, true, true, true, true];
    const DEFAULT_SAVE_FEEDBACK = [true, true, true, true, false, false];
    const DEFAULT_ANIM_PV_TIME = 0.5;
    const DEFAULT_ANIM_PV_MOVES = 100;
    const SMALL_MODEL_URL = publicUrl(KATAGO_SMALL_MODEL_PATH);
    const isUploadedModel = isUploadedModelUrl(settings.katagoModelUrl);
    const sectionClass = 'settings-section rounded-xl border ui-surface p-4 sm:p-5';
    const sectionTitleClass = 'text-xs font-semibold ui-text-muted tracking-[0.12em] uppercase';
    const rowClass = 'settings-row flex items-center justify-between gap-4 min-h-11';
    const labelClass = 'text-[var(--ui-text)] text-sm sm:text-base';
    const inputClass =
        'w-full ui-input rounded-lg px-3 py-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono';
    const selectClass =
        'w-full ui-input rounded-lg px-3 py-2 border focus:border-[var(--ui-accent)] outline-none text-sm';
    const subtextClass = 'text-xs ui-text-faint leading-relaxed';
    const pillButtonClass =
        'px-3 py-2 rounded-lg ui-surface-2 text-xs font-mono text-[var(--ui-text)] border transition-colors hover:brightness-110';
    const modelCardClass =
        'w-full text-left rounded-lg border px-3 py-2 bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text)]';
    const modelBadgeClass =
        'text-[0.625rem] uppercase tracking-wide px-1.5 py-0.5 rounded bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] border border-[var(--ui-border)]';
    const modelActionClass =
        'px-2 py-1 text-xs rounded bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface)] hover:text-[var(--ui-text)]';
    const backendCardClass = (active: boolean, available: boolean) => [
        'min-h-20 rounded-lg border px-3 py-3 text-left transition-colors',
        'flex items-start gap-3',
        !available
            ? 'cursor-not-allowed border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-faint)] opacity-70'
            : active
            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
            : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
    ].join(' ');

    const UI_DENSITY_OPTIONS: ReadonlyArray<GameSettings['uiDensity']> = ['compact', 'comfortable', 'large'];
    const uiThemeMeta = UI_THEME_OPTIONS.find((theme) => theme.value === settings.uiTheme);
    // The select shows the language on screen; a stored language with no
    // translation (see LanguageSwitcher) renders English, and the note says so.
    const renderedLocale = resolveRenderedLocale(settings.appLocale);
    const untranslatedLocale = getUntranslatedStoredLocale(settings.appLocale);
    const backendOptions: Array<{
        value: GameSettings['katagoBackend'];
        label: string;
        badge?: string;
        description: string;
        unavailableDescription?: string;
        icon: React.ReactNode;
    }> = [
        {
            value: 'webgpu',
            label: 'WebGPU',
            badge: t('backend.recommended'),
            description: t('backend.webgpu.description'),
            unavailableDescription: t('backend.unavailableHere'),
            icon: <FaBolt aria-hidden="true" />,
        },
        { value: 'wasm', label: 'WASM', description: t('backend.wasm.description'), icon: <FaGlobe aria-hidden="true" /> },
        { value: 'cpu', label: 'CPU', description: t('backend.cpu.description'), icon: <FaMicrochip aria-hidden="true" /> },
    ];
    const activeBackendLabel = formatEngineBackendLabel(engineBackend ?? settings.katagoBackend);
    const requestedBackendLabel = formatEngineBackendLabel(settings.katagoBackend);
    const isBackendFallback = settings.engineSource === 'browser' && !!engineBackend && engineBackend !== settings.katagoBackend && !isNativeKataGoBackend(engineBackend);
    const focusBackendOption = (value: GameSettings['katagoBackend']) => {
        window.setTimeout(() => {
            document.querySelector<HTMLElement>(`[data-katago-backend-option="${value}"]`)?.focus();
        }, 0);
    };
    const handleBackendOptionKeyDown = (
        event: React.KeyboardEvent<HTMLButtonElement>,
        value: GameSettings['katagoBackend']
    ) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (isKataGoBackendAvailable(value, webGpuAvailability)) {
                updateSettings({ katagoBackend: value });
            }
            return;
        }

        const direction =
            event.key === 'ArrowRight' || event.key === 'ArrowDown'
                ? 1
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                    ? -1
                    : 0;
        if (!direction) return;

        event.preventDefault();
        const currentIndex = backendOptions.findIndex((option) => option.value === value);
        let nextOption = backendOptions[(currentIndex + direction + backendOptions.length) % backendOptions.length];
        for (let i = 0; nextOption && i < backendOptions.length; i++) {
            if (isKataGoBackendAvailable(nextOption.value, webGpuAvailability)) break;
            nextOption = backendOptions[(backendOptions.indexOf(nextOption) + direction + backendOptions.length) % backendOptions.length];
        }
        if (!nextOption) return;
        updateSettings({ katagoBackend: nextOption.value });
        focusBackendOption(nextOption.value);
    };
    const maxHandicap = getMaxHandicap(settings.defaultBoardSize);
    const boardThemeChoices = React.useMemo(
        () => BOARD_THEME_OPTIONS.map((theme) => ({ ...theme, config: getBoardTheme(theme.value) })),
        []
    );
    const focusBoardThemeChoice = (value: GameSettings['boardTheme']) => {
        window.requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(`[data-board-theme-choice="${value}"]`)?.focus();
        });
    };
    const handleBoardThemeChoiceKeyDown = (
        event: React.KeyboardEvent<HTMLButtonElement>,
        value: GameSettings['boardTheme']
    ) => {
        const currentIndex = boardThemeChoices.findIndex((theme) => theme.value === value);
        let nextIndex = currentIndex;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = boardThemeChoices.length - 1;
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            nextIndex = (currentIndex + 1) % boardThemeChoices.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            nextIndex = (currentIndex - 1 + boardThemeChoices.length) % boardThemeChoices.length;
        } else {
            return;
        }

        event.preventDefault();
        const nextTheme = boardThemeChoices[nextIndex];
        if (!nextTheme) return;
        updateSettings({ boardTheme: nextTheme.value });
        focusBoardThemeChoice(nextTheme.value);
    };

    React.useEffect(() => {
        syncUploadedModelUrl(settings.katagoModelUrl);
    }, [settings.katagoModelUrl]);

    React.useEffect(() => {
        setWebGpuAvailability(detectWebGpuAvailability());
    }, []);

    React.useEffect(() => {
        setUploadedModelInfo(isUploadedModel ? getUploadedModelInfo() : null);
    }, [isUploadedModel, settings.katagoModelUrl]);

    const uploadedModelSavedLabel = uploadedModelInfo?.updatedAt
        ? new Date(uploadedModelInfo.updatedAt).toLocaleString(t.locale, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        })
        : null;

    const handleModelUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setModelUploadError(null);
        const error = validateModelUploadFile(file);
        if (error) {
            setModelUploadError(error);
            event.target.value = '';
            return;
        }
        try {
            updateSettings({ katagoModelUrl: createUploadedModelUrl(file, settings.katagoModelUrl) });
            const persisted = await savePersistedUploadedModel(file);
            setUploadedModelInfo(getUploadedModelInfo());
            if (!persisted) {
                setModelUploadError(t('settings.model.notSavedUpload'));
            }
        } catch (uploadError) {
            setModelUploadError(uploadError instanceof Error ? uploadError.message : t('settings.model.loadFailed'));
        }
        event.target.value = '';
    };

    const handleHumanModelUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        const problem = validateModelUploadFile(file);
        if (problem) {
            setHumanModelError(problem);
            return;
        }
        setHumanModelError(null);
        // Session-only: the blob URL dies with the page, and the stored setting is
        // reset on load so a dead URL never comes back.
        //
        // Through objectUrl.ts rather than the bare global, which every other
        // caller in the app already uses: `URL.createObjectURL` can be missing
        // or throw, and the two calls here were the only ones left reaching past
        // the guard. A throw inside an upload handler takes the whole Settings
        // dialog to the error boundary; a reported problem loses the upload.
        // New one first: revoking up front would leave the ref and the stored
        // setting pointing at a dead URL if this one could not be made.
        const url = createObjectUrl(file);
        if (!url) {
            setHumanModelError(OBJECT_URL_UNAVAILABLE_MESSAGE);
            return;
        }
        revokeObjectUrl(humanBlobUrlRef.current);
        humanBlobUrlRef.current = url;
        setHumanModelFileName(file.name);
        updateSettings({ humanSlModelUrl: url });
    };

    const handleCopyUrl = async (url: string) => {
        const onCopied = () => {
            setCopiedUrl(url);
            window.setTimeout(() => {
                setCopiedUrl((current) => (current === url ? null : current));
            }, 2000);
        };

        if (await copyTextToClipboard(url)) {
            onCopied();
        }
    };

    const handleClearHumanUpload = () => {
        revokeObjectUrl(humanBlobUrlRef.current);
        humanBlobUrlRef.current = null;
        setHumanModelFileName(null);
        setHumanModelError(null);
        updateSettings({ humanSlModelUrl: KATAGO_HUMAN_MODEL_URL });
    };

    const handleClearUpload = () => {
        if (!isUploadedModel) return;
        setModelUploadError(null);
        setUploadedModelInfo(null);
        updateSettings({ katagoModelUrl: clearUploadedModelUrl(SMALL_MODEL_URL) });
    };

    const handleDownloadAndLoad = async (url: string) => {
        if (downloadingUrl) return;
        setDownloadError(null);
        setDownloadProgress(null);
        setDownloadingUrl(url);
        try {
            revokeUploadedModelUrl();
            const blob = await fetchBlobWithProgress(url, ({ percent }) => setDownloadProgress(percent));
            const downloadedFile = new File([blob], getModelFileNameFromUrl(url), { type: blob.type });
            updateSettings({ katagoModelUrl: createUploadedModelUrl(downloadedFile, settings.katagoModelUrl) });
            const persisted = await savePersistedUploadedModel(downloadedFile);
            setUploadedModelInfo(getUploadedModelInfo());
            if (!persisted) {
                setDownloadError(t('settings.model.notSavedDownload'));
            }
        } catch (error) {
            setDownloadError(describeModelDownloadError(error));
        } finally {
            setDownloadingUrl(null);
            setDownloadProgress(null);
        }
    };

    return (
        <div className="settings-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-6 mobile-safe-inset mobile-safe-area-bottom">
            <div
                ref={dialogRef}
                tabIndex={-1}
                className="settings-modal w-full max-w-[960px] h-[92dvh] sm:h-auto sm:max-h-[92dvh] ui-panel rounded-xl sm:rounded-2xl shadow-xl border overflow-hidden flex flex-col"
                role="dialog"
                aria-modal="true"
                aria-labelledby="settings-title"
            >
                <div className="settings-modal-header sticky top-0 z-10 flex items-center justify-between px-4 sm:px-6 py-4 border-b ui-bar backdrop-blur">
                    <h2 id="settings-title" className="text-lg sm:text-xl font-semibold text-[var(--ui-text)]">{t('home.action.settings')}</h2>
                    <button
                        type="button"
                        onClick={onClose}
                        className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                        aria-label={t('settings.close')}
                    >
                        <FaTimes />
                    </button>
                </div>
                <div className="settings-modal-body min-h-0 px-4 sm:px-6 py-5 flex flex-col flex-1 overflow-hidden">
                    <SettingsSearch settings={settings} onSelect={goToSetting} />

                    {/* Tab Navigation */}
                    <div className="settings-tabs flex w-full min-w-0 border-b mb-5"
                        role="tablist"
                        aria-orientation="horizontal"
                    >
                        {SETTINGS_TABS.map((tab) => {
                            const isActive = activeTab === tab.id;
                            return (
                                <button type="button"
                                    key={tab.id}
                                    id={`tab-${tab.id}`}
                                    role="tab"
                                    aria-label={t(`settings.tab.${tab.id}`)}
                                    aria-selected={isActive}
                                    // Only the selected tab's panel is rendered, so pointing at
                                    // the others names an element that is not there.
                                    aria-controls={isActive ? `panel-${tab.id}` : undefined}
                                    tabIndex={isActive ? 0 : -1}
                                    onClick={() => setActiveTab(tab.id)}
                                    onKeyDown={(e) => {
                                        const nextTabId = getNextSettingsTabId(tab.id, e.key);
                                        if (!nextTabId) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setActiveTab(nextTabId);
                                        focusSettingsTab(nextTabId);
                                    }}
                                    className={`settings-tab min-w-0 flex-1 whitespace-nowrap px-2 py-2 text-sm font-medium transition-colors sm:px-4 ${
                                        isActive
                                            ? 'settings-tab-active border-b-2'
                                            : ''
                                    }`}
                                >
                                    <span className="settings-tab-label-full" aria-hidden="true">{t(`settings.tab.${tab.id}`)}</span>
                                    <span className="settings-tab-label-compact" aria-hidden="true">{t(`settings.tabShort.${tab.id}`)}</span>
                                </button>
                            );
                        })}
                    </div>  
                
                    {/* Tab Content */}  
                    <div ref={contentRef} className="settings-modal-content min-h-0 flex-1 overflow-y-auto space-y-6">
                        {activeTab === 'general' && (  
                            <div
                                id="panel-general"
                                role="tabpanel"
                                aria-labelledby="tab-general"
                                tabIndex={0}
                            >  
                                {/* Layout: Simple or Pro, and the welcome question that sets it */}
                                <div className={sectionClass} data-settings-layout-preset="true">
                                    <h3 className={sectionTitleClass}>{t('settings.section.experience')}</h3>
                                    <div className="settings-rows mt-4 space-y-2">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-layout-preset" className={labelClass}>{t('settings.layout')}</label>
                                            <select
                                                id="settings-layout-preset"
                                                value={settings.layoutPreset}
                                                onChange={(e) => updateSettings({ layoutPreset: e.target.value === 'simple' ? 'simple' : 'pro' })}
                                                className="ui-input text-[var(--ui-text)] rounded px-2 py-1 text-sm border"
                                            >
                                                <option value="simple">{t('settings.layout.simple')}</option>
                                                <option value="pro">{t('settings.layout.pro')}</option>
                                            </select>
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.layout.help')}
                                        </p>
                                        {onChooseLevel && (
                                            <button
                                                type="button"
                                                onClick={onChooseLevel}
                                                className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
                                            >
                                                {t('settings.chooseLevel')}
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Appearance Section */}
                                <div className={sectionClass}>
                                    <h3 className={sectionTitleClass}>{t('settings.section.appearance')}</h3>
                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-show-coordinates" className={labelClass}>{t('settings.showCoordinates')}</label>
                                            <input
                                                id="settings-show-coordinates"
                                                type="checkbox"
                                                checked={settings.showCoordinates}
                                                onChange={(e) => updateSettings({ showCoordinates: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-next-move-preview" className={labelClass}>{t('settings.nextMovePreview')}</label>
                                            <input
                                                id="settings-next-move-preview"
                                                type="checkbox"
                                                checked={settings.showNextMovePreview}
                                                onChange={(e) => updateSettings({ showNextMovePreview: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-show-move-numbers" className={labelClass}>{t('settings.showMoveNumbers')}</label>
                                            <input
                                                id="settings-show-move-numbers"
                                                type="checkbox"
                                                checked={settings.showMoveNumbers}
                                                onChange={(e) => updateSettings({ showMoveNumbers: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-show-board-controls" className={labelClass}>{t('settings.showBoardControls')}</label>
                                            <input
                                                id="settings-show-board-controls"
                                                type="checkbox"
                                                checked={settings.showBoardControls}
                                                onChange={(e) => updateSettings({ showBoardControls: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <div>
                                                <label htmlFor="settings-fuzzy-stone-placement" className={labelClass}>{t('settings.fuzzyStones')}</label>
                                                <p className={subtextClass}>{t('settings.fuzzyStones.help')}</p>
                                            </div>
                                            <input
                                                id="settings-fuzzy-stone-placement"
                                                type="checkbox"
                                                checked={settings.fuzzyStonePlacement}
                                                onChange={(e) => updateSettings({ fuzzyStonePlacement: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between gap-3">
                                                <div id="settings-board-theme-label" className="ui-text-muted">{t('settings.boardTheme')}</div>
                                            </div>
                                            <div
                                                id="settings-board-theme"
                                                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                                                role="radiogroup"
                                                aria-labelledby="settings-board-theme-label"
                                                data-settings-search-id="settings-board-theme"
                                                data-board-theme-picker="true"
                                            >
                                                {boardThemeChoices.map((theme) => {
                                                    const selected = settings.boardTheme === theme.value;
                                                    const lineColor = theme.config.board.foregroundColor ?? '#000000';
                                                    const texture = theme.config.board.texture;
                                                    // Lines over the texture, as the board draws them, and the
                                                    // texture covering the swatch: stretched to 100% 100%, a
                                                    // square SVG board (Hikaru) kept its aspect ratio and sat as
                                                    // a pale square in the middle, while Bamboo's hid its lines.
                                                    const backgroundImage = [
                                                        `linear-gradient(${lineColor} 1px, transparent 1px)`,
                                                        `linear-gradient(90deg, ${lineColor} 1px, transparent 1px)`,
                                                        texture ? `url("${texture}")` : null,
                                                    ].filter(Boolean).join(', ');
                                                    const backgroundSize = `20% 20%, 20% 20%${texture ? ', cover' : ''}`;
                                                    const stoneStyle = (player: 'black' | 'white'): React.CSSProperties => {
                                                        const stone = theme.config.stones[player];
                                                        return {
                                                            backgroundColor: stone.backgroundColor,
                                                            backgroundImage: stone.image ? `url("${stone.image}")` : undefined,
                                                            backgroundPosition: 'center',
                                                            backgroundRepeat: 'no-repeat',
                                                            backgroundSize: 'cover',
                                                            border: stone.borderWidth && stone.borderColor ? `${stone.borderWidth} solid ${stone.borderColor}` : undefined,
                                                            boxShadow: stone.shadowColor && stone.shadowColor !== 'transparent'
                                                                ? `${stone.shadowOffsetX ?? '0'} ${stone.shadowOffsetY ?? '0'} ${stone.shadowBlur ?? '0'} ${stone.shadowColor}`
                                                                : undefined,
                                                        };
                                                    };

                                                    return (
                                                        <button
                                                            key={theme.value}
                                                            type="button"
                                                            role="radio"
                                                            aria-checked={selected}
                                                            tabIndex={selected ? 0 : -1}
                                                            aria-label={t('settings.boardThemeChoice', { name: t(`theme.board.${theme.value}`) })}
                                                            data-board-theme-choice={theme.value}
                                                            onClick={() => updateSettings({ boardTheme: theme.value })}
                                                            onKeyDown={(event) => handleBoardThemeChoiceKeyDown(event, theme.value)}
                                                            className={[
                                                                'group flex flex-col justify-start rounded-lg border p-2 text-left transition-colors',
                                                                selected
                                                                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                                                                    : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                                                            ].join(' ')}
                                                        >
                                                            <span
                                                                className="relative mb-2 block h-16 overflow-hidden rounded-md border"
                                                                style={{
                                                                    backgroundColor: theme.config.board.backgroundColor,
                                                                    backgroundImage,
                                                                    backgroundSize,
                                                                    borderColor: theme.config.board.borderColor ?? lineColor,
                                                                }}
                                                                aria-hidden="true"
                                                            >
                                                                <span className="absolute left-[21%] top-[26%] h-4 w-4 rounded-full" style={stoneStyle('black')} />
                                                                <span className="absolute left-[55%] top-[42%] h-4 w-4 rounded-full" style={stoneStyle('white')} />
                                                                <span className="absolute left-[35%] top-[62%] h-4 w-4 rounded-full" style={stoneStyle('black')} />
                                                            </span>
                                                            <span className="flex min-w-0 items-center justify-between gap-2">
                                                                <span className="truncate text-xs font-semibold">{t(`theme.board.${theme.value}`)}</span>
                                                                {/* One of a set, not a switch: "On" read as a toggle state and
                                                                    set 10px mono capital O next to a lowercase n. The engine
                                                                    cards below already mark their choice with this chip. */}
                                                                {selected ? (
                                                                    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[var(--ui-accent)] text-[0.5rem] text-[var(--ui-accent-contrast)]">
                                                                        <FaCheck aria-hidden="true" />
                                                                    </span>
                                                                ) : null}
                                                            </span>
                                                            {theme.config.description ? (
                                                                <span
                                                                    // A single clipped line is the one thing this caption cannot
                                                                    // be: at phone width the cards are 127px wide, so up to 109px
                                                                    // of a description was cut, and the hover title carrying the
                                                                    // rest is unreachable on touch. Let it wrap — the longest one
                                                                    // we ship takes three lines there and one on desktop.
                                                                    className="mt-1 block text-[0.625rem] leading-tight ui-text-faint"
                                                                    title={t(`theme.board.${theme.value}.description`)}
                                                                >
                                                                    {t(`theme.board.${theme.value}.description`)}
                                                                </span>
                                                            ) : null}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-2">
                                                <label htmlFor="settings-default-board-size" className="ui-text-muted block">{t('settings.defaultBoardSize')}</label>
                                                <select
                                                    id="settings-default-board-size"
                                                    value={settings.defaultBoardSize}
                                                    onChange={(e) => {
                                                        const nextSize = Number(e.target.value) as GameSettings['defaultBoardSize'];
                                                        const nextMax = getMaxHandicap(nextSize);
                                                        updateSettings({
                                                            defaultBoardSize: nextSize,
                                                            defaultHandicap: Math.min(settings.defaultHandicap, nextMax),
                                                        });
                                                    }}
                                                    className={selectClass}
                                                >
                                                    {BOARD_SIZES.map((size) => (
                                                        <option key={size} value={size}>{size}×{size}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="space-y-2">
                                                <label htmlFor="settings-default-handicap" className="ui-text-muted block">{t('settings.defaultHandicap')}</label>
                                                <DraftNumberInput
                                                    id="settings-default-handicap"
                                                    min={0}
                                                    max={maxHandicap}
                                                    step={1}
                                                    value={settings.defaultHandicap}
                                                    onChange={(e) => {
                                                        const next = Number.parseInt(e.target.value || '0', 10);
                                                        updateSettings({
                                                            defaultHandicap: Math.max(0, Math.min(Number.isFinite(next) ? next : 0, maxHandicap)),
                                                        });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                        </div>
                                        <p className={subtextClass}>{t('settings.defaults.help')}</p>

                                        <div className="space-y-2">
                                            <label htmlFor="settings-app-locale" className="ui-text-muted block">{t('language.heading')}</label>
                                            <select
                                                id="settings-app-locale"
                                                value={renderedLocale}
                                                onChange={(e) => {
                                                    const appLocale = e.target.value as GameSettings['appLocale'];
                                                    void loadLocaleCatalog(appLocale);
                                                    updateSettings({ appLocale });
                                                }}
                                                className={selectClass}
                                                data-settings-locale="true"
                                            >
                                                {SWITCHER_LOCALE_OPTIONS.map((locale) => {
                                                    const name = t(`language.name.${locale.value}`);
                                                    return (
                                                        <option key={locale.value} value={locale.value} lang={locale.htmlLang}>
                                                            {/* Same guard as LanguageSwitcher: the native name only adds
                                                                information when it differs, else this reads "English (English)". */}
                                                            {name}
                                                            {name === locale.nativeLabel ? '' : ` (${locale.nativeLabel})`}
                                                        </option>
                                                    );
                                                })}
                                            </select>
                                            <p className={subtextClass} data-settings-locale-note="true">
                                                {t.sentences(
                                                    untranslatedLocale && t('language.untranslated', { name: untranslatedLocale.label }),
                                                    t('language.coverage'),
                                                    t('language.draftNote')
                                                )}
                                            </p>
                                        </div>

                                        <div className="space-y-2">
                                            <label htmlFor="settings-ui-theme" className="ui-text-muted block">{t('settings.uiTheme')}</label>
                                            <select
                                                id="settings-ui-theme"
                                                value={settings.uiTheme}
                                                onChange={(e) => updateSettings({ uiTheme: e.target.value as GameSettings['uiTheme'] })}
                                                className={selectClass}
                                            >
                                                {UI_THEME_OPTIONS.map((theme) => (
                                                    <option key={theme.value} value={theme.value}>
                                                        {t(`theme.ui.${theme.value}`)}
                                                    </option>
                                                ))}
                                            </select>
                                            {uiThemeMeta ? <p className={subtextClass}>{t(`theme.ui.${uiThemeMeta.value}.description`)}</p> : null}
                                        </div>

                                        <div className="space-y-2">
                                            <label htmlFor="settings-ui-density" className="ui-text-muted block">{t('settings.uiDensity')}</label>
                                            <select
                                                id="settings-ui-density"
                                                value={settings.uiDensity}
                                                onChange={(e) => updateSettings({ uiDensity: e.target.value as GameSettings['uiDensity'] })}
                                                className={selectClass}
                                            >
                                                {UI_DENSITY_OPTIONS.map((density) => (
                                                    <option key={density} value={density}>
                                                        {t(`settings.density.${density}`)}
                                                    </option>
                                                ))}
                                            </select>
                                            {UI_DENSITY_OPTIONS.includes(settings.uiDensity) ? (
                                                <p className={subtextClass}>{t(`settings.density.${settings.uiDensity}.description`)}</p>
                                            ) : null}
                                        </div>
                                    </div>  
                                </div>

                                {/* Timer Section */}  
                                <div className={sectionClass}>  
                                    <div className="flex items-center justify-between">  
                                        <h3 className={sectionTitleClass}>{t('settings.section.timer')}</h3>  
                                    </div>  
                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-sound-enabled" className={labelClass}>{t('settings.sound')}</label>
                                            <input
                                                id="settings-sound-enabled"
                                                type="checkbox"
                                                checked={settings.soundEnabled}
                                                onChange={(e) => updateSettings({ soundEnabled: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-timer-sound" className={labelClass}>{t('settings.timerSound')}</label>
                                            <input
                                                id="settings-timer-sound"
                                                type="checkbox"
                                                checked={settings.timerSound}
                                                onChange={(e) => updateSettings({ timerSound: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-main-time" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.timer.mainTime')}</label>
                                                <DraftNumberInput
                                                    id="settings-main-time"
                                                    min={0}
                                                    step={1}
                                                    value={settings.timerMainTimeMinutes}
                                                    onChange={(e) => updateSettings({ timerMainTimeMinutes: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>

                                            <div className="space-y-1">
                                                <label htmlFor="settings-byo-length" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.timer.byoLength')}</label>
                                                <DraftNumberInput
                                                    id="settings-byo-length"
                                                    min={1}
                                                    step={1}
                                                    value={settings.timerByoLengthSeconds}
                                                    onChange={(e) => updateSettings({ timerByoLengthSeconds: Math.max(1, parseInt(e.target.value || '1', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>

                                            <div className="space-y-1">
                                                <label htmlFor="settings-byo-periods" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.timer.byoPeriods')}</label>
                                                <DraftNumberInput
                                                    id="settings-byo-periods"
                                                    min={1}
                                                    step={1}
                                                    value={settings.timerByoPeriods}
                                                    onChange={(e) => updateSettings({ timerByoPeriods: Math.max(1, parseInt(e.target.value || '1', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>

                                            <div className="space-y-1">
                                                <label htmlFor="settings-minimal-use" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.timer.minimalUse')}</label>
                                                <DraftNumberInput
                                                    id="settings-minimal-use"
                                                    min={0}
                                                    step={1}
                                                    value={settings.timerMinimalUseSeconds}
                                                    onChange={(e) => updateSettings({ timerMinimalUseSeconds: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                        </div>

                                        <p className={subtextClass}>
                                            {t('settings.timer.help')}
                                        </p>
                                    </div>
                                </div>  

                                <div className={sectionClass}>
                                    <h3 className={sectionTitleClass}>{t('settings.section.input')}</h3>
                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <div>
                                                <label htmlFor="settings-gamepad-navigation" className={labelClass}>{t('settings.gamepad')}</label>
                                                <p className={subtextClass}>
                                                    {t('settings.gamepad.help')}
                                                </p>
                                            </div>
                                            <input
                                                id="settings-gamepad-navigation"
                                                type="checkbox"
                                                checked={settings.gamepadNavigation}
                                                onChange={(e) => updateSettings({ gamepadNavigation: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>
                                        <div className={rowClass}>
                                            <div>
                                                <label htmlFor="settings-touch-haptics" className={labelClass}>{t('settings.haptics')}</label>
                                                <p className={subtextClass}>
                                                    {t('settings.haptics.help')}
                                                </p>
                                            </div>
                                            <input
                                                id="settings-touch-haptics"
                                                type="checkbox"
                                                checked={settings.hapticFeedback}
                                                onChange={(e) => updateSettings({ hapticFeedback: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Rules Section */}  
                                <div className={sectionClass}>  
                                    <h3 className={sectionTitleClass}>{t('settings.section.rules')}</h3>  
                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-load-sgf-rewind" className={labelClass}>{t('settings.loadRewind')}</label>
                                            <input
                                                id="settings-load-sgf-rewind"
                                                type="checkbox"
                                                checked={settings.loadSgfRewind}
                                                onChange={(e) => updateSettings({ loadSgfRewind: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-load-sgf-fast-analysis" className={labelClass}>{t('settings.loadFastAnalysis')}</label>
                                            <input
                                                id="settings-load-sgf-fast-analysis"
                                                type="checkbox"
                                                checked={settings.loadSgfFastAnalysis}
                                                onChange={(e) => updateSettings({ loadSgfFastAnalysis: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.loadFastAnalysis.help')}
                                        </p>

                                        <div className="space-y-2 min-w-0">
                                            <label htmlFor="settings-legacy-game-encoding" className={labelClass}>{t('settings.legacyEncoding')}</label>
                                            <select
                                                id="settings-legacy-game-encoding"
                                                value={settings.legacyGameEncoding}
                                                onChange={(e) => {
                                                    if (isLegacyGameEncoding(e.target.value)) updateSettings({ legacyGameEncoding: e.target.value });
                                                }}
                                                aria-describedby="settings-legacy-game-encoding-help"
                                                className={`${selectClass} w-full min-w-0 max-w-full`}
                                            >
                                                {LEGACY_GAME_ENCODINGS.map(({ value }) => <option key={value} value={value}>{t(`encoding.${value}`)}</option>)}
                                            </select>
                                            <p id="settings-legacy-game-encoding-help" className={subtextClass}>
                                                {t('settings.legacyEncoding.help')}
                                            </p>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-pv-animation-time" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.pvAnimTime')}</label>
                                                <DraftNumberInput
                                                    id="settings-pv-animation-time"
                                                    min={0}
                                                    step={0.05}
                                                    value={settings.animPvTimeSeconds ?? DEFAULT_ANIM_PV_TIME}
                                                    onChange={(e) =>
                                                        updateSettings({
                                                            animPvTimeSeconds: Math.max(0, parseFloat(e.target.value || String(DEFAULT_ANIM_PV_TIME))),
                                                        })
                                                    }
                                                    className={inputClass}
                                                />
                                                <p className={subtextClass}>{t('settings.pvAnimTime.help')}</p>
                                            </div>

                                            <div className="space-y-1">
                                                <label htmlFor="settings-pv-animation-moves" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.pvAnimMoves')}</label>
                                                <DraftNumberInput
                                                    id="settings-pv-animation-moves"
                                                    min={0}
                                                    step={1}
                                                    value={settings.animPvMoves ?? DEFAULT_ANIM_PV_MOVES}
                                                    onChange={(e) =>
                                                        updateSettings({
                                                            animPvMoves: Math.max(0, Math.round(parseFloat(e.target.value || String(DEFAULT_ANIM_PV_MOVES)))),
                                                        })
                                                    }
                                                    className={inputClass}
                                                />
                                                <p className={subtextClass}>{t('settings.pvAnimMoves.help')}</p>
                                            </div>

                                            <div className="space-y-1">
                                                <label htmlFor="settings-game-rules" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.rules')}</label>
                                                <select
                                                    id="settings-game-rules"
                                                    value={settings.gameRules}
                                                    onChange={(e) => updateSettings({ gameRules: e.target.value as GameSettings['gameRules'] })}
                                                    className={selectClass}
                                                >
                                                    {RULES_OPTIONS.map((option) => (
                                                        <option key={option.id} value={option.id}>
                                                            {option.id === 'japanese'
                                                    ? t('rules.katrainDefault', { rules: t(`rules.label.${option.id}`) })
                                                    : t(`rules.label.${option.id}`)}
                                                        </option>
                                                    ))}
                                                </select>
                                                <p className={subtextClass}>{t(`rules.summary.${rulesOf(settings.gameRules).id}`)}</p>
                                            </div>
                                        </div>
                                    </div>  
                                </div>
                            </div>  
                        )}  
                
                        {activeTab === 'analysis' && (  
                            <div
                                id="panel-analysis"
                                role="tabpanel"
                                aria-labelledby="tab-analysis"
                                tabIndex={0}
                            >  
                                {/* Analysis detail: the Coach/Pro switch the panels carry, findable here too */}
                                <div className={sectionClass} data-settings-analysis-experience="true">
                                    <h3 className={sectionTitleClass}>{t('settings.section.analysisDetail')}</h3>
                                    <div className="settings-rows mt-4 space-y-2">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-experience" className={labelClass}>{t('settings.detailLevel')}</label>
                                            <select
                                                id="settings-analysis-experience"
                                                value={settings.analysisExperience}
                                                onChange={(e) => updateSettings({ analysisExperience: e.target.value as GameSettings['analysisExperience'] })}
                                                className="ui-input text-[var(--ui-text)] rounded px-2 py-1 text-sm border"
                                            >
                                                <option value="coach">{t('settings.detail.coach')}</option>
                                                <option value="pro">{t('settings.detail.pro')}</option>
                                            </select>
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.detail.help')}
                                        </p>
                                    </div>
                                </div>

                                {/* Analysis Overlays Section */}  
                                <div className={sectionClass}>  
                                    <h3 className={sectionTitleClass}>{t('settings.section.overlays')}</h3>

                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-show-children" className={labelClass}>{t('settings.withShortcut', { label: t('settings.overlay.children'), shortcut: shortcutLabels['toggle-children'] })}</label>
                                            <input
                                                id="settings-analysis-show-children"
                                                type="checkbox"
                                                checked={settings.analysisShowChildren}
                                                onChange={(e) => updateSettings({ analysisShowChildren: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-evaluation-dots" className={labelClass}>{t('settings.withShortcut', { label: t('settings.overlay.evalDots'), shortcut: shortcutLabels['toggle-eval'] })}</label>
                                            <input
                                                id="settings-analysis-evaluation-dots"
                                                type="checkbox"
                                                checked={settings.analysisShowEval}
                                                onChange={(e) => updateSettings({ analysisShowEval: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-top-moves" className={labelClass}>{t('settings.withShortcut', { label: t('settings.overlay.topMoves'), shortcut: shortcutLabels['toggle-hints'] })}</label>
                                            <input
                                                id="settings-analysis-top-moves"
                                                type="checkbox"
                                                checked={settings.analysisShowHints}
                                                onChange={(e) => updateSettings({ analysisShowHints: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-policy" className={labelClass}>{t('settings.withShortcut', { label: t('settings.overlay.heatmap'), shortcut: shortcutLabels['toggle-policy'] })}</label>
                                            <input
                                                id="settings-analysis-policy"
                                                type="checkbox"
                                                checked={settings.analysisShowPolicy}
                                                onChange={(e) => updateSettings({ analysisShowPolicy: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className={rowClass}>
                                            <label htmlFor="settings-analysis-ownership" className={labelClass}>{t('settings.withShortcut', { label: t('settings.overlay.ownership'), shortcut: shortcutLabels['toggle-territory'] })}</label>
                                            <input
                                                id="settings-analysis-ownership"
                                                type="checkbox"
                                                checked={settings.analysisShowOwnership}
                                                onChange={(e) => updateSettings({ analysisShowOwnership: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>

                                        <div className="pt-2 border-t border-[var(--ui-border)] space-y-4">
                                            <h4 className={sectionTitleClass}>{t('settings.hintLabels')}</h4>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <label htmlFor="settings-analysis-evaluation-theme" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.evalTheme')}</label>
                                                    <select
                                                        id="settings-analysis-evaluation-theme"
                                                        value={settings.trainerTheme ?? 'theme:normal'}
                                                        onChange={(e) => updateSettings({ trainerTheme: e.target.value as GameSettings['trainerTheme'] })}
                                                        className={selectClass}
                                                    >
                                                        <option value="theme:normal">{t('settings.evalTheme.normal')}</option>
                                                        <option value="theme:red-green-colourblind">{t('settings.evalTheme.redGreen')}</option>
                                                    </select>
                                                </div>

                                                <div className="space-y-1">
                                                    <label htmlFor="settings-analysis-low-visits-threshold" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.lowVisits')}</label>
                                                    <DraftNumberInput
                                                        id="settings-analysis-low-visits-threshold"
                                                        min={1}
                                                        step={1}
                                                        value={settings.trainerLowVisits}
                                                        onChange={(e) => updateSettings({ trainerLowVisits: Math.max(1, parseInt(e.target.value || '1', 10)) })}
                                                        className={inputClass}
                                                    />
                                                    <p className={subtextClass}>{t('settings.lowVisits.help')}</p>
                                                </div>

                                                <div className="space-y-1">
                                                    <label htmlFor="settings-analysis-primary-label" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.primaryLabel')}</label>
                                                    <select
                                                        id="settings-analysis-primary-label"
                                                        value={settings.trainerTopMovesShow}
                                                        onChange={(e) => updateSettings({ trainerTopMovesShow: e.target.value as GameSettings['trainerTopMovesShow'] })}
                                                        className={selectClass}
                                                    >
                                                        {TOP_MOVE_METRIC_SELECT_OPTIONS.map((o) => (
                                                            <option key={o.value} value={o.value}>
                                                                {t(`metric.top.${o.value}`)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <p className={subtextClass}>{t('settings.primaryLabel.help')}</p>
                                                </div>

                                                <div className="space-y-1">
                                                    <label htmlFor="settings-analysis-secondary-label" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.secondaryLabel')}</label>
                                                    <select
                                                        id="settings-analysis-secondary-label"
                                                        value={settings.trainerTopMovesShowSecondary}
                                                        onChange={(e) =>
                                                            updateSettings({ trainerTopMovesShowSecondary: e.target.value as GameSettings['trainerTopMovesShowSecondary'] })
                                                        }
                                                        className={selectClass}
                                                    >
                                                        {TOP_MOVE_METRIC_SELECT_OPTIONS.map((o) => (
                                                            <option key={o.value} value={o.value}>
                                                                {t(`metric.top.${o.value}`)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <p className={subtextClass}>{t('settings.secondaryLabel.help')}</p>
                                                </div>

                                                <div className="space-y-1">
                                                    <label htmlFor="settings-analysis-policy-heatmap" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.withShortcut', { label: t('settings.heatmapMetric'), shortcut: shortcutLabels['cycle-policy-metric'] })}</label>
                                                    <select
                                                        id="settings-analysis-policy-heatmap"
                                                        value={settings.analysisPolicyMetric ?? 'policy'}
                                                        onChange={(e) => updateSettings({ analysisPolicyMetric: e.target.value as GameSettings['analysisPolicyMetric'] })}
                                                        className={selectClass}
                                                    >
                                                        {POLICY_HEATMAP_METRIC_SELECT_OPTIONS.map((o) => (
                                                            <option key={o.value} value={o.value}>
                                                                {t(`metric.policy.${o.value}`)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className={rowClass}>
                                                    <div>
                                                        <label htmlFor="settings-analysis-extra-precision" className={labelClass}>{t('settings.extraPrecision')}</label>
                                                        <p className={subtextClass}>{t('settings.extraPrecision.help')}</p>
                                                    </div>
                                                    <input
                                                        id="settings-analysis-extra-precision"
                                                        type="checkbox"
                                                        checked={settings.trainerExtraPrecision}
                                                        onChange={(e) => updateSettings({ trainerExtraPrecision: e.target.checked })}
                                                        className="toggle"
                                                    />
                                                </div>

                                                <div className={rowClass}>
                                                    <div>
                                                        <label htmlFor="settings-analysis-show-ai-dots" className={labelClass}>{t('settings.showAiDots')}</label>
                                                        <p className={subtextClass}>{t('settings.showAiDots.help')}</p>
                                                    </div>
                                                    <input
                                                        id="settings-analysis-show-ai-dots"
                                                        type="checkbox"
                                                        checked={settings.trainerEvalShowAi}
                                                        onChange={(e) => updateSettings({ trainerEvalShowAi: e.target.checked })}
                                                        className="toggle"
                                                    />
                                                </div>

                                                <div className={rowClass}>
                                                    <label
                                                        htmlFor="settings-analysis-save-analysis"
                                                        className={labelClass}
                                                        title={t('settings.saveAnalysis.help')}
                                                    >
                                                        {t('settings.saveAnalysis')}
                                                    </label>
                                                    <input
                                                        id="settings-analysis-save-analysis"
                                                        type="checkbox"
                                                        checked={settings.trainerSaveAnalysis}
                                                        onChange={(e) => updateSettings({ trainerSaveAnalysis: e.target.checked })}
                                                        className="toggle"
                                                    />
                                                </div>

                                                <div className={rowClass}>
                                                    <label htmlFor="settings-analysis-save-sgf-marks" className={labelClass}>{t('settings.saveMarks')}</label>
                                                    <input
                                                        id="settings-analysis-save-sgf-marks"
                                                        type="checkbox"
                                                        checked={settings.trainerSaveMarks}
                                                        onChange={(e) => updateSettings({ trainerSaveMarks: e.target.checked })}
                                                        className="toggle"
                                                    />
                                                </div>
                                            </div>

                                            <div className={rowClass}>
                                                <div>
                                                    <label htmlFor="settings-analysis-lock-ai-details" className={labelClass}>{t('settings.lockAi')}</label>
                                                    <p className={subtextClass}>{t('settings.lockAi.help')}</p>
                                                </div>
                                                <input
                                                    id="settings-analysis-lock-ai-details"
                                                    type="checkbox"
                                                    checked={settings.trainerLockAi}
                                                    onChange={(e) => updateSettings({ trainerLockAi: e.target.checked })}
                                                    className="toggle"
                                                />
                                            </div>
                                        </div>
                                    </div>  
                                </div>
                
                                {/* Groups the two mistake-flagging controls; named for the
                                    group rather than repeating its first field's label. */}
                                <div className={sectionClass}>
                                    <h3 className={sectionTitleClass}>{t('settings.section.mistakes')}</h3>
                                    <div className="mt-4 space-y-4">
                                        {(() => {
                                            // What the level means in points, read off the
                                            // same scaled ladder the board grades with.
                                            const ladder = getEffectiveEvalThresholds(settings);
                                            const mistakeFloor = moveQualityBandFloor('mistake', ladder);
                                            const blunderFloor = moveQualityBandFloor('blunder', ladder);
                                            const level = isStudentLevel(settings.studentLevel) ? settings.studentLevel : REFERENCE_STUDENT_LEVEL;
                                            return (
                                                <div className="space-y-2">
                                                    <label htmlFor="settings-student-level" className="text-[var(--ui-text-muted)] block">{t('settings.studentLevel')}</label>
                                                    <select
                                                        id="settings-student-level"
                                                        value={level}
                                                        onChange={(e) => {
                                                            if (isStudentLevel(e.target.value)) updateSettings({ studentLevel: e.target.value });
                                                        }}
                                                        className={selectClass}
                                                    >
                                                        {STUDENT_LEVELS.map((option) => (
                                                            <option key={option} value={option}>{formatStudentLevel(option, t.locale)}</option>
                                                        ))}
                                                    </select>
                                                    <p className={subtextClass}>
                                                        {t.sentences(
                                                            t('settings.studentLevel.help'),
                                                            mistakeFloor !== null && blunderFloor !== null &&
                                                                t('settings.studentLevel.bands', {
                                                                    level: formatStudentLevel(level, t.locale),
                                                                    mistake: formatEvalThreshold(mistakeFloor),
                                                                    blunder: formatEvalThreshold(blunderFloor),
                                                                }),
                                                            studentLevelScale(level) !== 1 &&
                                                                t('settings.studentLevel.reference', {
                                                                    level: formatStudentLevel(REFERENCE_STUDENT_LEVEL, t.locale),
                                                                })
                                                        )}
                                                    </p>
                                                </div>
                                            );
                                        })()}

                                        <div className="space-y-2">
                                            <label htmlFor="settings-analysis-last-n-eval-dots" className="text-[var(--ui-text-muted)] block">{t('settings.lastDots')}</label>
                                            <div className="flex items-center gap-2">
                                                <input
                                                    id="settings-analysis-last-n-eval-dots"
                                                    type="range"
                                                    min="0"
                                                    max="10"
                                                    value={settings.showLastNMistakes}
                                                    onChange={(e) => updateSettings({ showLastNMistakes: parseInt(e.target.value, 10) })}
                                                    className="h-11 flex-1 lg:h-6"
                                                />
                                                <span className="text-[var(--ui-text)] font-mono w-8 text-right">{settings.showLastNMistakes}</span>
                                            </div>
                                            <p className={subtextClass}>
                                                {t.plural('settings.lastDots.help', settings.showLastNMistakes, { count: settings.showLastNMistakes })}
                                            </p>
                                        </div>

                                        <div className="space-y-2">
                                            <label htmlFor="settings-analysis-mistake-threshold" className="text-[var(--ui-text-muted)] block">{t('settings.mistakeThreshold')}</label>
                                            <div className="flex items-center gap-2">
                                                <input
                                                    id="settings-analysis-mistake-threshold"
                                                    type="range"
                                                    min="0.5"
                                                    max="10"
                                                    step="0.5"
                                                    value={settings.mistakeThreshold ?? 3.0}
                                                    onChange={(e) => updateSettings({ mistakeThreshold: parseFloat(e.target.value) })}
                                                    className="h-11 flex-1 lg:h-6"
                                                />
                                                <span className="text-[var(--ui-text)] font-mono w-10 text-right">{(settings.mistakeThreshold ?? 3.0).toFixed(1)}</span>
                                            </div>
                                            <p className={subtextClass}>
                                                {t.sentences(
                                                    t('settings.mistakeThreshold.help'),
                                                    getEffectiveMistakeThreshold(settings) !== (settings.mistakeThreshold ?? 3.0) &&
                                                        t('settings.mistakeThreshold.atLevel', {
                                                            points: formatEvalThreshold(getEffectiveMistakeThreshold(settings)),
                                                        })
                                                )}
                                            </p>
                                        </div>
                                    </div>  
                                </div>
                
                                {/* Teach Mode Section */}  
                                <div className={sectionClass}>  
                                    <h3 className={sectionTitleClass}>{t('settings.section.teach')}</h3>
                                    <p className={`${subtextClass} mt-2`}>
                                        {t('settings.teach.help')}
                                    </p>

                                    <div className="mt-4 space-y-3">
                                        {DEFAULT_EVAL_THRESHOLDS.map((fallbackThr, i) => {
                                            const thr = settings.trainerEvalThresholds?.[i] ?? fallbackThr;
                                            const undo = settings.teachNumUndoPrompts?.[i] ?? 0;
                                            const showDot = settings.trainerShowDots?.[i] ?? true;
                                            const saveFeedback = settings.trainerSaveFeedback?.[i] ?? false;

                                            return (
                                                <div
                                                    key={`teach-${i}`}
                                                    className={[
                                                        'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 items-start',
                                                        i > 0 ? 'border-t border-[var(--ui-border)] pt-3' : '',
                                                    ].join(' ')}
                                                >
                                                    {/* Six groups of the same four labels stacked into two dozen
                                                        look-alike fields on a phone, with the row number only in
                                                        screen-reader text. */}
                                                    <div className="col-span-full text-xs font-semibold ui-text-muted" aria-hidden="true">
                                                        {t('settings.teach.band', { band: i + 1, points: thr })}
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label htmlFor={`settings-teach-threshold-${i}`} className="text-[var(--ui-text-muted)] block text-xs">
                                                            {t('settings.teach.threshold')}
                                                            <span className="sr-only"> {t('settings.teach.row', { row: i + 1 })}</span>
                                                        </label>
                                                        <DraftNumberInput
                                                            id={`settings-teach-threshold-${i}`}
                                                            min={0}
                                                            step={0.1}
                                                            value={thr}
                                                            onChange={(e) => {
                                                                const v = Math.max(0, parseFloat(e.target.value || '0'));
                                                                const next = [...(settings.trainerEvalThresholds ?? DEFAULT_EVAL_THRESHOLDS)];
                                                                next[i] = v;
                                                                updateSettings({ trainerEvalThresholds: next });
                                                            }}
                                                            className={inputClass}
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label htmlFor={`settings-teach-undo-${i}`} className="text-[var(--ui-text-muted)] block text-xs">
                                                            {t('settings.teach.undo')}
                                                            <span className="sr-only"> {t('settings.teach.row', { row: i + 1 })}</span>
                                                        </label>
                                                        <DraftNumberInput
                                                            id={`settings-teach-undo-${i}`}
                                                            min={0}
                                                            step={0.1}
                                                            value={undo}
                                                            onChange={(e) => {
                                                                const v = Math.max(0, parseFloat(e.target.value || '0'));
                                                                const next = [...(settings.teachNumUndoPrompts ?? [])];
                                                                next[i] = v;
                                                                updateSettings({ teachNumUndoPrompts: next });
                                                            }}
                                                            className={inputClass}
                                                        />
                                                    </div>
                                                    <div className="flex items-center justify-between gap-3">
                                                        <label htmlFor={`settings-teach-show-dots-${i}`} className="text-[var(--ui-text-muted)] text-xs">
                                                            {t('settings.teach.showDots')}
                                                            <span className="sr-only"> {t('settings.teach.row', { row: i + 1 })}</span>
                                                        </label>
                                                        <input
                                                            id={`settings-teach-show-dots-${i}`}
                                                            type="checkbox"
                                                            checked={showDot}
                                                            onChange={(e) => {
                                                                const next = [
                                                                    ...(settings.trainerShowDots?.length ? settings.trainerShowDots : DEFAULT_SHOW_DOTS),
                                                                ];
                                                                next[i] = e.target.checked;
                                                                updateSettings({ trainerShowDots: next });
                                                            }}
                                                            className="toggle"
                                                        />
                                                    </div>
                                                    <div className="flex items-center justify-between gap-3">
                                                        <label htmlFor={`settings-teach-save-sgf-${i}`} className="text-[var(--ui-text-muted)] text-xs">
                                                            {t('settings.teach.saveSgf')}
                                                            <span className="sr-only"> {t('settings.teach.row', { row: i + 1 })}</span>
                                                        </label>
                                                        <input
                                                            id={`settings-teach-save-sgf-${i}`}
                                                            type="checkbox"
                                                            checked={saveFeedback}
                                                            onChange={(e) => {
                                                                const next = [
                                                                    ...(settings.trainerSaveFeedback?.length ? settings.trainerSaveFeedback : DEFAULT_SAVE_FEEDBACK),
                                                                ];
                                                                next[i] = e.target.checked;
                                                                updateSettings({ trainerSaveFeedback: next });
                                                            }}
                                                            className="toggle"
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}

                                        <p className={subtextClass}>
                                            {t('settings.teach.footer')}
                                        </p>
                                    </div>  
                                </div>
                            </div>  
                        )}  
                
                        {activeTab === 'ai' && (  
                            <div
                                id="panel-ai"
                                role="tabpanel"
                                aria-labelledby="tab-ai"
                                tabIndex={0}
                            > 
                                <LocalEngineSettings />
                                {/* AI Section */}  
                                <div className={sectionClass}>  
                                    <h3 className={sectionTitleClass}>{t('settings.section.ai')}</h3>

                                    <div className="mt-4 space-y-2">
                                        <label htmlFor="settings-ai-strategy" className="text-[var(--ui-text-muted)] block">{t('ai.strategy')}</label>
                                        <select
                                            id="settings-ai-strategy"
                                            value={settings.aiStrategy}
                                            onChange={(e) => updateSettings({ aiStrategy: e.target.value as GameSettings['aiStrategy'] })}
                                            className={selectClass}
                                        >
                                            <option value="default">{t('ai.strategy.default')}</option>
                                            <option value="human">{t('ai.strategy.human')}</option>
                                            <option value="handicap">{t('ai.strategy.handicap')}</option>
                                            <option value="antimirror">{t('ai.strategy.antimirror')}</option>
                                            <option value="rank">{t('ai.strategy.rank')}</option>
                                            <option value="simple">{t('ai.strategy.simple')}</option>
                                            <option value="settle">{t('ai.strategy.settle')}</option>
                                            <option value="scoreloss">{t('ai.strategy.scoreloss')}</option>
                                            <option value="policy">{t('ai.strategy.policy')}</option>
                                            <option value="weighted">{t('ai.strategy.weighted')}</option>
                                            <option value="jigo">{t('ai.strategy.jigo')}</option>
                                            <option value="pick">{t('ai.strategy.pick')}</option>
                                            <option value="local">{t('ai.strategy.local')}</option>
                                            <option value="tenuki">{t('ai.strategy.tenuki')}</option>
                                            <option value="territory">{t('ai.strategy.territory')}</option>
                                            <option value="influence">{t('ai.strategy.influence')}</option>
                                        </select>
                                    </div>

                                    <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2">
                                        <span className="text-sm text-[var(--ui-text-muted)]">{t('settings.estimatedStrength')}</span>
                                        <span
                                            className="text-sm font-semibold text-[var(--ui-text)]"
                                            data-ai-strength={aiStrength.label ?? 'none'}
                                            title={describeAiStrength(aiStrength, t.locale)}
                                        >
                                            {formatAiStrengthLabel(aiStrength, t.locale) ?? '—'}
                                        </span>
                                    </div>
                                    {/* A calibrated rank is already the row above; the sentence
                                        only adds something for full strength, imitation, or none. */}
                                    {(!aiStrength.calibrated || aiStrength.imitates || !aiStrength.label) && (
                                        <p className={subtextClass}>{describeAiStrength(aiStrength, t.locale)}</p>
                                    )}

                                    {isPolicyOnlyAiStrategy(settings.aiStrategy) ? (
                                        <p className={`${subtextClass} mt-2`} data-ai-budget="policy">
                                            {t('settings.ai.policyOnly')}
                                        </p>
                                    ) : (
                                        <div className="mt-3 space-y-1">
                                            <label htmlFor="settings-ai-think-time" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.thinkTime')}</label>
                                            <select
                                                id="settings-ai-think-time"
                                                value={AI_THINK_TIME_OPTIONS_MS.includes(settings.aiThinkTimeMs as (typeof AI_THINK_TIME_OPTIONS_MS)[number]) ? settings.aiThinkTimeMs : 0}
                                                onChange={(e) => updateSettings({ aiThinkTimeMs: Number(e.target.value) })}
                                                className={selectClass}
                                            >
                                                {AI_THINK_TIME_OPTIONS_MS.map((ms) => (
                                                    <option key={ms} value={ms}>
                                                        {ms === 0
                                                            ? t('settings.thinkTime.automatic', {
                                                                  time: formatThinkTime(automaticAiThinkTimeMs({ engineSource: settings.engineSource, backend: engineBackend })),
                                                              })
                                                            : t('settings.thinkTime.perMove', { time: formatThinkTime(ms) })}
                                                    </option>
                                                ))}
                                            </select>
                                            <p className={subtextClass}>
                                                {t('settings.thinkTime.help')}
                                            </p>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'handicap' && (
                                        <div className="mt-3 space-y-3">
                                            <p className={subtextClass}>
                                                {t('settings.ai.handicap.help')}
                                            </p>
                                            <div className="flex items-center justify-between gap-3">
                                                <label htmlFor="settings-ai-handicap-automatic" className={labelClass}>
                                                    {t('settings.ai.handicap.automatic')}
                                                </label>
                                                <input
                                                    id="settings-ai-handicap-automatic"
                                                    type="checkbox"
                                                    checked={settings.aiHandicapAutomatic !== false}
                                                    onChange={(e) => updateSettings({ aiHandicapAutomatic: e.target.checked })}
                                                    className="toggle"
                                                />
                                            </div>
                                            {settings.aiHandicapAutomatic === false ? (
                                                <div className="space-y-1">
                                                    <label htmlFor="settings-ai-handicap-pda" className="text-[var(--ui-text-muted)] block text-sm">
                                                        {t('settings.ai.handicap.pda')}
                                                    </label>
                                                    <DraftNumberInput
                                                        id="settings-ai-handicap-pda"
                                                        step={0.25}
                                                        min={-HANDICAP_PDA_LIMIT}
                                                        max={HANDICAP_PDA_LIMIT}
                                                        value={settings.aiHandicapPda ?? 0}
                                                        onChange={(e) => updateSettings({ aiHandicapPda: clampHandicapPda(parseFloat(e.target.value || '0')) })}
                                                        className={inputClass}
                                                    />
                                                    <p className={subtextClass}>
                                                        {describeHandicapPda(clampHandicapPda(settings.aiHandicapPda ?? 0), t.locale)}
                                                    </p>
                                                </div>
                                            ) : (
                                                <p className={subtextClass}>
                                                    {describeHandicapPda(
                                                        automaticHandicapPda({ handicapStones: handicapStoneCount, komi }),
                                                        t.locale
                                                    )}
                                                </p>
                                            )}
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'antimirror' && (
                                        <p className={`${subtextClass} mt-3`}>
                                            {t('settings.ai.antimirror.help')}
                                        </p>
                                    )}

                                    {settings.aiStrategy === 'rank' && (
                                        <div className="mt-3 space-y-1">
                                            <label htmlFor="settings-ai-rank-kyu" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.ai.kyuRank')}</label>
                                            <DraftNumberInput
                                                id="settings-ai-rank-kyu"
                                                step={0.5}
                                                value={settings.aiRankKyu}
                                                onChange={(e) => updateSettings({ aiRankKyu: parseFloat(e.target.value || '0') })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>
                                                {t('settings.ai.rank.help')}
                                            </p>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'scoreloss' && (
                                        <div className="mt-3 space-y-1">
                                            <label htmlFor="settings-ai-scoreloss-strength" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.scoreLossStrength')}</label>
                                            <DraftNumberInput
                                                id="settings-ai-scoreloss-strength"
                                                min={0}
                                                step={0.05}
                                                value={settings.aiScoreLossStrength}
                                                onChange={(e) => updateSettings({ aiScoreLossStrength: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>
                                                {t('settings.ai.scoreloss.help')}
                                            </p>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'jigo' && (
                                        <div className="mt-3 space-y-1">
                                            <label htmlFor="settings-ai-jigo-target-score" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.targetScore')}</label>
                                            <DraftNumberInput
                                                id="settings-ai-jigo-target-score"
                                                step={0.1}
                                                value={settings.aiJigoTargetScore}
                                                onChange={(e) => updateSettings({ aiJigoTargetScore: parseFloat(e.target.value || '0') })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>
                                                {monoTokens(t('settings.ai.jigo.help', { lead: 'scoreLead' }), ['scoreLead'])}
                                            </p>
                                        </div>
                                    )}

                                    {(settings.aiStrategy === 'simple' || settings.aiStrategy === 'settle') && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-max-points-lost" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.maxPointsLost')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-max-points-lost"
                                                    min={0}
                                                    step={0.25}
                                                    value={settings.aiOwnershipMaxPointsLost}
                                                    onChange={(e) => updateSettings({ aiOwnershipMaxPointsLost: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-settled-weight" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.settledWeight')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-settled-weight"
                                                    min={0}
                                                    step={0.25}
                                                    value={settings.aiOwnershipSettledWeight}
                                                    onChange={(e) => updateSettings({ aiOwnershipSettledWeight: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-opponent-factor" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.opponentFactor')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-opponent-factor"
                                                    min={0}
                                                    step={0.1}
                                                    value={settings.aiOwnershipOpponentFac}
                                                    onChange={(e) => updateSettings({ aiOwnershipOpponentFac: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-min-visits" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.minVisits')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-min-visits"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiOwnershipMinVisits}
                                                    onChange={(e) => updateSettings({ aiOwnershipMinVisits: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-attach-penalty" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.attachPenalty')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-attach-penalty"
                                                    min={0}
                                                    step={0.25}
                                                    value={settings.aiOwnershipAttachPenalty}
                                                    onChange={(e) => updateSettings({ aiOwnershipAttachPenalty: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-ownership-tenuki-penalty" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.tenukiPenalty')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-ownership-tenuki-penalty"
                                                    min={0}
                                                    step={0.25}
                                                    value={settings.aiOwnershipTenukiPenalty}
                                                    onChange={(e) => updateSettings({ aiOwnershipTenukiPenalty: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {t('settings.ai.ownership.help', { strategy: settings.aiStrategy })}
                                            </div>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'policy' && (
                                        <div className="mt-3 space-y-1">
                                            <label htmlFor="settings-ai-policy-opening-moves" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.openingMoves')}</label>
                                            <DraftNumberInput
                                                id="settings-ai-policy-opening-moves"
                                                min={0}
                                                step={1}
                                                value={settings.aiPolicyOpeningMoves}
                                                onChange={(e) => updateSettings({ aiPolicyOpeningMoves: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>
                                                {t('settings.ai.policy.help')}
                                            </p>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'weighted' && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-weighted-override" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.override')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-weighted-override"
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    value={settings.aiWeightedPickOverride}
                                                    onChange={(e) => updateSettings({ aiWeightedPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-weighted-weaken" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.weaken')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-weighted-weaken"
                                                    min={0.01}
                                                    step={0.05}
                                                    value={settings.aiWeightedWeakenFac}
                                                    onChange={(e) => updateSettings({ aiWeightedWeakenFac: Math.max(0.01, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-weighted-lower" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.lower')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-weighted-lower"
                                                    min={0}
                                                    step={0.001}
                                                    value={settings.aiWeightedLowerBound}
                                                    onChange={(e) => updateSettings({ aiWeightedLowerBound: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {monoTokens(
                                                    t('settings.ai.weighted.help', { formula: 'policy^(1/weaken)', lower: 'lower', override: 'override' }),
                                                    ['policy^(1/weaken)', 'lower', 'override']
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'pick' && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-pick-override" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.override')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-pick-override"
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    value={settings.aiPickPickOverride}
                                                    onChange={(e) => updateSettings({ aiPickPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-pick-n" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickN')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-pick-n"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiPickPickN}
                                                    onChange={(e) => updateSettings({ aiPickPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-pick-frac" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickFrac')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-pick-frac"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiPickPickFrac}
                                                    onChange={(e) => updateSettings({ aiPickPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {monoTokens(t('settings.ai.pick.help', { formula: 'pick_frac*legal + pick_n' }), ['pick_frac*legal + pick_n'])}
                                            </div>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'local' && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-local-override" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.override')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-local-override"
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    value={settings.aiLocalPickOverride}
                                                    onChange={(e) => updateSettings({ aiLocalPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-local-stddev" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.stddev')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-local-stddev"
                                                    min={0.1}
                                                    step={0.5}
                                                    value={settings.aiLocalStddev}
                                                    onChange={(e) => updateSettings({ aiLocalStddev: Math.max(0.1, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-local-endgame" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.endgame')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-local-endgame"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiLocalEndgame}
                                                    onChange={(e) => updateSettings({ aiLocalEndgame: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-local-pick-n" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickN')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-local-pick-n"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiLocalPickN}
                                                    onChange={(e) => updateSettings({ aiLocalPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-local-pick-frac" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickFrac')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-local-pick-frac"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiLocalPickFrac}
                                                    onChange={(e) => updateSettings({ aiLocalPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {t('settings.ai.local.help')}
                                            </div>
                                        </div>
                                    )}

                                    {settings.aiStrategy === 'tenuki' && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-tenuki-override" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.override')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-tenuki-override"
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    value={settings.aiTenukiPickOverride}
                                                    onChange={(e) => updateSettings({ aiTenukiPickOverride: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-tenuki-stddev" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.stddev')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-tenuki-stddev"
                                                    min={0.1}
                                                    step={0.5}
                                                    value={settings.aiTenukiStddev}
                                                    onChange={(e) => updateSettings({ aiTenukiStddev: Math.max(0.1, parseFloat(e.target.value || '0')) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-tenuki-endgame" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.endgame')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-tenuki-endgame"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiTenukiEndgame}
                                                    onChange={(e) => updateSettings({ aiTenukiEndgame: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-tenuki-pick-n" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickN')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-tenuki-pick-n"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiTenukiPickN}
                                                    onChange={(e) => updateSettings({ aiTenukiPickN: Math.max(0, parseInt(e.target.value || '0', 10)) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-tenuki-pick-frac" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickFrac')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-tenuki-pick-frac"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiTenukiPickFrac}
                                                    onChange={(e) => updateSettings({ aiTenukiPickFrac: Math.max(0, Math.min(1, parseFloat(e.target.value || '0'))) })}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {monoTokens(t('settings.ai.tenuki.help', { formula: '1 - Gaussian' }), ['1 - Gaussian'])}
                                            </div>
                                        </div>
                                    )}

                                    {(settings.aiStrategy === 'influence' || settings.aiStrategy === 'territory') && (
                                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-override" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.override')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-override"
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluencePickOverride : settings.aiTerritoryPickOverride}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluencePickOverride: v } : { aiTerritoryPickOverride: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-threshold" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.threshold')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-threshold"
                                                    min={0}
                                                    step={0.5}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluenceThreshold : settings.aiTerritoryThreshold}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, parseFloat(e.target.value || '0'));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluenceThreshold: v } : { aiTerritoryThreshold: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-line-weight" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.lineWeight')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-line-weight"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluenceLineWeight : settings.aiTerritoryLineWeight}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, parseInt(e.target.value || '0', 10));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluenceLineWeight: v } : { aiTerritoryLineWeight: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-pick-n" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickN')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-pick-n"
                                                    min={0}
                                                    step={1}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluencePickN : settings.aiTerritoryPickN}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, parseInt(e.target.value || '0', 10));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluencePickN: v } : { aiTerritoryPickN: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-pick-frac" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.pickFrac')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-pick-frac"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluencePickFrac : settings.aiTerritoryPickFrac}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluencePickFrac: v } : { aiTerritoryPickFrac: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="settings-ai-edge-endgame" className="text-[var(--ui-text-muted)] block text-sm">{t('ai.param.endgame')}</label>
                                                <DraftNumberInput
                                                    id="settings-ai-edge-endgame"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={settings.aiStrategy === 'influence' ? settings.aiInfluenceEndgame : settings.aiTerritoryEndgame}
                                                    onChange={(e) => {
                                                        const v = Math.max(0, Math.min(1, parseFloat(e.target.value || '0')));
                                                        updateSettings(settings.aiStrategy === 'influence' ? { aiInfluenceEndgame: v } : { aiTerritoryEndgame: v });
                                                    }}
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className={`col-span-1 sm:col-span-2 lg:col-span-3 ${subtextClass}`}>
                                                {monoTokens(
                                                    t('settings.ai.edge.help', { strategy: settings.aiStrategy, threshold: 'threshold', lineWeight: 'line_weight' }),
                                                    ['threshold', 'line_weight']
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                                {/* Human SL Section */}
                                <div className={sectionClass}>
                                    <h3 className={sectionTitleClass}>{t('settings.section.human')}</h3>
                                    <div className="settings-rows mt-4 space-y-4">
                                        <div className={rowClass}>
                                            <label htmlFor="settings-human-sl-enabled" className={labelClass}>
                                                {t('settings.human.enable')}
                                            </label>
                                            <input
                                                id="settings-human-sl-enabled"
                                                type="checkbox"
                                                checked={settings.humanSlEnabled}
                                                onChange={(e) => updateSettings({ humanSlEnabled: e.target.checked })}
                                                className="toggle"
                                            />
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.human.help', { size: KATAGO_HUMAN_MODEL_SIZE })}
                                        </p>

                                        {settings.humanSlEnabled || settings.aiStrategy === 'human' ? (
                                            <>
                                                <div className="space-y-2">
                                                    <label htmlFor="settings-human-sl-profile" className="text-[var(--ui-text-muted)] block">
                                                        {t('settings.human.profile')}
                                                    </label>
                                                    <select
                                                        id="settings-human-sl-profile"
                                                        value={settings.humanSlProfile}
                                                        onChange={(e) => updateSettings({ humanSlProfile: e.target.value })}
                                                        className={selectClass}
                                                    >
                                                        {humanProfileOptions(KATAGO_HUMAN_PROFILES, settings.humanSlProfile).map((profile) => (
                                                            <option key={profile} value={profile}>
                                                                {describeHumanProfile(profile, t.locale)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>

                                                {settings.aiStrategy === 'human' ? (
                                                    <div className="space-y-2">
                                                        <label htmlFor="settings-human-sl-bot-style" className="text-[var(--ui-text-muted)] block">
                                                            {t('settings.human.botStyle')}
                                                        </label>
                                                        <select
                                                            id="settings-human-sl-bot-style"
                                                            value={settings.humanSlBotStyle}
                                                            onChange={(e) =>
                                                                updateSettings({
                                                                    humanSlBotStyle: e.target.value === 'search' ? 'search' : 'imitate',
                                                                })
                                                            }
                                                            className={selectClass}
                                                        >
                                                            <option value="imitate">{t('settings.human.botStyle.imitate')}</option>
                                                            <option value="search">{t('settings.human.botStyle.search')}</option>
                                                        </select>
                                                        <p className={subtextClass}>
                                                            {t('settings.human.botStyle.help')}
                                                        </p>
                                                    </div>
                                                ) : null}

                                                {settings.aiStrategy === 'human' ? (
                                                    <div className="space-y-2">
                                                        <div className={rowClass}>
                                                            <label htmlFor="settings-human-sl-adaptive" className={labelClass}>
                                                                {t('settings.human.adaptive')}
                                                            </label>
                                                            <input
                                                                id="settings-human-sl-adaptive"
                                                                type="checkbox"
                                                                checked={settings.humanSlAdaptive}
                                                                onChange={(e) => updateSettings({ humanSlAdaptive: e.target.checked })}
                                                                className="toggle"
                                                            />
                                                        </div>
                                                        <p className={subtextClass}>
                                                            {t('settings.human.adaptive.help')}
                                                        </p>
                                                    </div>
                                                ) : null}

                                                <div className="space-y-2">
                                                    <label htmlFor="settings-human-sl-source" className="text-[var(--ui-text-muted)] block">
                                                        {t('settings.human.policySource')}
                                                    </label>
                                                    <select
                                                        id="settings-human-sl-source"
                                                        value={settings.analysisPolicySource}
                                                        onChange={(e) =>
                                                            updateSettings({
                                                                analysisPolicySource: e.target.value === 'human' ? 'human' : 'engine',
                                                            })
                                                        }
                                                        className={selectClass}
                                                    >
                                                        <option value="engine">{t('settings.human.policySource.engine')}</option>
                                                        <option value="human">{t('settings.human.policySource.human')}</option>
                                                    </select>
                                                </div>

                                                <div className="space-y-2">
                                                    <label htmlFor="settings-human-sl-url" className="text-[var(--ui-text-muted)] block">
                                                        {t('settings.human.url')}
                                                    </label>
                                                    <input
                                                        id="settings-human-sl-url"
                                                        type="text"
                                                        value={humanBlobUrlRef.current && settings.humanSlModelUrl === humanBlobUrlRef.current ? '' : settings.humanSlModelUrl}
                                                        onChange={(e) => updateSettings({ humanSlModelUrl: e.target.value })}
                                                        className={`${inputClass} text-xs`}
                                                        placeholder={KATAGO_HUMAN_MODEL_URL}
                                                    />
                                                    <p className={subtextClass}>
                                                        {monoTokens(t('settings.human.urlHelp', { path: publicUrl('models/') }), [publicUrl('models/')])}
                                                    </p>
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <button
                                                            type="button"
                                                            className={pillButtonClass}
                                                            onClick={() => humanModelUploadInputRef.current?.click()}
                                                        >
                                                            {t('settings.human.load')}
                                                        </button>
                                                        {humanModelFileName ? (
                                                            <button type="button" className={pillButtonClass} onClick={handleClearHumanUpload}>
                                                                {t('settings.human.clear')}
                                                            </button>
                                                        ) : null}
                                                        <input
                                                            ref={humanModelUploadInputRef}
                                                            type="file"
                                                            accept={MODEL_UPLOAD_ACCEPT}
                                                            onChange={handleHumanModelUpload}
                                                            className="hidden"
                                                        />
                                                    </div>
                                                    {humanModelFileName ? (
                                                        <p className={subtextClass}>
                                                            {monoTokens(t('settings.human.sessionFile', { name: humanModelFileName }), [humanModelFileName])}
                                                        </p>
                                                    ) : null}
                                                    {humanModelError ? (
                                                        <p className="text-xs text-[var(--ui-danger,#ef4444)]">{humanModelError}</p>
                                                    ) : null}
                                                </div>
                                            </>
                                        ) : null}
                                    </div>
                                </div>

                                {/* KataGo Section */}  
                                <div className={sectionClass}>  
                                    <h3 className={sectionTitleClass}>{t('settings.section.katago')}</h3>

                                    <div className="mt-3">
                                        <AnalysisModelNotice modelUrl={settings.katagoModelUrl} modelName={engineModelName} />
                                    </div>

                                    <div className="mt-4">
                                        <ModelTierPicker
                                            modelUrl={settings.katagoModelUrl}
                                            modelName={engineModelName}
                                            backend={engineBackend ?? null}
                                            onSelect={(url) => {
                                                setModelUploadError(null);
                                                if (isUploadedModel) {
                                                    // Revokes the blob and forgets the saved upload.
                                                    clearUploadedModelUrl(url);
                                                    setUploadedModelInfo(null);
                                                }
                                                updateSettings({ katagoModelUrl: url });
                                            }}
                                        />
                                    </div>

                                    <div className="mt-4 space-y-2">
                                        <label htmlFor="settings-katago-model-url" className="text-[var(--ui-text-muted)] block">{t('settings.model.url')}</label>
                                        <input
                                            id="settings-katago-model-url"
                                            type="text"
                                            value={settings.katagoModelUrl}
                                            onChange={(e) => updateSettings({ katagoModelUrl: e.target.value })}
                                            className={`${inputClass} text-xs`}
                                            placeholder={SMALL_MODEL_URL}
                                        />
                                        <p className={subtextClass}>
                                            {monoTokens(t('settings.model.urlHelp', { path: publicUrl('models/') }), [publicUrl('models/')])}
                                        </p>
                                        <div className="space-y-1">
                                            <div className="text-xs text-[var(--ui-text-faint)]">{t('settings.model.uploadHeading')}</div>
                                            <div className="flex flex-wrap gap-2">
                                                <button
                                                    type="button"
                                                    className={pillButtonClass}
                                                    onClick={() => modelUploadInputRef.current?.click()}
                                                >
                                                    {t('settings.model.upload')}
                                                </button>
                                                {isUploadedModel ? (
                                                    <button
                                                        type="button"
                                                        className={pillButtonClass}
                                                        onClick={handleClearUpload}
                                                    >
                                                        {t('settings.model.clearUpload')}
                                                    </button>
                                                ) : null}
                                            </div>
                                            <input
                                                ref={modelUploadInputRef}
                                                type="file"
                                                accept={MODEL_UPLOAD_ACCEPT}
                                                onChange={handleModelUpload}
                                                className="hidden"
                                            />
                                            {isUploadedModel ? (
                                                <div
                                                    className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 py-2 text-xs text-[var(--ui-text)]"
                                                    data-katago-uploaded-model-summary="true"
                                                >
                                                    <div className="font-semibold">{t('settings.model.activeUpload')}</div>
                                                    <div className="mt-1 min-w-0 truncate font-mono">
                                                        {uploadedModelInfo?.name ?? t('settings.model.uploadedDefault')}
                                                    </div>
                                                    <div className="mt-1 text-[var(--ui-text-muted)]">
                                                        {uploadedModelInfo
                                                            ? `${formatUploadedModelSize(uploadedModelInfo.size)}${uploadedModelSavedLabel ? ` / ${t('settings.model.savedOn', { date: uploadedModelSavedLabel })}` : ''}`
                                                            : t('settings.model.savedHere')}
                                                    </div>
                                                </div>
                                            ) : null}
                                            {modelUploadError ? (
                                                <p className="text-xs text-[var(--ui-danger)] leading-relaxed">
                                                    {modelUploadError}
                                                </p>
                                            ) : null}
                                            <p className={subtextClass}>
                                                {t('settings.model.uploadLimit', { size: MAX_BROWSER_MODEL_UPLOAD_LABEL })}
                                            </p>
                                        </div>
                                        <div className="space-y-2">
                                            <button
                                                type="button"
                                                className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-left transition-colors hover:bg-[var(--ui-surface-2)]"
                                                aria-expanded={officialModelsOpen}
                                                aria-controls={officialModelsOpen ? 'settings-official-models' : undefined}
                                                onClick={() => setOfficialModelsOpen((open) => !open)}
                                            >
                                                <span className="min-w-0 flex-1">
                                                    <span className="block text-sm font-medium text-[var(--ui-text)]">{t('models.officialHeading')}</span>
                                                    <span className="block text-xs text-[var(--ui-text-faint)]">{t.plural('models.officialCount', OFFICIAL_MODELS.length, { count: OFFICIAL_MODELS.length })}</span>
                                                </span>
                                                <FaChevronDown
                                                    aria-hidden="true"
                                                    className={`shrink-0 text-[var(--ui-text-muted)] transition-transform ${officialModelsOpen ? 'rotate-180' : ''}`}
                                                />
                                            </button>
                                            {officialModelsOpen ? (
                                            <div id="settings-official-models" className="space-y-2">
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {OFFICIAL_MODELS.map((model) => (
                                                    <div
                                                        key={model.url}
                                                        className={modelCardClass}
                                                    >
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-semibold">{t(model.label)}</span>
                                                            {model.badge ? (
                                                                <span className={modelBadgeClass}>
                                                                    {t(model.badge)}
                                                                </span>
                                                            ) : null}
                                                            <span className="ml-auto text-[0.625rem] text-[var(--ui-text-muted)]">{model.size}</span>
                                                        </div>
                                                        <div className="text-[0.6875rem] text-[var(--ui-text-muted)] font-mono truncate">
                                                            {model.name}
                                                        </div>
                                                        <div className="text-[0.625rem] text-[var(--ui-text-faint)]">
                                                            {t('models.uploaded', { date: model.uploaded })}
                                                        </div>
                                                        <div className="mt-2 flex flex-wrap items-center gap-2">
                                                            <a
                                                                href={model.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className={modelActionClass}
                                                                title={t('models.downloadNamed', { name: model.name })}
                                                            >
                                                                {t('models.download')}
                                                            </a>
                                                            {model.downloadAndLoad ? (
                                                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                                    {(() => {
                                                                        const isDownloadingModel = downloadingUrl === model.url;
                                                                        const downloadLabel = isDownloadingModel
                                                                            ? downloadProgress === null
                                                                                ? t('models.downloading')
                                                                                : t('models.downloadingPercent', { percent: downloadProgress })
                                                                            : t('models.downloadAndLoad');
                                                                        return (
                                                                            <>
                                                                                <button
                                                                                    type="button"
                                                                                    className="px-2 py-1 text-xs rounded ui-accent-soft border not-disabled:hover:brightness-110 disabled:opacity-60"
                                                                                    onClick={() => handleDownloadAndLoad(model.url)}
                                                                                    disabled={isDownloadingModel}
                                                                                    aria-label={
                                                                                        isDownloadingModel
                                                                                            ? `${downloadLabel} ${model.name}`
                                                                                            : t('models.downloadAndLoadNamed', { name: model.name })
                                                                                    }
                                                                                >
                                                                                    {downloadLabel}
                                                                                </button>
                                                                                {isDownloadingModel ? (
                                                                                    <span
                                                                                        className="shrink-0 min-w-[5.5rem] overflow-hidden rounded-full border border-[var(--ui-accent)] bg-[var(--ui-surface)] text-[0.625rem] text-[var(--ui-accent)]"
                                                                                        role="progressbar"
                                                                                        aria-label={t('models.downloadingNamed', { name: model.name })}
                                                                                        aria-valuemin={downloadProgress === null ? undefined : 0}
                                                                                        aria-valuemax={downloadProgress === null ? undefined : 100}
                                                                                        aria-valuenow={downloadProgress === null ? undefined : downloadProgress}
                                                                                        data-katago-model-download-progress="true"
                                                                                    >
                                                                                        <span className="relative block h-5">
                                                                                            <span
                                                                                                className={[
                                                                                                    'absolute inset-y-0 left-0 bg-[var(--ui-accent-soft)]',
                                                                                                    downloadProgress === null ? 'w-full animate-pulse' : '',
                                                                                                ].join(' ')}
                                                                                                style={
                                                                                                    downloadProgress === null
                                                                                                        ? undefined
                                                                                                        : { width: `${downloadProgress}%` }
                                                                                                }
                                                                                                aria-hidden="true"
                                                                                            />
                                                                                            <span className="relative z-10 flex h-full items-center justify-center px-2 font-mono">
                                                                                                {downloadProgress === null ? '...' : `${downloadProgress}%`}
                                                                                            </span>
                                                                                        </span>
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="text-[0.625rem] text-[var(--ui-accent)]">{t('models.savedInBrowser')}</span>
                                                                                )}
                                                                            </>
                                                                        );
                                                                    })()}
                                                                </div>
                                                            ) : model.browserLoadable === false ? (
                                                                <span className="text-[0.625rem] text-[var(--ui-danger)]">
                                                                    {t('models.tooLarge')}
                                                                </span>
                                                            ) : null}
                                                            <button
                                                                type="button"
                                                                className={modelActionClass}
                                                                onClick={() => handleCopyUrl(model.url)}
                                                                // One of these per model, all reading "Copy URL" — name them
                                                                // like the download progress bar above already does.
                                                                aria-label={
                                                                    copiedUrl === model.url
                                                                        ? t('models.copiedUrlNamed', { name: model.name })
                                                                        : t('models.copyUrlNamed', { name: model.name })
                                                                }
                                                            >
                                                                {copiedUrl === model.url ? t('models.copied') : t('models.copyUrl')}
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                            {downloadError ? (
                                                <p className="text-xs text-[var(--ui-danger)]">{downloadError}</p>
                                            ) : null}
                                            <p className={subtextClass}>
                                                {t('models.footer')}
                                            </p>
                                            </div>
                                            ) : null}
                                        </div>
                                        <div className="space-y-2">
                                            <div id="settings-katago-backend-label" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.backend')}</div>
                                            <div
                                                id="settings-katago-backend"
                                                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                                                role="radiogroup"
                                                aria-labelledby="settings-katago-backend-label"
                                                data-settings-search-id="settings-katago-backend"
                                                data-katago-backend-selector="true"
                                            >
                                                {backendOptions.map((option) => {
                                                    const active = settings.katagoBackend === option.value;
                                                    const available = isKataGoBackendAvailable(option.value, webGpuAvailability);
                                                    return (
                                                        <button
                                                            key={option.value}
                                                            type="button"
                                                            className={backendCardClass(active, available)}
                                                            role="radio"
                                                            aria-checked={active}
                                                            aria-disabled={!available}
                                                            tabIndex={active ? 0 : -1}
                                                            data-katago-backend-option={option.value}
                                                            data-katago-backend-available={available}
                                                            onClick={() => {
                                                                if (!available) return;
                                                                updateSettings({ katagoBackend: option.value });
                                                            }}
                                                            onKeyDown={(event) => handleBackendOptionKeyDown(event, option.value)}
                                                        >
                                                            <span
                                                                className={[
                                                                    'grid h-9 w-9 shrink-0 place-items-center rounded-md border',
                                                                    !available
                                                                        ? 'border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-text-faint)]'
                                                                        : active
                                                                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-accent-contrast)]'
                                                                        : 'border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-accent)]',
                                                                ].join(' ')}
                                                                aria-hidden="true"
                                                            >
                                                                {option.icon}
                                                            </span>
                                                            <span className="min-w-0 flex-1">
                                                                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                                                    <span className="truncate text-sm font-semibold">{option.label}</span>
                                                                    {option.badge ? (
                                                                        <span className="rounded-full border border-[var(--ui-accent)] px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-[var(--ui-accent)]">
                                                                            {option.badge}
                                                                        </span>
                                                                    ) : null}
                                                                </span>
                                                                <span className="mt-1 block text-xs ui-text-muted">
                                                                    {available ? option.description : option.unavailableDescription ?? t('backend.unavailable')}
                                                                </span>
                                                            </span>
                                                            {active ? (
                                                                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--ui-accent)] text-[0.625rem] text-[var(--ui-accent-contrast)]">
                                                                    <FaCheck aria-hidden="true" />
                                                                </span>
                                                            ) : null}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                        <p className={subtextClass} data-katago-backend-status="true">
                                            {monoTokens(
                                                isBackendFallback
                                                    ? t('settings.engineStatus.fallback', { backend: activeBackendLabel, requested: requestedBackendLabel })
                                                    : t('settings.engineStatus', { backend: activeBackendLabel }),
                                                [activeBackendLabel, requestedBackendLabel]
                                            )}
                                            {engineModelLabel ? (
                                                <>
                                                    {' '}
                                                    · <span className="font-mono" title={engineModelLabel}>{engineModelLabel}</span>
                                                </>
                                            ) : null}
                                        </p>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-visits" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.visits')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-visits"
                                                min={16}
                                                max={ENGINE_MAX_VISITS}
                                                value={settings.katagoVisits}
                                                onChange={(e) => updateSettings({ katagoVisits: clampSettingsVisits(parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>{t('settings.visits.help')}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-fast-review-depth" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.fastReviewDepth')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-fast-review-depth"
                                                min={MIN_ANALYSIS_VISITS}
                                                max={ENGINE_MAX_VISITS}
                                                value={settings.katagoFastVisits}
                                                onChange={(e) => updateSettings({ katagoFastVisits: clampSettingsVisits(parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('settings.fastReviewPresets')}>
                                                {FAST_REVIEW_VISIT_PRESETS.map((preset) => {
                                                    const active = settings.katagoFastVisits === preset;
                                                    return (
                                                        <button
                                                            key={preset}
                                                            type="button"
                                                            className={[
                                                                pillButtonClass,
                                                                active ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]' : '',
                                                            ].join(' ')}
                                                            aria-pressed={active}
                                                            data-fast-review-visit-preset={preset}
                                                            onClick={() => updateSettings({ katagoFastVisits: preset })}
                                                        >
                                                            {preset}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <p className={subtextClass}>{t('settings.fastReviewDepth.help')}</p>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        className="mt-4 flex min-h-11 w-full items-center gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-left transition-colors hover:bg-[var(--ui-surface-2)]"
                                        aria-expanded={advancedEngineOpen}
                                        aria-controls={advancedEngineOpen ? 'settings-advanced-engine' : undefined}
                                        onClick={() => setAdvancedEngineOpen((open) => !open)}
                                    >
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-sm font-medium text-[var(--ui-text)]">{t('settings.advancedEngine')}</span>
                                            <span className="block text-xs text-[var(--ui-text-faint)]">{t('settings.advancedEngine.help')}</span>
                                        </span>
                                        <FaChevronDown
                                            aria-hidden="true"
                                            className={`shrink-0 text-[var(--ui-text-muted)] transition-transform ${advancedEngineOpen ? 'rotate-180' : ''}`}
                                        />
                                    </button>

                                    {advancedEngineOpen ? (
                                    <div id="settings-advanced-engine">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-max-time" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.maxTime')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-max-time"
                                                min={ENGINE_FIELD_RANGE.katagoMaxTimeMs.min}
                                                max={ENGINE_FIELD_RANGE.katagoMaxTimeMs.max}
                                                value={settings.katagoMaxTimeMs}
                                                onChange={(e) => updateSettings({ katagoMaxTimeMs: clampEngineField('katagoMaxTimeMs', parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-batch-size" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.batchSize')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-batch-size"
                                                min={ENGINE_FIELD_RANGE.katagoBatchSize.min}
                                                max={ENGINE_FIELD_RANGE.katagoBatchSize.max}
                                                value={settings.katagoBatchSize}
                                                onChange={(e) => updateSettings({ katagoBatchSize: clampEngineField('katagoBatchSize', parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-max-children" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.maxChildren')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-max-children"
                                                min={ENGINE_FIELD_RANGE.katagoMaxChildren.min}
                                                max={ENGINE_FIELD_RANGE.katagoMaxChildren.max}
                                                value={settings.katagoMaxChildren}
                                                onChange={(e) => updateSettings({ katagoMaxChildren: clampEngineField('katagoMaxChildren', parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                        </div>
                                    </div>

                                    <div className="mt-3 space-y-1">
                                        <label htmlFor="settings-katago-top-moves" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.topMoves')}</label>
                                        <DraftNumberInput
                                            id="settings-katago-top-moves"
                                            min={ENGINE_FIELD_RANGE.katagoTopK.min}
                                            max={ENGINE_FIELD_RANGE.katagoTopK.max}
                                            value={settings.katagoTopK}
                                            onChange={(e) => updateSettings({ katagoTopK: clampEngineField('katagoTopK', parseInt(e.target.value || '0', 10)) })}
                                            className={inputClass}
                                        />
                                    </div>

                                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-wide-root-noise" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.wideRootNoise')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-wide-root-noise"
                                                min={0}
                                                step={0.01}
                                                value={settings.katagoWideRootNoise}
                                                onChange={(e) => updateSettings({ katagoWideRootNoise: Math.max(0, parseFloat(e.target.value || '0')) })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>{t('settings.engine.wideRootNoise.help')}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-root-policy-temperature" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.rootPolicyTemperature')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-root-policy-temperature"
                                                min={0.01}
                                                max={100}
                                                step={0.05}
                                                value={settings.katagoRootPolicyTemperature}
                                                onChange={(e) =>
                                                    updateSettings({
                                                        katagoRootPolicyTemperature: Math.min(
                                                            100,
                                                            Math.max(0.01, parseFloat(e.target.value || '1'))
                                                        ),
                                                    })
                                                }
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>
                                                {t('settings.engine.rootPolicyTemperature.help')}
                                            </p>
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-pv-len" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.pvLen')}</label>
                                            <DraftNumberInput
                                                id="settings-katago-pv-len"
                                                min={ENGINE_FIELD_RANGE.katagoAnalysisPvLen.min}
                                                max={ENGINE_FIELD_RANGE.katagoAnalysisPvLen.max}
                                                step={1}
                                                value={settings.katagoAnalysisPvLen}
                                                onChange={(e) => updateSettings({ katagoAnalysisPvLen: clampEngineField('katagoAnalysisPvLen', parseInt(e.target.value || '0', 10)) })}
                                                className={inputClass}
                                            />
                                            <p className={subtextClass}>{t('settings.engine.pvLen.help')}</p>
                                        </div>
                                    </div>

                                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-ownership" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.ownership')}</label>
                                            <select
                                                id="settings-katago-ownership"
                                                value={settings.katagoOwnershipMode}
                                                onChange={(e) => updateSettings({ katagoOwnershipMode: e.target.value as 'root' | 'tree' })}
                                                className={selectClass}
                                            >
                                                <option value="tree">{t('settings.engine.ownership.tree')}</option>
                                                <option value="root">{t('settings.engine.ownership.root')}</option>
                                            </select>
                                            <p className={subtextClass}>
                                                {t('settings.engine.ownership.help')}
                                            </p>
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="settings-katago-reuse-tree" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.reuseTree')}</label>
                                            <div className="flex items-center space-x-2 text-sm text-[var(--ui-text-muted)]">
                                                <input
                                                    id="settings-katago-reuse-tree"
                                                    type="checkbox"
                                                    checked={settings.katagoReuseTree}
                                                    onChange={(e) => updateSettings({ katagoReuseTree: e.target.checked })}
                                                    className="rounded"
                                                />
                                                <span>{t('settings.engine.reuseTree.enable')}</span>
                                            </div>
                                            <p className={subtextClass}>
                                                {t('settings.engine.reuseTree.help')}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="mt-3 space-y-1">
                                        <label htmlFor="settings-katago-randomize-symmetry" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.randomizeSymmetry')}</label>
                                        <div className="flex items-center space-x-2 text-sm text-[var(--ui-text-muted)]">
                                            <input
                                                id="settings-katago-randomize-symmetry"
                                                type="checkbox"
                                                checked={settings.katagoNnRandomize}
                                                onChange={(e) => updateSettings({ katagoNnRandomize: e.target.checked })}
                                                className="rounded"
                                            />
                                            <span>{t('settings.engine.randomizeSymmetry.enable')}</span>
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.engine.randomizeSymmetry.help')}
                                        </p>
                                    </div>

                                    <div className="mt-3 space-y-1">
                                        <label htmlFor="settings-katago-conservative-pass" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.conservativePass')}</label>
                                        <div className="flex items-center space-x-2 text-sm text-[var(--ui-text-muted)]">
                                            <input
                                                id="settings-katago-conservative-pass"
                                                type="checkbox"
                                                checked={settings.katagoConservativePass}
                                                onChange={(e) => updateSettings({ katagoConservativePass: e.target.checked })}
                                                className="rounded"
                                            />
                                            <span>{t('settings.engine.conservativePass.enable')}</span>
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.engine.conservativePass.help')}
                                        </p>
                                    </div>

                                    <div className="mt-3 space-y-1">
                                        <label htmlFor="settings-katago-fill-dame-before-pass" className="text-[var(--ui-text-muted)] block text-sm">{t('settings.engine.fillDame')}</label>
                                        <div className="flex items-center space-x-2 text-sm text-[var(--ui-text-muted)]">
                                            <input
                                                id="settings-katago-fill-dame-before-pass"
                                                type="checkbox"
                                                checked={settings.katagoFillDameBeforePass}
                                                onChange={(e) => updateSettings({ katagoFillDameBeforePass: e.target.checked })}
                                                className="rounded"
                                            />
                                            <span>{t('settings.engine.fillDame.enable')}</span>
                                        </div>
                                        <p className={subtextClass}>
                                            {t('settings.engine.fillDame.help')}
                                        </p>
                                    </div>
                                    </div>
                                    ) : null}
                                </div>  

                            </div>  
                        )}  

                        {activeTab === 'shortcuts' && (
                            <div
                                id="panel-shortcuts"
                                role="tabpanel"
                                aria-labelledby="tab-shortcuts"
                                tabIndex={0}
                            >
                                <div id="settings-shortcuts-list" data-settings-search-id="settings-shortcuts-list" tabIndex={-1}>
                                    <ShortcutSettingsPanel />
                                </div>
                            </div>
                        )}
                    </div>  
                </div>
                <div className="settings-modal-footer sticky bottom-0 z-10 flex justify-end px-4 sm:px-6 py-4 ui-panel border-t backdrop-blur">
                    <button type="button"
                        onClick={onClose}
                        className="px-5 py-2.5 rounded-lg ui-accent-bg hover:brightness-110 font-semibold shadow-lg shadow-black/20 transition-colors"
                    >
                        {t('settings.done')}
                    </button>
                </div>
            </div>
        </div>
    );
};

// Keep typing and result navigation local. The rest of the panel can
// contain hundreds of form controls and an active study board.
function SettingsSearch({ settings, onSelect }: {
    settings: GameSettings;
    onSelect: (entry: SettingsSearchEntry) => void;
}) {
    const t = useT();
    const inputRef = React.useRef<HTMLInputElement>(null);
    const [settingsQuery, setSettingsQuery] = React.useState('');
    const settingsResults = React.useMemo(
        () => searchAvailableSettings(settingsQuery, settings.aiStrategy, engineSettingsIndex(
            settings.engineSource === 'embedded' && !embeddedAvailable() ? 'browser' : settings.engineSource
        ), undefined, t.locale),
        [settingsQuery, settings.aiStrategy, settings.engineSource, t.locale]
    );
    const [activeSettingsResult, setActiveSettingsResult] = React.useState(-1);
    const goToSetting = (entry: SettingsSearchEntry) => {
        setSettingsQuery('');
        setActiveSettingsResult(-1);
        onSelect(entry);
    };
    const keyboardNavigation = React.useRef(false);
    React.useLayoutEffect(() => {
        if (keyboardNavigation.current && activeSettingsResult >= 0) {
            document.getElementById('settings-search-result-' + activeSettingsResult)?.scrollIntoView?.({ block: 'nearest' });
        }
    }, [activeSettingsResult]);

    return (
        <div className="settings-search relative mb-4">
            <FaSearch className="settings-search-icon" size={14} aria-hidden="true" />
            <input
                ref={inputRef}
                type="search"
                role="combobox"
                id="settings-search-input"
                data-settings-search="true"
                className={['settings-search-input w-full rounded-lg border px-3 py-2 text-sm', settingsQuery ? 'pr-9' : ''].join(' ')}
                placeholder={t('settings.search')}
                aria-label={t('settings.search')}
                aria-autocomplete="list"
                aria-controls={settingsQuery.trim() ? 'settings-search-results' : undefined}
                aria-expanded={settingsQuery.trim() !== ''}
                aria-activedescendant={activeSettingsResult >= 0 ? `settings-search-result-${activeSettingsResult}` : undefined}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={settingsQuery}
                maxLength={MAX_SEARCH_QUERY_LENGTH}
                onChange={(e) => {
                    setSettingsQuery(e.target.value);
                    setActiveSettingsResult(-1);
                }}
                onKeyDown={(e) => {
                    if (isComposingKeyEvent(e.nativeEvent)) return;
                    if (e.key === 'Escape' && settingsQuery) {
                        // Clear the query first; a second Escape closes the modal.
                        e.stopPropagation();
                        setSettingsQuery('');
                        setActiveSettingsResult(-1);
                    } else if (e.key === 'ArrowDown' && settingsResults.length > 0) {
                        e.preventDefault();
                        keyboardNavigation.current = true;
                        setActiveSettingsResult((current) => (current + 1) % settingsResults.length);
                    } else if (e.key === 'ArrowUp' && settingsResults.length > 0) {
                        e.preventDefault();
                        keyboardNavigation.current = true;
                        setActiveSettingsResult((current) => current <= 0 ? settingsResults.length - 1 : current - 1);
                    } else if (e.key === 'Enter' && settingsResults[activeSettingsResult >= 0 ? activeSettingsResult : 0]) {
                        e.preventDefault();
                        goToSetting(settingsResults[activeSettingsResult >= 0 ? activeSettingsResult : 0]);
                    }
                }}
            />
            {settingsQuery !== '' && (
                <button
                    type="button"
                    aria-label={t('settings.search.clear')}
                    title={t('settings.search.clear')}
                    onClick={() => {
                        setSettingsQuery('');
                        setActiveSettingsResult(-1);
                        inputRef.current?.focus();
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                >
                    <FaTimes size={11} aria-hidden="true" />
                </button>
            )}
            {settingsQuery.trim() !== '' && (
                <ul id="settings-search-results" className="settings-search-results" role="listbox" aria-label={t('settings.searchResults')}>
                    {settingsResults.length === 0 ? (
                        <li className="settings-search-empty wrap-anywhere" data-search-empty="true">{t('settings.noMatch', { query: settingsQuery.trim() })}</li>
                    ) : (
                        settingsResults.map((entry, index) => (
                            <li key={entry.id}>
                                <button
                                    id={`settings-search-result-${index}`}
                                    type="button"
                                    role="option"
                                    aria-selected={index === activeSettingsResult}
                                    className="settings-search-result"
                                    onPointerMove={(event) => {
                                        if (event.pointerType !== 'touch') {
                                            keyboardNavigation.current = false;
                                            setActiveSettingsResult(index);
                                        }
                                    }}
                                    onClick={() => goToSetting(entry)}
                                >
                                    <span className="settings-search-result-label">{t(entry.labelKey)}</span>
                                    <span className="settings-search-result-tab">{t(`settings.tab.${entry.tab}`)}</span>
                                </button>
                            </li>
                        ))
                    )}
                </ul>
            )}
        </div>
    );
}
