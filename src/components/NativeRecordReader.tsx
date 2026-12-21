import { FiChevronDown, FiChevronLeft, FiChevronRight, FiDownload, FiFolder, FiGrid, FiLoader,
  FiMaximize2, FiMinimize2, FiPlus, FiRotateCcw, FiSkipForward, FiSquare, FiZap } from 'react-icons/fi';
import { lastMoves } from '../utils/moveHistory';
import { NativeStudyGrid } from './NativeStudyGrid';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

type Line = { record: NativeRecord; turn: number };
type Study = { line: Line; previous?: Line };
// Settings unmounts on a tab switch. Keep the study and one replaced line
// in this page's memory, without saving imported records to browser storage.
let session: Study | undefined;

export function NativeRecordReader() {
  const t = useT();
  const settings = useGameStore((s) => s.settings);
  const [study, setStudy] = useState<Study>(() => session ?? {
    line: { record: blankNativeRecord(9, 6, settings.gameRules), turn: 0 },
  });
  const {line, previous} = study;
  const {record, turn} = line;
  const [width, setWidth] = useState(record.width);
  const [height, setHeight] = useState(record.height);
  const [gridMounted, setGridMounted] = useState(false);
  const [enlarged, setEnlarged] = useState(false);
  const layout = useRef<HTMLDivElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const loadId = useRef(0);
  const [analysis, setAnalysis] = useState<KataGoAnalysisPayload>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visits, setVisits] = useState(0);
  const client = useRef<KataGoRemoteClient | ReturnType<typeof createEmbeddedClient> | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = useCallback(() => {
    if (idle.current !== null) clearTimeout(idle.current);
    idle.current = null;
    const active = client.current;
    client.current = null;
    active?.dispose();
  }, []);
  useEffect(() => () => {
    loadId.current++;
    release();
  }, [release]);
  const stop = useCallback(() => {
    release();
    setBusy(false);
  }, [release]);
  const engineKey = JSON.stringify([
    settings.engineSource === 'embedded' ? embeddedConfig(settings) : settings.localEngineUrl,
    settings.katagoVisits, settings.katagoMaxTimeMs, settings.katagoTuning,
  ]);
  useEffect(() => {
    stop();
    setAnalysis(undefined);
    setError('');
  }, [engineKey, stop]);
  const show = useCallback((next: NativeRecord, index: number, replaced: Line | undefined = previous) => {
    loadId.current++;
    // A different turn invalidates a running search. Keep an idle model
    // available for the next turn without sharing the main game's worker.
    if (idle.current === null) stop();
    setAnalysis(undefined);
    setError('');
    session = { line: {record: next, turn: index}, previous: replaced };
    setStudy(session);
  }, [previous, stop]);
  const replace = (next: NativeRecord, index = next.turns) => {
    setWidth(next.width);
    setHeight(next.height);
    setEnlarged(false);
    const hasMoves = record.turns > 0 || position.board.some(row => row.some(Boolean));
    show(next, index, hasMoves || next === previous?.record ? line : previous);
  };
  const load = async (file: File) => {
    const id = ++loadId.current;
    try {
      const text = await file.text();
      if (id !== loadId.current) return;
      const next = nativeRecord(text, settings.gameRules);
      next.at(next.turns);
      replace(next);
    } catch (err) { if (id === loadId.current) setError(err instanceof Error ? err.message : String(err)); }
  };
  const play = useCallback((x: number, y: number) => {
    try { show(record.play(turn, x, y), turn + 1, turn < record.turns ? line : previous); }
    catch { setError(t('nativeRecord.invalid')); }
  }, [line, previous, record, show, t, turn]);
  const run = async () => {
    if (idle.current !== null) clearTimeout(idle.current);
    idle.current = null;
    const current = client.current ?? (settings.engineSource === 'embedded'
      ? createEmbeddedClient(embeddedConfig(settings)) : new KataGoRemoteClient(settings.localEngineUrl));
    client.current = current;
    setVisits(0);
    setBusy(true);
    setAnalysis(undefined);
    setError('');
    try {
      const result = await current.analyze({
        ...position, visits: settings.katagoVisits, maxTimeMs: settings.katagoMaxTimeMs,
        tuning: settings.katagoTuning, ownershipMode: 'none', topK: 5,
        reportDuringSearchEveryMs: 300,
        onProgress: partial => {
          if (current === client.current) setVisits(partial.rootVisits);
        },
      });
      if (current !== client.current) return;
      setAnalysis(result);
      setBusy(false);
      // Large native networks occupy their own WASM heap. Release it even
      // when the study is left open but unused.
      idle.current = setTimeout(release, 30_000);
    } catch (err) {
      if (current !== client.current) return;
      stop();
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const position = useMemo(() => record.at(turn), [record, turn]);
  const last = lastMoves(position.moveHistory, 1)[0];
  const save = () => {
    const blob = new Blob([record.exportLine(turn)], { type: 'application/x-go-sgf' });
    if (!downloadBlob(blob, 'line-' + record.width + 'x' + record.height + '-' + turn + '.sgf')) {
      setError(t('toast.downloadFailed'));
    }
  };
  const rules = position.rules ?? settings.gameRules;
  const expand = t(enlarged ? 'nativeRecord.fit' : 'nativeRecord.enlarge');
  const coordinate = (x: number, y: number) => x < 0 ? t('nav.pass') : formatGtpMove(x, y, record.height);
  return <details className="engine-tool" data-native-record onToggle={e => {
    if (e.currentTarget.open) setGridMounted(true);
    else stop();
  }}>
    <summary id="settings-study" data-settings-search-id="settings-study"><FiGrid aria-hidden="true" />{t('nativeRecord.title')}<FiChevronDown aria-hidden="true" /></summary>
    <p className="engine-hint">{t('nativeRecord.help')}</p>
    <div className="engine-actions study-setup">
      <label>{t('nativeRecord.width')}
        <select value={width} onChange={e => setWidth(Number(e.target.value))}>
          {BOARD_SIZES.map(size => <option key={size}>{size}</option>)}
        </select>
      </label>
      <span aria-hidden="true">×</span>
      <label>{t('nativeRecord.height')}
        <select value={height} onChange={e => setHeight(Number(e.target.value))}>
          {BOARD_SIZES.map(size => <option key={size}>{size}</option>)}
        </select>
      </label>
      <button className="engine-btn" type="button" data-native-new onClick={() => replace(blankNativeRecord(width, height, settings.gameRules))}>
        <FiPlus aria-hidden="true" />{t('nativeRecord.new')}
      </button>
      <button className="engine-btn" type="button" onClick={() => filePicker.current?.click()}>
        <FiFolder aria-hidden="true" />{t('problem.openSgf')}
      </button>
      <input ref={filePicker} type="file" accept=".sgf" hidden aria-label={t('problem.openSgf')} onChange={e => {
        const file = e.target.files?.[0];
        if (file) void load(file);
        e.target.value = '';
      }} />
    </div>
    <div className="study-layout" ref={layout}>
      <div className="min-w-0">
        <div className="engine-tools-row">
          <strong className="study-turn"><span className={position.currentPlayer} />
            {t(position.currentPlayer === 'black' ? 'problem.blackToPlay' : 'problem.whiteToPlay')}
          </strong>
          <button type="button" className="engine-btn" title={expand} aria-label={expand} aria-pressed={enlarged}
            onClick={() => setEnlarged(!enlarged)}>{enlarged ? <FiMinimize2 /> : <FiMaximize2 />}</button>
        </div>
        {gridMounted && <NativeStudyGrid key={record.width + 'x' + record.height} board={position.board}
          play={play} last={last} suggestions={analysis?.moves} enlarged={enlarged} />}
        <div className="study-timeline">
          <button type="button" className="engine-btn" disabled={!turn} aria-label={t('review.action.previous')}
            onClick={() => show(record, turn - 1)}><FiChevronLeft /></button>
          <input type="range" aria-label={t('nav.moveNumber')} min={0} max={record.turns} value={turn}
            disabled={!record.turns} onChange={e => show(record, Number(e.target.value))} />
          <output>{turn} / {record.turns}</output>
          <button type="button" className="engine-btn" disabled={turn === record.turns} aria-label={t('review.action.next')}
            onClick={() => show(record, turn + 1)}><FiChevronRight /></button>
        </div>
        {turn < record.turns && <p className="engine-hint">{t('nativeRecord.branch')}</p>}
        {previous && <button type="button" className="engine-btn" data-native-restore onClick={() => replace(previous.record, previous.turn)}>
          <FiRotateCcw aria-hidden="true" />{t('nativeRecord.restore')}
        </button>}
      </div>
      <div className="min-w-0">
        <p className="engine-hint">{record.width} × {record.height} · {t(`rules.label.${rules}`)} · {t('newGame.komi')} {position.komi}
          {last && <> · {t('review.moveNumber', {number:turn})} {coordinate(last.x, last.y)}</>}
        </p>
        <div className="engine-actions">
          <button type="button" className="engine-btn primary" data-native-analyze onClick={busy ? stop : run}>
            {busy ? <FiSquare aria-hidden="true" /> : <FiZap aria-hidden="true" />}{t(busy ? 'nativeRecord.stop' : 'nativeRecord.analyze')}
          </button>
          <button type="button" className="engine-btn" data-native-pass onClick={() => play(-1, -1)}><FiSkipForward aria-hidden="true" />{t('nav.pass')}</button>
          <button type="button" className="engine-btn" onClick={save}><FiDownload aria-hidden="true" />{t('library.menu.downloadSgf')}</button>
        </div>
        {busy && <span className="engine-busy mt-3" role="status"><FiLoader aria-hidden="true" />{t('engine.activity.analyzing')}
          {visits > 0 && <span aria-live="off">{t('candidates.col.visits')} {visits} / {settings.katagoVisits}</span>}
        </span>}
        {error && <p className="engine-alert" role="alert">{error}</p>}
        {analysis && <div aria-live="polite" className="study-results">
          {analysis.engineWarning && <p className="engine-alert">{analysis.engineWarning}</p>}
          <dl>
            <div><dt>{t('nativeRecord.blackWin')}</dt><dd>{(analysis.rootWinRate * 100).toFixed(1)}%</dd></div>
            <div><dt>{t('graph.score')}</dt><dd>{analysis.rootScoreLead === 0 ? '0' :
              t(analysis.rootScoreLead > 0 ? 'analysis.lead.black' : 'analysis.lead.white', {points: Math.abs(analysis.rootScoreLead).toFixed(1)})}</dd></div>
            <div><dt>{t('candidates.col.visits')}</dt><dd>{analysis.rootVisits}</dd></div>
          </dl>
          <p className="engine-hint">{t('nativeRecord.suggestions')}</p>
          {analysis.moves.map((m, index) => <button type="button" key={m.order} onClick={() => {
            play(m.x, m.y);
            layout.current?.querySelector<SVGRectElement>('[role="gridcell"][tabindex="0"]')?.focus({ preventScroll: true });
            layout.current?.scrollIntoView({block: 'nearest'});
          }}>
            <span>{index + 1}</span><strong>{coordinate(m.x, m.y)}</strong>
            <small>{m.pv.slice(1, 7).join(' ')}</small>
          </button>)}
        </div>}
      </div>
    </div>
  </details>;
}
