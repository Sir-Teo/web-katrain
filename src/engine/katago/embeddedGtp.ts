import type { GameNode, GameSettings } from '../../types';
import type { AnalysisQueueSignal } from '../../utils/analysisQueue';
import { humanBotPresets } from './chosenMove';
import { KataGoCanceledError } from './canceled';
import { embeddedConfig, type EmbeddedConfig } from './embeddedConfig';
import { startNativeWorker, type NativeWorker } from './embeddedEngine';
import { onEmbeddedEngineChange } from './engineSource';
import { buildKataGoAnalyzeQuery, type KataGoAnalyzeInput } from './remoteProtocol';

export type GeneratedMove = { kind: 'genmove'; vertex: string; elapsedMs: number };

// One game per worker. Keep KataGo's subtree and resignation history on a
// continuing line. Any rejected command invalidates the whole session.
class Game {
  private worker: NativeWorker;
  private serial = 0;
  private waiting?: { resolve: (s: string) => void; reject: (error: Error) => void };
  private setup?: string;
  private played: string[] = [];
  private idle?: ReturnType<typeof setTimeout>;

  readonly key: string;
  constructor(key: string, options: EmbeddedConfig) {
    this.key = key;
    this.worker = startNativeWorker('gtp', options, (line) => {
      const reply = /^([=?])(\d+)\s?(.*)$/.exec(line);
      if (!reply || Number(reply[2]) !== this.serial) return;
      if (reply[1] === '?') this.close(new Error('KataGo GTP: ' + reply[3]));
      else this.waiting?.resolve(reply[3]!.trim());
    }, (reason) => this.close(new Error(reason)));
  }

  close(error: Error = new KataGoCanceledError()) {
    if (game === this) game = undefined;
    clearTimeout(this.idle);
    this.worker.terminate();
    this.waiting?.reject(error);
  }

  private command(text: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.worker.postMessage(++this.serial + ' ' + text);
    });
  }

  async generate(input: KataGoAnalyzeInput, node: GameNode, settings: GameSettings, signal: AnalysisQueueSignal): Promise<GeneratedMove> {
    clearTimeout(this.idle);
    const remove = signal.addAbortListener(() => this.close());
    const timeout = setTimeout(() => this.close(new Error('KataGo genmove timed out.')), 180_000 + (input.maxTimeMs ?? 0));
    try {
      signal.throwIfAborted();
      const q = buildKataGoAnalyzeQuery(input, { id: 'gtp', humanModelAvailable: !!input.humanModelUrl, reportProgress: false });
      if (q.moves.length !== input.moveHistory.length - (input.setup?.turn ?? 0)) {
        throw new Error('Could not replay this position with its complete ko history.');
      }
      const color = input.currentPlayer === 'black' ? 'B' : 'W';
      const moves = q.moves.map(([side, vertex]) => side + ' ' + vertex);
      const seconds = settings.katagoTuning?.aiGameTimeSeconds;
      const clock = seconds && seconds > 0 ? 'absolute ' + seconds : 'none';
      const setup = JSON.stringify([q.boardXSize, q.rules, q.komi, q.initialStones, q.initialPlayer, clock]);
      if (this.setup !== setup || !settings.katagoReuseTree || this.played.some((m, i) => moves[i] !== m)) {
        await this.command('boardsize ' + q.boardXSize);
        await this.command('clear_board');
        await this.command('kata-set-rules ' + q.rules);
        await this.command('kata-set-rule whiteHandicapBonus 0');
        await this.command('komi ' + q.komi);
        if (q.initialStones.length) await this.command('set_position ' + q.initialStones.flat().join(' '));
        await this.command('kata-time_settings ' + clock);
        this.setup = setup;
        this.played = [];
      }
      for (const move of moves.slice(this.played.length)) await this.command('play ' + move);
      if (seconds && seconds > 0) {
        let remaining = seconds;
        for (let n: GameNode | null = node; n; n = n.parent) {
          if (n.move?.player === input.currentPlayer) remaining -= (n.aiTimeUsedMs ?? 0) / 1000;
        }
        await this.command('time_left ' + color + ' ' + Math.max(0.001, remaining) + ' 0');
      }
      const params: Record<string, number | string | boolean> = { ...q.overrideSettings, maxVisits: q.maxVisits };
      delete params.reportAnalysisWinratesAs; // A JSON analysis option only.
      if (settings.aiStrategy === 'human') {
        if (!input.humanModelUrl || !input.humanSlProfile) throw new Error('KataGo requires a human model and rank.');
        const preset = humanBotPresets[settings.humanSlBotStyle];
        Object.assign(params, {
          humanSLChosenMoveProp: settings.katagoTuning?.humanSLChosenMoveProp ?? preset.chosenMoveProp,
          humanSLChosenMovePiklLambda: preset.piklLambda,
          humanSLChosenMoveIgnorePass: preset.chosenMoveIgnorePass,
          humanSLCpuctExploration: 0.5,
          humanSLCpuctPermanent: settings.humanSlBotStyle === 'search' ? 2 : 0.2,
          chosenMoveTemperature: preset.temperature,
          chosenMoveTemperatureEarly: preset.temperatureEarly,
          chosenMoveTemperatureHalflife: preset.temperatureHalflife,
          chosenMoveTemperatureOnlyBelowProb: preset.temperatureOnlyBelowProb,
        });
      }
      if (settings.aiStrategy === 'antimirror') params.genmoveAntiMirror = true;
      if (settings.embeddedMode === 'reference') Object.assign(params, { rootNumSymmetriesToSample: 1 });
      if (q.rootFpuReductionMax !== undefined) Object.assign(params, { rootFpuReductionMax: q.rootFpuReductionMax });
      await this.command('kata-set-params ' + JSON.stringify(params));
      const start = performance.now();
      const vertex = await this.command('genmove ' + color);
      const elapsedMs = performance.now() - start;
      this.played = [...moves, color + ' ' + vertex];
      this.idle = setTimeout(() => this.close(), 5 * 60_000);
      return { kind: 'genmove', vertex, elapsedMs };
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.waiting = undefined;
      clearTimeout(timeout);
      remove();
    }
  }
}

let game: Game | undefined;
export function disposeEmbeddedGame() {
  game?.close();
}
onEmbeddedEngineChange(disposeEmbeddedGame);

export function generateNativeMove(input: KataGoAnalyzeInput, node: GameNode, settings: GameSettings, signal: AnalysisQueueSignal) {
  signal.throwIfAborted();
  const options = embeddedConfig(settings);
  const key = JSON.stringify([options, settings.katagoTuning, settings.aiStrategy, settings.humanSlProfile,
    settings.humanSlBotStyle, input.playoutDoublingAdvantage]);
  if (game?.key !== key) {
    disposeEmbeddedGame();
    game = new Game(key, { ...options, boardSize: input.board.length });
  }
  return game.generate(input, node, settings, signal);
}
