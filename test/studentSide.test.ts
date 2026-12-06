import { describe, expect, it } from 'vitest';
import { decideStudentSide } from '../src/utils/studentSide';
import { rankHistoryId, type RankHistoryEntry } from '../src/utils/rankHistory';
import { RANK_ESTIMATE_GRID } from '../src/utils/rankEstimate';
import { deviceHoldReason } from '../src/utils/deviceLoad';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

const curve = { grid: RANK_ESTIMATE_GRID, logLikelihood: RANK_ESTIMATE_GRID.map(() => 0), moves: 30 };

const entry = (id: string, label: string, side: 'black' | 'white' = 'black'): RankHistoryEntry => ({
  id,
  savedAt: '2026-12-01T10:00:00.000Z',
  label,
  side,
  curve,
});

const game = (players: { PB?: string; PW?: string } = {}) => {
  const { root, nodes } = reviewedTwelveMoveGame();
  root.properties = { ...root.properties, PB: [players.PB ?? 'Student'], PW: [players.PW ?? 'Rival'] };
  return { root, line: [root, ...nodes] };
};

describe('student side', () => {
  it('trusts "This was me" on this very game first', () => {
    const { root, line } = game();
    const rankHistory = [entry(rankHistoryId(root, line, 'white'), 'Rival', 'white')];
    expect(decideStudentSide({ root, line, rankHistory, ogsUsername: 'student' })).toEqual({ side: 'white', reason: 'this-was-me' });
  });

  it('falls back to the OGS username, then to a name kept before', () => {
    const { root, line } = game({ PB: 'Ann', PW: 'Bob' });
    expect(decideStudentSide({ root, line, rankHistory: [], ogsUsername: ' BOB ' })).toEqual({ side: 'white', reason: 'ogs' });
    const kept = [entry('another-game:black', 'Ann (3k)')];
    expect(decideStudentSide({ root, line, rankHistory: kept, ogsUsername: 'carol' })).toEqual({ side: 'black', reason: 'name' });
  });

  it('does not guess when both sides or neither match', () => {
    const { root, line } = game({ PB: 'Black', PW: 'White' });
    expect(decideStudentSide({ root, line, rankHistory: [entry('x:black', 'Black')], ogsUsername: 'white' })).toEqual({ side: null, reason: null });
    const both = game({ PB: 'Ann', PW: 'Ann' });
    expect(decideStudentSide({ ...both, rankHistory: [], ogsUsername: 'ann' })).toEqual({ side: null, reason: null });
    const marked = game();
    const twice = [entry(rankHistoryId(marked.root, marked.line, 'black'), 'Student'), entry(rankHistoryId(marked.root, marked.line, 'white'), 'Rival')];
    expect(decideStudentSide({ ...marked, rankHistory: twice, ogsUsername: null }).reason).not.toBe('this-was-me');
  });
});

describe('device load', () => {
  it('holds background work while hidden, saving data or low on battery', () => {
    expect(deviceHoldReason({ visibilityState: 'visible' })).toBeNull();
    expect(deviceHoldReason({ visibilityState: 'hidden', saveData: true })).toBe('hidden');
    expect(deviceHoldReason({ visibilityState: 'visible', saveData: true })).toBe('save-data');
    expect(deviceHoldReason({ battery: { charging: false, level: 0.15 } })).toBe('battery');
    expect(deviceHoldReason({ battery: { charging: true, level: 0.15 } })).toBeNull();
    expect(deviceHoldReason({ battery: { charging: false, level: 0.5 } })).toBeNull();
  });
});
