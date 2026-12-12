import { memo, useId, type KeyboardEvent } from 'react';
import type { BoardState, Move } from '../types';
import type { KataGoAnalysisPayload } from '../engine/katago/types';
import { useT } from '../i18n/useT';
import { formatGtpMove } from '../lib/gtp';

type GridProps = {
  board: BoardState;
  last?: Move;
  suggestions?: KataGoAnalysisPayload['moves'];
  enlarged: boolean;
  play: (x: number, y: number) => void;
};

export const NativeStudyGrid = memo(function NativeStudyGrid({ board, last, suggestions, enlarged, play }: GridProps) {
  const t = useT();
  const id = useId();
  const height = board.length;
  const width = board[0]!.length;
  const fit = `min(100%, var(--fit-height) * ${(width + 1) / (height + 1)})`;
  // A cell covers 96% of its pitch. Zoom must give at least a 44px
  // target and still enlarge small boards that already exceed that size.
  const displayWidth = enlarged ? `max(${(width + 1) * 46}px, 1.25 * ${fit})` : fit;
  // Focus changes need only update two tab stops, even on a 361-point grid.
  const moveTabStop = (cell: SVGRectElement) => {
    if (cell.tabIndex === 0) return;
    const previous = cell.ownerSVGElement?.querySelector<SVGRectElement>('[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    cell.tabIndex = 0;
  };
  const step = (e: KeyboardEvent<SVGRectElement>, x: number, y: number) => {
    switch (e.key) {
      case 'ArrowLeft': x--; break;
      case 'ArrowRight': x++; break;
      case 'ArrowUp': y--; break;
      case 'ArrowDown': y++; break;
      case 'Home': x = 0; break;
      case 'End': x = width - 1; break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat && !board[y]![x]) play(x, y);
        return;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    e.currentTarget.ownerSVGElement?.querySelector<SVGRectElement>(`[data-point="${y * width + x}"]`)?.focus();
  };
  return <div className="study-scroll">
    <span className="sr-only" id={id}>{t('nativeRecord.keys')}</span>
    <svg className="study-grid" role="grid" aria-label={width + ' × ' + height} aria-describedby={id}
      style={{ width: displayWidth }}
      viewBox={[-1.25, -0.75, width + 1, height + 1].join(' ')}>
      <defs>
        {(['black', 'white'] as const).map(color =>
          <radialGradient key={color} id={id + color} cx=".32" cy=".24" r=".8">
            <stop stopColor={color === 'black' ? '#626870' : '#fff'} />
            <stop offset="1" stopColor={color === 'black' ? '#080d14' : '#d7dde6'} />
          </radialGradient>)}
      </defs>
      {board[0]!.map((_, x) => <g key={x} aria-hidden="true">
        <line x1={x} y1={0} x2={x} y2={height - 1} />
        <text x={x} y={height - 0.2}>{formatGtpMove(x, 0, height)[0]}</text>
      </g>)}
      {board.map((row, y) => <g key={y} role="row">
        <line x1={0} y1={y} x2={width - 1} y2={y} aria-hidden="true" />
        <text x={-0.76} y={y} aria-hidden="true">{height - y}</text>
        {row.map((stone, x) => {
          const point = y * width + x;
          const move = formatGtpMove(x, y, height);
          const rank = suggestions?.findIndex(m => m.x === x && m.y === y) ?? -1;
          const description = stone ? t(stone === 'white' ? 'common.white' : 'common.black')
            : rank === 0 ? t('moveQuality.label.best') : '';
          return <g key={x} role="presentation">
            {stone && <g aria-hidden="true">
              <circle cx={x + .03} cy={y + .045} r={.47} fill="#38251366" />
              <circle cx={x} cy={y} r={.46} fill={`url(#${id + stone})`} />
              {last?.x === x && last.y === y && <circle cx={x} cy={y} r={.19}
                fill="none" stroke={stone === 'black' ? 'white' : 'black'} strokeWidth={.055} />}
            </g>}
            {rank >= 0 && !stone && <g aria-hidden="true">
              <circle cx={x} cy={y} r={.37} fill={rank === 0 ? '#006b62' : '#fffaf2'} stroke="#006b62" strokeWidth={.04} />
              <text x={x} y={y} className={rank === 0 ? 'top' : 'rank'}>{rank + 1}</text>
            </g>}
            <rect x={x - .48} y={y - .48} width={.96} height={.96} rx={.14}
              fill="transparent" tabIndex={point === 0 ? 0 : -1} role="gridcell"
              data-point={point} aria-disabled={!!stone} aria-label={[move, description].filter(Boolean).join(' ')}
              onFocus={e => moveTabStop(e.currentTarget)} onKeyDown={e => step(e, x, y)}
              onClick={e => { if (!stone) { moveTabStop(e.currentTarget); play(x, y); } }} />
          </g>;
        })}
      </g>)}
    </svg>
  </div>;
});
