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

const optionClass = (active: boolean) =>
    [
        'min-h-11 flex-1 rounded-lg border px-3 py-2 text-left transition-colors',
        active
            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
            : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]',
    ].join(' ');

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

    const chooseLocal = () => {
        const url = draftUrl.trim();
        const problem = validateBridgeUrl(url);
        if (problem) {
            setTest({ kind: 'error', message: problem });
            return;
        }
        updateSettings({ engineSource: 'local', localEngineUrl: url });
    };

    const chooseBrowser = () => updateSettings({ engineSource: 'browser' });
    const t = useT();

    return (
        <div className={sectionClass}>
            <h3 className={sectionTitleClass}>{t('localEngine.heading')}</h3>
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

            <div className="mt-4 flex flex-col gap-2 sm:flex-row" role="radiogroup" aria-label={t('localEngine.source')}>
                <button
                    type="button"
                    role="radio"
                    aria-checked={!isLocal}
                    className={optionClass(!isLocal)}
                    data-engine-source-option="browser"
                    onClick={chooseBrowser}
                >
                    <span className="block text-sm font-semibold">{t('localEngine.browser')}</span>
                    <span className="block text-xs ui-text-muted">{t('localEngine.browser.description')}</span>
                </button>
                <button
                    type="button"
                    role="radio"
                    aria-checked={isLocal}
                    className={optionClass(isLocal)}
                    data-engine-source-option="local"
                    onClick={chooseLocal}
                >
                    <span className="block text-sm font-semibold">{t('localEngine.heading')}</span>
                    <span className="block text-xs ui-text-muted">{t('localEngine.local.description')}</span>
                </button>
            </div>

            <div className="mt-4 space-y-2">
                <label htmlFor="settings-local-engine-url" className="text-[var(--ui-text-muted)] block text-sm">{t('localEngine.url')}</label>
                <input
                    id="settings-local-engine-url"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="ws://127.0.0.1:41950/?token=…"
                    value={draftUrl}
                    onChange={(e) => setDraftUrl(e.target.value)}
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
                    ) : null}
                </div>
                <p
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
            <SearchTuningSettings />
            {isLocal && <NativeRecordReader />}
        </div>
    );
};
