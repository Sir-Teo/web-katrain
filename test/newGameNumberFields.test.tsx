// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraftNumberInput } from '../src/components/DraftNumberInput';
import { NewGameModal, type AiConfigValues, type GameInfoValues } from '../src/components/NewGameModal';
import { SettingsModal } from '../src/components/SettingsModal';
import { useGameStore } from '../src/store/gameStore';
import type { Player } from '../src/types';

afterEach(cleanup);

/** Clears a number field and leaves it: the blank stays while it has focus, and the owner's value returns on blur. */
function expectDraftField(input: HTMLInputElement): void {
  const shown = input.value;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '' } });
  expect(input.value, `${input.id} while cleared`).toBe('');
  fireEvent.blur(input);
  expect(input.value, `${input.id} after blur`).toBe(shown);
}

function numberFields(root: ParentNode = document): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('input[type="number"]')];
}

describe('DraftNumberInput', () => {
  it('renders the owner value as a number field', () => {
    const html = renderToStaticMarkup(<DraftNumberInput value={30} min={1} onChange={() => undefined} />);

    expect(html).toContain('type="number"');
    expect(html).toContain('value="30"');
    expect(html).toContain('min="1"');
  });

  it('shows the typed text while focused and passes on only complete numbers', () => {
    const heard: string[] = [];
    const Owner = () => {
      const [value, setValue] = React.useState(30);
      return (
        <DraftNumberInput
          aria-label="Seconds"
          min={1}
          value={value}
          onChange={(event) => {
            heard.push(event.target.value);
            // The owner clamps, as every dialog does.
            setValue(Math.max(1, Number.parseInt(event.target.value || '1', 10)));
          }}
        />
      );
    };
    render(<Owner />);
    const input = screen.getByLabelText<HTMLInputElement>('Seconds');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: '6' } });
    expect(input.value).toBe('6');
    fireEvent.change(input, { target: { value: '60' } });
    // Clamped into the field, the blank became 1 and the 60 became 160.
    expect(input.value).toBe('60');
    expect(heard).toEqual(['6', '60']);

    fireEvent.change(input, { target: { value: '0' } });
    expect(input.value).toBe('0');
    fireEvent.blur(input);
    expect(input.value).toBe('1');
  });
});

const settings = useGameStore.getState().settings;

const blankInfo: GameInfoValues = {
  blackName: '',
  whiteName: '',
  blackRank: '',
  whiteRank: '',
  event: '',
  date: '',
  place: '',
  gameName: '',
};

function renderNewGame(args: { opponent?: 'none' | Player; setup?: boolean } = {}) {
  const onStart = vi.fn();
  const aiConfig: AiConfigValues = { ...settings, opponent: args.opponent ?? 'none' };
  render(
    <NewGameModal
      onClose={() => undefined}
      onStart={onStart}
      teachModeOn={false}
      defaultKomi={6.5}
      defaultRules="japanese"
      defaultBoardSize={19}
      defaultHandicap={0}
      defaultInfo={blankInfo}
      defaultAiConfig={aiConfig}
      defaultTimerConfig={{ mode: 'byo-yomi', mainTimeMinutes: 10, byoLengthSeconds: 30, byoPeriods: 5 }}
      defaultSetupPosition={{ enabled: args.setup ?? false, untilMove: 20, targetAdvantage: 0 }}
    />,
  );
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const type = (id: string, ...steps: string[]) => {
    const input = field(id);
    fireEvent.focus(input);
    for (const value of steps) fireEvent.change(input, { target: { value } });
    return input;
  };
  const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: args.setup ? 'Generate' : 'Start' });
  const started = () => {
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
    return onStart.mock.calls[0][0] as Parameters<React.ComponentProps<typeof NewGameModal>['onStart']>[0];
  };
  return { field, type, startButton, started, onStart };
}

describe('New Game dialog', () => {
  it('uses the draft field for every clamped number', () => {
    renderNewGame({ opponent: 'white', setup: true });
    const strategy = document.getElementById('new-game-ai-strategy') as HTMLSelectElement;
    const seen = new Set<string>();

    // Each strategy shows its own fields; the clock and the setup position are open throughout.
    for (const option of [...strategy.options].map((o) => o.value)) {
      fireEvent.change(strategy, { target: { value: option } });
      for (const input of numberFields()) {
        // Komi keeps its own text draft (below).
        if (input.id === 'new-game-komi') continue;
        expectDraftField(input);
        seen.add(input.id);
      }
    }

    expect(seen.size).toBeGreaterThanOrEqual(38);
  });

  it('starts with the number typed, not one the clamp built from its keystrokes', () => {
    // Clamping into the field itself made 60 into 160 and -5 into 05.
    const dialog = renderNewGame({ opponent: 'white' });
    fireEvent.change(document.getElementById('new-game-ai-strategy')!, { target: { value: 'rank' } });

    expect(dialog.type('new-game-byo-yomi', '', '6', '60').value).toBe('60');
    expect(dialog.type('new-game-ai-rank-target', '', '-', '-5').value).toBe('-5');
    fireEvent.blur(dialog.field('new-game-ai-rank-target'));
    expect(dialog.field('new-game-ai-rank-target').value).toBe('-5');

    const start = dialog.started();
    expect(start.timerConfig.byoLengthSeconds).toBe(60);
    expect(start.aiConfig.aiRankKyu).toBe(-5);
  });

  it('flags a cleared komi instead of starting at 0', () => {
    const dialog = renderNewGame();
    const komi = dialog.type('new-game-komi', '');

    expect(komi.value).toBe('');
    expect(komi.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(komi.getAttribute('aria-describedby')!)?.textContent).toBe('Enter a komi, such as 6.5.');
    expect(dialog.startButton().disabled).toBe(true);
    expect(dialog.startButton().title).toBe('Enter a komi first');

    dialog.type('new-game-komi', '7.5');
    expect(komi.getAttribute('aria-invalid')).toBe('false');
    expect(dialog.started().komi).toBe(7.5);
  });

  it('takes the AI name off a side the AI has left', () => {
    // AI as White, then AI as Black, named both players KataGo.
    const dialog = renderNewGame();
    const opponent = document.getElementById('new-game-opponent')!;

    fireEvent.change(opponent, { target: { value: 'white' } });
    expect(dialog.field('new-game-ai-name').value).toBe('KataGo');
    expect(dialog.field('new-game-human-name').value).toBe('');

    fireEvent.change(opponent, { target: { value: 'black' } });
    expect(dialog.field('new-game-ai-name').value).toBe('KataGo');
    expect(dialog.field('new-game-human-name').value).toBe('');

    fireEvent.change(opponent, { target: { value: 'none' } });
    expect(dialog.field('new-game-black-name').value).toBe('');
    expect(dialog.field('new-game-white-name').value).toBe('');
    expect(dialog.started().info).toMatchObject({ blackName: '', whiteName: '' });
  });

  it('names the AI side after the bot picked, and not over a typed name', () => {
    const dialog = renderNewGame({ opponent: 'white' });
    const pick = (name: string) => fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!);
    pick('Ember');
    expect(dialog.field('new-game-ai-name').value).toBe('Ember');
    pick('Willow');
    expect(dialog.started().info).toMatchObject({ whiteName: 'Willow', blackName: '' });

    dialog.type('new-game-ai-name', 'My rival');
    pick('Ember');
    expect(dialog.field('new-game-ai-name').value).toBe('My rival');
  });

  it('leaves a name the player typed when the AI changes sides', () => {
    const dialog = renderNewGame({ opponent: 'white' });
    dialog.type('new-game-human-name', 'Alice');

    fireEvent.change(document.getElementById('new-game-opponent')!, { target: { value: 'none' } });
    expect(dialog.field('new-game-black-name').value).toBe('Alice');
    expect(dialog.field('new-game-white-name').value).toBe('');
  });
});

describe('Settings dialog', () => {
  it('uses the draft field for every number', () => {
    // The same clamp-into-the-field made 60 byo-yomi seconds into 160.
    const original = useGameStore.getState().settings;
    // The AI tab asks for the model manifest; there is no server here.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    render(<SettingsModal onClose={() => undefined} />);
    const seen = new Set<string>();
    const strategies = ['default', 'human', 'handicap', 'antimirror', 'rank', 'simple', 'settle', 'scoreloss', 'policy', 'weighted', 'jigo', 'pick', 'local', 'tenuki', 'territory', 'influence'] as const;
    try {
      for (const tab of ['general', 'analysis', 'ai', 'shortcuts']) {
        fireEvent.click(document.getElementById(`tab-${tab}`)!);
        // Open the collapsed groups, such as the advanced engine settings.
        for (const button of [...document.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')]) fireEvent.click(button);
        for (const strategy of tab === 'ai' ? strategies : (['default'] as const)) {
          act(() => useGameStore.getState().updateSettings({ aiStrategy: strategy, aiHandicapAutomatic: false }));
          for (const input of numberFields()) {
            expectDraftField(input);
            seen.add(input.id);
          }
        }
      }
    } finally {
      act(() => useGameStore.getState().updateSettings(original));
      vi.unstubAllGlobals();
    }

    expect(seen.size).toBeGreaterThanOrEqual(62);
  });
});
