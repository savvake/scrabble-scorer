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
      data-cursor-protected
    >
      {tileSet.tiles.map((t) => (
        <button
          key={t.symbol}
          type="button"
          disabled={disabled}
          aria-label={`Place ${t.symbol} (${t.points} pts)`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSelectSymbol(t.symbol)}
          className="relative min-h-[36px] min-w-[36px] px-2 flex items-center justify-center rounded-xl border-2 border-amber-800/70 bg-[#FEF9E7] text-slate-950 hover:bg-amber-100 font-bold text-base shadow-sm transition-transform active:scale-95 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <span>{t.symbol}</span>
          <span className="absolute end-1 bottom-0.5 font-mono tabular-nums text-[9px] font-semibold text-slate-700 leading-none">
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
        className={`min-h-[36px] min-w-[36px] px-3 flex items-center justify-center rounded-xl border-2 font-bold text-base shadow-sm transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
          blankPending
            ? 'border-emerald-950 bg-emerald-800 text-white'
            : 'border-slate-700 bg-white text-slate-900 hover:bg-slate-100 border-dashed'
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
        className="min-h-[36px] min-w-[36px] px-3 flex items-center justify-center rounded-xl border-2 border-slate-700 bg-white text-slate-900 shadow-sm hover:bg-slate-100 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
      >
        <Delete className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};
