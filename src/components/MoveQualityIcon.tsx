import React from 'react';
import { MOVE_QUALITY_BAND_INFO, type MoveQualityBand } from '../utils/moveQuality';
import { MOVE_LABEL_INFO, type MoveLabel } from '../utils/moveLabels';

/**
 * The icon for a move-quality band.
 *
 * Shape first, colour second: a star, a ticked circle, a diamond, a warning
 * triangle and a stop-sign octagon. The colours run green to red like the
 * board's dots, but the silhouettes alone tell the bands apart, so the icon
 * still reads for red/green colour blindness, in a greyscale print, and at a
 * glance on a busy board. The white rim keeps it legible on stones of either
 * colour and on the wood.
 *
 * Decorative by default (the caller usually prints the band beside it); pass
 * `label` where the icon stands alone and has to name itself.
 */
export const MoveQualityIcon: React.FC<{
  band: MoveQualityBand;
  size?: number;
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ band, size = 14, label, className, style }) => {
  const info = MOVE_QUALITY_BAND_INFO[band];
  const rim = { stroke: '#fff', strokeWidth: 1, strokeLinejoin: 'round' as const };
  const mark = { stroke: '#fff', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  let body: React.ReactNode;
  switch (info.shape) {
    case 'star':
      body = (
        <polygon
          points="8.00,1.00 9.88,5.81 15.04,6.11 11.04,9.39 12.35,14.39 8.00,11.60 3.65,14.39 4.96,9.39 0.96,6.11 6.12,5.81"
          fill={info.color}
          {...rim}
        />
      );
      break;
    case 'circle':
      body = (
        <>
          <circle cx="8" cy="8" r="7" fill={info.color} {...rim} />
          <path d="M4.6 8.3 7 10.6 11.4 5.7" {...mark} />
        </>
      );
      break;
    case 'diamond':
      body = (
        <>
          <polygon points="8,0.9 15.1,8 8,15.1 0.9,8" fill={info.color} {...rim} />
          <circle cx="8" cy="8" r="1.9" fill="#fff" />
        </>
      );
      break;
    case 'triangle':
      body = (
        <>
          <polygon points="8,1 15.3,14.6 0.7,14.6" fill={info.color} {...rim} />
          <path d="M8 5.8V9.6" {...mark} />
          <circle cx="8" cy="12.2" r="1.05" fill="#fff" />
        </>
      );
      break;
    default:
      body = (
        <>
          <polygon
            points="14.74,10.79 10.79,14.74 5.21,14.74 1.26,10.79 1.26,5.21 5.21,1.26 10.79,1.26 14.74,5.21"
            fill={info.color}
            {...rim}
          />
          <path d="M5.4 5.4 10.6 10.6M10.6 5.4 5.4 10.6" {...mark} />
        </>
      );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      style={{ flex: 'none', ...style }}
      data-move-quality-icon={band}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {label ? <title>{label}</title> : null}
      {body}
    </svg>
  );
};

/**
 * The icon for a move label (utils/moveLabels), in the band icons' language:
 * Only move is a square with an exclamation mark, the annotators' "only
 * move"; Miss is a shield with an empty ring, the punishment that was there
 * and not taken. Neither silhouette is a band's, so a label beside a band
 * icon never reads as a second band.
 */
export const MoveLabelIcon: React.FC<{
  label: MoveLabel;
  size?: number;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ label, size = 14, title, className, style }) => {
  const info = MOVE_LABEL_INFO[label];
  const rim = { stroke: '#fff', strokeWidth: 1, strokeLinejoin: 'round' as const };
  const mark = { stroke: '#fff', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  const body = info.shape === 'square'
    ? (
      <>
        <rect x="1.2" y="1.2" width="13.6" height="13.6" rx="2.4" fill={info.color} {...rim} />
        <path d="M8 4.2V9" {...mark} />
        <circle cx="8" cy="11.8" r="1.05" fill="#fff" />
      </>
    )
    : (
      <>
        <path d="M8 15.1 1.6 10.6V1.4h12.8v9.2Z" fill={info.color} {...rim} />
        <circle cx="8" cy="7" r="2.6" {...mark} />
      </>
    );
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      style={{ flex: 'none', ...style }}
      data-move-label-icon={label}
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      {title ? <title>{title}</title> : null}
      {body}
    </svg>
  );
};
