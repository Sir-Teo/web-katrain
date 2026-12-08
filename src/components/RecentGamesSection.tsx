import React from 'react';
import { useRecentGames } from '../hooks/useRecentGames';
import { formatRecentLibraryFileDetail } from '../utils/library';
import { clearRecentGames, type RecentGame } from '../utils/recentGames';
import { useT } from '../i18n/useT';

/** Rows shown at the top of the Library; the list itself keeps more. */
const SHOWN_RECENT_GAMES = 3;

/**
 * The newest games opened or played here, at the top of the Library: a file
 * opened from disk is in no folder, and this is where to find it again.
 */
export const RecentGamesSection: React.FC<{ onOpen: (game: RecentGame) => void }> = ({ onOpen }) => {
  const t = useT();
  const games = useRecentGames();
  if (games.length === 0) return null;
  return (
    <details className="library-recent border-b border-[var(--ui-border)]" open data-library-recent="true">
      <summary className="cursor-pointer select-none px-3 py-2 text-[0.6875rem] font-semibold uppercase tracking-wide ui-text-faint">
        {t('library.recent.title')}
      </summary>
      <div className="space-y-1 px-2 pb-2">
        {games.slice(0, SHOWN_RECENT_GAMES).map((game) => (
          <button
            type="button"
            key={game.id}
            className="w-full rounded px-2 py-1.5 text-left hover:bg-[var(--ui-surface-2)]"
            onClick={() => onOpen(game)}
            title={game.name || undefined}
          >
            <div className="truncate text-sm text-[var(--ui-text)]">{game.name || t('library.untitledGame')}</div>
            <div className="truncate text-[0.6875rem] ui-text-faint">{formatRecentLibraryFileDetail(game, 'recent', t.locale)}</div>
          </button>
        ))}
        <button
          type="button"
          className="inline-flex min-h-11 items-center px-2 text-[0.6875rem] ui-text-faint hover:text-[var(--ui-text)] desktop-shell:min-h-6"
          onClick={() => void clearRecentGames()}
        >
          {t('library.recent.clear')}
        </button>
      </div>
    </details>
  );
};
