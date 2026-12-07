import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FirstRunChooserView } from '../src/components/FirstRunChooser';
import { SettingsModal } from '../src/components/SettingsModal';
import { FIRST_RUN_OPTIONS, getFirstRunOptionText } from '../src/utils/firstRun';
import { layoutSource } from './helpers/sourceFiles';

const noop = () => undefined;

describe('FirstRunChooser', () => {
  it('asks once, as a labelled modal dialog, with the four answers and a Skip', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} />);

    expect(html).toContain('data-first-run-chooser="first-run"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="first-run-title"');
    expect(html).toContain('aria-describedby="first-run-description"');
    expect(html).toContain('Welcome to Web KaTrain');
    for (const option of FIRST_RUN_OPTIONS) {
      expect(html).toContain(`data-first-run-choice="${option.choice}"`);
      expect(html).toContain(getFirstRunOptionText(option.choice).title);
    }
    expect(html).toContain('New to Go');
    expect(html).toContain('I know the rules');
    expect(html).toContain('Kyu player');
    expect(html).toContain('Dan player');
    expect(html).toContain('data-first-run-skip="true"');
    expect(html).toContain('>Skip</button>');
    expect(html).toContain('aria-label="Skip the welcome question"');
    expect(html).toContain('Skip keeps the full layout.');
  });

  it('reads as Cancel when reopened, since leaving changes nothing', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} reopened />);

    expect(html).toContain('data-first-run-chooser="reopened"');
    expect(html).toContain('Choose your level');
    expect(html).not.toContain('Welcome to Web KaTrain');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('aria-label="Close without changing anything"');
  });

  it('gives every control a comfortable target', () => {
    const html = renderToStaticMarkup(<FirstRunChooserView onChoose={noop} onSkip={noop} />);
    const buttons = html.match(/<button[^>]*>/g) ?? [];

    expect(buttons).toHaveLength(FIRST_RUN_OPTIONS.length + 2);
    for (const button of buttons) {
      // ui-control is the shared icon-button size: 34px at its smallest, 44px
      // on a coarse pointer. min-h-11 is 44px; min-h-14 is the answer cards.
      expect(button).toMatch(/min-h-1[14]|ui-control/);
    }
  });

  it('is offered again from Settings and the command palette', () => {
    const layout = layoutSource();
    const settingsModal = readFileSync('src/components/SettingsModal.tsx', 'utf8');

    expect(layout).toContain("id: 'choose-level'");
    // The decision is recorded for the next load whatever it was.
    expect(layout).toContain('firstRunAnswerToRecord(firstRunDecision, readFirstRunAnswer())');
    expect(layout).toContain("setFirstRunChooser('reopened')");
    expect(settingsModal).toContain('onChooseLevel');
    const settingsHtml = renderToStaticMarkup(<SettingsModal onClose={noop} onChooseLevel={noop} />);
    expect(settingsHtml).toContain('Choose your level again');
  });
});
