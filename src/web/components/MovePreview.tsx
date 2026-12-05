import React from 'react';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import type {GameState, PlacedTile} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface MovePreviewProps {
  game: GameState;
  draftTiles: PlacedTile[];
  entryError: string | null;
}

export const MovePreview: React.FC<MovePreviewProps> = ({game, draftTiles, entryError}) => {
  const {tileSet} = game.settings;
  const scored =
    draftTiles.length > 0 ? scoreMove(game.board, STANDARD_LAYOUT, tileSet, draftTiles) : null;
  const validMove = scored?.ok ? scored.move : null;
  const warning = validMove?.warnings[0]?.message;
  const problem = entryError ?? (scored && !scored.ok ? scored.message : null);

  return (
    <div className="flex h-10 items-center gap-3 overflow-hidden">
      {problem ? (
        <p role="status" className="min-w-0 truncate text-sm font-medium text-amber-800">
          {problem}
        </p>
      ) : validMove ? (
        <>
          <div
            dir={tileSet.direction}
            className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden"
          >
            {validMove.words.map((w, idx) => (
              <span
                key={`${w.text}-${idx}`}
                className="shrink-0 text-sm font-semibold text-slate-900"
              >
                <bdi>{w.text}</bdi>{' '}
                <span className="font-mono tabular-nums text-emerald-800">+{w.score}</span>
              </span>
            ))}
            {validMove.bingo && (
              <span className="shrink-0 text-xs font-bold text-amber-800">
                Bingo +{tileSet.bingoBonus}
              </span>
            )}
            {warning && <span className="min-w-0 truncate text-xs text-amber-800">{warning}</span>}
          </div>
          <span className="shrink-0 font-mono text-base font-bold tabular-nums text-emerald-900">
            +{validMove.total}
          </span>
        </>
      ) : (
        <p className="text-xs text-slate-500 lg:text-sm">{STRINGS.play.tapToStart}</p>
      )}
    </div>
  );
};
