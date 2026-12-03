<<<<<<< HEAD
import React from 'react';
=======
import React, {useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {isStrictRackMode} from '../../engine/index.ts';
>>>>>>> refs/remotes/origin/main
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import type {GameState, PlacedTile} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface MovePreviewProps {
  game: GameState;
  draftTiles: PlacedTile[];
  entryError: string | null;
<<<<<<< HEAD
}

export const MovePreview: React.FC<MovePreviewProps> = ({game, draftTiles, entryError}) => {
=======
  canAct: boolean;
  onSubmit?: () => void;
  onClear?: () => void;
  onPass?: () => void;
  onExchange?: (tileCount?: number, symbols?: string[]) => void;
  onQuickTypeSubmit?: (text: string) => void;
  drawOpen?: boolean;
  onToggleDraw?: () => void; // undefined hides the Add Drawn Tiles icon
  onSwitchView?: () => void;
  logOpen?: boolean;
  onToggleLog?: () => void;
  surrenderLabel?: string;
  onSurrender?: () => void; // undefined hides the surrender icon
}

export const MovePreview: React.FC<MovePreviewProps> = ({
  game,
  myRack,
  draftTiles,
  entryError,
  canAct,
  onSubmit: _onSubmit,
  onClear: _onClear,
  onPass,
  onExchange,
  onQuickTypeSubmit,
  drawOpen: _drawOpen,
  onToggleDraw: _onToggleDraw,
  onSwitchView: _onSwitchView,
  logOpen: _logOpen,
  onToggleLog: _onToggleLog,
  surrenderLabel: _surrenderLabel,
  onSurrender: _onSurrender,
}) => {
  const [confirmPassOpen, setConfirmPassOpen] = useState(false);
  const [confirmExchangeOpen, setConfirmExchangeOpen] = useState(false);
  const [exchangeCount, setExchangeCount] = useState('');
  const [selectedExchangeIdx, setSelectedExchangeIdx] = useState<number[]>([]);
  const [quickText, setQuickText] = useState('');
  const composingRef = React.useRef(false);

>>>>>>> refs/remotes/origin/main
  const {tileSet} = game.settings;
  const scored =
    draftTiles.length > 0 ? scoreMove(game.board, STANDARD_LAYOUT, tileSet, draftTiles) : null;
<<<<<<< HEAD
  const validMove = scored?.ok ? scored.move : null;
  const warning = validMove?.warnings[0]?.message;
  const problem = entryError ?? (scored && !scored.ok ? scored.message : null);

  return (
    <div className="flex items-center gap-2 overflow-hidden">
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
              <span key={`${w.text}-${idx}`} className="shrink-0 text-sm font-semibold text-slate-900">
                <bdi>{w.text}</bdi>{' '}
                <span className="font-mono tabular-nums text-emerald-800">+{w.score}</span>
              </span>
            ))}
            {validMove.bingo && (
              <span className="shrink-0 text-xs font-bold text-amber-800">
                Bingo +{tileSet.bingoBonus}
              </span>
            )}
            {warning && (
              <span className="min-w-0 truncate text-xs text-amber-800">{warning}</span>
            )}
          </div>
          <span className="shrink-0 font-mono text-xl font-bold tabular-nums text-emerald-900">
            +{validMove.total}
          </span>
        </>
      ) : (
        <p className="text-xs text-slate-500 lg:text-sm">{STRINGS.play.tapToStart}</p>
      )}
=======

  const openExchange = () => {
    setExchangeCount('');
    setSelectedExchangeIdx([]);
    setConfirmExchangeOpen(true);
  };

  return (
    <div className="flex flex-col gap-2 p-2 lg:gap-3 lg:p-4">
      {onExchange && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={STRINGS.play.exchange}
            title={STRINGS.play.exchange}
            onClick={openExchange}
            disabled={!canAct}
            className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center rounded-xl border-2 border-slate-700 bg-white px-3 text-slate-900 shadow-sm hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="ms-1.5 font-bold text-sm hidden sm:inline">{STRINGS.play.exchange}</span>
          </button>
        </div>
      )}

      {/* Direct keyboard / IME input box, only when no rack is in use */}
      {canAct && onQuickTypeSubmit && !isStrictRack && (
        <div className="flex items-center gap-2">
          <input
            type="text"
            dir={tileSet.direction}
            value={quickText}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              const v = e.currentTarget.value || e.data;
              if (v) {
                onQuickTypeSubmit(v);
              }
              setQuickText('');
            }}
            onChange={(e) => {
              const v = e.target.value;
              if (composingRef.current) {
                setQuickText(v);
                return;
              }
              setQuickText(v);
              if (v) {
                onQuickTypeSubmit(v);
                setQuickText('');
              }
            }}
            placeholder="Tap a square, then type or use tiles below…"
            aria-label="Type letters at cursor"
            className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-800 focus:bg-white focus:outline-none"
          />
        </div>
      )}

      {/* Live Preview Strip (fixed min-height prevents layout jumping) */}
      <div className="flex flex-col justify-center">
        {entryError && (
          <p className="text-sm font-medium text-red-700" role="status">
            {entryError}
          </p>
        )}

        {/* {draftTiles.length === 0 && !entryError && (
          <p className="text-xs lg:text-sm text-slate-500">{STRINGS.play.tapToStart}</p>
        )} */}

        {scored && !scored.ok && (
          <p className="text-sm font-medium text-amber-800" role="status">
            {scored.message}
          </p>
        )}

        {scored && scored.ok && (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div dir={tileSet.direction} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {scored.move.words.map((w, idx) => (
                  <span key={`${w.text}-${idx}`} className="text-sm font-semibold text-slate-900">
                    <bdi>{w.text}</bdi>{' '}
                    <span className="font-mono tabular-nums text-emerald-800">+{w.score}</span>
                  </span>
                ))}
                {scored.move.bingo && (
                  <span className="text-xs font-bold text-amber-800">
                    Bingo +{tileSet.bingoBonus}
                  </span>
                )}
              </div>
              <div className="font-mono tabular-nums text-base font-bold text-emerald-900">
                Total: +{scored.move.total} pts
              </div>
            </div>

            {scored.move.warnings.length > 0 && (
              <div className="text-xs text-amber-800">
                {scored.move.warnings.map((w, idx) => (
                  <div key={idx}>Warning: {w.message}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmPassOpen}
        title="Pass turn?"
        description="This logs a scoreless pass and advances to the next player."
        confirmLabel="Confirm Pass"
        onCancel={() => setConfirmPassOpen(false)}
        onConfirm={() => {
          setConfirmPassOpen(false);
          onPass?.();
        }}
      />

      <ConfirmDialog
        open={confirmExchangeOpen}
        title="Exchange tiles?"
        description="Logs a scoreless exchange turn and advances to the next player."
        confirmLabel="Confirm Exchange"
        confirmDisabled={
          isStrictRack &&
          (exchangeBlockedByBag ||
            selectedExchangeIdx.length === 0 ||
            selectedExchangeIdx.length > maxSelectable)
        }
        onCancel={() => setConfirmExchangeOpen(false)}
        onConfirm={() => {
          if (isStrictRack) {
            const chosenSymbols = selectedExchangeIdx
              .map((idx) => heldRack[idx])
              .filter((s): s is string => typeof s === 'string');
            setConfirmExchangeOpen(false);
            onExchange?.(chosenSymbols.length, chosenSymbols);
            return;
          }
          const parsed = exchangeCount.trim() ? Number(exchangeCount) : undefined;
          setConfirmExchangeOpen(false);
          onExchange?.(parsed && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined);
        }}
      >
        {isStrictRack ? (
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-slate-700 tabular-nums">
              Select 1–{Math.max(1, maxSelectable)} rack tiles to exchange (Bag remaining:{' '}
              {bagTotal})
            </div>
            {heldRack.length === 0 ? (
              <p className="text-xs text-amber-800">
                {isAuto
                  ? 'Your rack is empty — no tiles available to exchange.'
                  : 'Your rack is empty. Update your rack before exchanging.'}
              </p>
            ) : bagTotal === 0 ? (
              <p className="text-xs text-amber-800">
                Bag is empty — no tiles available to exchange.
              </p>
            ) : isAuto && bagTotal < tileSet.rackSize ? (
              <p className="text-xs text-amber-800">
                Need at least {tileSet.rackSize} tiles in the bag to exchange ({bagTotal} left).
              </p>
            ) : (
              <div dir={tileSet.direction} className="flex flex-wrap gap-2">
                {heldRack.map((sym, idx) => {
                  const checked = selectedExchangeIdx.includes(idx);
                  const limitReached = !checked && selectedExchangeIdx.length >= maxSelectable;
                  return (
                    <label
                      key={`${sym}-${idx}`}
                      className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg border text-sm font-bold transition-colors ${
                        checked
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-950 cursor-pointer'
                          : limitReached
                            ? 'border-slate-200 bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed'
                            : 'border-amber-300 bg-[#FEF9E7] text-slate-900 hover:bg-amber-100 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Exchange tile ${idx + 1}: ${sym}`}
                        checked={checked}
                        disabled={limitReached}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedExchangeIdx((prev) => [...prev, idx]);
                          } else {
                            setSelectedExchangeIdx((prev) => prev.filter((i) => i !== idx));
                          }
                        }}
                        className="accent-emerald-800"
                      />
                      <bdi>{sym}</bdi>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <label className="block text-xs font-medium text-slate-700">
            Tiles exchanged (optional, 1–{tileSet.rackSize})
            <input
              type="number"
              min={1}
              max={tileSet.rackSize}
              value={exchangeCount}
              onChange={(e) => setExchangeCount(e.target.value)}
              placeholder="Optional count"
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
            />
          </label>
        )}
      </ConfirmDialog>
>>>>>>> refs/remotes/origin/main
    </div>
  );
};
