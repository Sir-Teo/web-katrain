import React from 'react';
import { shallow } from 'zustand/shallow';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';

/**
 * One disclosure control shared by both shells. Coach keeps the review focused
 * on decisions and move quality; Pro reveals the engine's comparative data.
 */
const AnalysisExperienceToggleView: React.FC = () => {
  const t = useT();
  const { experience, updateSettings } = useGameStore(
    (state) => ({
      experience: state.settings.analysisExperience,
      updateSettings: state.updateSettings,
    }),
    shallow,
  );

  return (
    <div
      className="analysis-experience-toggle"
      role="group"
      aria-label={t('analysisDetail.label')}
      data-analysis-experience={experience}
    >
      <button
        type="button"
        className={experience === 'coach' ? 'active' : ''}
        aria-pressed={experience === 'coach'}
        title={t('analysisDetail.coachTitle')}
        onClick={() => updateSettings({ analysisExperience: 'coach' })}
      >
        {t('settings.detail.coach')}
      </button>
      <button
        type="button"
        className={experience === 'pro' ? 'active' : ''}
        aria-pressed={experience === 'pro'}
        title={t('analysisDetail.proTitle')}
        onClick={() => updateSettings({ analysisExperience: 'pro' })}
      >
        {t('settings.detail.pro')}
      </button>
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const AnalysisExperienceToggle = React.memo(AnalysisExperienceToggleView);
