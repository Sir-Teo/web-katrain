import { afterEach, describe, expect, it, vi } from 'vitest';
import { embeddedConfig, nativeConfigFile, parseEmbeddedOverrides } from '../src/engine/katago/embeddedConfig';
import { createEmbeddedClient } from '../src/engine/katago/embeddedEngine';
import { defaultSettings, normalizeStoredSettings } from '../src/store/settingsPersistence';
import { nativeRecord } from '../src/utils/nativeRecord';
import { persistedEvaluationModelId } from '../src/utils/analysisPersistence';

const settings = { ...defaultSettings, engineSource: 'embedded' as const, embeddedMode: 'reference' as const };
const options = embeddedConfig(settings);

afterEach(() => vi.unstubAllGlobals());

describe('built-in upstream engine', () => {
  it('separates reproducible review from parallel, time-limited search', () => {
    const cfg = nativeConfigFile({ ...options, overrides: 'cpuctExploration = 0.95\nwideRootNoise = 0.5' }, 'analysis');
    for (const entry of ['nnCacheSizePowerOfTwo = -1', 'wideRootNoise = 0', 'numSearchThreads = 1',
      'cpuctExploration = 0.95', 'forDeterministicTesting = true', 'preventCleanupPhase = true']) {
      expect(cfg).toContain(entry+'\n');
    }
    const fast = { ...settings, embeddedMode:'parallel' as const, embeddedCleanup:true, embeddedThreads:4 };
    expect(persistedEvaluationModelId(settings)).not.toBe(persistedEvaluationModelId(fast));
    expect(nativeConfigFile(embeddedConfig(fast),'analysis')).toContain('preventCleanupPhase = false');
    expect(nativeConfigFile(embeddedConfig(fast),'gtp')).toContain('numSearchThreads = 4');
    expect(nativeConfigFile(embeddedConfig(fast),'gtp')).not.toContain('forDeterministicTesting');
  });

  it('filters executable, file, internal and malformed configuration in stored preferences', () => {
    for (const raw of ['@include = 1','logDir = 123','numThreads=4096','avoidMYTDaggerHackPla=B',
      'antiMirror=1\nantiMirror=0','maxVisits=2','cpuctExploration=1,logToStderr=true','cpuctExploration=1\rlogDir=1']) {
      expect(() => parseEmbeddedOverrides(raw)).toThrow();
      expect(normalizeStoredSettings({embeddedOverrides:raw})?.embeddedOverrides).toBeUndefined();
    }
    expect(parseEmbeddedOverrides('visitCapContemptPla = W # select side\nantiMirror=true')).toEqual({
      visitCapContemptPla:'W', antiMirror:'true',
    });
  });

  it('stops a model load promptly when the engine changes', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('crossOriginIsolated',true);
    vi.stubGlobal('Worker',class { terminate = terminate; postMessage = vi.fn(); });
    const client = createEmbeddedClient(options);
    const connecting = client.init();
    client.dispose();
    await expect(connecting).rejects.toMatchObject({canceled:true});
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('sends a complete game and visit limit, and rejects a broken replay', async () => {
    vi.stubGlobal('crossOriginIsolated',true);
    const requests: Record<string, unknown>[] = [];
    vi.stubGlobal('Worker',class {
      onmessage?: (e: {data:{line:string}}) => void;
      terminate() {}
      postMessage(raw: unknown) {
        if (typeof raw !== 'string') return;
        const q = JSON.parse(raw);
        const reply = (r: object) => queueMicrotask(() => this.onmessage?.({data:{line:JSON.stringify({id:q.id,...r})}}));
        if (q.action === 'query_models') reply({models:[{internalName:'b6'}]});
        else if (q.action === 'query_version') reply({version:'test'});
        else if (q.moves) {
          requests.push(q);
          reply({error:'history refused',field:'moves'});
        }
      }
    });
    const client = createEmbeddedClient(options);
    const game = nativeRecord('(;SZ[9]AB[cc];W[gg];B[fg])','japanese');
    try {
      await expect(client.analyze({...game.at(2), visits:128, maxTimeMs:10, wideRootNoise:0.6}))
        .rejects.toThrow('history refused');
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({maxVisits:128, initialStones:[['B','C7']],moves:[['W','G3'],['B','F3']],
        overrideSettings:{wideRootNoise:0,rootNumSymmetriesToSample:1}});
      expect(requests[0]!.overrideSettings).not.toHaveProperty('maxTime');
    } finally { client.dispose(); }
  });
});
