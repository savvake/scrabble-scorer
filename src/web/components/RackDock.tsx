import React, {useEffect, useRef, useState} from 'react';
import {EyeOff, Check, Pencil, RefreshCw, Trash2, X, ChevronDown, ChevronUp, Undo2} from 'lucide-react';
import {
  buildSymbolMap,
  computeUnseenCounts,
  normalizeRackSymbols,
  normalizeSymbol,
  swapRackSlots,
} from '../../engine/index.ts';
import type {Board, GameSettings, PlacedTile, TileSet} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {useAppStore} from '../store/appStore.ts';
import {Popup} from './Popup.tsx';
import {parseRackInput} from './RackShelf.tsx';

interface RackDockProps {
  settings: GameSettings;
  board: Board;
  myRack: string[];
  unseenCounts?: Record<string, number>;
  bagTotal: number;
  draftTiles: PlacedTile[];
  draftSlotIndices?: number[];
  entryError?: string | null;
  canAct: boolean;
  canEditRack: boolean;
  hasCursor?: boolean;
  playerName?: string;
  playerColor?: string;
  waitingForName?: string;
  onPlaceTile: (symbol: string, slotIndex: number) => void;
  onRecallDraft?: () => void;
  onSetRack: (symbols: string[]) => void;
  onReorderRack?: (symbols: string[]) => void;
  onSubmit?: () => void;
  onPass?: () => void;
  onExchange: (count?: number, symbols?: string[]) => void;
  onLockRack?: () => void;
}

const RACK_GRID_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
  7: 'grid-cols-7',
  8: 'grid-cols-8',
  9: 'grid-cols-9',
  10: 'grid-cols-10',
};

function countRackMap(symbols: string[], locale: TileSet['locale']): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of symbols) {
    const key = s === '?' ? '?' : normalizeSymbol(s, locale);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function RackDock({
  settings,
  board,
  myRack,
  unseenCounts,
  bagTotal,
  draftTiles,
  draftSlotIndices,
  canAct,
  canEditRack,
  hasCursor = false,
  playerName,
  playerColor,
  waitingForName,
  onPlaceTile,
  onRecallDraft,
  onSetRack,
  onReorderRack,
  onExchange,
  onLockRack,
}: RackDockProps) {
  const [updateOpen, setUpdateOpen] = useState(false);
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [inputText, setInputText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [exchangeIdx, setExchangeIdx] = useState<number[]>([]);
  const bouncingRackIndex = useAppStore((s) => s.bouncingRackIndex);
  const setBouncingRackIndex = useAppStore((s) => s.setBouncingRackIndex);

  const {tileSet} = settings;
  const isAuto = settings.distributionMode === 'auto';

  // Sync synchronous pending edits so rapid taps while the editor is open never overwrite earlier taps
  const propKey = myRack.join('\u0000');
  const [pendingRack, setPendingRack] = useState<{propKey: string; rack: string[]} | null>(null);
  const stagedRack = updateOpen && pendingRack?.propKey === propKey ? pendingRack.rack : null;
  const shownRack = stagedRack ?? myRack;
  const hasStagedChanges = stagedRack !== null && stagedRack.join('|') !== myRack.join('|');
  const rackQueueRef = useRef<{propKey: string; rack: string[]}>({propKey, rack: myRack});
  useEffect(() => {
    rackQueueRef.current = {propKey, rack: myRack};
  }, [propKey, myRack]);
  const rack = myRack;

  const commitRackChange = (nextRack: string[]) => {
    rackQueueRef.current = {propKey, rack: nextRack};
    setPendingRack({propKey, rack: nextRack});
    onSetRack(nextRack);
  };
  const stageRackChange = (nextRack: string[]) => {
    rackQueueRef.current = {propKey, rack: nextRack};
    setPendingRack({propKey, rack: nextRack});
  };

  const symbolMap = buildSymbolMap(tileSet);
  const effectiveUnseen = unseenCounts ?? computeUnseenCounts(tileSet, board, myRack);

  const propCounts = countRackMap(myRack, tileSet.locale);
  const workingCounts = countRackMap(shownRack, tileSet.locale);
  const liveUnseen: Record<string, number> = {...effectiveUnseen};
  for (const [sym, wCount] of workingCounts.entries()) {
    const delta = wCount - (propCounts.get(sym) ?? 0);
    if (delta !== 0) {
      liveUnseen[sym] = Math.max(0, (liveUnseen[sym] ?? 0) - delta);
    }
  }
  for (const [sym, pCount] of propCounts.entries()) {
    if (!workingCounts.has(sym)) {
      liveUnseen[sym] = (liveUnseen[sym] ?? 0) + pCount;
    }
  }

  // Map staged draft tiles to fixed rack slots (preferring tracked draftSlotIndices, with greedy fallback)
  const stagedFlags = new Array<boolean>(rack.length).fill(false);
  const draftMatched = new Array<boolean>(draftTiles.length).fill(false);
  const draftKeys = draftTiles.map((d) =>
    d.blank ? '?' : normalizeSymbol(d.symbol, tileSet.locale),
  );
  for (let i = 0; i < draftTiles.length; i++) {
    const slotIdx = draftSlotIndices?.[i];
    if (slotIdx !== undefined && slotIdx >= 0 && slotIdx < rack.length && !stagedFlags[slotIdx]) {
      const rackSym = rack[slotIdx]!;
      const rackKey = rackSym === '?' ? '?' : normalizeSymbol(rackSym, tileSet.locale);
      if (rackKey === draftKeys[i]) {
        stagedFlags[slotIdx] = true;
        draftMatched[i] = true;
      }
    }
  }
  for (let i = 0; i < draftTiles.length; i++) {
    if (draftMatched[i]) continue;
    for (let idx = 0; idx < rack.length; idx++) {
      if (stagedFlags[idx]) continue;
      const rackSym = rack[idx]!;
      const rackKey = rackSym === '?' ? '?' : normalizeSymbol(rackSym, tileSet.locale);
      if (rackKey === draftKeys[i]) {
        stagedFlags[idx] = true;
        draftMatched[i] = true;
        break;
      }
    }
  }

  const activeBouncingIdx =
    bouncingRackIndex !== null &&
    bouncingRackIndex >= 0 &&
    bouncingRackIndex < rack.length &&
    !stagedFlags[bouncingRackIndex]
      ? bouncingRackIndex
      : null;

  const removeSlotFromRack = (idx: number) => {
    setError(null);
    setBouncingRackIndex(null);
    const current = rackQueueRef.current.propKey === propKey ? rackQueueRef.current.rack : myRack;
    stageRackChange(current.filter((_, i) => i !== idx));
  };

  const handleTileClick = (sym: string, idx: number) => {
    if (updateOpen) {
      removeSlotFromRack(idx);
      return;
    }
    if (canAct && hasCursor) {
      onPlaceTile(sym, idx);
      return;
    }
    if (activeBouncingIdx === null) {
      setBouncingRackIndex(idx);
      return;
    }
    if (activeBouncingIdx === idx) {
      setBouncingRackIndex(null);
      return;
    }
    const nextRack = swapRackSlots(rack, activeBouncingIdx, idx);
    setBouncingRackIndex(null);
    onReorderRack?.(nextRack);
  };

  const totalSlots = Math.max(tileSet.rackSize, rack.length);
  const popupSlots = Math.max(tileSet.rackSize, shownRack.length);
  const gridColsClass = RACK_GRID_COLS[totalSlots] ?? 'grid-cols-7';

  const handleUpdateRack = () => {
    if (!stagedRack) return;
    setError(null);
    setInputText('');
    commitRackChange(stagedRack);
    setPendingRack(null);
    setUpdateOpen(false);
  };
  const handleCheck = (e: React.FormEvent) => {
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
    const proposed = new Map<string, number>();
    for (const sym of normRes.normalized) {
      proposed.set(sym, (proposed.get(sym) ?? 0) + 1);
    }
    for (const [sym, count] of proposed.entries()) {
      const maxAllowed = (liveUnseen[sym] ?? 0) + (workingCounts.get(sym) ?? 0);
      if (count > maxAllowed) {
        setError(`Cannot place ${count} "${sym}" tile(s): only ${maxAllowed} left in the pool.`);
        return;
      }
    }
    stageRackChange(normRes.normalized);
    setInputText('');
  };

  const handleQuickAdd = (sym: string) => {
    setError(null);
    const current = rackQueueRef.current.propKey === propKey ? rackQueueRef.current.rack : myRack;
    if (current.length >= tileSet.rackSize) {
      setError(`Rack cannot hold more than ${tileSet.rackSize} tiles.`);
      return;
    }
    const latestPropCounts = countRackMap(myRack, tileSet.locale);
    const latestWorkingCounts = countRackMap(current, tileSet.locale);
    const normKey = sym === '?' ? '?' : normalizeSymbol(sym, tileSet.locale);
    const delta = (latestWorkingCounts.get(normKey) ?? 0) - (latestPropCounts.get(normKey) ?? 0);
    const availNow = Math.max(0, (effectiveUnseen[normKey] ?? 0) - delta);
    if (availNow <= 0) {
      setError(`No "${sym}" tiles remaining in the pool.`);
      return;
    }
    stageRackChange([...current, sym]);
  };

  const quickTapSymbols = [
    ...tileSet.tiles.map((t) => normalizeSymbol(t.symbol, tileSet.locale)),
    ...(tileSet.blanks > 0 ? ['?'] : []),
  ];

  // Exchange
  const maxSelectable = Math.min(rack.length, bagTotal, tileSet.rackSize);
  const exchangeBlocked = bagTotal === 0 || (isAuto && bagTotal < tileSet.rackSize);

  const toggleExchange = (idx: number) => {
    setExchangeIdx((prev) =>
      prev.includes(idx)
        ? prev.filter((i) => i !== idx)
        : prev.length < maxSelectable
          ? [...prev, idx]
          : prev,
    );
  };

  return (
    <>
      <div
        data-testid="rack-dock"
        dir={tileSet.direction}
        className="mx-auto flex w-full max-w-lg shrink-0 flex-col rounded-2xl border-2 border-emerald-900 bg-emerald-700 shadow-md lg:max-w-none"
      >
        {/* Slim Header Strip */}
        <div
          data-testid="rack-owner-header"
          className="flex items-center justify-between gap-2 rounded-t-xl bg-white px-2 py-1 text-xs text-slate-900 shadow-sm"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {playerColor && (
              <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
                <rect width="10" height="10" rx="2" fill={playerColor} />
              </svg>
            )}
            <span className="truncate font-bold text-slate-900">
              <bdi>{playerName ? `${playerName}'s Rack` : STRINGS.play.rackTitle}</bdi>
            </span>
            <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums shrink-0">
              {rack.length}/{tileSet.rackSize}
            </span>
            {waitingForName && (
              <span className="hidden sm:inline truncate text-[11px] text-amber-200/80">
                ({STRINGS.play.rackWaitingOnPrefix} <bdi>{waitingForName}</bdi>)
              </span>
            )}
          </span>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label={actionsExpanded ? 'Hide rack actions' : 'Show rack actions'}
              title={actionsExpanded ? 'Hide actions' : 'Show actions'}
              onClick={() => setActionsExpanded((o) => !o)}
              className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer text-xs"
            >
              {actionsExpanded ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Collapsible Action Row */}
        {actionsExpanded && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 bg-emerald-800/95 px-2 py-1.5 border-t border-emerald-800 text-white">
            {settings.distributionMode === 'manual' && (
              <button
                type="button"
                aria-label={`${STRINGS.play.addDrawnTilesTitle} (${rack.length}/${tileSet.rackSize})`}
                title={STRINGS.play.addDrawnTilesTitle}
                onClick={() => {
                  setError(null);
                  setPendingRack(null);
                  rackQueueRef.current = {propKey, rack: myRack};
                  setUpdateOpen(true);
                }}
                disabled={!canEditRack}
                className="relative flex h-7 items-center gap-1 rounded-lg bg-emerald-900 px-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-45 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit</span>
                <span className="rounded-full bg-emerald-950 px-1 font-mono text-[9px] font-bold text-white tabular-nums shadow">
                  {bagTotal}
                </span>
              </button>
            )}
            <button
              type="button"
              aria-label={STRINGS.play.exchange}
              title={STRINGS.play.exchange}
              onClick={() => {
                setExchangeIdx([]);
                setExchangeOpen(true);
              }}
              disabled={!canAct}
              className="flex h-7 items-center gap-1 rounded-lg bg-emerald-900 px-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Exchange</span>
            </button>
            {onRecallDraft && (
              <button
                type="button"
                aria-label="Recall draft tiles"
                title="Recall draft tiles"
                onClick={onRecallDraft}
                disabled={!canAct}
                className="flex h-7 items-center gap-1 rounded-lg bg-emerald-900 px-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-45 cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Recall</span>
              </button>
            )}
            {onLockRack && (
              <button
                type="button"
                aria-label={STRINGS.play.hideRack}
                title={STRINGS.play.hideRack}
                onClick={onLockRack}
                className="flex h-7 items-center gap-1 rounded-lg bg-emerald-900 px-2 text-[11px] font-semibold text-white hover:bg-emerald-600 cursor-pointer"
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hide</span>
              </button>
            )}
          </div>
        )}

        {/* The rack slots */}
        <div className="m-2">
          <div data-testid="rack-slots" className={`grid ${gridColsClass} gap-1.5`}>
            {Array.from({length: totalSlots}, (_, idx) => {
              if (idx >= rack.length) {
                return (
                  <div
                    key={`empty-${idx}`}
                    data-rack-slot={idx}
                    data-slot-state="empty"
                    aria-hidden="true"
                    className="aspect-square min-h-[38px] w-full rounded-lg border-2 border-dashed border-slate-300/30"
                  />
                );
              }

              const sym = rack[idx]!;
              if (stagedFlags[idx]) {
                return (
                  <div
                    key={`gap-${idx}`}
                    data-rack-slot={idx}
                    data-slot-state="gap"
                    aria-hidden="true"
                    className="flex aspect-square min-h-[38px] w-full items-center justify-center rounded-lg border-2 border-dotted border-amber-200/45 bg-amber-950/60 text-sm font-black text-amber-200/40"
                  >
                    <bdi>{sym}</bdi>
                  </div>
                );
              }

              const pts =
                sym === '?' ? 0 : (symbolMap.get(normalizeSymbol(sym, tileSet.locale))?.points ?? 0);
              const isBouncing = activeBouncingIdx === idx;
              return (
                <button
                  key={`tile-${idx}`}
                  type="button"
                  data-rack-slot={idx}
                  data-slot-state="tile"
                  data-bouncing={isBouncing ? 'true' : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleTileClick(sym, idx)}
                  aria-label={sym === '?' ? 'Place blank tile' : `Place tile ${sym} (${pts} pts)`}
                  className={`relative flex aspect-square min-h-[38px] w-full items-center justify-center rounded-lg border border-amber-700/60 bg-[#FEF9E7] text-xl font-black text-amber-950 shadow-[0_3px_0_#92400e] transition-transform cursor-pointer active:translate-y-0.5 active:shadow-[0_1px_0_#92400e] sm:text-2xl ${
                    isBouncing ? 'animate-bounce -translate-y-1 ring-2 ring-emerald-400' : ''
                  }`}
                >
                  <bdi>{sym}</bdi>
                  {sym !== '?' && (
                    <span className="absolute bottom-0.5 end-1 font-mono text-[9px] font-semibold leading-none text-amber-900/80">
                      {pts}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Update drawn tiles popup */}
      {updateOpen && (
        <Popup
          title={STRINGS.play.addDrawnTilesTitle}
          onClose={() => {
            setPendingRack(null);
            setUpdateOpen(false);
          }}
        >
          {/* Live editable 7-slot rack preview inside the dialog */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700">
                {playerName ? (
                  <>
                    <bdi>{playerName}</bdi>&apos;s Rack
                  </>
                ) : (
                  STRINGS.play.rackTitle
                )}{' '}
                <span className="font-mono text-slate-500 tabular-nums">
                  ({shownRack.length}/{tileSet.rackSize})
                </span>
              </span>
              {shownRack.length > 0 && (
                <button
                  type="button"
                  aria-label={STRINGS.play.rackClearAction}
                  onClick={() => {
                    setError(null);
                    setBouncingRackIndex(null);
                    stageRackChange([]);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  {STRINGS.play.rackClearAction}
                </button>
              )}
            </div>
            <div
              data-testid="rack-editor-slots"
              dir={tileSet.direction}
              className={`grid ${gridColsClass} gap-1 rounded-xl border-2 border-amber-950 bg-amber-900 p-1.5`}
            >
              {Array.from({length: popupSlots}, (_, idx) => {
                if (idx >= shownRack.length) {
                  return (
                    <div
                      key={`ed-empty-${idx}`}
                      aria-hidden="true"
                      className="aspect-square min-h-[36px] w-full rounded-md border border-dashed border-amber-300/35"
                    />
                  );
                }
                const sym = shownRack[idx]!;
                const pts =
                  sym === '?'
                    ? 0
                    : (symbolMap.get(normalizeSymbol(sym, tileSet.locale))?.points ?? 0);
                return (
                  <button
                    key={`ed-tile-${idx}`}
                    type="button"
                    onClick={() => removeSlotFromRack(idx)}
                    aria-label={`Remove ${sym} from rack`}
                    title={`Remove ${sym}`}
                    className="relative flex aspect-square min-h-[36px] w-full items-center justify-center rounded-md border border-amber-700/60 bg-[#FEF9E7] text-base font-black text-amber-950 shadow-xs hover:bg-rose-50 hover:border-rose-400 cursor-pointer"
                  >
                    <bdi>{sym}</bdi>
                    <X
                      className="absolute top-0.5 end-0.5 h-2.5 w-2.5 text-amber-800/60"
                      aria-hidden="true"
                    />
                    {sym !== '?' && (
                      <span className="absolute bottom-0.5 end-1 font-mono text-[8px] font-semibold leading-none text-amber-900/75">
                        {pts}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">{STRINGS.play.rackEditorTapHint}</p>
          </div>

          <div dir={tileSet.direction} className="flex flex-wrap gap-1.5">
            {quickTapSymbols
              .filter((sym) => (liveUnseen[sym] ?? 0) > 0)
              .map((sym) => {
                const avail = liveUnseen[sym] ?? 0;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => handleQuickAdd(sym)}
                    aria-label={`Add ${sym} (${avail} left)`}
                    className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl border-2 border-slate-700 bg-white px-1.5 text-sm font-bold text-slate-900 hover:bg-emerald-50 cursor-pointer"
                  >
                    <bdi>{sym}</bdi>
                    <span className="font-mono text-[10px] font-medium text-slate-500 leading-none">
                      {avail}
                    </span>
                  </button>
                );
              })}
          </div>

          <form onSubmit={handleCheck} className="flex gap-2">
            <input
              type="text"
              dir={tileSet.direction}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={STRINGS.play.rackInputPlaceholder}
              aria-label={STRINGS.play.rackInputPlaceholder}
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              aria-label="Stage typed tiles"
              title="Stage typed tiles"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border-2 border-slate-700 bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
            >
              <Check className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleUpdateRack}
              disabled={!hasStagedChanges}
              className="min-h-[44px] shrink-0 rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              {STRINGS.play.rackUpdateAction}
            </button>
          </form>

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {error}
            </p>
          )}
        </Popup>
      )}

      {/* Exchange popup: pick rack tiles to return */}
      {exchangeOpen && (
        <Popup title={STRINGS.play.exchange} onClose={() => setExchangeOpen(false)}>
          {exchangeBlocked ? (
            <p className="text-sm text-amber-800">
              {bagTotal === 0
                ? 'Bag is empty — no tiles available to exchange.'
                : `Need at least ${tileSet.rackSize} tiles in the bag to exchange (${bagTotal} left).`}
            </p>
          ) : (
            <>
              <p className="text-xs font-medium text-slate-700 tabular-nums">
                Select 1–{Math.max(1, maxSelectable)} tiles to return (bag: {bagTotal})
              </p>
              <div dir={tileSet.direction} className="flex flex-wrap gap-2">
                {rack.map((sym, idx) => {
                  const on = exchangeIdx.includes(idx);
                  return (
                    <button
                      key={`ex-${idx}`}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleExchange(idx)}
                      className={`flex h-12 w-12 items-center justify-center rounded-xl border-2 text-lg font-black cursor-pointer ${
                        on
                          ? 'border-emerald-800 bg-emerald-100 text-emerald-950 -translate-y-1'
                          : 'border-amber-800 bg-[#FEF9E7] text-amber-950'
                      }`}
                    >
                      <bdi>{sym}</bdi>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <button
            type="button"
            disabled={exchangeBlocked || exchangeIdx.length === 0}
            onClick={() => {
              const symbols = exchangeIdx
                .map((i) => rack[i])
                .filter((s): s is string => Boolean(s));
              onExchange(symbols.length, symbols);
              setExchangeOpen(false);
            }}
            className="min-h-[44px] rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
          >
            {`${STRINGS.play.exchange} (${exchangeIdx.length})`}
          </button>
        </Popup>
      )}
    </>
  );
}
