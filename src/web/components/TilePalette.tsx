import React from 'react';
import {Delete} from 'lucide-react';
import type {TileSet} from '../../engine/types.ts';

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
          className="relative min-h-[44px] min-w-[44px] px-2 flex items-center justify-center rounded-lg border border-amber-300 bg-[#FEF9E7] text-slate-950 hover:bg-amber-100 font-bold text-base shadow-xs transition-transform active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>{t.symbol}</span>
          <span className="absolute end-1 bottom-0.5 font-mono tabular-nums text-[9px] font-semibold text-slate-600 leading-none">
            {t.points}
          </span>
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
  );
};
