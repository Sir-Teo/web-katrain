import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import { embeddedConfig } from '../engine/katago/embeddedConfig';
import { createEmbeddedClient } from '../engine/katago/embeddedEngine';
import { KataGoRemoteClient } from '../engine/katago/remoteClient';
import type { KataGoAnalysisPayload } from '../engine/katago/types';
import { BOARD_SIZES } from '../utils/boardSize';
import { downloadBlob } from '../utils/objectUrl';
import { blankNativeRecord, nativeRecord, type NativeRecord } from '../utils/nativeRecord';
import { formatGtpMove } from '../lib/gtp';

export function NativeRecordReader() {
  const t = useT();
  const settings = useGameStore((s) => s.settings);
  const [record, setRecord] = useState<NativeRecord>();
  const [width, setWidth] = useState(9);
  const [height, setHeight] = useState(6);
  const loadId = useRef(0);
  const [turn, setTurn] = useState(0);
  const [analysis, setAnalysis] = useState<KataGoAnalysisPayload>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const client = useRef<KataGoRemoteClient | null>(null);
  useEffect(() => () => client.current?.dispose(), []);
  const stop = () => {
    client.current?.dispose();
    client.current = null;
    setBusy(false);
  };
  const show = (next: NativeRecord, index = next.turns) => {
    loadId.current++;
    stop();
    setAnalysis(undefined);
    setError('');
    setTurn(index);
    setRecord(next);
  };
  const load = async (file: File) => {
    const id = ++loadId.current;
    try {
      const text = await file.text();
      if (id !== loadId.current) return;
      const next = nativeRecord(text, settings.gameRules);
      next.at(next.turns);
      show(next);
    } catch (err) { if (id === loadId.current) setError(String(err)); }
  };
  const play = (x: number, y: number) => {
    if (!record) return;
    try { show(record.play(turn, x, y)); }
    catch (err) { setError(String(err)); }
  };
  const run = async () => {
    if (!record) return;
    const current = settings.engineSource === 'embedded'
      ? createEmbeddedClient(embeddedConfig(settings)) : new KataGoRemoteClient(settings.localEngineUrl);
    client.current = current;
    setBusy(true);
    setError('');
    try {
      const result = await current.analyze({
        ...record.at(turn), visits: settings.katagoVisits, maxTimeMs: settings.katagoMaxTimeMs,
        tuning: settings.katagoTuning, ownershipMode: 'tree', topK: 5,
      });
      if (current === client.current) setAnalysis(result);
    } catch (err) {
      if (current === client.current) setError(String(err));
    } finally {
      if (current === client.current) stop();
    }
  };
  const best = analysis?.moves[0];
  const position = record?.at(turn);
  const action = 'rounded border px-3 py-2 disabled:opacity-50';
  return <details className="mt-3 text-sm" data-native-record>
    <summary className="cursor-pointer">{t('nativeRecord.title')}</summary>
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label>{t('nativeRecord.width')} <select className="ui-input rounded p-1" value={width} onChange={e => setWidth(Number(e.target.value))}>
          {BOARD_SIZES.map(size => <option key={size}>{size}</option>)}
        </select></label>
        <label>{t('nativeRecord.height')} <select className="ui-input rounded p-1" value={height} onChange={e => setHeight(Number(e.target.value))}>
          {BOARD_SIZES.map(size => <option key={size}>{size}</option>)}
        </select></label>
        <button type="button" className={action} onClick={() => show(blankNativeRecord(width, height, settings.gameRules))}>{t('home.action.newGame')}</button>
      </div>
      <label>{t('nativeRecord.help')}
        <input className="block max-w-full py-2" type="file" accept=".sgf" onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void load(file);
          e.target.value = '';
        }} />
      </label>
      {record && position && <>
        <svg className="mx-auto max-h-72 max-w-full" role="group" aria-label={record.width + ' × ' + record.height}
          viewBox={[-0.65, -0.65, record.width + 0.3, record.height + 0.3].join(' ')} style={{ background: '#e6b96f' }}>
          {Array.from({ length: record.width }, (_, i) => <line key={i} x1={i} y1={0} x2={i} y2={record.height - 1} stroke="#563913" strokeWidth={0.035} />)}
          {position.board.map((row, y) => <g key={y}>
            <line x1={0} y1={y} x2={record.width - 1} y2={y} stroke="#563913" strokeWidth={0.035} />
            {row.map((stone, x) => stone && <circle key={x} cx={x} cy={y} r={0.47} fill={stone} stroke="#222" strokeWidth={0.02} />)}
          </g>)}
          {best && best.x >= 0 && <circle cx={best.x} cy={best.y} r={0.34} fill="#0663ad" />}
          {position.board.map((row, y) => row.map((stone, x) => !stone && (
            <rect key={y * record.width + x} x={x - 0.5} y={y - 0.5} width={1} height={1}
              className="cursor-pointer hover:fill-black/20 focus:fill-black/20" fill="transparent"
              tabIndex={0} role="button" aria-label={formatGtpMove(x, y, record.height)}
              onClick={() => play(x, y)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(x, y); }
              }} />
          )))}
        </svg>
        <div>{t(position.currentPlayer === 'black' ? 'problem.blackToPlay' : 'problem.whiteToPlay')} · {position.rules} · {position.komi}</div>
        <label>{record.width} × {record.height} · {turn} / {record.turns}
          <input type="range" className="w-full" min={0} max={record.turns} value={turn}
            onChange={e => show(record, Number(e.target.value))} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={!turn} onClick={() => show(record, turn - 1)}>{t('review.action.previous')}</button>
          <button type="button" className={action} disabled={turn === record.turns} onClick={() => show(record, turn + 1)}>{t('review.action.next')}</button>
          <button type="button" className={action} onClick={() => play(-1, -1)}>{t('nav.pass')}</button>
          <button type="button" className={action} onClick={() => {
            const blob = new Blob([record.exportLine(turn)], { type: 'application/x-go-sgf' });
            if (!downloadBlob(blob, 'line-' + record.width + 'x' + record.height + '.sgf')) setError(t('toast.downloadFailed'));
          }}>{t('library.menu.downloadSgf')}</button>
        </div>
        <button type="button" className={action} data-native-analyze onClick={busy ? stop : run}>
          {t(busy ? 'nativeRecord.stop' : 'nativeRecord.analyze')}
        </button>
        {analysis && <div aria-live="polite">
          {analysis.engineWarning && <p role="status">{analysis.engineWarning}</p>}
          <p>{t('bottomBar.b')} {(analysis.rootWinRate * 100).toFixed(1)}% · {analysis.rootScoreLead.toFixed(2)} · {analysis.rootVisits} {t('candidates.col.visits')}</p>
          {analysis.moves.map((m) => <button type="button" className="block py-1 underline" key={m.order} onClick={() => play(m.x, m.y)}>{formatGtpMove(m.x, m.y, record.height)} · {m.pv.slice(1, 7).join(' ')}</button>)}
        </div>}
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
