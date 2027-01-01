import React from 'react';
import {X, ChevronRight} from 'lucide-react';
import type {GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {MoveHistory} from './MoveHistory.tsx';
import {TimerDisplay} from './TimerDisplay.tsx';

interface LogDrawerProps {
  game: GameState;
  members: Member[];
  myMemberId?: string;
  clockOffsetMs: number;
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
  onEditMove?: (targetSeq: number) => void;
}

export function LogDrawer({
  game,
  members,
  myMemberId,
  clockOffsetMs,
  open,
  onClose,
  onOpen,
  onEditMove,
}: LogDrawerProps) {
  const activePlayer = game.players[game.turnIndex];
  const memberById = new Map(members.map((m) => [m.id, m]));

  return (
    <>
      {open && (
        <div
          data-testid="log-drawer-backdrop"
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-30 touch-pan-y bg-slate-950/20 lg:hidden"
        />
      )}
      {!open && (
        <button
          type="button"
          onClick={onOpen}
          aria-label="Open scores and action log"
          className="absolute left-0 top-1/2 z-50 flex h-full w-[10px] -translate-y-1/2 items-center justify-center"
        >
          <ChevronRight className="h-3 w-3 text-slate-800" />
        </button>
      )}
      <div
        role="region"
        data-log-drawer="true"
        aria-label="Scores and action log"
        aria-hidden={!open}
        style={{transform: open ? 'translateX(0)' : 'translateX(calc(-100% + 10px))',}}
        className={`fixed left-0 top-27 bottom-33 touch-pan-y z-40 flex w-72 max-w-[85vw] flex-col rounded-r-2xl border border-l-0 border-slate-300 bg-white/95 shadow-[0_8px_16px_rgba(0,0,0,0.6),0_2px_5px_rgba(0,0,0,0.4)] backdrop-blur-md transition-transform duration-300 ease-out lg:hidden ${
          'pointer-events-auto'
        }`}
      >
        <div className="flex flex-col gap-2 border-b border-slate-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-500">{STRINGS.play.scoresTitle}</div>
            <button
              type="button"
              onClick={onClose}
              tabIndex={open ? 0 : -1}
              aria-label="Close scores and log"
              title="Close scores and log"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {game.players.map((p) => {
              const member = memberById.get(p.memberId);
              const isForfeited = (game.forfeitedPlayerIds ?? []).includes(p.id);
              const isAbandoned = (game.abandonedPlayerIds ?? []).includes(p.id);
              const isActive =
                !isAbandoned && game.status === 'in_progress' && activePlayer?.id === p.id;
              const isMe = Boolean(myMemberId && p.memberId === myMemberId);
              const isOffline = Boolean(member && !member.connected);
              return (
                <div
                  key={p.id}
                  className={`relative overflow-hidden rounded-lg border py-1.5 pe-2 ps-3 ${
                    isForfeited
                      ? 'border-red-200 bg-red-50/40 opacity-80'
                      : isAbandoned
                        ? 'border-slate-200 bg-slate-100/80 opacity-75'
                        : isActive
                          ? 'border-emerald-700 bg-emerald-50'
                          : 'border-slate-200 bg-white'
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
                    {isForfeited ? (
                      <span className="rounded border border-red-300 bg-red-100 px-1 py-0.5 text-[9px] font-bold text-red-800 shrink-0">
                        {STRINGS.play.forfeitedBadge}
                      </span>
                    ) : isAbandoned ? (
                      <span className="rounded border border-slate-300 bg-slate-200 px-1 py-0.5 text-[9px] font-bold text-slate-700 shrink-0">
                        {STRINGS.play.abandonedBadge}
                      </span>
                    ) : (
                      isActive && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-700"
                          aria-hidden="true"
                        />
                      )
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
          <div className="min-h-0 flex-1 overflow-y-auto touch-pan-y">
            <MoveHistory
              game={game}
              members={members}
              maxHeightClass="max-h-none"
              onEditMove={
                onEditMove
                  ? (seq) => {
                      onClose();
                      onEditMove(seq);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      </div>
    </>
  );
}
