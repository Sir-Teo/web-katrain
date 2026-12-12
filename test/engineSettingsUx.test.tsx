// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalEngineSettings } from '../src/components/LocalEngineSettings';
import { NativeConsole } from '../src/components/NativeConsole';
import { SearchTuningSettings } from '../src/components/SearchTuningSettings';
import { useGameStore } from '../src/store/gameStore';
import { engineSettingsIndex, searchSettings } from '../src/utils/settingsSearch';

const initial = useGameStore.getState().settings;
afterEach(() => {
  cleanup();
  useGameStore.getState().updateSettings(initial);
  localStorage.clear();
});

describe('engine settings', () => {
  it('links directly to the tools that the current engine can run', () => {
    const builtin = engineSettingsIndex('embedded');
    expect(searchSettings('GTP', builtin)[0]?.id).toBe('settings-console');
    expect(searchSettings('rectangular', builtin)[0]?.id).toBe('settings-study');
    expect(searchSettings('overrides', builtin)[0]?.id).toBe('settings-overrides');
    expect(searchSettings('GTP', engineSettingsIndex('browser'))[0]?.id).toBe('settings-embedded');
    expect(searchSettings('rectangular', engineSettingsIndex('local'))[0]?.id).toBe('settings-study');
  });

  it('takes an unconfigured bridge user to the URL and keeps the current engine until configured', () => {
    render(<LocalEngineSettings />);
    const browser = screen.getByRole('radio', { name: /Browser/ });
    fireEvent.keyDown(browser, { key: 'ArrowRight' });
    const url = screen.getByLabelText('Bridge URL');
    expect(url.closest('details')?.open).toBe(true);
    expect(document.activeElement).toBe(url);
    expect(browser.getAttribute('aria-checked')).toBe('true');
    fireEvent.change(url, { target: { value: 'ws://localhost:41950' } });
    fireEvent.click(screen.getByText('Use local KataGo'));
    expect(useGameStore.getState().settings.engineSource).toBe('local');
  });

  it('locates JSON errors before starting a worker and keeps each command draft', () => {
    render(<NativeConsole />);
    const editor = screen.getByLabelText('KataGo JSON') as HTMLTextAreaElement;
    const draft = '{"id":"one"}\n\n{';
    fireEvent.change(editor, { target: { value: draft } });
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
    expect(screen.getByRole('alert').textContent).toContain('line 3');
    fireEvent.click(screen.getByText('GTP'));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(editor, { target: { value: 'showboard' } });
    fireEvent.click(screen.getByText('KataGo JSON'));
    expect(editor.value).toBe(draft);
    fireEvent.click(screen.getByText('GTP'));
    expect(editor.value).toBe('showboard');
  });

  it('retains the saved tuning value for invalid numbers and incompatible probabilities', () => {
    useGameStore.getState().updateSettings({
      katagoTuning: { rootNumSymmetriesToSample: 4, humanSLRootExploreProbWeightless: .75 },
    });
    render(<SearchTuningSettings />);
    const change = (label: string, value: string) => {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
      return input.value;
    };
    expect(change('rootNumSymmetriesToSample', '9')).toBe('4');
    expect(screen.getByRole('alert').textContent).toContain('1 to 8');
    expect(change('humanSLRootExploreProbWeightful', '0.5')).toBe('');
    expect(screen.getByRole('alert').textContent).toContain('1 or less');
    change('humanSLRootExploreProbWeightful', '0.25');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(useGameStore.getState().settings.katagoTuning?.humanSLRootExploreProbWeightful).toBe(.25);
    fireEvent.click(screen.getByText('Reset search controls'));
    expect(useGameStore.getState().settings.katagoTuning).toEqual({});
  });
});
