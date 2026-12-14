import React, {useEffect, useId, useRef, useState} from 'react';
import {Check, Crown, Flag, ScrollText, SkipForward, Undo2, X, ZoomIn, ZoomOut, ArrowDown, ArrowLeft, ArrowRight} from 'lucide-react';
import {getPremium, STANDARD_LAYOUT} from '../../engine/layout.ts';
import type {scoreMove} from '../../engine/scoring.ts';
import type {GameState, PlacedTile, Premium} from '../../engine/types.ts';
import type {EntryCursor} from '../entry/moveEntry.ts';
import {STRINGS} from '../strings.ts';

interface BoardProps {
  game: GameState;
  draftTiles: PlacedTile[];
  cursor: EntryCursor | null;
  interactive: boolean;
  suppressKeyboard?: boolean;
  focusTick?: number;
  fitStage?: boolean;
  canSubmit?: boolean;
  canCrown?: boolean;
  showOutOfTilesFlag?: boolean;
  scored?: ReturnType<typeof scoreMove> | null;
  onRecallDraft?: () => void;
  onPass?: () => void;
  onSubmitIfValid?: () => void;
  onOutOfTiles?: () => void;
  onTapCell?: (r: number, c: number) => void;
  onTypeText?: (text: string) => void;
  onBackspace?: () => void;
  onToggleBlank?: () => void;
  onMoveCursor?: (dr: number, dc: number) => void;
  showZoomToggle?: boolean;
  onClearCursor?: () => void;
  logOpen?: boolean;
  onToggleLog?: () => void;
  dimmedCells?: Set<string>;
  hideBottomBar?: boolean;
  onZoomChange?: (zoomed: boolean) => void;
}

const PREMIUM_STYLES: Record<Premium, string> = {
  TW: 'bg-rose-700 text-white border-rose-800',
  DW: 'bg-amber-200 text-amber-950 border-amber-300',
  TL: 'bg-sky-700 text-white border-sky-800',
  DL: 'bg-sky-100 text-sky-950 border-sky-300',
};

const BOARD_CONTROL_BTN =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-xl bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-45 cursor-pointer';
export const Board: React.FC<BoardProps> = ({
  game,
  draftTiles,
  cursor,
  interactive,
  focusTick = 0,
  suppressKeyboard = false,
  fitStage = false,
  canSubmit = false,
  canCrown = false,
  showOutOfTilesFlag = false,
  scored = null,
  onRecallDraft,
  onPass,
  onSubmitIfValid,
  onOutOfTiles,
  onTapCell,
  onTypeText,
  onBackspace,
  onToggleBlank,
  onMoveCursor,
  showZoomToggle = false,
  onClearCursor,
  logOpen = false,
  onToggleLog,
  dimmedCells,
  hideBottomBar = false,
  onZoomChange,
}) => {
  const {tileSet} = game.settings;
  const isRtl = tileSet.direction === 'rtl';
  const size = STANDARD_LAYOUT.size;
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false);
  const [zoomed, setZoomed] = useState(false);
  const [fittedSize, setFittedSize] = useState<number | null>(null);

  const activePlayer = game.players[game.turnIndex];
  const draftMap = new Map<string, PlacedTile>();
  for (const t of draftTiles) {
    draftMap.set(`${t.r},${t.c}`, t);
  }

  const BAR_RESERVE = 0; // bar (40px) + gap (6px) + margin

  useEffect(() => {
    if (!fitStage) return;
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        const sq = Math.floor(Math.min(w - 20, Math.max(160, h - BAR_RESERVE)));
        setFittedSize((prev) => (prev === sq ? prev : sq));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitStage]);

  useEffect(() => {
    if (!interactive || focusTick <= 0) return;
    const active = document.activeElement;
    if (
      active &&
      active !== hiddenInputRef.current &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')
    ) {
      return;
    }
    hiddenInputRef.current?.focus({preventScroll: true});
  }, [interactive, focusTick, suppressKeyboard]);

  // Auto-scroll zoomed board container to center the active cursor (or center star)
  useEffect(() => {
    if (!zoomed || !scrollContainerRef.current) return;
    const container = scrollContainerRef.current;
    const targetR = cursor?.r ?? 7;
    const targetC = cursor?.c ?? 7;
    const cellEl = container.querySelector<HTMLElement>(`[data-cell="${targetR}-${targetC}"]`);
    if (!cellEl) return;

    const targetLeft = Math.max(
      0,
      cellEl.offsetLeft - container.clientWidth / 2 + cellEl.clientWidth / 2,
    );
    const targetTop = Math.max(
      0,
      cellEl.offsetTop - container.clientHeight / 2 + cellEl.clientHeight / 2,
    );
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({left: targetLeft, top: targetTop, behavior: 'smooth'});
    } else {
      container.scrollLeft = targetLeft;
      container.scrollTop = targetTop;
    }
  }, [zoomed, cursor?.r, cursor?.c]);

  const handleCellClick = (r: number, c: number) => {
    if (!interactive) return;
    onTapCell?.(r, c);
    const el = document.getElementById(inputId) as HTMLInputElement | null;
    el?.focus({preventScroll: true});
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!interactive) return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      onBackspace?.();
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      onToggleBlank?.();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      onSubmitIfValid?.();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onMoveCursor?.(-1, 0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onMoveCursor?.(1, 0);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onMoveCursor?.(0, isRtl ? 1 : -1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onMoveCursor?.(0, isRtl ? -1 : 1);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (composingRef.current) return;
    const val = e.target.value;
    if (val) {
      onTypeText?.(val);
      e.target.value = '';
    }
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    composingRef.current = false;
    const val = e.data || e.currentTarget.value;
    if (val) {
      onTypeText?.(val);
    }
    if (hiddenInputRef.current) {
      hiddenInputRef.current.value = '';
    }
  };

  const cursorActive = interactive && cursor !== null;

  const zoomButton = (
    <button
      type="button"
      onClick={() => {
        const next = !zoomed;
        setZoomed(next);
        onZoomChange?.(next);
      }}
      aria-label={zoomed ? 'Fit board' : 'Zoom board'}
      title={zoomed ? 'Fit board' : 'Zoom board'}
      className={BOARD_CONTROL_BTN}
    >
      {zoomed ? (
        <>
          <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
        </>
      ) : (
        <>
          <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
        </>
      )}
    </button>
  );

  const logButton = onToggleLog ? (
    <button
      type="button"
      onClick={onToggleLog}
      aria-expanded={logOpen}
      aria-pressed={logOpen}
      aria-label={logOpen ? 'Hide scores and log' : 'Show scores and log'}
      title="Scores and log"
      className={`bg-slate-600! text-white! ${BOARD_CONTROL_BTN} lg:hidden ${
        logOpen ? 'z-50 ml-50 transition' : ''
      }`}
    >
      <ScrollText className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
  ) : null;

  const deselectButton = cursorActive ? (
    <button
      type="button"
      onClick={onClearCursor}
      aria-label="Deselect cell"
      title={STRINGS.play.deselectBoard}
      className={BOARD_CONTROL_BTN}
    >
      <X className="w-3.5 h-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{STRINGS.play.deselectBoard}</span>
    </button>
  ) : null;

  const CursorArrow =
    cursor?.dir === 'down'
      ? ArrowDown
      : isRtl
        ? ArrowLeft
        : ArrowRight;

  const squareStyle =
    fitStage && fittedSize !== null
      ? {width: `${fittedSize}px`, height: `${fittedSize}px`}
      : {width: '100%', aspectRatio: '1 / 1'};

  const baseZoomSize =
    fittedSize ??
    (typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight) : 440);
  const zoomedSize = Math.max(660, Math.round(baseZoomSize * 1.5));

  const showSubmit = Boolean(canSubmit && onSubmitIfValid);
  const showCrown = showSubmit && canCrown;
  const showFlag = !showSubmit && Boolean(showOutOfTilesFlag && onOutOfTiles);

  return (
    <div
      ref={stageRef}
      className={
        fitStage
          ? `flex h-full w-full min-h-0 flex-col items-center ${
              showZoomToggle ? 'justify-start lg:justify-center' : 'justify-center'
            } gap-1.5`
          : 'flex flex-col gap-2 max-w-full'
      }
    >
      <div
        className={`relative flex justify-center w-full ${
          fitStage && fittedSize === null ? 'max-w-[540px]' : ''
        } ${zoomed ? 'min-h-0 overflow-hidden' : ''}`}
        style={squareStyle}
      >
        <div
          ref={scrollContainerRef}
          onClick={(e) => {
            if (cursorActive && e.target === e.currentTarget) onClearCursor?.();
          }}
          className={`relative w-full h-full rounded-xl border-2 border-emerald-950 bg-emerald-950 p-1 sm:p-1.5 ${
            cursorActive
              ? 'ring-2 ring-emerald-400 shadow-[0_0_20px_6px_rgba(52,211,153,0.45)]'
              : 'shadow-md'
          } ${
            zoomed
              ? fitStage && fittedSize !== null
                ? 'overflow-auto'
                : 'overflow-auto max-h-[60vh]'
              : 'overflow-hidden'
          }`}
        >
          {interactive && (
            <input
              id={inputId}
              ref={hiddenInputRef}
              type="text"
              aria-label="Board keyboard entry"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              inputMode={suppressKeyboard ? 'none' : 'text'}
              spellCheck={false}
              onKeyDown={handleKeyDown}
              onChange={handleInputChange}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={handleCompositionEnd}
              className="sr-only"
            />
          )}

          <div
            dir={tileSet.direction}
            className={`@container grid grid-cols-[repeat(15,minmax(0,1fr))] grid-rows-[repeat(15,minmax(0,1fr))] gap-[1.5px] sm:gap-[2px] bg-emerald-950 ${
              zoomed ? 'aspect-square' : 'h-full w-full aspect-square'
            }`}
            style={
              zoomed
                ? {
                    width: `${zoomedSize}px`,
                    height: `${zoomedSize}px`,
                    minWidth: `${zoomedSize}px`,
                    minHeight: `${zoomedSize}px`,
                  }
                : undefined
            }
            role="grid"
            aria-label="15 by 15 Scrabble board"
          >
            {Array.from({length: size}).map((_, r) =>
              Array.from({length: size}).map((__, c) => {
                const boardTile = game.board[r][c];
                const draftTile = draftMap.get(`${r},${c}`);
                const isCursor = interactive && cursor?.r === r && cursor?.c === c;
                const isCenter = r === 7 && c === 7;
                const prem = getPremium(STANDARD_LAYOUT, r, c);
                const isDimmed = Boolean(dimmedCells?.has(`${r},${c}`));
                const isLastMove =
                  !isDimmed &&
                  boardTile !== null &&
                  game.lastMoveSeq !== null &&
                  boardTile.moveSeq === game.lastMoveSeq;

                const cellTile = draftTile
                  ? {
                      symbol: draftTile.symbol,
                      blank: draftTile.blank,
                      points: draftTile.blank
                        ? 0
                        : (tileSet.tiles.find((t) => t.symbol === draftTile.symbol)?.points ?? 0),
                      isDraft: true,
                    }
                  : boardTile
                    ? {
                        symbol: boardTile.symbol,
                        blank: boardTile.blank,
                        points: boardTile.points,
                        isDraft: false,
                      }
                    : null;

                const baseBg = prem ? PREMIUM_STYLES[prem] : 'bg-emerald-700 text-slate-600';

                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    role="gridcell"
                    data-cell={`${r}-${c}`}
                    data-cursor={isCursor ? 'true' : undefined}
                    disabled={!interactive}
                    onClick={() => handleCellClick(r, c)}
                    aria-label={`Row ${r + 1} Column ${c + 1}${
                      cellTile
                        ? `, ${cellTile.blank ? 'blank ' : ''}${cellTile.symbol}`
                        : prem
                          ? `, ${isCenter ? 'Center Double Word' : prem}`
                          : ''
                    }`}
                    className={`relative min-w-0 min-h-0 overflow-hidden flex items-center justify-center rounded-[2px] sm:rounded-[3px] select-none transition-transform duration-100 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                      interactive ? 'cursor-pointer active:scale-95' : 'cursor-default'
                    } ${
                      cellTile
                        ? cellTile.isDraft
                          ? 'bg-amber-50 text-slate-950 ring-2 ring-inset'
                          : isDimmed
                            ? 'bg-slate-200 text-slate-700 border border-slate-400 opacity-60'
                            : isLastMove
                              ? 'bg-[#FEF9E7] text-slate-950 ring-2 ring-emerald-500 ring-inset shadow-xs'
                              : 'bg-[#FEF9E7] text-slate-950 border border-amber-300 shadow-xs'
                        : `${baseBg} border`
                    } ${isCursor ? 'ring-[3px] ring-amber-300 ring-offset-2 ring-offset-emerald-950 z-10 animate-cursor-pulse' : ''}`}
                    style={
                      cellTile?.isDraft && activePlayer
                        ? {
                            boxShadow: `inset 0 0 0 2px ${activePlayer.color}`,
                          }
                        : undefined
                    }
                  >
                    {cellTile ? (
                      <>
                        <span
                          className={`font-bold leading-none ${
                            Array.from(cellTile.symbol).length > 1
                              ? 'text-[clamp(9px,3cqw,30px)]'
                              : 'text-[clamp(11px,4cqw,40px)]'
                          } ${
                            cellTile.blank
                              ? 'underline decoration-dashed decoration-slate-400 text-slate-700 italic'
                              : 'text-slate-950'
                          }`}
                        >
                          {cellTile.symbol}
                        </span>
                        {!cellTile.blank && (
                          <span className="absolute end-[1px] bottom-[0.5px] font-mono tabular-nums font-bold leading-none text-slate-600 text-[clamp(5px,1.55cqw,14px)]">
                            {cellTile.points}
                          </span>
                        )}
                      </>
                    ) : isCursor ? (
                        <CursorArrow className="w-4 h-4 stroke-[3] text-amber-300 drop-shadow-[0_0_2px_rgba(0,0,0,1)] pointer-events-none animate-cursor-expand" />
                    ) : isCenter ? (
                      <span
                        className="text-[clamp(10px,3.2cqw,30px)] font-bold leading-none pointer-events-none"
                        aria-hidden="true"
                      >
                        ★
                      </span>
                    ) : prem ? (
                      <span className="text-[clamp(6px,1.85cqw,18px)] font-bold tracking-tight leading-none pointer-events-none">
                        {prem}
                      </span>
                    ) : null}
                  </button>
                );
              }),
            )}
          </div>
        </div>
      </div>

      {/* Board Bottom Action Bar */}
      {!hideBottomBar && (
        <div
          data-testid="board-bottom-bar"
          className="flex shrink-0 items-center justify-between gap-2 text-xs text-slate-700 min-h-[40px] w-full"
        >
          <div className="flex items-center gap-2 shrink-0">
            {logButton}
            {showZoomToggle && zoomButton}
            {deselectButton}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onRecallDraft && (
              <button
                type="button"
                onClick={onRecallDraft}
                disabled={draftTiles.length === 0}
                aria-label={STRINGS.play.rackRecallDraft}
                title={STRINGS.play.rackRecallDraft}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-600 text-white shadow-sm hover:bg-slate-300 cursor-pointer"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {showSubmit ? (
              showCrown ? (
                <button
                  type="button"
                  onClick={onSubmitIfValid}
                  aria-label={STRINGS.play.submitAndOutOfTiles}
                  title={
                    scored && scored.ok
                      ? `${STRINGS.play.submitAndOutOfTiles} +${scored.move.total}`
                      : STRINGS.play.submitAndOutOfTiles
                  }
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow-sm hover:bg-amber-400 cursor-pointer"
                >
                  <Crown className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSubmitIfValid}
                  aria-label={STRINGS.play.submit}
                  title={
                    scored && scored.ok
                      ? `${STRINGS.play.submit} +${scored.move.total}`
                      : STRINGS.play.submit
                  }
                  className="flex h-10 px-3 items-center gap-1 justify-center rounded-full bg-emerald-800 text-white shadow-sm hover:bg-emerald-700 cursor-pointer"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span className="text-xs font-bold">{STRINGS.play.submit}</span>
                </button>
              )
            ) : showFlag ? (
              <button
                type="button"
                onClick={onOutOfTiles}
                disabled={!interactive}
                aria-label={STRINGS.play.outOfTiles}
                title={STRINGS.play.outOfTiles}
                className="flex h-10 px-3 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow-sm hover:bg-amber-400 disabled:opacity-45 cursor-pointer"
              >
                <Flag className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              onPass && (
                <button
                  type="button"
                  onClick={onPass}
                  disabled={!interactive}
                  aria-label={STRINGS.play.pass}
                  title={STRINGS.play.pass}
                  className="flex h-10 px-3 gap-1 items-center justify-center rounded-full bg-rose-700 text-white shadow-sm hover:bg-rose-600 disabled:opacity-45 cursor-pointer"
                >
                  <SkipForward className="h-4 w-4" aria-hidden="true" />
                  <span className="text-xs font-bold">{STRINGS.play.pass}</span>
                </button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
};
