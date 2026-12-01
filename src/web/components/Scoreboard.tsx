import React from 'react';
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

export const Scoreboard: React.FC<ScoreboardProps> = ({
  game,
  members = [],
  myMemberId,
  clockOffsetMs,
  compact = false,
}) => {
  const activePlayer = game.players[game.turnIndex];
  const memberById = new Map(members.map((m) => [m.id, m]));
  const spectators = members.filter((m) => m.role === 'spectator');

  if (compact) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {game.players.map((p) => {
          const isActive = game.status === 'in_progress' && activePlayer?.id === p.id;
          const member = memberById.get(p.memberId);
          const isLocalSeat = Boolean(p.isLocal);
          const isMe = Boolean(myMemberId && p.memberId === myMemberId && !isLocalSeat);
          const isOffline = Boolean(!isLocalSeat && member && !member.connected);
          return (
            <div
              key={p.id}
              className={`rounded-lg border px-3 py-2 flex flex-col gap-0.5 ${
                isActive ? 'border-emerald-700 bg-emerald-50/70' : 'border-slate-200 bg-white'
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
                  {isMe && (
                    <span className="text-[11px] font-medium text-emerald-800 shrink-0">
                      {STRINGS.play.youTag}
                    </span>
                  )}
                  {isLocalSeat && (
                    <span className="text-[11px] font-medium text-slate-500 shrink-0">
                      ({STRINGS.play.roleLocal})
                    </span>
                  )}
                </span>
                {isActive && (
                  <span className="text-[11px] font-bold text-emerald-800 shrink-0">Turn</span>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono tabular-nums text-lg font-bold text-slate-950">
                    {game.scores[p.id] ?? 0}
                  </span>
                  {isOffline && (
                    <span className="text-[10px] font-semibold text-amber-800">
                      {STRINGS.play.statusOffline}
                    </span>
                  )}
                </div>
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
          const isActive =
            (game.status === 'in_progress' || game.status === 'paused') &&
            activePlayer?.id === p.id;
          const member = memberById.get(p.memberId);
          const isLocalSeat = Boolean(p.isLocal);
          const isMe = Boolean(myMemberId && p.memberId === myMemberId && !isLocalSeat);
          const roleLabel = isLocalSeat
            ? STRINGS.play.roleLocal
            : member?.isHost
              ? `${STRINGS.play.roleHost} · ${STRINGS.play.rolePlayer}`
              : STRINGS.play.rolePlayer;
          const turnStatusLabel = isActive
            ? game.status === 'paused'
              ? STRINGS.play.statusPaused
              : STRINGS.play.statusPlaying
            : game.status === 'finished' || game.status === 'ending'
              ? STRINGS.play.statusEnded
              : STRINGS.play.statusWaiting;
          const connLabel =
            !isLocalSeat && member
              ? member.connected
                ? STRINGS.play.statusOnline
                : STRINGS.play.statusOffline
              : null;
          const statusLabel = connLabel ? `${connLabel} · ${turnStatusLabel}` : turnStatusLabel;

          return (
            <li
              key={p.id}
              className={`px-4 py-3 flex items-center justify-between gap-3 ${
                isActive ? 'bg-emerald-50/60' : ''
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
                    {isMe && (
                      <span className="text-xs font-semibold text-emerald-900">
                        {STRINGS.play.youTag}
                      </span>
                    )}
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                      {roleLabel}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                        member && !member.connected
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : isActive
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 break-all">
                    {STRINGS.play.memberIdLabel}:{' '}
                    <span className="font-mono text-slate-700">{p.memberId}</span>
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

      {spectators.length > 0 && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="text-xs font-semibold text-slate-600 mb-2">
            {STRINGS.play.spectatorsTitle} ({spectators.length})
          </div>
          <ul className="flex flex-col gap-2">
            {spectators.map((m) => {
              const isMe = Boolean(myMemberId && m.id === myMemberId);
              const roleLabel = m.isHost
                ? `${STRINGS.play.roleHost} · ${STRINGS.play.roleSpectator}`
                : STRINGS.play.roleSpectator;
              const statusLabel = m.connected
                ? STRINGS.play.statusOnline
                : STRINGS.play.statusOffline;
              return (
                <li
                  key={m.id}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs flex flex-col gap-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      <bdi>{m.name}</bdi>
                      {isMe && (
                        <span className="ms-1.5 font-semibold text-emerald-900">
                          {STRINGS.play.youTag}
                        </span>
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {roleLabel}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                          m.connected
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-amber-300 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 break-all">
                    {STRINGS.play.memberIdLabel}:{' '}
                    <span className="font-mono text-slate-700">{m.id}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
