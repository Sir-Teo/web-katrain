import React from 'react';
import { useT } from '../../i18n/useT';
import type { Player } from '../../types';

interface MobileMatchStripProps {
  currentPlayer: Player;
  blackName: string;
  whiteName: string;
  blackRank: string;
  whiteRank: string;
  /** Black stones taken off the board, i.e. what White has captured. */
  capturedBlack: number;
  /** White stones taken off the board, i.e. what Black has captured. */
  capturedWhite: number;
  boardSize: number;
  komi: number;
  handicap: number;
}

interface MatchPlayerProps {
  color: Player;
  name: string;
  rank: string;
  captures: number;
  toMove: boolean;
  fallback: string;
}

const MatchPlayer: React.FC<MatchPlayerProps> = ({ color, name, rank, captures, toMove, fallback }) => {
  const t = useT();
  const displayName = name.trim() || fallback;
  return (
    <div
      className={['mobile-match-player', toMove ? 'is-to-move' : ''].filter(Boolean).join(' ')}
      data-mobile-match-player={color}
      data-to-move={toMove ? 'true' : 'false'}
    >
      <span
        className={['mobile-bottom-stone', color === 'black' ? 'mobile-bottom-stone-black' : 'mobile-bottom-stone-white'].join(' ')}
        aria-hidden="true"
      />
      <span className="mobile-match-name" title={rank ? `${displayName} (${rank})` : displayName}>
        {displayName}
      </span>
      {rank ? <span className="mobile-match-rank">{rank}</span> : null}
      {captures > 0 ? (
        <span className="mobile-match-captures" title={t('gamestrip.captured', { count: captures })}>
          +{captures}<span className="sr-only">{` ${t('bottomBar.match.captured')}`}</span>
        </span>
      ) : null}
      {toMove ? <span className="sr-only">{t('bottomBar.match.toMove')}</span> : null}
    </div>
  );
};

/**
 * Phone-portrait companion to the desktop game strip. The board is
 * width-limited there, so the shell centres it inside a much taller box; this
 * fills the top of that spare band with the facts the bottom control bar has
 * to hide below 415px — who is to move, both names and capture counts.
 */
export const MobileMatchStrip: React.FC<MobileMatchStripProps> = ({
  currentPlayer,
  blackName,
  whiteName,
  blackRank,
  whiteRank,
  capturedBlack,
  capturedWhite,
  boardSize,
  komi,
  handicap,
}) => {
  const t = useT();
  return (
    <div className="mobile-match-strip" role="group" aria-label={t('bottomBar.match.status')} data-mobile-match-strip="true">
      <MatchPlayer
        color="black"
        name={blackName}
        rank={blackRank}
        captures={capturedWhite}
        toMove={currentPlayer === 'black'}
        fallback={t('common.black')}
      />
      <MatchPlayer
        color="white"
        name={whiteName}
        rank={whiteRank}
        captures={capturedBlack}
        toMove={currentPlayer === 'white'}
        fallback={t('common.white')}
      />
      {/* Board size and handicap are also in the bottom control bar, which reads
          them out, so this copy stays decorative rather than saying them twice.
          Komi is not: the bottom bar has no room for it, so this row is the only
          place the mobile shell says it at all, and hiding it left a fact the
          desktop game strip announces with no spoken equivalent on a phone. */}
      <div className="mobile-match-facts">
        <span className="mobile-match-fact" aria-hidden="true">{boardSize}×{boardSize}</span>
        {handicap > 0 ? (
          <span className="mobile-match-fact" aria-hidden="true">{t('gamestrip.handicap', { count: handicap })}</span>
        ) : null}
        <span className="mobile-match-fact">{t('bottomBar.match.komi', { komi })}</span>
      </div>
    </div>
  );
};

MobileMatchStrip.displayName = 'MobileMatchStrip';
