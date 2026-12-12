import { usePracticeStore } from '../store/practiceStore';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { useT } from '../i18n/useT';
import { DEFAULT_PRACTICE_SET } from '../utils/practiceDailySet';

export function LessonProgress() {
  const cards = usePracticeStore(s => s.cards);
  const due = usePracticeStore(s => s.dueCount);
  const t = useT();
  const histories = cards.flatMap(c => !c.suspended && c.history ? [c.history] : []);
  if (!histories.length && !due) return null;
  return (
    <section className="lesson-progress m-4 space-y-3 rounded-xl border border-[var(--ui-border)] p-3 text-sm text-[var(--ui-text)]">
      {histories.length > 0 && <>
        <h3 className="font-semibold">{t('playOut.historyTitle')}</h3>
        <div className="grid grid-cols-3 gap-2 tabular-nums">
          {([['first', 'firstSolved', 'start'], ['follow', 'followSolved', 'follow'], ['changed', 'changedSolved', 'changed']] as const)
            .map(([total, solved, key]) => {
              const count = histories.reduce((sum, history) => sum + history[total], 0);
              const found = histories.reduce((sum, history) => sum + history[solved], 0);
              return (
                <div key={key} className="flex min-w-0 flex-col gap-1">
                  <p className="flex-1 text-xs text-[var(--ui-text-muted)]">{t(`playOut.${key}`)}</p>
                  <strong className="text-lg">{count ? `${found} / ${count}` : '—'}</strong>
                  {count > 0 && (
                    <div className="practice-position" aria-hidden="true">
                      <span style={{ width: `${100 * found / count}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </>}
      {due > 0 && <button type="button" className="min-h-11 w-full rounded-lg bg-[var(--ui-accent)] px-3 font-semibold text-[var(--ui-accent-contrast)]"
        onClick={() => useStudyDialogs.getState().requestPractice(DEFAULT_PRACTICE_SET)}>
        {t('playOut.daily')} · {Math.min(due, DEFAULT_PRACTICE_SET.size)}
      </button>}
    </section>
  );
}
