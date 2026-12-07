import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { getBranchInfo, isOnMainLine } from '../src/utils/branchNavigation';
import { selectIsOnMainLine, selectSwingSummary } from '../src/store/derivedSelectors';
import { layoutSource } from './helpers/sourceFiles';

const read = (path: string) => readFileSync(path, 'utf8');

describe('isOnMainLine', () => {
  it('looks at every fork on the way up, not only the nearest', () => {
    useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc];W[gg])(;B[ee](;W[cc])(;W[gg])))'));
    const root = useGameStore.getState().rootNode;
    const offMain = root.children[1]!.children[0]!; // W[cc] under B[ee]

    // First at its own fork, yet off the main line at the root.
    expect(getBranchInfo(offMain).currentIndex).toBe(1);
    expect(isOnMainLine(offMain)).toBe(false);
    expect(isOnMainLine(root.children[0]!.children[0]!)).toBe(true);
    expect(isOnMainLine(root)).toBe(true);
  });

  it('decides where Make main branch is offered', () => {
    expect(read('src/components/layout/RightPanel.tsx')).toContain("const promoteBranchActionClass = isMainLine ? 'hidden' : 'panel-icon-button';");
    const dashboard = read('src/components/dashboard/DesktopDashboard.tsx');
    // Read from the store rather than off a node passed down: promoting a line
    // reorders children in place, and the dashboard no longer re-renders for
    // every change to the tree.
    expect(dashboard).toContain('const onMainLine = useGameStore(selectIsOnMainLine);');
    expect(dashboard).toContain('{!onMainLine ? (');
    useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9](;B[cc])(;B[ee]))'));
    const store = useGameStore.getState();
    store.jumpToNode(store.rootNode.children[1]!);
    expect(selectIsOnMainLine(useGameStore.getState())).toBe(false);
    useGameStore.getState().makeCurrentNodeMainBranch();
    expect(selectIsOnMainLine(useGameStore.getState())).toBe(true);
    const layout = layoutSource();
    expect(layout).toContain("disabledReason: isOnMainLine(currentNode) ? 'Current line is already main' : undefined,");
    expect(layout).toContain("disabledReason: isOnMainLine(currentNode) ? 'Already on the main branch' : undefined,");
  });
});

describe('desktop dashboard', () => {
  it('refuses navigation while inserting, as the keyboard does', () => {
    const layout = layoutSource();
    const dashboard = layout.slice(layout.indexOf('<DesktopDashboard'), layout.indexOf('onLessons=', layout.indexOf('<DesktopDashboard')));

    for (const prop of ['navigateForward', 'navigateStart', 'navigateEnd', 'navigateToMove', 'switchBranch', 'undoToBranchPoint', 'makeCurrentNodeMainBranch']) {
      expect(dashboard, prop).toContain(`${prop}={insertGuarded(${prop})}`);
    }
    expect(dashboard).toContain('jumpForward={insertGuarded(() => jumpForward(10))}');
  });

  it('scrolls the tree inside its own scroller so Center current move works', () => {
    const css = read('src/components/dashboard/dashboard.css');

    expect(css).toContain('.wk-dashboard .tree-region { padding: 8px 10px; overflow: hidden; }');
    expect(css).toContain('.wk-dashboard .tree-region .move-tree-shell { max-height: 224px; }');
  });

  it('recomputes the Swing tooltip when analysis lands on the same node', () => {
    const source = read('src/components/dashboard/DesktopDashboard.tsx');
    expect(source).toContain('summarizeSwing(state.currentNode, state.settings.analysisSwingCompare');

    useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9];B[cc])'));
    useGameStore.getState().updateSettings({ analysisSwingCompare: 'previous' });
    const { rootNode } = useGameStore.getState();
    const move = rootNode.children[0]!;
    useGameStore.getState().jumpToNode(move);
    expect(selectSwingSummary(useGameStore.getState(), 9)).toBe('needs this move and the one before it analyzed');

    // Analysis is written onto the nodes in place; the node keeps its identity.
    const empty = () => Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => 0));
    const after = empty();
    after[2]![2] = 1;
    after[2]![3] = 1;
    rootNode.analysis = { territory: empty() } as unknown as typeof rootNode.analysis;
    move.analysis = { territory: after } as unknown as typeof move.analysis;

    expect(useGameStore.getState().currentNode).toBe(move);
    expect(selectSwingSummary(useGameStore.getState(), 9)).toMatch(/^vs the move before: /);
  });
});

describe('phone branch-number editor', () => {
  it('hands focus back to the chip after Enter or Escape', () => {
    const source = read('src/components/layout/RightPanel.tsx');

    expect(source).toContain('restoreFocusIfUnclaimed(branchIndexChipRef.current)');
    expect(source).toContain('ref={branchIndexChipRef}');
  });
});
