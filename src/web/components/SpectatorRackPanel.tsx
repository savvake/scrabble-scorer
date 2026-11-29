import React from 'react';
import {isStrictRackMode, normalizeSymbol} from '../../engine/index.ts';
import type {GameState, PlayerInfo} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface SpectatorRackPanelProps {
  game: GameState;
  members: PlayerInfo[] | {id: string; name: string}[];
  hideOpenRacks?: boolean;
}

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

  const getPlayerName = (id: string) => {
    const player = game.players.find((p) => p.id === id);
    if (player) return player.name;
    const found = members.find((m) => m.id === id);
    return found?.name ?? id;
  };

  if (!isSpectatorView) {
    // Player Big Screen view: face-down tile-back counters & combined unseen tiles (SPEC §14.2)
    const unseenCounts = game.unseenCounts ?? {};
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h3 className="text-sm font-bold text-slate-900 tracking-wide uppercase">
            {STRINGS.play.playerBigScreenRacksTitle}
          </h3>
          <span className="text-xs font-semibold text-emerald-900 tabular-nums">
            {STRINGS.play.bagTotalLabel}: {bagTotal}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {game.players.map((p) => {
            const count = rackCounts[p.id] ?? 0;
            return (
              <div
                key={p.id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                  <span>
                    <bdi>{getPlayerName(p.id)}</bdi>
                  </span>
                  <span className="text-slate-600 tabular-nums">
                    {count} {count === 1 ? 'tile' : 'tiles'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 min-h-[32px] items-center" aria-hidden="true">
                  {count === 0 ? (
                    <span className="text-xs text-slate-400 tabular-nums">0 tiles held</span>
                  ) : (
                    Array.from({length: count}).map((_, idx) => (
                      <div
                        key={idx}
                        className="w-7 h-7 rounded bg-slate-700 border border-slate-800 shadow-2xs"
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
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
              {STRINGS.play.unseenPoolTitle}
            </h4>
            <div
              dir={game.settings.tileSet.direction}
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
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col gap-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
        <h3 className="text-sm font-bold text-slate-900 tracking-wide uppercase">
          {STRINGS.play.spectatorRacksTitle}
        </h3>
        <span className="text-xs font-semibold text-emerald-900 tabular-nums">
          {STRINGS.play.bagTotalLabel}: {bagTotal}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {game.players.map((p) => {
          const rack = openRacks[p.id] ?? [];
          return (
            <div
              key={p.id}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                <span>
                  <bdi>{getPlayerName(p.id)}</bdi>
                </span>
                <span className="text-slate-500 tabular-nums">
                  {rack.length} {rack.length === 1 ? 'tile' : 'tiles'}
                </span>
              </div>
              <div
                dir={game.settings.tileSet.direction}
                className="flex flex-wrap gap-1 min-h-[36px] items-center"
              >
                {rack.length === 0 ? (
                  <span className="text-xs text-slate-400 italic">Empty rack</span>
                ) : (
                  rack.map((sym, idx) => (
                    <div
                      key={idx}
                      className="w-8 h-8 rounded bg-[#FEF9E7] border border-amber-300 text-amber-950 font-bold text-xs flex items-center justify-center shadow-xs"
                    >
                      <bdi>{sym}</bdi>
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {(() => {
        const {tileSet} = game.settings;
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
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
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
