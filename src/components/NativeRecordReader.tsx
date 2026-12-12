import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import { embeddedConfig } from '../engine/katago/embeddedConfig';
import { createEmbeddedClient } from '../engine/katago/embeddedEngine';
import { KataGoRemoteClient } from '../engine/katago/remoteClient';
import type { KataGoAnalysisPayload } from '../engine/katago/types';
import { nativeRecord } from '../utils/nativeRecord';
import { formatGtpMove } from '../lib/gtp';

export function NativeRecordReader() {
  const t = useT();
  const settings = useGameStore((s) => s.settings);
  const [record, setRecord] = useState<ReturnType<typeof nativeRecord>>();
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
  const load = async (file: File) => {
    stop();
    setAnalysis(undefined);
    setError('');
    setRecord(undefined);
    try {
      const next = nativeRecord(await file.text(), settings.gameRules);
      next.at(next.turns);
      setTurn(next.turns);
      setRecord(next);
    } catch (err) { setError(String(err)); }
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
  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer">{t('nativeRecord.title')}</summary>
    <div className="mt-3 space-y-2">
      <label>{t('nativeRecord.help')}
        <input className="block max-w-full py-2" type="file" accept=".sgf" onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void load(file);
          e.target.value = '';
        }} />
      </label>
      {record && <>
        <svg className="mx-auto max-h-72 max-w-full" role="img" aria-label={record.width + ' × ' + record.height}
          viewBox={[-0.65, -0.65, record.width + 0.3, record.height + 0.3].join(' ')} style={{ background: '#e6b96f' }}>
          {Array.from({ length: record.width }, (_, i) => <line key={i} x1={i} y1={0} x2={i} y2={record.height - 1} stroke="#563913" strokeWidth={0.035} />)}
          {record.at(turn).board.map((row, y) => <g key={y}>
            <line x1={0} y1={y} x2={record.width - 1} y2={y} stroke="#563913" strokeWidth={0.035} />
            {row.map((stone, x) => stone && <circle key={x} cx={x} cy={y} r={0.47} fill={stone} stroke="#222" strokeWidth={0.02} />)}
          </g>)}
          {best && best.x >= 0 && <circle cx={best.x} cy={best.y} r={0.34} fill="#0663ad" />}
        </svg>
        <label>{record.width} × {record.height} · {turn} / {record.turns}
          <input type="range" className="w-full" min={0} max={record.turns} value={turn}
            onChange={(e) => { stop(); setAnalysis(undefined); setTurn(Number(e.target.value)); }} />
        </label>
        <button type="button" className="rounded border px-3 py-2" onClick={busy ? stop : run}>
          {t(busy ? 'nativeRecord.stop' : 'nativeRecord.analyze')}
        </button>
        {analysis && <div aria-live="polite">
          {analysis.engineWarning && <p role="status">{analysis.engineWarning}</p>}
          <p>{t('bottomBar.b')} {(analysis.rootWinRate * 100).toFixed(1)}% · {analysis.rootScoreLead.toFixed(2)} · {analysis.rootVisits} {t('candidates.col.visits')}</p>
          {analysis.moves.map((m) => <p key={m.order}>{formatGtpMove(m.x, m.y, record.height)} · {m.pv.slice(1, 7).join(' ')}</p>)}
        </div>}
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
