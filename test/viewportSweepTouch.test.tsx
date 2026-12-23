// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { NotesPanel } from '../src/components/NotesPanel';
import { PanelHeaderButton } from '../src/components/layout/ui';
import { useGameStore } from '../src/store/gameStore';
import type { CandidateMove } from '../src/types';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';

const sweep = readFileSync('scripts/check-viewports.mjs', 'utf8');
// setViewport moved into the shared browser lib when check-responsiveness.mjs
// started needing the same Chrome. The invariant did not move with it: metrics
// and touch still have to be set together, and still from exactly one place --
// which is now a place two scripts share, so it matters more, not less.
const browserLib = readFileSync('scripts/lib/browser.mjs', 'utf8');
const responsiveness = readFileSync('scripts/check-responsiveness.mjs', 'utf8');
const allScripts = [sweep, browserLib, responsiveness].join('\n');

let removeSheets: () => void = () => undefined;
afterEach(() => {
  cleanup();
  removeSheets();
  act(() => useGameStore.getState().resetGame());
});
// Back to a desktop window with a mouse.
afterAll(() => installAppStylesheets()());

/**
 * The sweep resized the viewport and stopped there. `mobile: true` on the
 * metrics override does not make Chrome report a finger, so everything this app
 * keys on `(pointer: coarse)` ran under the suite as though a mouse were
 * attached -- including the 44px row height the suite's own touch-target
 * assertions were measuring against.
 */
describe('the viewport sweep reports a finger on the mobile viewports', () => {
  it('sets metrics and touch from one place', () => {
    expect(browserLib).toContain('export async function setViewport(cdp, { width, height, mobile }) {');
    expect(browserLib).toContain("cdp.send('Emulation.setTouchEmulationEnabled', {");
    expect(browserLib).toContain('enabled: !!mobile,');
    expect(browserLib).toContain('maxTouchPoints: mobile ? 5 : 1,');
  });

  it('leaves no way to change one without the other', () => {
    // Exactly one caller of each command across every script, not just this
    // one: a second metrics override anywhere is a viewport with a mouse again,
    // and now that the helper is shared it could be bypassed from either side.
    expect(allScripts.match(/cdp\.send\('Emulation\.setDeviceMetricsOverride'/g) ?? []).toHaveLength(1);
    expect(allScripts.match(/cdp\.send\('Emulation\.setTouchEmulationEnabled'/g) ?? []).toHaveLength(1);
    // ...and every viewport change goes through it.
    expect((sweep.match(/await setViewport\(cdp, /g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('has something to exercise on the other side', () => {
    // If the app stops keying on the pointer the helper stops earning its
    // keep, and this test should be the thing that says so. Each surface is
    // rendered with a mouse and then with a finger: the two states the sweep
    // has to be able to report.
    const candidate = (x: number, y: number, order: number): CandidateMove => ({
      x, y, order, pointsLost: order, scoreLead: 0, winRate: 0.5, visits: 400, prior: 0.1, pv: [],
    });
    const withPointer = (touch: boolean) => {
      removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch });
      act(() => {
        useGameStore.getState().resetGame();
        const root = useGameStore.getState().rootNode;
        root.analysis = {
          rootWinRate: 0.5,
          rootScoreLead: 0,
          rootVisits: 800,
          territory: Array.from({ length: 19 }, () => Array<number>(19).fill(0)),
          moves: [candidate(15, 3, 0), candidate(3, 15, 1)],
        };
        useGameStore.setState((state) => ({ isAnalysisMode: false, treeVersion: state.treeVersion + 1 }));
      });
      // Candidate rows grow to a 44px touch target.
      const list = render(<CandidateMoveList hoveredKey={null} onHover={() => undefined} />);
      const rowHeight = computed(list.container.querySelector('.candidate-list')!, '--candidate-row-height');
      // Hover tooltips stay away from a finger.
      const toggle = render(<PanelHeaderButton label="Score" colorClass="bg-blue-600/30" active={false} onClick={() => undefined} />);
      act(() => {
        fireEvent.focus(toggle.getByRole('button', { name: 'Show Score' }));
      });
      const tooltip = toggle.queryByRole('tooltip')?.textContent ?? null;
      // A keyboard hint is no use without a keyboard: a move with analysis
      // off says so under the move line.
      act(() => useGameStore.getState().playMove(3, 3));
      const notes = render(<NotesPanel showInfo detailed showNotes />);
      const info = notes.getByText(/Analysis off/).textContent ?? '';
      const status = info.split('\n').find((line) => line.startsWith('Analysis off')) ?? null;
      cleanup();
      removeSheets();
      return { rowHeight, tooltip, status };
    };
    expect(withPointer(false)).toEqual({ rowHeight: '1.75rem', tooltip: 'Show Score', status: 'Analysis off (Shift+A to enable)' });
    expect(withPointer(true)).toEqual({ rowHeight: '2.75rem', tooltip: null, status: 'Analysis off' });
  });
});
