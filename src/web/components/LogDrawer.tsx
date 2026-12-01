import React, {useState} from 'react';
import {ScrollText} from 'lucide-react';
import type {GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {MoveHistory} from './MoveHistory.tsx';
import {TimerDisplay} from './TimerDisplay.tsx';

interface LogDrawerProps {
  game: GameState;
  members: Member[];
  myMemberId?: string;
  clockOffsetMs: number;
}

export function LogDrawer({game, members, myMemberId, clockOffsetMs}: LogDrawerProps) {
  const [open, setOpen] = useState(false);
  const activePlayer = game.players[game.turnIndex];
  const memberById = new Map(members.map((m) => [m.id, m]));

  return (
    <div
      role="region"
      aria-label="Scores and action log"
      style={{transform: open ? 'translateX(0)' : 'translateX(-100%)'}}
      className="fixed left-0 top-20 bottom-20 z-40 flex w-72 max-w-[85vw] flex-col rounded-r-2xl border border-l-0 border-slate-300 bg-white/95 shadow-2xl backdrop-blur-md transition-transform duration-300 ease-out lg:hidden"
    >
      {/* Folder tab: the only part visible when closed */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Hide scores and log' : 'Show scores and log'}
        title="Scores and log"
        className="absolute left-full top-1/2 flex h-14 w-10 -translate-y-1/2 items-center justify-center rounded-r-xl border-2 border-l-0 border-slate-700 bg-white text-slate-900 shadow-lg hover:bg-slate-100 cursor-pointer"
      >
        <ScrollText className="h-5 w-5" aria-hidden="true" />
      </button>

      <div className="flex flex-col gap-2 border-b border-slate-200 p-3">
        <div className="text-xs font-semibold text-slate-500">{STRINGS.play.scoresTitle}</div>
        <div className="grid grid-cols-2 gap-1.5">
          {game.players.map((p) => {
            const member = memberById.get(p.memberId);
            const isActive = game.status === 'in_progress' && activePlayer?.id === p.id;
            const isMe = Boolean(myMemberId && p.memberId === myMemberId);
            const isOffline = Boolean(member && !member.connected);
            return (
              <div
                key={p.id}
                className={`relative overflow-hidden rounded-lg border py-1.5 pe-2 ps-3 ${
                  isActive ? 'border-emerald-700 bg-emerald-50' : 'border-slate-200 bg-white'
                }`}
              >
                <span
                  className="absolute inset-y-0 start-0 w-1"
                  style={{backgroundColor: p.color}}
                  aria-hidden="true"
                />
                <div className="flex items-center justify-between gap-1">
                  <bdi className="truncate text-xs font-medium text-slate-600">
                    {p.name}
                    {isMe ? ` · ${STRINGS.play.youTag}` : ''}
                  </bdi>
                  {isActive && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-700"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="font-mono text-lg font-semibold leading-tight tabular-nums text-slate-950">
                  {game.scores[p.id] ?? 0}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  {game.settings.timer.mode !== 'none' ? (
                    <TimerDisplay
                      game={game}
                      playerId={p.id}
                      clockOffsetMs={clockOffsetMs}
                      compact
                    />
                  ) : (
                    <span />
                  )}
                  {isOffline && (
                    <span className="font-semibold text-amber-800">
                      {STRINGS.play.statusOffline}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <div className="text-xs font-semibold text-slate-500">{STRINGS.play.actionLogTitle}</div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <MoveHistory game={game} members={members} maxHeightClass="max-h-none" />
        </div>
      </div>
    </div>
  );
}
