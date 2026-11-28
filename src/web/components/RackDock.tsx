import React, {useState} from 'react';
import {Check, Pencil, RefreshCw, SkipForward, Undo2, X} from 'lucide-react';
import {
    buildSymbolMap,
    computeUnseenCounts,
    normalizeRackSymbols,
    normalizeSymbol,
} from '../../engine/index.ts';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import type {Board, GameSettings, PlacedTile} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';
import {parseRackInput} from './RackShelf.tsx';

interface RackDockProps {
    settings: GameSettings;
    board: Board;
    myRack: string[];
    unseenCounts?: Record<string, number>;
    bagTotal: number;
    draftTiles: PlacedTile[];
    entryError: string | null;
    canAct: boolean;
    canEditRack: boolean;
    onPlaceTile: (symbol: string) => void;
    onRecallDraft: () => void;
    onSetRack: (symbols: string[]) => void;
    onSubmit: () => void;
    onPass: () => void;
    onExchange: (count?: number, symbols?: string[]) => void;
}

type Slot =
| {kind: 'tile'; sym: string; idx: number}
| {kind: 'recall'; count: number}
| {kind: 'empty'; key: number};

function Popup({
    title,
    onClose,
    children,
}: {
    title: string;
    onClose: () => void;
    children: React.ReactNode;
}) {
    return (
        <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-3 sm:items-center"
        onClick={onClose}
        >
        <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-md flex-col gap-3 rounded-2xl bg-white p-4 shadow-2xl"
        >
        <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900">{title}</h2>
        <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
        <X className="h-5 w-5" aria-hidden="true" />
        </button>
        </div>
        {children}
        </div>
        </div>
    );
}

function Badge({
    label,
    onClick,
    disabled,
    children,
}: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    children: React.ReactNode;
}) {
    return (
        <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onClick}
        disabled={disabled}
        className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 shadow-lg hover:bg-slate-50 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
        >
        {children}
        </button>
    );
}

export function RackDock({
    settings,
    board,
    myRack,
    unseenCounts,
    bagTotal,
    draftTiles,
    entryError,
    canAct,
    canEditRack,
    onPlaceTile,
    onRecallDraft,
    onSetRack,
    onSubmit,
    onPass,
    onExchange,
}: RackDockProps) {
    const [updateOpen, setUpdateOpen] = useState(false);
    const [exchangeOpen, setExchangeOpen] = useState(false);
    const [passOpen, setPassOpen] = useState(false);
    const [inputText, setInputText] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [exchangeIdx, setExchangeIdx] = useState<number[]>([]);

    const {tileSet} = settings;
    const isAuto = settings.distributionMode === 'auto';
    const rack = myRack;
    const symbolMap = buildSymbolMap(tileSet);
    const effectiveUnseen = unseenCounts ?? computeUnseenCounts(tileSet, board, rack);

    // Which rack slots are currently staged on the board
    const remaining = new Map<string, number>();
    for (const d of draftTiles) {
        const key = d.blank ? '?' : normalizeSymbol(d.symbol, tileSet.locale);
        remaining.set(key, (remaining.get(key) ?? 0) + 1);
    }
    const stagedFlags = rack.map((sym) => {
        const key = sym === '?' ? '?' : normalizeSymbol(sym, tileSet.locale);
        const c = remaining.get(key) ?? 0;
        if (c > 0) {
            remaining.set(key, c - 1);
            return true;
        }
        return false;
    });
    const stagedCount = stagedFlags.filter(Boolean).length;

    // Build the row: staged tiles collapse into one Recall button in their place
    const slots: Slot[] = [];
    let recallAdded = false;
    rack.forEach((sym, idx) => {
        if (stagedFlags[idx]) {
            if (!recallAdded) {
                slots.push({kind: 'recall', count: stagedCount});
                recallAdded = true;
            }
            return;
        }
        slots.push({kind: 'tile', sym, idx});
    });
    for (let i = rack.length; i < tileSet.rackSize; i++) {
        slots.push({kind: 'empty', key: i});
    }

    const scored =
    draftTiles.length > 0 ? scoreMove(board, STANDARD_LAYOUT, tileSet, draftTiles) : null;
    const canSubmit = Boolean(scored && scored.ok && canAct);

    // Update drawn tiles (same rules as the old RackShelf)
    const currentCounts = new Map<string, number>();
    for (const s of rack) {
        const key = s === '?' ? '?' : normalizeSymbol(s, tileSet.locale);
        currentCounts.set(key, (currentCounts.get(key) ?? 0) + 1);
    }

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
        const proposed = new Map<string, number>();
        for (const sym of normRes.normalized) {
            proposed.set(sym, (proposed.get(sym) ?? 0) + 1);
        }
        for (const [sym, count] of proposed.entries()) {
            const maxAllowed = (effectiveUnseen[sym] ?? 0) + (currentCounts.get(sym) ?? 0);
            if (count > maxAllowed) {
                setError(`Cannot place ${count} "${sym}" tile(s): only ${maxAllowed} left in the pool.`);
                return;
            }
        }
        onSetRack(normRes.normalized);
        setInputText('');
        setUpdateOpen(false);
    };

    const handleQuickAdd = (sym: string) => {
        setError(null);
        if (rack.length >= tileSet.rackSize) {
            setError(`Rack cannot hold more than ${tileSet.rackSize} tiles.`);
            return;
        }
        if ((effectiveUnseen[sym] ?? 0) <= 0) {
            setError(`No "${sym}" tiles remaining in the pool.`);
            return;
        }
        onSetRack([...rack, sym]);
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
        <div className="fixed inset-x-2 bottom-2 z-30 mx-auto flex max-w-lg flex-col gap-2 pb-[env(safe-area-inset-bottom)] lg:static lg:max-w-none">
        {(entryError || (scored && !scored.ok)) && (
            <p
            role="status"
            className="self-center rounded-md bg-white/90 px-2 py-1 text-xs font-medium text-amber-900 shadow"
            >
            {entryError ?? (scored && !scored.ok ? scored.message : '')}
            </p>
        )}

        {/* Row above the rack: badges on the left, Skip/Submit on the right */}
        <div className="flex items-end justify-between gap-2">
        <div className="flex gap-2">
        {!isAuto && (
            <Badge
            label={STRINGS.play.addDrawnTilesTitle}
            onClick={() => setUpdateOpen(true)}
            disabled={!canEditRack}
            >
            <Pencil className="h-5 w-5" aria-hidden="true" />
            </Badge>
        )}
        <Badge
        label={STRINGS.play.exchange}
        onClick={() => {
            setExchangeIdx([]);
            setExchangeOpen(true);
        }}
        disabled={!canAct}
        >
        <RefreshCw className="h-5 w-5" aria-hidden="true" />
        </Badge>
        </div>

        {draftTiles.length === 0 ? (
            <button
            type="button"
            onClick={() => setPassOpen(true)}
            disabled={!canAct}
            className="flex h-11 min-w-[120px] items-center justify-center gap-1.5 rounded-full bg-amber-500 px-5 text-sm font-bold text-amber-950 shadow-lg hover:bg-amber-400 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            >
            <SkipForward className="h-5 w-5" aria-hidden="true" />
            {STRINGS.play.pass}
            </button>
        ) : (
            <button
            type="button"
            onClick={onSubmit}
            disabled={!canSubmit}
            className="flex h-11 min-w-[120px] items-center justify-center gap-1.5 rounded-full bg-emerald-900 px-5 text-sm font-bold text-white shadow-lg hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            >
            <Check className="h-5 w-5" aria-hidden="true" />
            {scored && scored.ok ? `${STRINGS.play.submit} +${scored.move.total}` : STRINGS.play.submit}
            </button>
        )}
        </div>

        {/* The rack */}
        <div
        dir={tileSet.direction}
        className="flex items-stretch gap-1.5 rounded-2xl bg-amber-900 p-2 shadow-2xl ring-1 ring-amber-950/40"
        >
        {slots.map((slot) => {
            if (slot.kind === 'recall') {
                return (
                    <button
                    key="recall"
                    type="button"
                    onClick={onRecallDraft}
                    aria-label={STRINGS.play.rackRecallDraft}
                    style={{flexGrow: slot.count, flexBasis: 0}}
                    className="flex min-w-0 items-center justify-center gap-1 rounded-xl border-2 border-dashed border-rose-300 bg-rose-500/20 text-xs font-bold text-rose-100 hover:bg-rose-500/30 cursor-pointer"
                    >
                    <Undo2 className="h-4 w-4" aria-hidden="true" />
                    {STRINGS.play.rackRecallDraft}
                    </button>
                );
            }

            if (slot.kind === 'empty') {
                return (
                    <div
                    key={`empty-${slot.key}`}
                    className="aspect-square flex-1 basis-0 rounded-lg border-2 border-dashed border-amber-300/30"
                    />
                );
            }

            const pts = slot.sym === '?' ? 0 : (symbolMap.get(normalizeSymbol(slot.sym, tileSet.locale))?.points ?? 0);
            return (
                <button
                key={`tile-${slot.idx}`}
                type="button"
                disabled={!canAct}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPlaceTile(slot.sym)}
                aria-label={slot.sym === '?' ? 'Place blank tile' : `Place tile ${slot.sym} (${pts} pts)`}
                className="relative aspect-square min-w-0 flex-1 basis-0 rounded-lg border border-amber-700/60 bg-[#FEF9E7] text-xl font-black text-amber-950 shadow-[0_3px_0_#92400e] transition-transform active:translate-y-0.5 active:shadow-[0_1px_0_#92400e] disabled:cursor-default disabled:opacity-100 enabled:cursor-pointer sm:text-2xl"
                >
                <bdi>{slot.sym}</bdi>
                {slot.sym !== '?' && (
                    <span className="absolute bottom-0.5 end-1 font-mono text-[9px] font-semibold leading-none text-amber-900/80">
                    {pts}
                    </span>
                )}
                </button>
            );
        })}
        </div>

        {/* Update drawn tiles popup */}
        {updateOpen && (
            <Popup title={STRINGS.play.addDrawnTilesTitle} onClose={() => setUpdateOpen(false)}>
            <form onSubmit={handleUpdate} className="flex gap-2">
            <input
            type="text"
            dir={tileSet.direction}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={STRINGS.play.rackInputPlaceholder}
            aria-label={STRINGS.play.rackInputPlaceholder}
            className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
            type="submit"
            disabled={!inputText.trim()}
            className="min-h-[44px] rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
            {STRINGS.play.rackUpdateAction}
            </button>
            </form>

            <div dir={tileSet.direction} className="flex flex-wrap gap-1.5">
            {quickTapSymbols.map((sym) => {
                const avail = effectiveUnseen[sym] ?? 0;
                return (
                    <button
                    key={sym}
                    type="button"
                    onClick={() => handleQuickAdd(sym)}
                    aria-label={`Add ${sym} (${avail} left)`}
                    className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-lg border px-1.5 text-sm font-bold cursor-pointer ${
                        avail <= 0
                        ? 'border-dashed border-slate-300 bg-slate-100 text-slate-400'
                        : 'border-slate-300 bg-white text-slate-900 hover:bg-emerald-50'
                    }`}
                    >
                    <bdi>{sym}</bdi>
                    <span className="font-mono text-[10px] font-medium text-slate-500 leading-none">
                    {avail}
                    </span>
                    </button>
                );
            })}
            </div>

            {error && <p role="alert" className="text-xs font-medium text-rose-700">{error}</p>}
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
                        className={`flex h-12 w-12 items-center justify-center rounded-lg border-2 text-lg font-black cursor-pointer ${
                            on
                            ? 'border-emerald-700 bg-emerald-100 text-emerald-950 -translate-y-1'
                            : 'border-amber-700/60 bg-[#FEF9E7] text-amber-950'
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
                const symbols = exchangeIdx.map((i) => rack[i]).filter((s): s is string => Boolean(s));
                onExchange(symbols.length, symbols);
                setExchangeOpen(false);
            }}
            className="min-h-[44px] rounded-lg bg-emerald-900 px-4 text-sm font-semibold text-white disabled:opacity-40 cursor-pointer"
            >
            {`${STRINGS.play.exchange} (${exchangeIdx.length})`}
            </button>
            </Popup>
        )}

        <ConfirmDialog
        open={passOpen}
        title="Pass turn?"
        description="This logs a scoreless pass and advances to the next player."
        confirmLabel="Confirm Pass"
        onCancel={() => setPassOpen(false)}
        onConfirm={() => {
            setPassOpen(false);
            onPass();
        }}
        />
        </div>
    );
}
