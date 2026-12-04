import React, {useMemo, useState} from 'react';
import {AlertCircle, ArrowUpDown, RotateCcw, Trash2, X} from 'lucide-react';
import {
  getPreMoveContext,
  previewAdjustMove,
  STANDARD_LAYOUT,
} from '../../engine/index.ts';
import type {GameState, PlacedTile} from '../../engine/types.ts';
import type {EntryCursor} from '../entry/moveEntry.ts';
import {STRINGS} from '../strings.ts';
import {Board} from './Board.tsx';
import {TilePalette} from './TilePalette.tsx';

export interface AdjustMoveModalProps {
  game: GameState;
  targetSeq: number | null;
  isOpen: boolean;
  onClose: () => void;
  onApply: (
    targetSeq: number,
    tiles: PlacedTile[],
  ) => Promise<{ok: boolean; message?: string}> | {ok: boolean; message?: string};
}

function tilesEqual(a: PlacedTile[], b: PlacedTile[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i]!.r !== b[i]!.r ||
      a[i]!.c !== b[i]!.c ||
      a[i]!.symbol !== b[i]!.symbol ||
      a[i]!.blank !== b[i]!.blank
    ) {
      return false;
    }
  }
  return true;
}

const AdjustMoveModalInner: React.FC<{
  game: GameState;
  targetSeq: number;
  onClose: () => void;
  onApply: AdjustMoveModalProps['onApply'];
}> = ({game, targetSeq, onClose, onApply}) => {
  const ctx = useMemo(() => getPreMoveContext(game.events, targetSeq), [game.events, targetSeq]);
  const initialTiles = useMemo(
    () =>
      ctx.ok
        ? [...ctx.targetEvent.tiles]
            .map((t) => ({r: t.r, c: t.c, symbol: t.symbol, blank: t.blank}))
            .sort((a, b) => a.r - b.r || a.c - b.c)
        : [],
    [ctx],
  );

  const [editedTiles, setEditedTiles] = useState<PlacedTile[]>(initialTiles);
  const [selectedCell, setSelectedCell] = useState<{r: number; c: number} | null>(() =>
    initialTiles[0] ? {r: initialTiles[0].r, c: initialTiles[0].c} : {r: 7, c: 7},
  );
  const [relocatingKey, setRelocatingKey] = useState<string | null>(null);
  const [blankPending, setBlankPending] = useState(false);
  const [squareHint, setSquareHint] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const sortedEditedTiles = useMemo(
    () => [...editedTiles].sort((a, b) => a.r - b.r || a.c - b.c),
    [editedTiles],
  );

  const hasChanges = useMemo(
    () => !tilesEqual(sortedEditedTiles, initialTiles),
    [sortedEditedTiles, initialTiles],
  );

  const isRtl = game.settings.tileSet.direction === 'rtl';
  const size = STANDARD_LAYOUT.size;

  const displayGame: GameState = useMemo(() => {
    if (!ctx.ok) return game;
    const mergedBoard = ctx.preState.board.map((row, r) =>
      row.map((cell, c) => {
        if (cell) return cell;
        const postCell = ctx.postMoveBoard[r]?.[c];
        return postCell ?? null;
      }),
    );
    const targetPlayerIdx = ctx.targetEvent
      ? Math.max(
          0,
          game.players.findIndex((p) => p.id === ctx.targetEvent.playerId),
        )
      : game.turnIndex;
    return {
      ...ctx.preState,
      board: mergedBoard,
      lastMoveSeq: null,
      turnIndex: targetPlayerIdx,
    };
  }, [ctx, game]);

  const preview = useMemo(() => {
    const skipRackValidation =
      game.settings.distributionMode === 'manual' && !game.racks && !game.allRacks;
    return previewAdjustMove(game.events, targetSeq, sortedEditedTiles, {
      skipRackValidation,
    });
  }, [game.events, game.settings.distributionMode, game.racks, game.allRacks, targetSeq, sortedEditedTiles]);

  if (!ctx.ok) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Adjust Move #${targetSeq}`}
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl flex flex-col gap-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900">
              Adjust Move #{targetSeq}
            </h2>
            <button
              type="button"
              aria-label="Close Adjust Move"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-slate-700 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <p role="alert" className="text-sm text-red-700 font-medium">
            {ctx.message}
          </p>
        </div>
      </div>
    );
  }

  const targetPlayer = game.players.find((p) => p.id === ctx.targetEvent.playerId);
  const selectedKey = selectedCell ? `${selectedCell.r},${selectedCell.c}` : null;
  const selectedTile = selectedKey
    ? editedTiles.find((t) => `${t.r},${t.c}` === selectedKey)
    : undefined;

  const isLockedCell = (r: number, c: number) =>
    ctx.preState.board[r]?.[c] !== null || ctx.postMoveCells.has(`${r},${c}`);

  const findNextEditableCell = (fromR: number, fromC: number): {r: number; c: number} | null => {
    const dc = isRtl ? -1 : 1;
    let c = fromC + dc;
    while (c >= 0 && c < size) {
      if (!isLockedCell(fromR, c) && !editedTiles.some((t) => t.r === fromR && t.c === c)) {
        return {r: fromR, c};
      }
      c += dc;
    }
    return null;
  };

  const handleTapCell = (r: number, c: number) => {
    setSubmitError(null);
    if (isLockedCell(r, c)) {
      setRelocatingKey(null);
      setSquareHint('Square occupied by another move.');
      return;
    }
    setSquareHint(null);
    const key = `${r},${c}`;
    const existingHere = editedTiles.find((t) => `${t.r},${t.c}` === key);

    if (relocatingKey && !existingHere) {
      setEditedTiles((prev) =>
        prev.map((t) => (`${t.r},${t.c}` === relocatingKey ? {...t, r, c} : t)),
      );
      setRelocatingKey(null);
      setSelectedCell({r, c});
      setBlankPending(false);
      return;
    }

    setRelocatingKey(null);
    setSelectedCell({r, c});
    setBlankPending(false);
  };

  const handleSelectSymbol = (symbol: string) => {
    setSubmitError(null);
    setSquareHint(null);
    setRelocatingKey(null);

    const anchor =
      selectedCell ??
      (sortedEditedTiles[0] ? {r: sortedEditedTiles[0].r, c: sortedEditedTiles[0].c} : {r: 7, c: 7});

    if (isLockedCell(anchor.r, anchor.c)) {
      setSquareHint('Select an unlocked board square first.');
      return;
    }

    const existingIdx = editedTiles.findIndex((t) => t.r === anchor.r && t.c === anchor.c);
    if (existingIdx >= 0) {
      setEditedTiles((prev) =>
        prev.map((t, idx) => (idx === existingIdx ? {...t, symbol, blank: blankPending} : t)),
      );
      setBlankPending(false);
      return;
    }

    setEditedTiles((prev) => [
      ...prev,
      {r: anchor.r, c: anchor.c, symbol, blank: blankPending},
    ]);
    setBlankPending(false);
    const next = findNextEditableCell(anchor.r, anchor.c);
    if (next) {
      setSelectedCell(next);
    }
  };

  const handleToggleBlank = () => {
    setSubmitError(null);
    setSquareHint(null);
    if (selectedTile) {
      const nextBlank = !selectedTile.blank;
      setEditedTiles((prev) =>
        prev.map((t) =>
          t.r === selectedTile.r && t.c === selectedTile.c ? {...t, blank: nextBlank} : t,
        ),
      );
      setBlankPending(nextBlank);
    } else {
      setBlankPending((prev) => !prev);
    }
  };

  const handleRemoveSelectedOrLast = () => {
    setSubmitError(null);
    setSquareHint(null);
    setRelocatingKey(null);
    if (selectedTile) {
      setEditedTiles((prev) =>
        prev.filter((t) => !(t.r === selectedTile.r && t.c === selectedTile.c)),
      );
      setBlankPending(false);
      return;
    }
    if (sortedEditedTiles.length > 0) {
      const last = sortedEditedTiles[sortedEditedTiles.length - 1]!;
      setEditedTiles((prev) => prev.filter((t) => !(t.r === last.r && t.c === last.c)));
      setSelectedCell({r: last.r, c: last.c});
      setBlankPending(false);
    }
  };

  const handleClearMove = () => {
    setSubmitError(null);
    setSquareHint(null);
    setRelocatingKey(null);
    setEditedTiles([]);
    setBlankPending(false);
  };

  const handleReset = () => {
    setSubmitError(null);
    setSquareHint(null);
    setRelocatingKey(null);
    setEditedTiles(initialTiles);
    setSelectedCell(
      initialTiles[0] ? {r: initialTiles[0].r, c: initialTiles[0].c} : {r: 7, c: 7},
    );
    setBlankPending(false);
  };

  const handleApply = async () => {
    if (!preview.ok || !hasChanges || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await onApply(targetSeq, sortedEditedTiles);
      if (!res.ok) {
        setSubmitError(res.message ?? 'Could not adjust move.');
      } else {
        onClose();
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not adjust move.');
    } finally {
      setSubmitting(false);
    }
  };

  const cursor: EntryCursor | null = selectedCell
    ? {r: selectedCell.r, c: selectedCell.c, dir: 'along'}
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Adjust Move #${targetSeq}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-3 sm:p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-950 truncate">
              Adjust Move #{targetSeq}
              {targetPlayer ? (
                <>
                  {' '}
                  · <bdi>{targetPlayer.name}</bdi>
                </>
              ) : null}
            </h2>
            <p className="text-xs text-slate-600">
              Tap a square to select, replace letters or blank status, relocate tiles, or clear to 0 tiles.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Adjust Move"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-slate-700 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {/* Replica Board */}
          <div className="md:col-span-6 flex flex-col gap-2">
            <div className="mx-auto w-full max-w-[380px]">
              <Board
                game={displayGame}
                draftTiles={sortedEditedTiles}
                cursor={cursor}
                interactive={true}
                suppressKeyboard={true}
                dimmedCells={ctx.postMoveCells}
                hideBottomBar={true}
                onTapCell={handleTapCell}
              />
            </div>
            {ctx.postMoveCells.size > 0 && (
              <p className="text-[11px] text-slate-500 text-center">
                Dimmed tiles were placed on later turns (verified automatically on apply).
              </p>
            )}
          </div>

          {/* Controls, Tile Tray & Unified TilePalette */}
          <div className="md:col-span-6 flex flex-col gap-3">
            {/* Active Move Tile Tray */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Move Tiles ({sortedEditedTiles.length})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedTile && (
                    <button
                      type="button"
                      onClick={() =>
                        setRelocatingKey((prev) =>
                          prev === selectedKey ? null : (selectedKey ?? null),
                        )
                      }
                      aria-pressed={relocatingKey === selectedKey}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                        relocatingKey === selectedKey
                          ? 'border-emerald-950 bg-emerald-800 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      {relocatingKey === selectedKey ? 'Tap empty square' : 'Move Tile'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearMove}
                    disabled={sortedEditedTiles.length === 0}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-50 disabled:opacity-45 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {STRINGS.host.clearMove}
                  </button>
                </div>
              </div>

              <div
                dir={game.settings.tileSet.direction}
                className="flex flex-wrap gap-1.5 min-h-[38px] items-center"
              >
                {sortedEditedTiles.length === 0 ? (
                  <span className="text-xs italic text-slate-500">
                    Cleared — 0 tiles (move counts as 0 pts).
                  </span>
                ) : (
                  sortedEditedTiles.map((t) => {
                    const key = `${t.r},${t.c}`;
                    const isSel = selectedKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setSelectedCell({r: t.r, c: t.c});
                          setRelocatingKey(null);
                          setBlankPending(false);
                          setSquareHint(null);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border-2 px-2.5 py-1 text-xs font-bold cursor-pointer ${
                          isSel
                            ? 'border-emerald-900 bg-emerald-50 text-emerald-950'
                            : 'border-amber-300 bg-[#FEF9E7] text-slate-900 hover:bg-amber-100'
                        }`}
                      >
                        <span className={t.blank ? 'underline decoration-dashed italic' : ''}>
                          {t.symbol}
                        </span>
                        {t.blank && <span className="text-[10px] text-slate-500">(blank)</span>}
                      </button>
                    );
                  })
                )}
              </div>

              {squareHint && (
                <p className="text-xs font-medium text-amber-800" role="status">
                  {squareHint}
                </p>
              )}
            </div>

            {/* Unified TilePalette (letters + ? blank toggle) */}
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold">
                  {selectedTile
                    ? 'Tap a tile to replace selected, or tap ? to toggle blank'
                    : 'Tap a tile to place on selected square'}
                </span>
              </div>
              <TilePalette
                tileSet={game.settings.tileSet}
                blankPending={blankPending}
                disabled={submitting}
                onSelectSymbol={handleSelectSymbol}
                onToggleBlank={handleToggleBlank}
                onBackspace={handleRemoveSelectedOrLast}
              />
            </div>

            {/* Live Validation & Score Preview */}
            <div
              className={`rounded-xl border p-3 text-xs ${
                !preview.ok
                  ? 'border-red-300 bg-red-50 text-red-900'
                  : 'border-emerald-200 bg-emerald-50/70 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-slate-600 mb-1">
                <span>
                  Original:{' '}
                  <strong className="text-slate-900">
                    <bdi>
                      {ctx.targetEvent.words.length > 0
                        ? ctx.targetEvent.words.map((w) => w.text).join(', ')
                        : STRINGS.history.clearedMove}
                    </bdi>
                  </strong>
                </span>
                <span className="font-mono tabular-nums font-bold text-slate-900">
                  +{ctx.targetEvent.score}
                </span>
              </div>

              {preview.ok ? (
                <div className="flex items-center justify-between gap-2">
                  <span>
                    Updated:{' '}
                    <strong className="text-emerald-950">
                      <bdi>
                        {preview.cleared
                          ? STRINGS.history.clearedMove
                          : preview.newWords.join(', ')}
                      </bdi>
                    </strong>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-emerald-900">
                    +{preview.newScore} (
                    {preview.newScore - preview.previousScore >= 0 ? '+' : ''}
                    {preview.newScore - preview.previousScore})
                  </span>
                </div>
              ) : (
                <p role="alert" className="flex items-start gap-1.5 font-semibold text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{preview.message}</span>
                </p>
              )}
            </div>

            {submitError && (
              <p role="alert" className="text-xs font-semibold text-red-700">
                {submitError}
              </p>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={handleReset}
            disabled={!hasChanges || submitting}
            className="inline-flex items-center gap-1.5 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[42px] rounded-xl border-2 border-slate-700 bg-white px-4 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={!preview.ok || !hasChanges || submitting}
              className="min-h-[42px] rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45 cursor-pointer"
            >
              {STRINGS.host.applyMove}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AdjustMoveModal: React.FC<AdjustMoveModalProps> = ({
  game,
  targetSeq,
  isOpen,
  onClose,
  onApply,
}) => {
  if (!isOpen || targetSeq === null) return null;
  return (
    <AdjustMoveModalInner
      key={targetSeq}
      game={game}
      targetSeq={targetSeq}
      onClose={onClose}
      onApply={onApply}
    />
  );
};
