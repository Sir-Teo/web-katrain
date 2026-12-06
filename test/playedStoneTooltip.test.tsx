import { readFileSync } from 'node:fs';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlayedStoneTooltip } from '../src/components/PlayedStoneTooltip';

describe('played-stone tooltip', () => {
  it('renders beside the stone until it can measure a margin to move into', () => {
    const html = renderToStaticMarkup(
      <PlayedStoneTooltip boardRef={createRef<HTMLDivElement>()} anchorX={100} anchorY={100} cellSize={20} boardWidth={400} boardHeight={400} moveNumber={12}>
        Move 12
      </PlayedStoneTooltip>
    );
    expect(html).toContain('data-stone-move-tooltip="12"');
    expect(html).toContain('Move 12');
    expect(html).not.toContain('data-tooltip-outside-board');
  });

  it('uses the candidate card’s margin placement, inside the same boundary', () => {
    const source = readFileSync('src/components/PlayedStoneTooltip.tsx', 'utf8');
    expect(source).toContain("closest<HTMLElement>('[data-board-tooltip-boundary]')");
    expect(source).toContain('getAnalysisTooltipHorizontal({');
    expect(source).toContain('if (horizontal.outside) {');
    const board = readFileSync('src/components/GoBoard.tsx', 'utf8');
    expect(board).toContain('<PlayedStoneTooltip');
  });
});
