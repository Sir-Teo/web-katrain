import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import { HUMAN_RANKS } from '../engine/katago/searchParams';
import { normalizeTuning, tuningKeys, tuningRanges, type TuningKey } from '../engine/katago/tuning';

const shared = new Set<TuningKey>(['rootFpuReductionMax', 'rootNumSymmetriesToSample', 'humanSLRootExploreProbWeightful',
  'humanSLRootExploreProbWeightless', 'humanSLChosenMoveProp', 'aiGameTimeSeconds']);

export function SearchTuningSettings() {
  const t = useT();
  const settings = useGameStore((s) => s.settings);
  const update = useGameStore((s) => s.updateSettings);
  const tuning = settings.katagoTuning ?? {};
  const [era, black, white = black] = settings.humanSlProfile.split('_');
  const input = 'min-w-0 rounded border bg-[var(--ui-bg)] px-2 py-1';
  const controls = (local: boolean) => (
    <div className="grid gap-2 text-xs sm:grid-cols-2">
      {tuningKeys.filter((key) => shared.has(key) !== local).map((key) => {
        const [min, max, step] = tuningRanges[key];
        return <label key={key} className="flex min-w-0 flex-col gap-1">
          <span className="break-all">{key}</span>
          <input className={input} type="number" min={min} max={max} step={step}
            key={String(tuning[key])} defaultValue={tuning[key] ?? ''} placeholder={min + ' – ' + max}
            onBlur={(e) => {
              const value = e.currentTarget.valueAsNumber;
              const next = normalizeTuning({ ...tuning, [key]: value });
              e.currentTarget.value = String(next[key] ?? '');
              if (next[key] !== tuning[key]) update({ katagoTuning: next });
            }} />
        </label>;
      })}
    </div>
  );
  return <details className="mt-4 text-sm">
    <summary className="cursor-pointer">{t('settings.tuning.title')}</summary>
    <div className="mt-3 space-y-3">
      <p>{t('settings.tuning.help')}</p>
      <p>{t('settings.tuning.probabilities')}</p>
      {controls(false)}
      {settings.engineSource !== 'browser' && <><p>{t('settings.tuning.native')}</p>{controls(true)}</>}
      {era === 'proyear' && <label className="flex items-center gap-2">
        {t('humanProfile.pro', { year: '1800–2023' })}
        <input className={input} type="number" key={black} min={1800} max={2023} defaultValue={black}
          onBlur={(e) => {
            const year = e.currentTarget.valueAsNumber;
            if (Number.isInteger(year) && year >= 1800 && year <= 2023) update({ humanSlProfile: 'proyear_' + year });
            else e.currentTarget.value = black;
          }} />
      </label>}
      {(era === 'rank' || era === 'preaz') && <fieldset className="flex gap-3">
        <legend>{t('settings.tuning.ranks')}</legend>
        {[black, white].map((rank, i) => <label key={i}>
          {t(i ? 'bottomBar.w' : 'bottomBar.b')}{' '}
          <select className={input} value={rank} onChange={(e) => {
            const b = i ? black : e.target.value;
            const w = i ? e.target.value : white;
            update({ humanSlProfile: era + '_' + (b === w ? b : b + '_' + w) });
          }}>
            {HUMAN_RANKS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>)}
      </fieldset>}
      <button type="button" className="rounded border px-3 py-2" onClick={() => update({ katagoTuning: {} })}>{t('settings.tuning.reset')}</button>
    </div>
  </details>;
}
