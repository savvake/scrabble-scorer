import React, {useState} from 'react';
import {
  buildSymbolMap,
  computeUnseenCounts,
  isStrictRackMode,
  normalizeRackSymbols,
  normalizeSymbol,
  splitGraphemes,
} from '../../engine/index.ts';
import type {Board, GameSettings, PlacedTile, TileSet} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

export function parseRackInput(raw: string, tileSet: TileSet): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (/[\s,]/.test(trimmed)) {
    return trimmed
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const symbolMap = buildSymbolMap(tileSet);
  const wholeNorm = normalizeSymbol(trimmed, tileSet.locale);
  if (trimmed !== '?' && symbolMap.has(wholeNorm)) {
    return [trimmed];
  }
  return splitGraphemes(trimmed.normalize('NFC'), tileSet.locale).filter(
    (g) => g.trim().length > 0,
  );
}

interface RackShelfProps {
  myRack?: string[];
  settings: GameSettings;
  board?: Board;
  unseenCounts?: Record<string, number>;
  draftTiles?: PlacedTile[];
  bagTotal?: number;
  canPlace?: boolean;
  onPlaceTile?: (symbol: string) => void;
  onRecallDraft?: () => void;
  onSetRack: (symbols: string[]) => void;
  disabled?: boolean;
  drawOpen: boolean;
}

export function RackShelf({
  myRack,
  settings,
  board,
  unseenCounts,
  draftTiles = [],
  bagTotal,
  canPlace = false,
  onPlaceTile,
  onRecallDraft,
  onSetRack,
  disabled = false,
  drawOpen,
}: RackShelfProps) {
  const [inputText, setInputText] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!isStrictRackMode(settings.distributionMode)) {
    return null;
  }

  const rack = myRack ?? [];
  const {tileSet} = settings;
  const symbolMap = buildSymbolMap(tileSet);

  const fallbackBoard: Board =
    board ?? Array.from({length: 15}, () => Array.from({length: 15}, () => null));
  const effectiveUnseen = unseenCounts ?? computeUnseenCounts(tileSet, fallbackBoard, rack);

  const currentRackCounts = new Map<string, number>();
  for (const rawSym of rack) {
    const key = rawSym === '?' ? '?' : normalizeSymbol(rawSym, tileSet.locale);
    currentRackCounts.set(key, (currentRackCounts.get(key) ?? 0) + 1);
  }

  // Track which rack slots are currently staged in draftTiles (consumed 1-to-1)
  const remainingDraftCounts = new Map<string, number>();
  for (const d of draftTiles) {
    const key = d.blank ? '?' : normalizeSymbol(d.symbol, tileSet.locale);
    remainingDraftCounts.set(key, (remainingDraftCounts.get(key) ?? 0) + 1);
  }
  const slotUsedInDraft = rack.map((sym) => {
    const key = sym === '?' ? '?' : normalizeSymbol(sym, tileSet.locale);
    const count = remainingDraftCounts.get(key) ?? 0;
    if (count > 0) {
      remainingDraftCounts.set(key, count - 1);
      return true;
    }
    return false;
  });

  const handleUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const symbols = parseRackInput(inputText, tileSet);
    if (symbols.length === 0) {
      setError('Enter at least one tile symbol.');
      return;
    }
    if (symbols.length > tileSet.rackSize) {
      setError(`Rack cannot hold more than ${tileSet.rackSize} tiles.`);
      return;
    }
    const normRes = normalizeRackSymbols(symbols, tileSet);
    if (!normRes.ok) {
      setError(normRes.message);
      return;
    }
    const proposedCounts = new Map<string, number>();
    for (const sym of normRes.normalized) {
      proposedCounts.set(sym, (proposedCounts.get(sym) ?? 0) + 1);
    }
    for (const [sym, count] of proposedCounts.entries()) {
      const maxAllowed = (effectiveUnseen[sym] ?? 0) + (currentRackCounts.get(sym) ?? 0);
      if (count > maxAllowed) {
        setError(`Cannot place ${count} "${sym}" tile(s): only ${maxAllowed} left in the pool.`);
        return;
      }
    }
    onSetRack(normRes.normalized);
    setInputText('');
  };

  const handleQuickAdd = (sym: string) => {
    setError(null);
    if (rack.length >= tileSet.rackSize) {
      setError(`Rack cannot hold more than ${tileSet.rackSize} tiles.`);
      return;
    }
    const avail = effectiveUnseen[sym] ?? 0;
    if (avail <= 0) {
      setError(`No "${sym}" tiles remaining in the pool.`);
      return;
    }
    onSetRack([...rack, sym]);
  };

  const quickTapSymbols = [
    ...tileSet.tiles.map((t) => normalizeSymbol(t.symbol, tileSet.locale)),
    ...(tileSet.blanks > 0 ? ['?'] : []),
  ];

  const isAuto = settings.distributionMode === 'auto';
  const columns = Math.max(1, tileSet.rackSize);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-2 sm:p-4 shadow-xs flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs sm:text-sm font-bold text-slate-900 tracking-wide uppercase tabular-nums">
          {STRINGS.play.rackTitle} ({rack.length}/{tileSet.rackSize})
        </h3>
        <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
          <span>{isAuto ? STRINGS.play.autoModeBadge : STRINGS.play.rackModeBadge}</span>
          {bagTotal !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                {STRINGS.play.bagTotalLabel}: {bagTotal}
              </span>
            </>
          )}
          {draftTiles.length > 0 && onRecallDraft && (
            <button
              type="button"
              onClick={onRecallDraft}
              className="min-h-[36px] rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {STRINGS.play.rackRecallDraft}
            </button>
          )}
        </div>
      </div>

      {/* Seven (or rackSize) equal columns so the rack always stays on one row */}
      <div
        dir={tileSet.direction}
        style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}
        className="grid gap-1 bg-slate-50 border border-slate-200 rounded-lg p-1.5"
      >
        {rack.length === 0 ? (
          <span className="col-span-full text-xs text-slate-500 italic px-1 py-2">
            {isAuto ? STRINGS.play.autoRackEmptyHint : STRINGS.play.rackEmptyHint}
          </span>
        ) : (
          rack.map((sym, idx) => {
            const norm = sym === '?' ? '?' : normalizeSymbol(sym, tileSet.locale);
            const pts = sym === '?' ? 0 : (symbolMap.get(norm)?.points ?? 0);
            const isStaged = slotUsedInDraft[idx];
            const clickable = canPlace && Boolean(onPlaceTile) && !isStaged;

            return (
              <button
                key={`${sym}-${idx}`}
                type="button"
                disabled={!clickable}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPlaceTile?.(sym)}
                aria-label={
                  sym === '?' ? 'Place rack tile ?' : `Place rack tile ${sym} (${pts} pts)`
                }
                title={sym === '?' ? 'Blank Tile' : `Tile ${sym}`}
                className={`relative min-h-[44px] min-w-0 w-full rounded-md border font-bold text-sm sm:text-base flex items-center justify-center shadow-xs transition-[transform,opacity] duration-150 ${
                  isStaged
                    ? 'border-dashed border-slate-300 bg-slate-100 text-slate-400 opacity-50 cursor-default'
                    : clickable
                      ? 'border-amber-300 bg-[#FEF9E7] text-amber-950 hover:bg-amber-100 active:scale-95 cursor-pointer'
                      : 'border-amber-300 bg-[#FEF9E7] text-amber-950 cursor-default'
                }`}
              >
                <bdi>{sym}</bdi>
                {sym !== '?' && (
                  <span className="absolute inset-e-0.5 bottom-0 font-mono tabular-nums text-[8px] sm:text-[9px] font-semibold text-amber-900/75 leading-none">
                    {pts}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {!isAuto && drawOpen && (
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-2">
          <form onSubmit={handleUpdate} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              dir={tileSet.direction}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={STRINGS.play.rackInputPlaceholder}
              aria-label={STRINGS.play.rackInputPlaceholder}
              disabled={disabled}
              className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={disabled || !inputText.trim()}
              className="min-h-[44px] rounded-lg bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white font-semibold text-xs sm:text-sm px-4 py-2 transition-colors disabled:opacity-50 cursor-pointer shadow-xs whitespace-nowrap"
            >
              {STRINGS.play.rackUpdateAction}
            </button>
          </form>

          <div
            dir={tileSet.direction}
            className="flex flex-wrap gap-1.5 pt-0.5"
            aria-label={STRINGS.play.addDrawnTilesTitle}
          >
            {quickTapSymbols.map((sym) => {
              const avail = effectiveUnseen[sym] ?? 0;
              const exhausted = avail <= 0;
              return (
                <button
                  key={sym}
                  type="button"
                  disabled={disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleQuickAdd(sym)}
                  aria-label={`Quick add ${sym} (${avail} left)`}
                  className={`min-h-[44px] min-w-[44px] px-1.5 py-1 rounded-lg border text-xs font-bold flex flex-col items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
                    exhausted
                      ? 'border-dashed border-slate-300 bg-slate-100 text-slate-500'
                      : 'border-slate-300 bg-white text-slate-900 hover:bg-emerald-50 hover:border-emerald-400'
                  }`}
                >
                  <bdi>{sym}</bdi>
                  <span className="font-mono tabular-nums text-[10px] font-medium text-slate-500 leading-none">
                    {avail}
                  </span>
                </button>
              );
            })}
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-700 font-medium mt-0.5">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
