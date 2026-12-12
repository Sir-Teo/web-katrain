import { useState } from 'react';
import { FiChevronDown, FiRotateCcw, FiSettings } from 'react-icons/fi';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import { HUMAN_RANKS } from '../engine/katago/searchParams';
import { tuningKeys, tuningRanges, type TuningKey } from '../engine/katago/tuning';

const shared = new Set<TuningKey>(['rootFpuReductionMax', 'rootNumSymmetriesToSample', 'humanSLRootExploreProbWeightful',
  'humanSLRootExploreProbWeightless', 'humanSLChosenMoveProp', 'aiGameTimeSeconds']);

export function SearchTuningSettings() {
  const t = useT();
  const settings = useGameStore((s) => s.settings);
  const update = useGameStore((s) => s.updateSettings);
  const tuning = settings.katagoTuning ?? {};
  const [era, black, white = black] = settings.humanSlProfile.split('_');
  const [invalid, setInvalid] = useState<{key: TuningKey; sum: boolean}>();
  const isNative = settings.engineSource !== 'browser';
  const input = 'min-w-0 rounded border bg-[var(--ui-bg)] px-2 py-1';
  const controls = (human: boolean) => (
    <div className="engine-field-grid">
      {tuningKeys.filter(key => (isNative || shared.has(key)) && key.startsWith('humanSL') === human).map(key => {
        const [min, max, step] = tuningRanges[key];
        const id = 'tuning-' + key;
        return <div key={key}>
          <label htmlFor={id}>
            <span>{key === 'aiGameTimeSeconds' ? t('settings.tuning.time') : key}</span>
            <input id={id} type="number" aria-describedby={invalid?.key === key ? id + '-error' : undefined} min={min} max={max} step={step}
              key={String(tuning[key])} defaultValue={tuning[key] ?? ''} placeholder={min + ' – ' + max}
              aria-invalid={invalid?.key === key} onChange={() => setInvalid(undefined)}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              onBlur={e => {
                const field = e.currentTarget;
                const value = field.valueAsNumber;
                const next = { ...tuning };
                if (!field.value && !field.validity.badInput) delete next[key];
                else if (!Number.isFinite(value) || value < min || value > max || (step === 1 && !Number.isInteger(value))) {
                  field.value = String(tuning[key] ?? '');
                  setInvalid({ key, sum: false });
                  return;
                } else next[key] = value;
                if (key.includes('ExploreProb')) {
                  const pair = key.endsWith('Weightless') ? key.replace(/Weightless$/, 'Weightful') : key.replace(/Weightful$/, 'Weightless');
                  if ((next[key] ?? 0) + (next[pair as TuningKey] ?? 0) > 1) {
                    field.value = String(tuning[key] ?? '');
                    setInvalid({ key, sum: true });
                    return;
                  }
                }
                setInvalid(undefined);
                if (next[key] !== tuning[key]) update({ katagoTuning: next });
              }} />
          </label>
          {invalid?.key === key && <p id={id + '-error'} role="alert" className="engine-alert">{invalid.sum
              ? t('settings.tuning.sum') : t('settings.tuning.range', {min, max})}</p>}
        </div>;
      })}
    </div>
  );
  return <details className="engine-tool">
    <summary id="settings-tuning" data-settings-search-id="settings-tuning"><FiSettings aria-hidden="true" />{t('settings.tuning.title')}<FiChevronDown aria-hidden="true" /></summary>
    <div className="space-y-3">
      <p className="engine-hint">{t('settings.tuning.help')}</p>
      {isNative && <p className="engine-hint">{t('settings.tuning.native')}</p>}
      {controls(false)}
      <h4 className="font-semibold">{t('settings.tuning.human')}</h4>
      <p className="engine-hint">{t('settings.tuning.probabilities')}</p>
      {controls(true)}
      {era === 'proyear' && <label className="flex items-center gap-2">
        {t('humanProfile.pro', { year: '1800–2023' })}
        <input className={input} type="number" key={black} min={1800} max={2023} defaultValue={black}
          onBlur={(e) => {
            const year = e.currentTarget.valueAsNumber;
            if (Number.isInteger(year) && year >= 1800 && year <= 2023) update({ humanSlProfile: 'proyear_' + year });
            else e.currentTarget.value = black;
          }} />
      </label>}
      {(era === 'rank' || era === 'preaz') && <fieldset className="flex flex-wrap gap-3">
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
      <button type="button" className="engine-btn" disabled={!Object.keys(tuning).length && !invalid} onClick={() => { setInvalid(undefined); update({ katagoTuning: {} }); }}><FiRotateCcw aria-hidden="true" />{t('settings.tuning.reset')}</button>
    </div>
  </details>;
}
