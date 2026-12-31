import React from 'react';
import {Flame} from 'lucide-react';
import type {GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {TimerDisplay} from './TimerDisplay.tsx';

interface ScoreboardProps {
  game: GameState;
  members?: Member[];
  myMemberId?: string;
  clockOffsetMs: number;
  compact?: boolean;
}

export const Scoreboard: React.FC<ScoreboardProps> = ({game, clockOffsetMs, compact = false}) => {
  const activePlayer = game.players[game.turnIndex];
  const abandonedSet = new Set(game.abandonedPlayerIds ?? []);
  const forfeitedSet = new Set(game.forfeitedPlayerIds ?? []);

  if (compact) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {game.players.map((p) => {
          const isForfeited = forfeitedSet.has(p.id);
          const isAbandoned = abandonedSet.has(p.id);
          const isActive =
            !isAbandoned && game.status === 'in_progress' && activePlayer?.id === p.id;
          const queuedBurns = game.queuedTurnBurns?.[p.id] ?? 0;
          return (
            <div
              key={p.id}
              className={`rounded-lg border px-3 py-2 flex flex-col gap-0.5 ${
                isForfeited
                  ? 'border-red-200 bg-red-50/50 opacity-80'
                  : isAbandoned
                    ? 'border-slate-200 bg-slate-100/80 opacity-75'
                    : isActive
                      ? 'border-emerald-700 bg-emerald-50/70'
                      : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0 text-xs font-semibold text-slate-900 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{backgroundColor: p.color}}
                    aria-hidden="true"
                  />
                  <bdi className="truncate">{p.name}</bdi>
                </span>
                {isForfeited ? (
                  <span className="rounded border border-red-300 bg-red-100 px-1 py-0.5 text-[10px] font-bold text-red-800 shrink-0">
                    {STRINGS.play.forfeitedBadge}
                  </span>
                ) : isAbandoned ? (
                  <span className="rounded border border-slate-300 bg-slate-200 px-1 py-0.5 text-[10px] font-bold text-slate-700 shrink-0">
                    {STRINGS.play.abandonedBadge}
                  </span>
                ) : (
                  isActive && (
                    <span className="text-[11px] font-bold text-emerald-800 shrink-0">Turn</span>
                  )
                )}
              </div>
              {queuedBurns > 0 && !isAbandoned && (
                <span className="inline-flex w-fit items-center gap-1 rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                  <Flame className="w-2.5 h-2.5 text-amber-700" aria-hidden="true" />
                  <span>
                    {STRINGS.play.burnNextTurnBadge}
                    {queuedBurns > 1 ? ` ×${queuedBurns}` : ''}
                  </span>
                </span>
              )}
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono tabular-nums text-lg font-bold text-slate-950">
                  {game.scores[p.id] ?? 0}
                </span>
                <TimerDisplay game={game} playerId={p.id} clockOffsetMs={clockOffsetMs} compact />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold text-slate-900">Scoreboard</h2>
        <span className="text-xs text-slate-500 tabular-nums">Turn {game.turnNumber}</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {game.players.map((p, idx) => {
          const isForfeited = forfeitedSet.has(p.id);
          const isAbandoned = abandonedSet.has(p.id);
          const isActive =
            !isAbandoned &&
            (game.status === 'in_progress' || game.status === 'paused') &&
            activePlayer?.id === p.id;
          const queuedBurns = game.queuedTurnBurns?.[p.id] ?? 0;
          const turnStatusLabel = isForfeited
            ? STRINGS.play.forfeitedBadge
            : isAbandoned
              ? STRINGS.play.abandonedBadge
              : isActive
                ? game.status === 'paused'
                  ? STRINGS.play.statusPaused
                  : STRINGS.play.statusPlaying
                : game.status === 'finished' || game.status === 'ending'
                  ? STRINGS.play.statusEnded
                  : STRINGS.play.statusWaiting;

          return (
            <li
              key={p.id}
              className={`px-4 py-3 flex items-center justify-between gap-3 ${
                isForfeited
                  ? 'bg-red-50/40 opacity-80'
                  : isAbandoned
                    ? 'bg-slate-50/80 opacity-75'
                    : isActive
                      ? 'bg-emerald-50/60'
                      : ''
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className="font-mono tabular-nums text-xs text-slate-400 w-4 shrink-0 pt-0.5">
                  {idx + 1}.
                </span>
                <span
                  className="w-3 h-3 rounded-xs shrink-0 mt-1"
                  style={{backgroundColor: p.color}}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-slate-900 truncate">
                      <bdi>{p.name}</bdi>
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                        isForfeited
                          ? 'border-red-300 bg-red-100 text-red-800'
                          : isAbandoned
                            ? 'border-slate-300 bg-slate-200 text-slate-700'
                            : isActive
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                              : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {turnStatusLabel}
                    </span>
                    {queuedBurns > 0 && !isAbandoned && (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-950">
                        <Flame className="w-3 h-3 text-amber-700" aria-hidden="true" />
                        <span>
                          {STRINGS.play.burnNextTurnBadge}
                          {queuedBurns > 1 ? ` ×${queuedBurns}` : ''}
                        </span>
                      </span>
                    )}
                  </div>
                  {game.settings.timer.mode !== 'none' && (
                    <div className="mt-1">
                      <TimerDisplay game={game} playerId={p.id} clockOffsetMs={clockOffsetMs} />
                    </div>
                  )}
                </div>
              </div>
              <span className="font-mono tabular-nums text-2xl font-bold text-slate-950 shrink-0">
                {game.scores[p.id] ?? 0}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
