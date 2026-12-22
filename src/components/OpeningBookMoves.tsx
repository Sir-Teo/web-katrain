import React, { useEffect, useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import { formatBoardMoveLabel } from '../lib/gtp';
import { komiWithHandicapBonus } from '../utils/handicap';
import { findInOpeningBook, loadOpeningBook, mayBeInOpeningBook, openingBookFile, type OpeningBook } from '../utils/openingBook';
import { areEngineHintsHidden } from '../utils/readFirst';

/** Moves shown; the book keeps up to eight. */
const MAX_SHOWN = 5;

/**
 * What KataGo's 9x9 opening book says about the position, above the engine's
 * own candidates. It is there at once and rests on far more search than a
 * visit to the page can do; it shows only where the candidates would, with
 * analysis on and no quiz asking about the position.
 */
export const OpeningBookMoves: React.FC = () => {
  const t = useT();
  const { node, rootBoard, rules, komi, hidden, playMove, passTurn } = useGameStore(
    (s) => ({
      node: s.currentNode,
      rootBoard: s.rootNode.gameState.board,
      rules: s.settings.gameRules,
      komi: s.komi,
      hidden: !s.isAnalysisMode || areEngineHintsHidden(s, s.currentNode.id),
      playMove: s.playMove,
      passTurn: s.passTurn,
    }),
    shallow,
  );
  const { board, currentPlayer } = node.gameState;
  const effectiveKomi = komiWithHandicapBonus(rootBoard, rules, komi);
  const file = hidden || !mayBeInOpeningBook(node) ? null : openingBookFile(board.length, rules, effectiveKomi);
  const [loaded, setLoaded] = useState<{ file: string; book: OpeningBook } | null>(null);

  useEffect(() => {
    if (!file) return undefined;
    let current = true;
    // Without the file (offline on a first visit) the engine's list is still there.
    loadOpeningBook(file).then((book) => current && setLoaded({ file, book }), () => undefined);
    return () => { current = false; };
  }, [file]);

  const book = loaded && loaded.file === file ? loaded.book : null;
  const position = useMemo(() => (book ? findInOpeningBook(book, board, currentPlayer) : null), [book, board, currentPlayer]);
  if (!book || !position) return null;

  const sameKomi = effectiveKomi === book.komi;
  return (
    <section className="opening-book px-3 py-2" aria-label={t('book.title')} data-opening-book="true">
      <p className="text-[0.6875rem] font-semibold text-[var(--ui-text)]">{t('book.title')}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {position.moves.slice(0, MAX_SHOWN).map((move, index) => {
          const point = move.points?.[0];
          const label = point ? formatBoardMoveLabel(point, board.length) : t('nav.pass');
          const cost = move.pointsLost >= 0.05 ? `−${move.pointsLost.toFixed(1)}` : '=';
          return (
            <button
              key={label}
              type="button"
              className={`min-h-11 rounded-md border px-2 font-mono text-xs desktop-shell:min-h-7 ${
                index === 0
                  ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                  : 'border-[var(--ui-border)] text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]'
              }`}
              onClick={() => (point ? playMove(point.x, point.y) : passTurn())}
              aria-label={index === 0
                ? t('book.best', { move: label })
                : t('book.move', { move: label, points: move.pointsLost.toFixed(1) })}
            >
              {label}
              {index > 0 && <span className="ml-1 text-[var(--ui-text-muted)]">{cost}</span>}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-[0.6875rem] ui-text-faint">
        {sameKomi
          ? t('book.winRate', {
              player: t(currentPlayer === 'black' ? 'common.black' : 'common.white'),
              winRate: `${Math.round(position.moves[0]!.winRate * 100)}%`,
            })
          : t('book.otherKomi', { komi: book.komi })}
      </p>
    </section>
  );
};
