import React from 'react';
import {Delete} from 'lucide-react';
import type {TileSet} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface TilePaletteProps {
  tileSet: TileSet;
  blankPending: boolean;
  disabled?: boolean;
  onSelectSymbol: (symbol: string) => void;
  onToggleBlank: () => void;
  onBackspace: () => void;
}

export const TilePalette: React.FC<TilePaletteProps> = ({
  tileSet,
  blankPending,
  disabled = false,
  onSelectSymbol,
  onToggleBlank,
  onBackspace,
}) => {
  return (
    <div className="flex flex-col gap-2">
      {blankPending && (
        <div className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
          <span>{STRINGS.play.blankPrompt}</span>
          <button
            type="button"
            onClick={onToggleBlank}
            className="font-semibold text-amber-900 underline cursor-pointer ms-2 whitespace-nowrap"
          >
            {STRINGS.play.cancelBlank}
          </button>
        </div>
      )}

      <div
        dir={tileSet.direction}
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label="Tile palette"
      >
        {tileSet.tiles.map((t) => (
          <button
            key={t.symbol}
            type="button"
            disabled={disabled}
            aria-label={`Place ${t.symbol} (${t.points} pts)`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelectSymbol(t.symbol)}
            className={`relative min-h-[44px] min-w-[44px] px-2 flex items-center justify-center rounded-lg border font-bold text-base shadow-xs transition-transform active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              blankPending
                ? 'border-amber-400 bg-amber-50 text-amber-950 border-dashed hover:bg-amber-100'
                : 'border-amber-300 bg-[#FEF9E7] text-slate-950 hover:bg-amber-100'
            }`}
          >
            <span>{t.symbol}</span>
            {!blankPending && (
              <span className="absolute end-1 bottom-0.5 font-mono tabular-nums text-[9px] font-semibold text-slate-600 leading-none">
                {t.points}
              </span>
            )}
          </button>
        ))}

        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleBlank}
          aria-pressed={blankPending}
          title="Place a blank tile (0 pts)"
          className={`min-h-[44px] min-w-[44px] px-3 flex items-center justify-center rounded-lg border font-bold text-base transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            blankPending
              ? 'border-emerald-800 bg-emerald-900 text-white'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 border-dashed'
          }`}
        >
          ?
        </button>

        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onBackspace}
          aria-label="Backspace last placed tile"
          className="min-h-[44px] min-w-[44px] px-3 flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Delete className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
