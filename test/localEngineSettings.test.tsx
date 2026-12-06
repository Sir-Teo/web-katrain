import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useGameStore } from '../src/store/gameStore';
import { getKataGoEngineSource } from '../src/engine/katago/engineSource';
import { LocalEngineSettings } from '../src/components/LocalEngineSettings';

const URL_WITH_TOKEN = 'ws://127.0.0.1:41950/?token=secret-token-value-123';

afterEach(() => {
  useGameStore.getState().updateSettings({ engineSource: 'browser', localEngineUrl: '' });
});

describe('local KataGo setting', () => {
  it('leaves the browser engine in charge by default', () => {
    const { settings } = useGameStore.getState();
    expect(settings.engineSource).toBe('browser');
    expect(settings.localEngineUrl).toBe('');
    expect(getKataGoEngineSource()).toEqual({ kind: 'browser' });

    const html = renderToStaticMarkup(<LocalEngineSettings />);
    expect(html).toContain('Local KataGo');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-engine-source-option="browser"/);
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*data-engine-source-option="local"/);
    expect(html).toContain('Test connection');
    expect(html).not.toContain('Use browser engine');
    expect(html).toContain('href="https://github.com/');
    expect(html).toContain('docs/engine.md#local-katago" target="_blank" rel="noopener noreferrer"');
  });

  it('routes the engine to the bridge when chosen, and back', () => {
    useGameStore.getState().updateSettings({ engineSource: 'local', localEngineUrl: ` ${URL_WITH_TOKEN} ` });
    expect(useGameStore.getState().settings.engineSource).toBe('local');
    expect(getKataGoEngineSource()).toEqual({ kind: 'local', url: URL_WITH_TOKEN });

    // The URL is kept for next time, but only the engine source decides.
    useGameStore.getState().updateSettings({ engineSource: 'browser' });
    expect(useGameStore.getState().settings.localEngineUrl.trim()).toBe(URL_WITH_TOKEN);
    expect(getKataGoEngineSource()).toEqual({ kind: 'browser' });
  });
});
