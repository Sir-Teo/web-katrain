import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeEmbeddedGame, generateNativeMove } from '../src/engine/katago/embeddedGtp';
import { useGameStore } from '../src/store/gameStore';
import { defaultSettings } from '../src/store/settingsPersistence';
import { AnalysisQueueSignal } from '../src/utils/analysisQueue';
import { nativeRecord } from '../src/utils/nativeRecord';

const settings = { ...defaultSettings, aiStrategy:'default' as const, engineSource:'embedded' as const,
  katagoTuning:{aiGameTimeSeconds:120}, katagoReuseTree:true };
const transcript: string[] = [];
const root = useGameStore.getState().rootNode;
const game = nativeRecord('(;SZ[9]KM[6.5];B[ee];W[dd];B[fc])','japanese');
const terminate = vi.fn();
const session = vi.fn();
let move = 'E5';
let onGenerate: (() => void) | undefined;
function request(turn:number, signal = new AnalysisQueueSignal()) {
  return generateNativeMove({...game.at(turn),visits:32, maxTimeMs:1200},root,settings,signal);
}
beforeEach(() => {
  move = 'E5';
  transcript.length = 0;
  onGenerate = undefined;
  vi.stubGlobal('crossOriginIsolated', true);
  vi.stubGlobal('Worker',class {
    onmessage?: (event: {data: {line:string}|{exited:true}}) => void;
    terminate = terminate;
    postMessage(msg: unknown) {
      if (msg === null) { this.onmessage?.({data:{exited:true}}); return; }
      if (typeof msg !== 'string') { session(); return; }
      const id = msg.split(' ')[0];
      const command = msg.slice(msg.indexOf(' ')+1);
      transcript.push(command);
      const generate = command.startsWith('genmove');
      if (generate && onGenerate) { onGenerate(); return; }
      queueMicrotask(() => this.onmessage?.({data:{line:'='+id+' '+(generate ? move : '')}}));
    }
  });
});
afterEach(() => {
  disposeEmbeddedGame();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('KataGo GTP game lifetime', () => {
  it('sends only new plays on the active line and resets on undo', async () => {
    await expect(request(0)).resolves.toMatchObject({vertex:'E5'});
    move = 'F7';
    await request(2);
    expect(transcript.filter(s=>s.startsWith('play '))).toEqual(['play W D6']);
    expect(transcript.filter(s=>s==='clear_board')).toHaveLength(1);
    expect(transcript).toContain('kata-time_settings absolute 120');
    expect(transcript).toContain('time_left B 120 0');
    expect(transcript).toContain('kata-set-rule whiteHandicapBonus 0');
    const parameters = JSON.parse(transcript.find(s=>s.startsWith('kata-set-params '))!.slice('kata-set-params '.length));
    expect(parameters).toMatchObject({maxVisits:32, maxTime:1.2});
    expect(parameters).not.toHaveProperty('reportAnalysisWinratesAs');
    move = 'pass';
    await expect(request(1)).resolves.toMatchObject({vertex:'pass'});
    expect(transcript.filter(s=>s==='clear_board')).toHaveLength(2);
    expect(transcript).toContain('play B E5');
    expect(session).toHaveBeenCalledTimes(1);
  });

  it('terminates an interrupted genmove and replays before trying again', async () => {
    const signal = new AnalysisQueueSignal();
    onGenerate = () => signal.abort('Stop');
    await expect(request(2,signal)).rejects.toMatchObject({canceled:true});
    expect(terminate).toHaveBeenCalled();
    onGenerate = undefined;
    move = 'resign';
    await expect(request(2)).resolves.toMatchObject({vertex:'resign'});
    expect(session).toHaveBeenCalledTimes(2);
    expect(transcript.filter(s=>s==='play W D6')).toHaveLength(2);
  });
});
