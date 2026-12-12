import { useEffect, useRef, useState } from 'react';
import { embeddedConfig, type NativeCommand } from '../engine/katago/embeddedConfig';
import { startNativeWorker } from '../engine/katago/embeddedEngine';
import { buildKataGoAnalyzeQuery } from '../engine/katago/remoteProtocol';
import { komiWithHandicapBonus } from '../utils/handicap';
import { engineHistoryBoards, engineSetupForNode } from '../utils/positionHistory';
import { territoryBalance } from '../utils/territoryBalance';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';

const samples: Record<NativeCommand, string> = {
  analysis: JSON.stringify({ id: 'probe', boardXSize: 9, boardYSize: 9, rules: 'japanese',
    moves: [['B', 'E5']], komi: 6.5, maxVisits: 32, includeOwnership: true }),
  gtp: 'boardsize 9\nkata-set-rules japanese\nkomi 6.5\nplay B E5\nkata-set-param maxVisits 32\ngenmove W',
};

// An isolated session for commands and responses outside the board editor's
// schema. Never replay commands from a record, URL or stored preferences.
export function NativeConsole() {
  const settings = useGameStore((s) => s.settings);
  const options = embeddedConfig(settings);
  const instance = useRef<Worker | null>(null);
  const [command, setCommand] = useState<NativeCommand>('analysis');
  const [input, setInput] = useState(samples.analysis);
  const [output, setOutput] = useState('');
  const t = useT();

  function stop() {
    instance.current?.terminate();
    instance.current = null;
  }
  const key = JSON.stringify(options);
  useEffect(() => stop, [key]);
  function loadPosition() {
    const { board, moveHistory, currentPlayer, rootNode, currentNode, komi } = useGameStore.getState();
    const rules = settings.gameRules;
    try {
      const setup = engineSetupForNode(currentNode);
      const q = buildKataGoAnalyzeQuery({
        board, currentPlayer, moveHistory, rules, setup, ...engineHistoryBoards(currentNode),
        komi: komiWithHandicapBonus(rootNode.gameState.board, rules, komi),
        territoryBalance: territoryBalance(currentNode.gameState, rules),
        visits: settings.katagoVisits, analysisPvLen: settings.katagoAnalysisPvLen,
        conservativePass: settings.katagoConservativePass, fillDameBeforePass: settings.katagoFillDameBeforePass,
        tuning: settings.katagoTuning, humanModelUrl: options.human, humanSlProfile: settings.humanSlProfile,
      }, { id: 'board', humanModelAvailable: !!options.human, reportProgress: false });
      if (q.moves.length !== moveHistory.length - setup.turn) throw new Error('Incomplete KataGo replay.');
      const setupLines = q.initialStones.length ? ['set_position '+q.initialStones.flat().join(' ')] : [];
      setInput(command === 'analysis' ? JSON.stringify(q) : [
        'boardsize '+q.boardXSize, 'clear_board', 'kata-set-rules '+q.rules,
        'kata-set-rule whiteHandicapBonus 0', 'komi '+q.komi, ...setupLines,
        ...q.moves.map(move => 'play '+move.join(' ')), 'showboard',
      ].join('\n'));
    } catch (err) { setOutput(String(err)); }
  }
  function send() {
    const lines = input.split(/\r?\n/).filter(s => s.trim());
    try {
      if (command === 'analysis') {
        for (const line of lines) JSON.parse(line);
      }
      if (!instance.current) {
        const worker = startNativeWorker(command, options,
          line => {
            if (instance.current !== worker) return;
            setOutput(prev => (prev + line + '\n').slice(-512_000));
          },
          reason => {
            if (instance.current !== worker) return;
            stop();
            setOutput(prev => prev + reason + '\n');
          });
        instance.current = worker;
      }
      for (const line of lines) instance.current.postMessage(line);
    } catch (err) {
      setOutput(prev => prev + String(err) + '\n');
    }
  }
  const field = 'block w-full rounded border bg-[var(--ui-bg)] p-2 font-mono text-xs';
  return <details onToggle={e => { if (!e.currentTarget.open) stop(); }}>
    <summary className="cursor-pointer">{t('embedded.console')}</summary>
    <div className="mt-3 space-y-2">
      <p className="text-xs ui-text-muted">{t('embedded.consoleHelp')}</p>
      <select aria-label={t('embedded.console')} className={field} value={command} onChange={e => {
        stop();
        const next = e.target.value as NativeCommand;
        setCommand(next);
        setInput(samples[next]);
        setOutput('');
      }}>
        <option value="analysis">KataGo JSON</option>
        <option value="gtp">GTP</option>
      </select>
      <textarea aria-label={command === 'gtp' ? 'GTP' : 'KataGo JSON'} className={field} spellCheck={false}
        maxLength={262144} rows={6} value={input} onChange={e => setInput(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-3 py-2" onClick={loadPosition}>{t('embedded.position')}</button>
        <button type="button" className="rounded border px-3 py-2" onClick={send} disabled={!input.trim()}>{t('embedded.send')}</button>
        <button type="button" className="rounded border px-3 py-2" onClick={() => { stop(); setOutput(''); }}>{t('embedded.reset')}</button>
      </div>
      {output && <textarea readOnly aria-label="KataGo stdout" rows={7} className={field} value={output} />}
    </div>
  </details>;
}
