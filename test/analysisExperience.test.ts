import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readEnglishSource } from './helpers/englishSource';
import { storeSource } from './helpers/sourceFiles';

describe('analysis experience disclosure', () => {
  it('shares one persisted Coach and Pro choice across desktop and mobile shells', () => {
    const toggle = readEnglishSource('src/components/AnalysisExperienceToggle.tsx');
    const desktop = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    const mobile = readFileSync('src/components/layout/RightPanel.tsx', 'utf8');
    const store = storeSource();

    expect(toggle).toContain("updateSettings({ analysisExperience: 'coach' })");
    expect(toggle).toContain("updateSettings({ analysisExperience: 'pro' })");
    expect(toggle).toContain('aria-label="Analysis detail"');
    expect(desktop).toContain('<AnalysisExperienceToggle />');
    expect(mobile).toContain('actions: <AnalysisExperienceToggle />');
    expect(store).toContain("analysisExperience: 'coach'");
  });

  it('rejects corrupt stored disclosure values', () => {
    const store = storeSource();
    expect(store).toContain("experience !== 'coach' && experience !== 'pro'");
  });
});
