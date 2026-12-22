import { FiChevronDown, FiCopy, FiLoader, FiPlay, FiSquare, FiTerminal, FiUpload } from 'react-icons/fi';
import { copyTextToClipboard } from '../utils/clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createFrameThrottle } from '../utils/animationFrame';
import { embeddedConfig, type NativeCommand } from '../engine/katago/embeddedConfig';
import { startNativeWorker, type NativeWorker } from '../engine/katago/embeddedEngine';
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
  const instance = useRef<NativeWorker | null>(null);
  const [command, setCommand] = useState<NativeCommand>('analysis');
  const [drafts, setDrafts] = useState(samples);
  const input = drafts[command];
  const setInput = (value: string) => setDrafts(prev => ({ ...prev, [command]: value }));
  const [waiting, setWaiting] = useState(false);
  const [copyResult, setCopyResult] = useState<boolean>();
  const [error, setError] = useState('');
  const [output, setOutput] = useState('');
  const t = useT();
  // Worker events can arrive faster than the display refreshes, especially
  // when GTP prints a board or JSON streams multiple search reports.
  const pending = useRef('');
  const flush = useCallback(() => {
    const chunk = pending.current;
    if (!chunk) return;
    pending.current = '';
    setWaiting(false);
    setCopyResult(undefined);
    setOutput(prev => (prev + chunk).slice(-512_000));
  }, []);
  const outputFrame = useMemo(() => createFrameThrottle(flush), [flush]);

  const stop = useCallback(() => {
    outputFrame.cancel();
    flush();
    instance.current?.terminate();
    instance.current = null;
    setWaiting(false);
  }, [flush, outputFrame]);
  const key = JSON.stringify(options);
  useEffect(() => stop, [key, stop]);
  function loadPosition() {
    setError('');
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
    } catch (err) { setError(String(err)); }
  }
  function send() {
    if (!input.trim()) return;
    setError('');
    setCopyResult(undefined);
    const lines = input.split(/\r?\n/);
    if (command === 'analysis') {
      for (const [i, line] of lines.entries()) {
        if (!line.trim()) continue;
        try { JSON.parse(line); }
        catch {
          setError(t('embedded.badLine', {line: i + 1}));
          return;
        }
      }
    }
    try {
      if (!instance.current) {
        const worker = startNativeWorker(command, options,
          line => {
            if (instance.current !== worker) return;
            pending.current = (pending.current + line + '\n').slice(-512_000);
            outputFrame.schedule();
          },
          reason => {
            if (instance.current !== worker) return;
            stop();
            setError(reason);
          });
        instance.current = worker;
      }
      setWaiting(true);
      for (const line of lines) if (line.trim()) instance.current.postMessage(line);
    } catch (err) {
      stop();
      setError(String(err));
    }
  }
  const protocol = command === 'gtp' ? 'GTP' : 'KataGo JSON';
  return <details className="engine-tool" onToggle={e => { if (!e.currentTarget.open) stop(); }}>
    <summary id="settings-console" data-settings-search-id="settings-console"><FiTerminal aria-hidden="true" />{t('embedded.console')}<FiChevronDown aria-hidden="true" /></summary>
    <p className="engine-hint">{t('embedded.consoleHelp')}</p>
    <div className="engine-tools-row">
      <div className="engine-segments" role="group" aria-label={t('embedded.console')}>
        {(['analysis','gtp'] as const).map(mode => <button type="button" key={mode}
          aria-pressed={mode === command} onClick={() => {
            if (mode === command) return;
            stop();
            setCommand(mode);
            setOutput('');
            setError('');
            setCopyResult(undefined);
          }}>{mode === 'gtp' ? 'GTP' : 'KataGo JSON'}</button>)}
      </div>
      <button type="button" className="engine-btn" data-console-load onClick={loadPosition}>
        <FiUpload aria-hidden="true" />{t('embedded.position')}
      </button>
    </div>
    <label className="mt-3 block text-xs font-semibold">{t('embedded.input')}
      <textarea aria-label={protocol} className="engine-code" spellCheck={false} aria-invalid={!!error}
        maxLength={262144} rows={5} value={input}
        onChange={e => { setInput(e.target.value); setError(''); }}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            send();
          }
        }} />
    </label>
    {error && <p className="engine-alert" role="alert">{error}</p>}
    <div className="engine-actions">
      <button type="button" className="engine-btn primary" data-console-run onClick={send}
        aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl / ⌘ + Enter" disabled={!input.trim()}>
        <FiPlay aria-hidden="true" />{t('embedded.send')}
      </button>
      <button type="button" className="engine-btn" onClick={() => {
        stop(); setError(''); setOutput(''); setCopyResult(undefined);
      }}><FiSquare aria-hidden="true" />{t('embedded.reset')}</button>
      {waiting && <span className="engine-busy" role="status"><FiLoader aria-hidden="true" />{t('embedded.running')}</span>}
    </div>
    {output && <>
      <div className="engine-tools-row mt-3">
        <strong>{t('embedded.output')}</strong>
        <button className="engine-btn" type="button" onClick={async () => setCopyResult(await copyTextToClipboard(output))}>
          <FiCopy aria-hidden="true" />
          <span aria-live="polite">{t(copyResult === undefined ? 'editBar.copy' : copyResult ? 'toast.copiedShort' : 'toast.copyFailedShort')}</span>
        </button>
      </div>
      <textarea readOnly aria-label={t('embedded.output')} rows={7} className="engine-code" value={output} />
    </>}
  </details>;
}
