import { FiCpu, FiGlobe, FiServer, FiChevronDown, FiSliders, FiCheck, FiRefreshCw, FiAlertCircle } from 'react-icons/fi';
import './engineSettings.css';
import { NativeConsole } from './NativeConsole';
import { getServiceWorkerContainer } from '../utils/pwa';
import { embeddedAvailable, embeddedInstructionsAvailable, parseEmbeddedOverrides } from '../engine/katago/embeddedConfig';
import { detectWebGpuAvailability } from '../utils/backendAvailability';
import { detectNativeThreadCount } from '../utils/workerThreads';
import { NativeRecordReader } from './NativeRecordReader';
import { SearchTuningSettings } from './SearchTuningSettings';
import React from 'react';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import type { Translator } from '../i18n/translate';
import { probeKataGoBridge, validateBridgeUrl, type KataGoBridgeStatus } from '../engine/katago/remoteClient';
import { APP_REPOSITORY_URL } from '../utils/versionMetadata';
import { useT } from '../i18n/useT';

type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; status: KataGoBridgeStatus }
  | { kind: 'error'; message: string };

const BRIDGE_COMMAND = 'node scripts/katago-bridge.mjs --katago <katago> --config <analysis.cfg> --model <model.bin.gz>';
const DOCS_URL = `${APP_REPOSITORY_URL}/blob/main/docs/engine.md#local-katago`;

const sectionClass = 'settings-section rounded-xl border ui-surface p-4 sm:p-5';
const sectionTitleClass = 'text-xs font-semibold ui-text-muted tracking-[0.12em] uppercase';
const inputClass =
    'w-full ui-input rounded-lg px-3 py-2 border focus:border-[var(--ui-accent)] outline-none text-sm font-mono';
const subtextClass = 'text-xs ui-text-faint leading-relaxed';
const buttonClass =
    'min-h-11 px-3 py-2 rounded-lg ui-surface-2 text-sm text-[var(--ui-text)] border transition-colors not-disabled:hover:brightness-110 disabled:opacity-60';

function describeStatus(status: KataGoBridgeStatus, t: Translator): string {
    if (!status.ready) return t('localEngine.loading');
    const parts = [status.version ? `KataGo ${status.version}` : 'KataGo'];
    if (status.modelName) parts.push(status.modelName);
    return t.sentences(t('localEngine.connected', { engine: parts.join(' · ') }), status.humanModel && t('localEngine.humanAvailable'));
}

/**
 * Engine source: the browser build of KataGo, or a native KataGo on this
 * computer behind scripts/katago-bridge.mjs. The URL is a draft until it is
 * used, because every committed change to it restarts analysis.
 */
export const LocalEngineSettings: React.FC = () => {
    const { engineSource, localEngineUrl, updateSettings } = useGameStore(
        (state) => ({
            engineSource: state.settings.engineSource,
            localEngineUrl: state.settings.localEngineUrl,
            updateSettings: state.updateSettings,
        }),
        shallow
    );
    const [draftUrl, setDraftUrl] = React.useState(localEngineUrl);
    const [test, setTest] = React.useState<TestState>({ kind: 'idle' });
    const testRun = React.useRef(0);
    const isLocal = engineSource === 'local';
    const isEmbedded = engineSource === 'embedded';
    const available = embeddedAvailable();
    const [canReload, setCanReload] = React.useState(false);
    React.useEffect(() => {
        if (globalThis.crossOriginIsolated || !embeddedInstructionsAvailable()) return;
        const workers = getServiceWorkerContainer();
        if (!workers) return;
        const check = () => setCanReload(!!workers.controller);
        check();
        workers.addEventListener('controllerchange', check);
        return () => workers.removeEventListener('controllerchange', check);
    }, []);

    const commitUrl = (): string => {
        const url = draftUrl.trim();
        if (url !== localEngineUrl.trim()) updateSettings({ localEngineUrl: url });
        return url;
    };

    const runTest = async () => {
        const url = commitUrl();
        const problem = validateBridgeUrl(url);
        const run = ++testRun.current;
        if (problem) {
            setTest({ kind: 'error', message: problem });
            return;
        }
        setTest({ kind: 'testing' });
        try {
            const status = await probeKataGoBridge(url);
            if (run === testRun.current) setTest({ kind: 'ok', status });
        } catch (err) {
            if (run === testRun.current) setTest({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
        }
    };

    const chooseLocal = (event: React.MouseEvent<HTMLButtonElement>) => {
        const url = draftUrl.trim();
        const problem = validateBridgeUrl(url);
        if (problem) {
            const input = event.currentTarget.closest('.engine-settings')?.querySelector<HTMLInputElement>('#settings-local-engine-url');
            const setup = input?.closest('details');
            if (setup) setup.open = true;
            input?.focus();
            setTest({ kind: 'error', message: problem });
            return;
        }
        updateSettings({ engineSource: 'local', localEngineUrl: url });
    };

    const moveSource = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        const key = event.key;
        const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
            : key === 'ArrowRight' || key === 'ArrowDown' ? (index + 1) % buttons.length
            : key === 'ArrowLeft' || key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1;
        if (next < 0) return;
        event.preventDefault();
        event.stopPropagation();
        buttons[next]?.focus();
        buttons[next]?.click();
    };

    const chooseBrowser = () => updateSettings({ engineSource: 'browser' });
    const t = useT();

    const sources = [
        { id: 'embedded', name: t('embedded.title'), hint: t('embedded.help'), Icon: FiCpu, choose: () => updateSettings({ engineSource: 'embedded' }) },
        { id: 'browser', name: t('localEngine.browser'), hint: t('localEngine.browser.description'), Icon: FiGlobe, choose: chooseBrowser },
        { id: 'local', name: t('localEngine.heading'), hint: t('localEngine.local.description'), Icon: FiServer, choose: chooseLocal },
    ] as const;

    return (
        <div className={sectionClass + ' engine-settings'}>
            <h3 className={sectionTitleClass}>{t('localEngine.source')}</h3>
            <div id="settings-engine-source" data-settings-search-id="settings-engine-source" className="engine-sources"
                role="radiogroup" aria-label={t('localEngine.source')} onKeyDown={moveSource}>
                {sources.map(({id, name, hint, Icon, choose}) => {
                    const searchId = id === 'embedded' ? 'settings-embedded' : undefined;
                    return <button key={id} type="button" role="radio" aria-checked={engineSource === id}
                        id={searchId} data-settings-search-id={searchId}
                        disabled={id === 'embedded' && !available}
                        tabIndex={engineSource === id || (isEmbedded && !available && id === 'browser') ? 0 : -1}
                        className="engine-source" data-engine-source-option={id} onClick={choose}>
                        <Icon aria-hidden="true" size={18} />
                        <span><strong>{name}</strong><small>{hint}</small></span>
                        <span aria-hidden="true" className="engine-radio">{engineSource === id && <FiCheck size={13} />}</span>
                    </button>;
                })}
            </div>
            {!available && <div className="engine-notice">
                <FiAlertCircle aria-hidden="true" />
                <div>{t('embedded.unavailable')}
                    {canReload && <button type="button" className="engine-btn mt-2" data-engine-reload
                        onClick={() => window.location.reload()}><FiRefreshCw aria-hidden="true" />{t('embedded.reload')}</button>}
                </div>
            </div>}
            {isEmbedded && available && <EmbeddedSettings />}
            {(isLocal || (isEmbedded && available)) && <NativeRecordReader key={engineSource} />}
            {isEmbedded && available && <NativeConsole />}
            <SearchTuningSettings />
            <details className="engine-tool" open={isLocal}>
                <summary id="settings-local-bridge" data-settings-search-id="settings-local-bridge">
                    <FiServer aria-hidden="true" />{t('localEngine.heading')} · {t('localEngine.setupGuide')}<FiChevronDown aria-hidden="true" />
                </summary>
                <p className={`${subtextClass} mt-2`}>
                    {t('localEngine.help')}
                    {t.sentenceGap}
                    <a
                        href={DOCS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-6 items-center underline text-[var(--ui-accent)]"
                    >
                        {t('localEngine.setupGuide')}
                    </a>
                </p>
                <code className="mt-2 block overflow-x-auto whitespace-pre rounded-md bg-[var(--ui-surface-2)] px-2 py-1 text-xs text-[var(--ui-text-muted)]">
                    {BRIDGE_COMMAND}
                </code>

                <div className="mt-4 space-y-2">
                    <label htmlFor="settings-local-engine-url" className="text-[var(--ui-text-muted)] block text-sm">{t('localEngine.url')}</label>
                    <input
                        id="settings-local-engine-url"
                        aria-describedby="local-engine-status"
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="ws://127.0.0.1:41950/?token=…"
                        value={draftUrl}
                        onChange={(e) => {
                            testRun.current++;
                            setTest({ kind: 'idle' });
                            setDraftUrl(e.target.value);
                        }}
                        onBlur={() => commitUrl()}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                void runTest();
                            }
                        }}
                        className={`${inputClass} min-h-11`}
                    />
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={buttonClass} onClick={() => void runTest()} disabled={test.kind === 'testing'}>
                            {test.kind === 'testing' ? t('localEngine.testing') : t('localEngine.test')}
                        </button>
                        {isLocal ? (
                            <button type="button" className={buttonClass} onClick={chooseBrowser}>
                                {t('localEngine.useBrowser')}
                            </button>
                        ) : (
                            <button type="button" className="engine-btn primary" onClick={chooseLocal} disabled={!draftUrl.trim()}>
                                {t('localEngine.useLocal')}
                            </button>
                        )}
                    </div>
                    <p
                        id="local-engine-status"
                        className={test.kind === 'error' ? 'text-xs text-[var(--ui-danger,#ef4444)]' : subtextClass}
                        aria-live="polite"
                        data-local-engine-status={test.kind}
                    >
                        {test.kind === 'testing'
                            ? t('localEngine.connecting')
                            : test.kind === 'ok'
                                ? describeStatus(test.status, t)
                                : test.kind === 'error'
                                    ? test.message
                                    : isLocal
                                        ? t('localEngine.inUse')
                                        : t('localEngine.private')}
                    </p>
                </div>
            </details>
        </div>
    );
};

function EmbeddedSettings() {
    const s = useGameStore((state) => state.settings);
    const update = useGameStore((state) => state.updateSettings);
    const [draft, setDraft] = React.useState(s.embeddedOverrides);
    const [error, setError] = React.useState('');
    const t = useT();
    const [applied, setApplied] = React.useState(false);
    const reference = s.embeddedMode === 'reference';
    const gpuAvailable = detectWebGpuAvailability() !== 'unavailable';
    return <div className="engine-native">
        <div className="engine-mode">
            <div role="group" className="engine-segments" aria-label={t('embedded.search')}>
                {(['parallel', 'reference'] as const).map(mode => <button key={mode} type="button"
                    aria-pressed={s.embeddedMode === mode} onClick={() => update({ embeddedMode: mode })}>
                    {t(mode === 'parallel' ? 'embedded.parallel' : 'embedded.reference')}
                </button>)}
            </div>
            {!reference && <label>{t('embedded.threads')}
                <select value={s.embeddedThreads} onChange={e => update({ embeddedThreads: Number(e.target.value) })}>
                    <option value={0}>{t('embedded.threads.auto', { count: detectNativeThreadCount() })}</option>
                    {[1,2,3,4,5,6,7,8].map(n => <option key={n}>{n}</option>)}
                </select>
            </label>}
        </div>
        <p className="engine-hint" role="status">{t(reference ? 'embedded.warning' : 'embedded.parallelHint')}</p>
        {!reference && <>
            <label className="engine-check">{t('embedded.gpu')}
                <input className="toggle" type="checkbox" checked={s.embeddedGpu} disabled={!gpuAvailable && !s.embeddedGpu}
                    data-embedded-gpu="true" onChange={e => update({ embeddedGpu: e.target.checked })} />
            </label>
            <p className="engine-hint">{t(gpuAvailable ? 'embedded.gpuHint' : 'embedded.gpuMissing')}</p>
        </>}
        <label className="engine-check">{t('embedded.play')}
            <input className="toggle" type="checkbox" checked={s.embeddedPlay}
                onChange={e => update({ embeddedPlay: e.target.checked })} />
        </label>
        <label className="engine-check">{t('embedded.cleanup')}
            <input className="toggle" type="checkbox" checked={s.embeddedCleanup}
                onChange={e => update({ embeddedCleanup: e.target.checked })} />
        </label>
        <details className="engine-tool"><summary id="settings-overrides" data-settings-search-id="settings-overrides"><FiSliders aria-hidden="true" />{t('embedded.extra')}<FiChevronDown aria-hidden="true" /></summary>
            <p className="engine-hint">{t('embedded.extraHelp')}</p>
            <textarea spellCheck={false} aria-label={t('embedded.extra')} aria-invalid={!!error} rows={4}
                className="engine-code" value={draft} maxLength={8192}
                onChange={e => { setDraft(e.target.value); setError(''); setApplied(false); }} placeholder="cpuctExplorationLog = 0.45"/>
            {error && <p className="engine-alert" role="alert">{error}</p>}
            <button type="button" className="engine-btn primary" disabled={draft === s.embeddedOverrides}
                onClick={() => {
                    try {
                        parseEmbeddedOverrides(draft);
                        update({ embeddedOverrides: draft });
                        setError('');
                        setApplied(true);
                    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                }}>{t('embedded.apply')}</button>
            {applied && <span role="status" className="ml-2">{t('embedded.saved')}</span>}
        </details>
    </div>;
}
