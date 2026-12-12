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
    <div className="flex items-center bg-transparent drop-shadow-[0_1px_3px_rgba(255,255,255,0.9)]">
      {problem ? (
        <p role="status" className="min-w-0 break-words text-xs font-bold text-amber-900">
          {problem}
        </p>
      ) : validMove ? (
        <>
          <div
            dir={tileSet.direction}
            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 leading-tight font-bold text-slate-900"
          >
            {validMove.words.map((w, idx) => (
              <span
                key={`${w.text}-${idx}`}
                className="whitespace-nowrap text-sm font-bold text-slate-900"
              >
                <bdi>{w.text}</bdi>{' '}
                <span className="font-mono tabular-nums text-emerald-900">+{w.score}</span>
              </span>
            ))}
            {validMove.bingo && (
              <span className="whitespace-nowrap text-xs font-black text-amber-900">
                Bingo +{tileSet.bingoBonus}
              </span>
            )}
            {warning && (
              <span className="min-w-0 break-words text-xs font-semibold text-amber-900">
                {warning}
              </span>
            )}
          </div>
          <span className="shrink-0 font-mono text-base font-black tabular-nums text-emerald-950">
            +{validMove.total}
          </span>
        </>
      ) : (
        <p className="text-xs font-semibold text-slate-700 lg:text-sm">{STRINGS.play.tapToStart}</p>
      )}
    </div>
  );
};
