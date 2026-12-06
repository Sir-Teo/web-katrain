import { useMemo, useState } from 'react';
import { isSmallKataGoModel } from '../engine/katago/modelDefaults';
import { useGameStore } from '../store/gameStore';
import { claimLightModelNotice, dismissLightModelNotice } from '../utils/lightModelNotice';
import { getLocalStorage } from '../utils/storage';

export function AnalysisModelNotice({ modelUrl, modelName, onChooseModel, once = false, className }: {
  modelUrl: string;
  modelName?: string | null;
  onChooseModel?: () => void;
  /**
   * Show it on the first visit only, with a dismiss button. The Review
   * surfaces pass this: the card sat above Review on every visit, saying the
   * same thing each time. Settings and engine details, where someone went
   * looking for the model, always show it.
   */
  once?: boolean;
  className?: string;
}) {
  // A native KataGo loads its own network; the browser model URL is not in use.
  const usesNativeEngine = useGameStore((state) => state.settings.engineSource === 'local');
  const applies = !usesNativeEngine && isSmallKataGoModel(modelUrl, modelName);
  const firstVisit = useMemo(
    () => (once && applies ? claimLightModelNotice(getLocalStorage()) : true),
    [applies, once]
  );
  const [dismissed, setDismissed] = useState(false);
  if (!applies || !firstVisit || dismissed) return null;
  return (
    <div className={['rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 text-xs leading-relaxed text-[var(--ui-text-muted)]', className ?? ''].join(' ')} data-analysis-model-notice="true">
      <p className="font-semibold text-[var(--ui-text)]">Using the light model</p>
      <p className="mt-1">It is quick to load and good for trying the app. For serious game review, choose a stronger model; more visits alone cannot make up for it.</p>
      {(onChooseModel || once) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {onChooseModel && (
            <button type="button" className="min-h-11 rounded-md border border-[var(--ui-border)] px-3 font-semibold text-[var(--ui-accent)] hover:bg-[var(--ui-accent-soft)]" onClick={onChooseModel}>
              Choose model
            </button>
          )}
          {once && (
            <button
              type="button"
              className="min-h-11 rounded-md px-3 font-semibold text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]"
              data-analysis-model-notice-dismiss="true"
              onClick={() => {
                dismissLightModelNotice();
                setDismissed(true);
              }}
            >
              Got it
            </button>
          )}
        </div>
      )}
    </div>
  );
}
