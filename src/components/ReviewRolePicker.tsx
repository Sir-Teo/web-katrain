import { useState } from 'react';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';
import { changeReviewRole } from '../store/reviewResults';
import { reviewGameKey } from '../utils/reviewGameTree';
import { reviewRole, type ReviewRole } from '../utils/reviewRole';
import type { ReviewSummary } from '../utils/reviewSummary';

export function ReviewRolePicker({ summary }: { summary?: ReviewSummary }) {
  const t = useT();
  const root = useGameStore(s => s.rootNode);
  const key = summary?.key ?? reviewGameKey(root);
  const [choice, setChoice] = useState<{ key: string; role: ReviewRole } | null>(null);
  const role = choice?.key === key ? choice.role : summary ? summary.studentSide ?? 'study' : reviewRole(root);
  return (
    <label className="flex min-w-0 items-center justify-between gap-2 text-xs text-[var(--ui-text-muted)]">
      <span className="truncate" title={summary?.title}>{summary?.title ?? t('playOut.role')}</span>
      <select className="min-h-11 max-w-[62%] rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 text-[var(--ui-text)] desktop-shell:min-h-8"
        data-review-role="true" value={role} onChange={event => {
          const next = event.target.value as ReviewRole;
          setChoice({ key, role: next });
          const state = useGameStore.getState();
          const onBoard = reviewGameKey(state.rootNode) === key;
          void changeReviewRole(key, next, onBoard ? state : null);
          if (!summary && state.guidedReview?.phase === 'summary') {
            state.setGuidedReviewOptions({ player: next === 'study' ? 'all' : next });
          }
        }}>
        <option value="study">{t('playOut.study')}</option>
        <option value="black">{t('playOut.black')}</option>
        <option value="white">{t('playOut.white')}</option>
      </select>
    </label>
  );
}
