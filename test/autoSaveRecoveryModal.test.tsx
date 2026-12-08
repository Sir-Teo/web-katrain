// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutoSaveRecoveryModal } from '../src/components/AutoSaveRecoveryModal';

const snapshot = { version: 1, savedAt: Date.UTC(2026, 5, 4, 12), sgf: '(;GM[1]SZ[19])' } as const;

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

afterEach(cleanup);

describe('AutoSaveRecoveryModal', () => {
  it('labels the recovery prompt and focuses the safer current-game action', async () => {
    const onRestore = vi.fn();
    const onDiscard = vi.fn();
    render(<AutoSaveRecoveryModal snapshot={snapshot} onRestore={onRestore} onDiscard={onDiscard} />);

    const dialog = screen.getByRole('dialog', { name: 'Restore Auto-Saved Game' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const description = document.getElementById(dialog.getAttribute('aria-describedby')!)!;
    expect(description.textContent).toContain('An unsaved game from');
    expect(description.textContent).toContain('discard the auto-save and keep the game currently on the board');

    // A forced choice: the two actions and nothing that closes it silently.
    expect(screen.getAllByRole('button').map((button) => button.textContent!.trim()))
      .toEqual(['Discard Auto-Save', 'Restore Game']);
    const restore = screen.getByRole('button', { name: 'Restore Game' });
    expect(document.activeElement).toBe(restore);

    // A menu closing behind the prompt hands focus back to its own trigger
    // just after the prompt mounts; the prompt takes it back a frame later
    // rather than leaving it on the page behind.
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    await nextFrame();
    expect(document.activeElement).toBe(restore);
    trigger.remove();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onRestore).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();

    fireEvent.click(restore);
    expect(onRestore).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard Auto-Save' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
