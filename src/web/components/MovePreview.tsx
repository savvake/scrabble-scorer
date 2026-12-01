import React, {useState} from 'react';
import {
  Check,
  Eraser,
  Flag,
  Monitor,
  Plus,
  RefreshCw,
  ScrollText,
  SkipForward,
  type LucideIcon,
} from 'lucide-react';
import {isStrictRackMode} from '../../engine/index.ts';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import type {GameState, PlacedTile} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';

interface MovePreviewProps {
  game: GameState;
  myRack?: string[];
  draftTiles: PlacedTile[];
  entryError: string | null;
  canAct: boolean;
  onSubmit: () => void;
  onClear: () => void;
  onPass: () => void;
  onExchange: (tileCount?: number, symbols?: string[]) => void;
  onQuickTypeSubmit?: (text: string) => void;
  drawOpen?: boolean;
  onToggleDraw?: () => void; // undefined hides the Add Drawn Tiles icon
  onSwitchView?: () => void;
  logOpen?: boolean;
  onToggleLog?: () => void;
  surrenderLabel?: string;
  onSurrender?: () => void; // undefined hides the surrender icon
}

function ActionIcon({
  label,
  icon: Icon,
  onClick,
  disabled,
  active,
  tone = 'default',
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  tone?: 'default' | 'primary' | 'warn';
}) {
  const tones = {
    default: active
      ? 'border-emerald-800 bg-emerald-100 text-emerald-950 hover:bg-emerald-200'
      : 'border-slate-700 bg-white text-slate-900 hover:bg-slate-100',
    primary: 'border-emerald-950 bg-emerald-800 text-white hover:bg-emerald-700',
    warn: 'border-amber-800 bg-amber-400 text-amber-950 hover:bg-amber-300',
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-center rounded-xl border-2 shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap ${tones[tone]}`}
    >
      <Icon className="w-5 h-5" aria-hidden="true" />
    </button>
  );
}

export const MovePreview: React.FC<MovePreviewProps> = ({
  game,
  myRack,
  draftTiles,
  entryError,
  canAct,
  onSubmit,
  onClear,
  onPass,
  onExchange,
  onQuickTypeSubmit,
  drawOpen,
  onToggleDraw,
  onSwitchView,
  logOpen,
  onToggleLog,
  surrenderLabel,
  onSurrender,
}) => {
  const [confirmPassOpen, setConfirmPassOpen] = useState(false);
  const [confirmExchangeOpen, setConfirmExchangeOpen] = useState(false);
  const [exchangeCount, setExchangeCount] = useState('');
  const [selectedExchangeIdx, setSelectedExchangeIdx] = useState<number[]>([]);
  const [quickText, setQuickText] = useState('');
  const composingRef = React.useRef(false);

  const {tileSet} = game.settings;
  const isStrictRack = isStrictRackMode(game.settings.distributionMode);
  const activePlayer = game.players[game.turnIndex];
  const heldRack =
    myRack ??
    game.myRack ??
    (activePlayer
      ? (game.racks?.[activePlayer.id] ?? game.allRacks?.[activePlayer.id])
      : undefined) ??
    [];
  const isAuto = game.settings.distributionMode === 'auto';
  const bagTotal = game.bagTotal ?? tileSet.tiles.reduce((s, t) => s + t.count, 0) + tileSet.blanks;
  const maxSelectable = Math.min(heldRack.length, bagTotal, tileSet.rackSize);
  const exchangeBlockedByBag =
    isStrictRack && (isAuto ? bagTotal < tileSet.rackSize : bagTotal === 0);

  const scored =
    draftTiles.length > 0 ? scoreMove(game.board, STANDARD_LAYOUT, tileSet, draftTiles) : null;

  const isValidMove = Boolean(scored && scored.ok && canAct);

  const openExchange = () => {
    setExchangeCount('');
    setSelectedExchangeIdx([]);
    setConfirmExchangeOpen(true);
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2 lg:gap-3 lg:p-4">
      {/* Single action row */}
      <div className="flex items-center gap-1">
        {onToggleDraw && (
          <ActionIcon
            label={STRINGS.play.addDrawnTilesTitle}
            icon={Plus}
            onClick={onToggleDraw}
            active={drawOpen}
          />
        )}
        <ActionIcon
          label={STRINGS.play.submit}
          icon={Check}
          onClick={onSubmit}
          disabled={!isValidMove}
          tone="primary"
        />
        {draftTiles.length > 0 && (
          <ActionIcon
            label={STRINGS.play.clear}
            icon={Eraser}
            onClick={onClear}
            disabled={!canAct}
          />
        )}
        <ActionIcon
          label={STRINGS.play.pass}
          icon={SkipForward}
          onClick={() => setConfirmPassOpen(true)}
          disabled={!canAct}
        />
        <ActionIcon
          label={STRINGS.play.exchange}
          icon={RefreshCw}
          onClick={openExchange}
          disabled={!canAct}
        />
        {onSwitchView && (
          <ActionIcon label={STRINGS.play.boardView} icon={Monitor} onClick={onSwitchView} />
        )}
        {onToggleLog && (
          <ActionIcon
            label={logOpen ? 'Hide action log' : 'Show action log'}
            icon={ScrollText}
            onClick={onToggleLog}
            active={logOpen}
          />
        )}
        {onSurrender && (
          <ActionIcon
            label={surrenderLabel ?? STRINGS.play.surrender}
            icon={Flag}
            onClick={onSurrender}
            tone="warn"
          />
        )}
      </div>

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
      <div className="min-h-[44px] flex flex-col justify-center">
        {entryError && (
          <p className="text-sm font-medium text-red-700" role="status">
            {entryError}
          </p>
        )}

        {draftTiles.length === 0 && !entryError && (
          <p className="text-xs lg:text-sm text-slate-500">{STRINGS.play.tapToStart}</p>
        )}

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
          onPass();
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
            onExchange(chosenSymbols.length, chosenSymbols);
            return;
          }
          const parsed = exchangeCount.trim() ? Number(exchangeCount) : undefined;
          setConfirmExchangeOpen(false);
          onExchange(parsed && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined);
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
    </div>
  );
};
