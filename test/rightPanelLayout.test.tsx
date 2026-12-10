// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { RightPanel } from '../src/components/layout/RightPanel';
import { defaultUiState, type UiMode, type UiState } from '../src/components/layout/types';
import type { MobileTab } from '../src/components/layout/mobileTabs';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';

/*
 * RightPanel on its own, against the real store: Layout renders it only for
 * the phone shell (`isMobile`), and the desktop branch is what it renders
 * without that prop.
 */

type Panels = UiState['panels'][UiMode];

function Panel({ isMobile = false, tab, panels }: { isMobile?: boolean; tab?: MobileTab; panels?: Partial<Panels> }) {
  const currentNode = useGameStore((s) => s.currentNode);
  const rootNode = useGameStore((s) => s.rootNode);
  const currentPlayer = useGameStore((s) => s.currentPlayer);
  const isInsertMode = useGameStore((s) => s.isInsertMode);
  const [mode, setMode] = useState<UiMode>('play');
  const [modePanels, setModePanels] = useState<Panels>(() => ({ ...defaultUiState().panels.play, ...panels }));
  const store = () => useGameStore.getState();
  return (
    <RightPanel
      open
      onClose={() => undefined}
      isMobile={isMobile}
      activeMobileTab={tab}
      mode={mode}
      setMode={setMode}
      modePanels={modePanels}
      analysisControls={defaultUiState().analysisControls.play}
      updatePanels={(partial) => setModePanels((current) => ({ ...current, ...(typeof partial === 'function' ? partial(current) : partial) }))}
      updateControls={() => undefined}
      rootNode={rootNode}
      isGameAnalysisRunning={false}
      gameAnalysisType={null}
      gameAnalysisDone={0}
      gameAnalysisTotal={0}
      startQuickGameAnalysis={() => undefined}
      startFastGameAnalysis={() => undefined}
      stopGameAnalysis={() => undefined}
      clearAnalysisCache={() => undefined}
      analysisCacheSize={0}
      onOpenGameAnalysis={() => undefined}
      onOpenGameReport={() => undefined}
      currentPlayer={currentPlayer}
      navigateStart={() => store().navigateStart()}
      navigateEnd={() => store().navigateEnd()}
      switchBranch={(direction) => store().switchBranch(direction)}
      switchToBranchIndex={(index) => store().switchToBranchIndex(index)}
      undoToBranchPoint={() => store().undoToBranchPoint()}
      undoToMainBranch={() => store().undoToMainBranch()}
      makeCurrentNodeMainBranch={() => store().makeCurrentNodeMainBranch()}
      isInsertMode={isInsertMode}
      toast={() => undefined}
      hoveredCandidateKey={null}
      onHoverCandidate={() => undefined}
      engineDot=""
      engineMeta=""
      engineMetaTitle={undefined}
      engineStatus="idle"
      engineError={null}
      engineBackend={null}
      engineModelLabel={null}
      requestedBackend="auto"
      modelUrl=""
      statusText=""
      lockAiDetails={false}
      currentNode={currentNode}
    />
  );
}

const open = (sgf: string) => act(() => useGameStore.getState().loadGame(parseSgf(sgf)));
const SIX_MOVES = '(;GM[1]SZ[19];B[pd];W[dd];B[pp];W[dp];B[qj];W[cj])';
const BRANCHED = '(;GM[1]SZ[19];B[pd](;W[dd];B[pp])(;W[dp])(;W[pp]))';

const header = () => document.querySelector<HTMLElement>('.mobile-panel-header')!;
const listRows = () => [...document.querySelectorAll<HTMLButtonElement>('.move-tree-list-split > button, .divide-y > button')];
const sectionTitles = () =>
  [...document.querySelectorAll('.panel-section')].map((section) => section.querySelector('.panel-section-title')?.textContent?.trim() ?? '');

let removeSheets: () => void = () => undefined;
beforeEach(() => {
  localStorage.clear();
  removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
});
afterEach(() => {
  cleanup();
  removeSheets();
  vi.restoreAllMocks();
  act(() => useGameStore.getState().resetGame());
});
// Back to a desktop window with a mouse.
afterAll(() => installAppStylesheets()());

describe('RightPanel layout', () => {
  it('keeps bottom content from ending flush against the viewport', () => {
    render(<Panel isMobile tab="info" />);
    const scroller = header().nextElementSibling!;
    expect(scroller.className.split(/\s+/)).toEqual(expect.arrayContaining(['overflow-y-auto', 'overscroll-contain', 'pb-3']));
  });

  it('puts review actions ahead of game metadata on mobile', () => {
    render(<Panel isMobile tab="info" />);
    const phone = sectionTitles().filter(Boolean);
    expect(phone.at(-1)).toMatch(/^Game Info/);
    expect(phone.findIndex((title) => title.startsWith('Game Info'))).toBe(phone.length - 1);
    expect(phone.findIndex((title) => title.startsWith('Comment'))).toBeLessThan(phone.length - 1);
    cleanup();

    // The desktop keeps the familiar document order.
    render(<Panel />);
    expect(sectionTitles()[0]).toMatch(/^Game Info/);
  });

  it('uses the same Review workspace name as the mobile navigation', () => {
    render(<Panel />);
    const strip = document.querySelector<HTMLElement>('.panel-tab-strip')!;
    expect(within(strip).getAllByRole('button').map((tab) => tab.textContent?.trim())).toEqual(['Play', 'Review']);
    cleanup();

    render(<Panel isMobile tab="info" />);
    expect(header().querySelector('.mobile-panel-title')?.textContent).toBe('Review');
  });

  it('keeps the standalone mobile tree open without repeating its workspace title', () => {
    open(SIX_MOVES);
    // Even with the tree section folded in the saved panel state.
    render(<Panel isMobile tab="tree" panels={{ treeOpen: false }} />);
    expect(sectionTitles()).not.toContain('Game Tree');
    expect(listRows().length).toBe(7);
    // Its view toggle rides in the panel header, not in a section header.
    const controls = header().querySelector<HTMLElement>('.mobile-tree-header-controls')!;
    expect(within(controls).getByRole('group', { name: 'Game tree view' })).toBeTruthy();
    // No spacer pushes a toolbar apart: there is no band at all without branches.
    expect(document.querySelector('.panel-toolbar')).toBeNull();
    cleanup();

    render(<Panel panels={{ treeOpen: false }} />);
    expect(screen.getByText('Game Tree')).toBeTruthy();
    expect(listRows()).toHaveLength(0);
  });

  it('centers the current move and keeps list rows tappable on mobile', async () => {
    open(SIX_MOVES);
    act(() => useGameStore.getState().navigateEnd());
    const centred = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {});
    render(<Panel isMobile tab="tree" />);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    const current = listRows().find((row) => row.getAttribute('aria-current') === 'true');
    expect(current?.textContent).toContain('C10');
    const centredOn = centred.mock.calls.flatMap((args, index) => (args[0] && (args[0] as ScrollIntoViewOptions).block === 'center' ? [centred.mock.contexts[index]] : []));
    expect(centredOn).toEqual([current]);
    for (const row of listRows()) expect(row.className.split(/\s+/)).toContain('min-h-11');
    cleanup();
    centred.mockClear();

    // The Review tab has no list to centre.
    render(<Panel isMobile tab="info" />);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(centred).not.toHaveBeenCalled();
  });

  it('lays the mobile move list out two moves per row', () => {
    open(SIX_MOVES);
    render(<Panel isMobile tab="tree" />);
    const list = document.querySelector<HTMLElement>('.move-tree-list-split')!;
    expect(computed(list, 'display')).toBe('grid');
    expect(computed(list, 'grid-template-columns')).toBe('1fr 1fr');
    // Move-less nodes would flip the black-left/white-right rhythm of the split.
    const [root, ...moves] = listRows();
    expect(computed(root!, 'grid-column')).toBe('1 / -1');
    expect(moves.map((row) => computed(row, 'grid-column'))).toEqual(['1', '2', '1', '2', '1', '2']);
    cleanup();

    act(() => useGameStore.getState().resetGame());
    render(<Panel isMobile tab="tree" />);
    const empty = document.querySelector<HTMLElement>('[data-move-tree-empty-state="true"]')!;
    expect(empty.textContent).toContain('No moves yet');
    expect(computed(empty, 'grid-column')).toBe('1 / -1');
  });

  it('packs the mobile move list at the top instead of stretching short games', () => {
    // The list wrapper is min-h-full, so the grid default (align-content:
    // stretch) blew a six-move game's 44px rows up to 166px each.
    open(SIX_MOVES);
    render(<Panel isMobile tab="tree" />);
    expect(computed(document.querySelector('.move-tree-list-split')!, 'align-content')).toBe('start');
  });

  it('drops the redundant labels that pushed the tree clock off phone screens', () => {
    // Tree is the only tab whose header also carries navigation, the view
    // toggle and the clock, so it is the only one that sheds the labels.
    open(SIX_MOVES);
    render(<Panel isMobile tab="tree" />);
    expect(header().dataset.mobilePanelTab).toBe('tree');
    expect(computed(header().querySelector('.mobile-panel-title')!, 'display')).toBe('none');
    expect(computed(header().querySelector('.mobile-panel-back-label')!, 'display')).toBe('none');
    cleanup();

    // ...and it is the only one: on a 320px phone the Review panel keeps
    // its name, which measures 120px clear there.
    removeSheets();
    removeSheets = installAppStylesheets({ viewport: { width: 320, height: 640 }, touch: true });
    render(<Panel isMobile tab="info" />);
    expect(header().dataset.mobilePanelTab).toBe('info');
    expect(computed(header().querySelector('.mobile-panel-title')!, 'display')).not.toBe('none');
    expect(computed(header().querySelector('.mobile-panel-back-label')!, 'display')).not.toBe('none');
  });

  it('uses strict integer draft parsing for branch number edits', () => {
    open(BRANCHED);
    act(() => {
      useGameStore.getState().navigateStart();
      useGameStore.getState().navigateForward();
      useGameStore.getState().navigateForward();
    });
    render(<Panel isMobile tab="tree" />);
    const chip = () => screen.getByTitle('Set branch number');
    expect(chip().textContent).toContain('1/3');
    const typeBranch = (draft: string) => {
      act(() => chip().click());
      const input = screen.getByRole('spinbutton', { name: 'Branch number' });
      act(() => {
        fireEvent.change(input, { target: { value: draft } });
      });
      act(() => {
        fireEvent.blur(input);
      });
    };
    // "2.5" read as branch 2.
    typeBranch('2.5');
    expect(chip().textContent).toContain('1/3');
    typeBranch('3');
    expect(chip().textContent).toContain('3/3');
    expect(useGameStore.getState().currentNode.move).toMatchObject({ x: 15, y: 15, player: 'white' });
  });

  it('does not present dead tree navigation actions', () => {
    open(SIX_MOVES);
    render(<Panel isMobile tab="tree" />);
    const toStart = () => screen.getByRole('button', { name: /^To start/ });
    const toEnd = () => screen.getByRole('button', { name: /^To end/ });
    // The two move-navigation buttons ride in the phone header's spare width.
    expect(header().contains(toStart())).toBe(true);
    act(() => useGameStore.getState().navigateEnd());
    expect(toEnd().hasAttribute('disabled')).toBe(true);
    expect(toStart().hasAttribute('disabled')).toBe(false);
    act(() => toStart().click());
    expect(useGameStore.getState().currentNode.parent).toBeNull();
    expect(toStart().hasAttribute('disabled')).toBe(true);
    expect(toEnd().hasAttribute('disabled')).toBe(false);
    // ...and the band only earns its 57px once it carries branch controls.
    expect(document.querySelector('.panel-toolbar')).toBeNull();
    cleanup();

    act(() => useGameStore.getState().resetGame());
    render(<Panel isMobile tab="tree" />);
    // A lone root: nothing to navigate, so no buttons at all.
    expect(screen.queryByRole('button', { name: /^To start/ })).toBeNull();
    cleanup();

    open(BRANCHED);
    act(() => {
      useGameStore.getState().navigateStart();
      useGameStore.getState().navigateForward();
      useGameStore.getState().navigateForward();
    });
    render(<Panel isMobile tab="tree" />);
    const band = document.querySelector<HTMLElement>('.panel-toolbar')!;
    expect(within(band).getByTitle(/^Previous branch/).className).toBe('panel-icon-button');
    // The navigation stays in the header, once, and no spacer splits the band.
    expect(screen.getAllByRole('button', { name: /^To start/ })).toHaveLength(1);
    expect(band.querySelector('.flex-1')).toBeNull();
    // Make main is offered off the main line, judged over the whole path.
    const makeMain = () => within(band).getByTitle(/^Make main branch/);
    expect(makeMain().className).toBe('hidden');
    act(() => useGameStore.getState().switchToBranchIndex(2));
    expect(makeMain().className).toBe('panel-icon-button');
    cleanup();

    // On the desktop panel the band carries the navigation instead, and
    // hides the branch actions while there are no branches.
    open(SIX_MOVES);
    render(<Panel />);
    const desktopBand = document.querySelector<HTMLElement>('.panel-toolbar')!;
    expect(within(desktopBand).getByRole('button', { name: /^To start/ })).toBeTruthy();
    expect(within(desktopBand).getByTitle(/^Previous branch/).className).toBe('hidden');
  });

  it('uses current-line step numbers for setup-only positions', () => {
    // A setup step (stones added, no move) is a step on the line: the move
    // after it is step 2, though it is the first entry in moveHistory.
    open('(;GM[1]SZ[19];AB[dd];B[pd])');
    act(() => useGameStore.getState().navigateEnd());
    expect(useGameStore.getState().currentNode.gameState.moveHistory).toHaveLength(1);
    render(<Panel isMobile tab="info" />);
    const summary = screen.getByTitle('Black played Q16');
    expect(summary.textContent).toBe('B · 2 · Q16');
    cleanup();

    render(<NotesPanel showInfo detailed={false} showNotes={false} />);
    expect(screen.getByText(/^Move 2: B Q16/)).toBeTruthy();
    cleanup();

    render(<Panel isMobile tab="tree" />);
    expect(listRows().map((row) => row.textContent?.trim())).toEqual(['Initial position', 'Setup 1', '2BQ16']);
  });

  it('names the move-list root once instead of rendering placeholder columns', () => {
    open(SIX_MOVES);
    render(<Panel isMobile tab="tree" />);
    const root = listRows()[0]!;
    expect(root.textContent).toBe('Initial position');
    expect(root.children).toHaveLength(1);
  });

  it('marks the current move for assistive tech, not just with colour', () => {
    // Both move lists highlighted the current entry with background and text
    // colour alone, so in a list of a few hundred identically-named buttons a
    // screen reader had no way to say which one you were on.
    open('(;GM[1]SZ[19];B[pd]C[first];W[dd];B[pp]C[third])');
    act(() => useGameStore.getState().navigateEnd());
    localStorage.setItem('web-katrain:notes_list_open:v1', 'true');
    render(<Panel isMobile tab="tree" />);
    const current = listRows().filter((row) => row.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toContain('Q4');
    expect(current[0]!.className).toContain('bg-[var(--ui-accent-soft)]');
    cleanup();

    render(<Panel isMobile tab="info" />);
    const noted = [...document.querySelectorAll<HTMLButtonElement>('button[title="Jump to noted move"]')];
    expect(noted).toHaveLength(2);
    expect(noted.map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true']);
    expect(noted[1]!.className).toContain('bg-[var(--ui-accent-soft)]');
    cleanup();

    // The SVG tree marks its own current node the same way.
    render(<Panel />);
    act(() => screen.getByRole('button', { name: 'Tree view' }).click());
    const nodes = [...document.querySelectorAll('[data-move-tree-node="true"]')];
    expect(nodes.filter((node) => node.getAttribute('aria-current') === 'true')).toHaveLength(1);
  });
});
