// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GameInfoPanel } from '../src/components/GameInfoPanel';
import { useGameStore } from '../src/store/gameStore';

const s = () => useGameStore.getState();

afterEach(cleanup);

/** The info card for a new game, opened for editing with its Edit button. */
const openEditor = () => {
  s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
  render(<GameInfoPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
};

describe('game info text fields', () => {
  it('save when the edit ends, not on every keystroke', () => {
    // setRootProperty trims, so saving each keystroke dropped a space typed at
    // the end of the text before the next letter arrived: typing "Lee Sedol"
    // stored "LeeSedol". The field holds the draft and commits on blur.
    openEditor();
    const black = screen.getByPlaceholderText('Black player') as HTMLInputElement;

    black.focus();
    let typed = '';
    for (const letter of 'Lee Sedol') {
      typed += letter;
      fireEvent.change(black, { target: { value: typed } });
      // Nothing is saved while the field is being typed in.
      expect(s().rootNode.properties?.PB?.[0] ?? '').toBe('');
    }
    expect(black.value).toBe('Lee Sedol');

    fireEvent.blur(black);
    expect(s().rootNode.properties?.PB).toEqual(['Lee Sedol']);
  });

  it('commits on Enter and drops the draft on Escape', () => {
    openEditor();
    const white = screen.getByPlaceholderText('White player') as HTMLInputElement;

    white.focus();
    fireEvent.change(white, { target: { value: 'Cho Chikun' } });
    fireEvent.keyDown(white, { key: 'Enter' });
    expect(s().rootNode.properties?.PW).toEqual(['Cho Chikun']);

    white.focus();
    fireEvent.change(white, { target: { value: 'Someone else' } });
    fireEvent.keyDown(white, { key: 'Escape' });
    expect(s().rootNode.properties?.PW).toEqual(['Cho Chikun']);
    expect(white.value).toBe('Cho Chikun');
  });
});
