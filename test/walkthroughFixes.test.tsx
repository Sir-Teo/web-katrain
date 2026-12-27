// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { SaveToLibraryDialog } from '../src/components/SaveToLibraryDialog';
import { useGameStore } from '../src/store/gameStore';
import type { CandidateMove } from '../src/types';
import { createLibraryFolder, createLibraryItem, nextUntitledGameName } from '../src/utils/library';
import { containerStyle, installAppStylesheets } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

beforeAll(preloadLayout, 60_000);
beforeEach(() => {
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
  localStorage.clear();
  setViewport(1280, 800);
  act(() => {
    useGameStore.getState().resetGame();
    // Else the first move or game toasts that there is no audio here.
    useGameStore.getState().updateSettings({ soundEnabled: false });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => {
    useGameStore.setState({ isAiPlaying: false, aiColor: null });
    useGameStore.getState().resetGame();
    for (let i = 0; i < 10 && useGameStore.getState().notification; i += 1) useGameStore.getState().clearNotification();
  });
});
afterAll(() => installAppStylesheets()());

const resignButton = (container: HTMLElement) => {
  const button = container.querySelector<HTMLButtonElement>('.wk-dashboard .playactions button[title="Resign"]');
  if (!button) throw new Error('no Resign button in the play actions');
  return button;
};

describe('resigning against the engine', () => {
  it('resigns for the human even while the engine is thinking', async () => {
    // Reading the side to move resigned for the engine mid-think: "White
    // resigns, B+R", a win recorded for the player who gave up.
    const app = await renderLayout();
    await settle(5);
    // The engine plays Black, and it is Black's turn: the engine is thinking.
    act(() => {
      useGameStore.setState({ isAiPlaying: true, aiColor: 'black' });
    });
    expect(useGameStore.getState().currentPlayer).toBe('black');
    act(() => resignButton(app.container).click());
    const dialog = await screen.findByRole('dialog', { name: 'Resign Game' });
    expect(within(dialog).getByText('White resigns. Black wins by resignation.')).toBeTruthy();
    act(() => within(dialog).getByRole('button', { name: /Resign as White/ }).click());
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('B+R');
  }, 30_000);

  it('does not offer to resign a game that already has its result', async () => {
    const app = await renderLayout();
    await settle(5);
    act(() => {
      useGameStore.getState().playMove(3, 3);
      useGameStore.getState().resign();
      // A step back: this node has no end state, but the game's record does.
      useGameStore.getState().navigateBack();
    });
    expect(useGameStore.getState().currentNode.endState).toBeFalsy();
    act(() => resignButton(app.container).click());
    await waitFor(() => expect(app.toasts().some((toast) => toast.message === 'This game is already over (B+R).')).toBe(true));
    expect(screen.queryByRole('dialog', { name: 'Resign Game' })).toBeNull();
    expect(useGameStore.getState().rootNode.properties?.RE?.[0]).toBe('B+R');
  }, 30_000);

  it('honors an engine resignation that arrived while the human was confirming', async () => {
    const app = await renderLayout();
    await settle(5);
    act(() => {
      // Start fresh after the last Recent game has had a chance to reopen.
      useGameStore.getState().resetGame();
      useGameStore.setState({ isAiPlaying: true, aiColor: 'black' });
    });
    act(() => resignButton(app.container).click());
    const dialog = await screen.findByRole('dialog', { name: 'Resign Game' });
    act(() => { useGameStore.getState().resign('black'); });
    act(() => within(dialog).getByRole('button', { name: /Resign as White/ }).click());
    await waitFor(() => expect(app.toasts().some((toast) => toast.message === 'This game is already over (W+R).')).toBe(true));
    expect(useGameStore.getState().rootNode.properties?.RE).toEqual(['W+R']);
    expect(screen.queryByRole('dialog', { name: 'Resign Game' })).toBeNull();
  }, 30_000);
});

describe('library dialogs', () => {
  // Unconsumed, the Enter went on to the button focus returned to and
  // reopened the dialog; a second Enter saved a duplicate game.
  it('consume the Enter that submits them: Save to Library', async () => {
    const onSave = vi.fn(() => true);
    render(
      <SaveToLibraryDialog
        open
        initialName="Game 1"
        initialFolderId={null}
        folderOptions={[]}
        onClose={() => undefined}
        onSave={onSave}
      />
    );
    let notPrevented = true;
    await act(async () => {
      notPrevented = fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
    });
    expect(onSave).toHaveBeenCalledWith('Game 1', null);
    expect(notPrevented).toBe(false);
  });

  it('consume the Enter that submits them: the Library panel\'s name dialog', async () => {
    setViewport(390, 844);
    const app = await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Library' }, { timeout: 10_000 }));
    });
    const create = await screen.findAllByRole('button', { name: 'Create new folder' }, { timeout: 10_000 });
    // Until the first read finishes the button only says "Library is still
    // loading.", and on a busy machine that read can outlast the tab switch.
    await waitFor(
      () => expect([...document.querySelectorAll('[data-library-storage-badge]')].map((badge) => badge.textContent)).not.toContain('Loading'),
      { timeout: 10_000 },
    );
    act(() => create[0]!.click());
    const dialog = await screen.findByRole('dialog', { name: 'New Folder' });
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(within(dialog).getByRole('textbox'), { key: 'Enter' });
    });
    expect(notPrevented).toBe(false);
    await waitFor(() => expect(app.toasts().some((toast) => toast.message === 'Created folder "New Folder".')).toBe(true));
    expect(screen.queryByRole('dialog', { name: 'New Folder' })).toBeNull();
  }, 30_000);

  it('number untitled games after the player\'s own, not every library item', () => {
    const famous = createLibraryFolder('Famous Games');
    const bundled = Array.from({ length: 7 }, (_, i) => createLibraryItem(`Pro game ${i}`, '(;GM[1])', famous.id));
    expect(nextUntitledGameName([famous, ...bundled])).toBe('Game 1');
    expect(nextUntitledGameName([famous, ...bundled, createLibraryItem('Game 3', '(;GM[1])')])).toBe('Game 4');
  });
});

describe('desktop move rail', () => {
  it('drops the "Move" label before a two-digit count can wrap it', async () => {
    // At a 909px board column (1280px with the sidebar open) the rail had 7px
    // to spare at move 9; the second digit wrapped it onto a second row.
    const removeSheets = installAppStylesheets();
    try {
      const app = await renderLayout();
      const label = await waitFor(() => {
        const found = app.container.querySelector('.wk-dashboard .move-counter .mc-label');
        expect(found?.textContent).toBe('Move');
        return found!;
      });
      expect(containerStyle(label, 'display', { boardcol: 909 })).toBe('none');
      expect(containerStyle(label, 'display', { boardcol: 940 })).toBe('none');
      expect(containerStyle(label, 'display', { boardcol: 1100 })).not.toBe('none');
    } finally {
      removeSheets();
    }
  }, 30_000);
});

describe('coach candidate wording', () => {
  const candidate = (x: number, y: number, pointsLost: number, order: number, scoreLead: number): CandidateMove => ({
    x, y, pointsLost, order, scoreLead, winRate: 0.5, visits: 400, prior: 0.1, pv: [],
  });

  it('says what a move costs, not how far it is behind the top candidate', () => {
    // pointsLost is measured against the position, so "0.3 points behind the
    // best move" sat beside a move 1.9 points better.
    act(() => {
      useGameStore.getState().updateSettings({ analysisExperience: 'coach' });
      const root = useGameStore.getState().rootNode;
      root.analysis = {
        rootWinRate: 0.5,
        rootScoreLead: 0.3,
        rootVisits: 1200,
        territory: Array.from({ length: 19 }, () => Array<number>(19).fill(0)),
        moves: [candidate(5, 16, 0.3, 0, 0), candidate(6, 17, 0, 1, 1.9), candidate(15, 3, 1.27, 2, -1)],
      };
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    const { container } = render(<CandidateMoveList hoveredKey={null} onHover={() => undefined} />);
    const labels = [...container.querySelectorAll('.candidate-row')].map((row) => row.getAttribute('aria-label') ?? '');
    expect(labels).toHaveLength(3);
    expect(labels[0]).toContain("costs about 0.3 points by the engine's estimate");
    expect(labels[1]).toContain("costs nothing by the engine's estimate");
    expect(labels[2]).toContain("costs about 1.3 points by the engine's estimate");
    for (const label of labels) {
      expect(label).not.toContain('behind the best move');
      expect(label).not.toContain("the engine's top choice");
    }
  });
});

describe('a clock chosen for a new game', () => {
  it('starts running with the game', async () => {
    // Every game started paused, and phones under 430px hide the only start
    // control: a "5 × 30s" game never spent a second.
    expect(useGameStore.getState().timerPaused).toBe(true);
    await renderLayout();
    await settle(5);
    act(() => screen.getAllByRole('button', { name: 'New game' })[0]!.click());
    const dialog = await screen.findByRole('dialog', { name: /New game/i });
    act(() => {
      fireEvent.change(within(dialog).getByLabelText('Play against'), { target: { value: 'none' } });
      fireEvent.change(within(dialog).getByLabelText('Time system'), { target: { value: 'byo-yomi' } });
    });
    act(() => within(dialog).getByRole('button', { name: 'Start' }).click());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /New game/i })).toBeNull());
    expect(useGameStore.getState().settings.timerByoPeriods).toBeGreaterThan(0);
    expect(useGameStore.getState().timerPaused).toBe(false);
  }, 30_000);
});
