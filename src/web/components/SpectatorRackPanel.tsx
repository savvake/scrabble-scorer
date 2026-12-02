import React from 'react';
import {buildSymbolMap, isStrictRackMode, normalizeSymbol} from '../../engine/index.ts';
import type {GameState, PlayerInfo} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface SpectatorRackPanelProps {
  game: GameState;
  members: PlayerInfo[] | {id: string; name: string}[];
  hideOpenRacks?: boolean;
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

export function SpectatorRackPanel({
  game,
  members,
  hideOpenRacks = false,
}: SpectatorRackPanelProps) {
  if (!isStrictRackMode(game.settings.distributionMode)) {
    return null;
  }

  const openRacks = hideOpenRacks ? undefined : (game.allRacks ?? game.racks);
  const isSpectatorView = openRacks !== undefined;
  const rackCounts = game.rackCounts ?? {};
  const bagTotal = game.bagTotal ?? 0;
  const activePlayer = game.players[game.turnIndex];
  const {tileSet} = game.settings;
  const symbolMap = buildSymbolMap(tileSet);

  const getPlayerName = (id: string) => {
    const player = game.players.find((p) => p.id === id);
    if (player) return player.name;
    const found = members.find((m) => m.id === id);
    return found?.name ?? id;
  };

  if (!isSpectatorView) {
    // Player / shared-device Big Screen view: face-down tile-back counters & combined unseen tiles (SPEC §14.2)
    const unseenCounts = game.unseenCounts ?? {};
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h3 className="text-xs font-bold text-slate-800 tracking-wide uppercase">
            {STRINGS.play.playerBigScreenRacksTitle}
          </h3>
          <span className="text-[11px] font-semibold text-emerald-900 tabular-nums">
            {STRINGS.play.bagTotalLabel}: {bagTotal}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {game.players.map((p) => {
            const count = rackCounts[p.id] ?? 0;
            const isActive =
              (game.status === 'in_progress' || game.status === 'paused') &&
              activePlayer?.id === p.id;
            return (
              <div
                key={p.id}
                className={`rounded-lg border p-3 flex flex-col gap-2 ${
                  isActive ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <svg viewBox="0 0 10 10" className="h-2 w-2 shrink-0" aria-hidden="true">
                      <rect width="10" height="10" rx="2" fill={p.color} />
                    </svg>
                    <strong className="truncate text-sm sm:text-base font-bold text-slate-950">
                      <bdi>{getPlayerName(p.id)}</bdi>
                    </strong>
                  </span>
                  <span className="shrink-0 text-[10px] font-medium text-slate-500 tabular-nums">
                    {isActive && (
                      <span className="font-semibold text-emerald-800">Turn · </span>
                    )}
                    {count} {count === 1 ? 'tile' : 'tiles'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 min-h-[28px] items-center" aria-hidden="true">
                  {count === 0 ? (
                    <span className="text-[10px] text-slate-400 tabular-nums">0 tiles held</span>
                  ) : (
                    Array.from({length: count}).map((_, idx) => (
                      <div
                        key={idx}
                        className="w-6 h-6 rounded bg-slate-700 border border-slate-800 shadow-2xs"
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {Object.keys(unseenCounts).length > 0 && (
          <div className="flex flex-col gap-2 border-t border-slate-100 pt-3">
            <h4 className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
              {STRINGS.play.unseenPoolTitle}
            </h4>
            <div
              dir={tileSet.direction}
              className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1.5 bg-slate-50 rounded-lg border border-slate-200"
            >
              {Object.entries(unseenCounts).map(
                ([sym, count]) =>
                  count > 0 && (
                    <div
                      key={sym}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-200 rounded text-xs font-medium text-slate-800 shadow-2xs tabular-nums"
                    >
                      <span className="font-bold text-emerald-800">
                        <bdi>{sym}</bdi>
                      </span>
                      <span className="text-slate-500">×{count}</span>
                    </div>
                  ),
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Spectator Big Screen view: open player racks & exact bag pool breakdown
  const bagCounts = game.bagCounts ?? {};

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-3">
      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
        <h3 className="text-xs font-bold text-slate-800 tracking-wide uppercase">
          {STRINGS.play.spectatorRacksTitle}
        </h3>
        <span className="text-[11px] font-semibold text-emerald-900 tabular-nums">
          {STRINGS.play.bagTotalLabel}: {bagTotal}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {game.players.map((p) => {
          const rack = openRacks[p.id] ?? [];
          const totalSlots = Math.max(tileSet.rackSize, rack.length);
          const gridColsClass = RACK_GRID_COLS[totalSlots] ?? 'grid-cols-7';
          const isActive =
            (game.status === 'in_progress' || game.status === 'paused') &&
            activePlayer?.id === p.id;
          return (
            <div
              key={p.id}
              data-spectator-player={p.id}
              className={`rounded-lg border p-3 flex flex-col gap-2 ${
                isActive ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <svg viewBox="0 0 10 10" className="h-2 w-2 shrink-0" aria-hidden="true">
                    <rect width="10" height="10" rx="2" fill={p.color} />
                  </svg>
                  <strong className="truncate text-sm sm:text-base font-bold text-slate-950">
                    <bdi>{getPlayerName(p.id)}</bdi>
                  </strong>
                </span>
                <span className="shrink-0 text-[10px] font-medium text-slate-500 tabular-nums">
                  {isActive && <span className="font-semibold text-emerald-800">Turn · </span>}
                  {rack.length} {rack.length === 1 ? 'tile' : 'tiles'}
                </span>
              </div>
              {rack.length === 0 ? (
                <div className="min-h-[32px] flex items-center">
                  <span className="text-[10px] text-slate-400 italic">Empty rack</span>
                </div>
              ) : (
                <div
                  dir={tileSet.direction}
                  className={`grid ${gridColsClass} gap-1 items-center`}
                >
                  {Array.from({length: totalSlots}, (_, idx) => {
                    if (idx >= rack.length) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          aria-hidden="true"
                          className="aspect-square w-full rounded border border-dashed border-slate-300/80 bg-white/40"
                        />
                      );
                    }
                    const sym = rack[idx]!;
                    const pts =
                      sym === '?'
                        ? 0
                        : (symbolMap.get(normalizeSymbol(sym, tileSet.locale))?.points ?? 0);
                    return (
                      <div
                        key={idx}
                        className="relative flex aspect-square w-full items-center justify-center rounded border border-amber-300 bg-[#FEF9E7] text-xs font-bold text-amber-950 shadow-2xs"
                      >
                        <bdi>{sym}</bdi>
                        {sym !== '?' && (
                          <span className="absolute bottom-0 end-0.5 font-mono text-[7px] font-medium leading-none text-amber-900/70">
                            {pts}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {(() => {
        const distEntries = [
          ...tileSet.tiles.map((t) => ({
            sym: normalizeSymbol(t.symbol, tileSet.locale),
            total: t.count,
          })),
          ...(tileSet.blanks > 0 ? [{sym: '?', total: tileSet.blanks}] : []),
        ];
        return (
          <div
            role="region"
            aria-label={STRINGS.play.bagPoolTitle}
            className="flex flex-col gap-2 border-t border-slate-100 pt-3"
          >
            <h4 className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
              {STRINGS.play.bagPoolTitle}
            </h4>
            <div
              dir={tileSet.direction}
              className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 p-2 bg-slate-50 rounded-lg border border-slate-200"
            >
              {distEntries.map(({sym, total}) => {
                const remaining = bagCounts[sym] ?? 0;
                const isExhausted = remaining === 0;
                return (
                  <div
                    key={sym}
                    data-dist-symbol={sym}
                    aria-label={
                      isExhausted
                        ? `${sym}: 0 of ${total} remaining (exhausted)`
                        : `${sym}: ${remaining} of ${total} remaining`
                    }
                    className={`inline-flex items-center justify-between gap-1 px-2 py-1.5 rounded border text-xs font-medium tabular-nums ${
                      isExhausted
                        ? 'border-dashed border-slate-300 bg-slate-100 text-slate-500'
                        : 'border-slate-200 bg-white text-slate-800 shadow-2xs'
                    }`}
                  >
                    <span
                      className={
                        isExhausted ? 'font-bold text-slate-500' : 'font-bold text-emerald-700'
                      }
                    >
                      <bdi>{sym}</bdi>
                    </span>
                    <span className="text-slate-600">
                      ×{remaining}
                      {isExhausted && (
                        <span className="ms-1 text-[10px] font-semibold uppercase text-slate-500">
                          {STRINGS.play.bagExhaustedTag}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
