import React, {useState} from 'react';
import {ScrollText} from 'lucide-react';
import type {GameState, Member} from '../../engine/types.ts';
import {MoveHistory} from './MoveHistory.tsx';

interface LogDrawerProps {
  game: GameState;
  members: Member[];
}

export function LogDrawer({game, members}: LogDrawerProps) {
  const [open, setOpen] = useState(false);

  return (
    <div
      role="region"
      aria-label="Action log"
      style={{transform: open ? 'translateX(0)' : 'translateX(-100%)'}}
      className="fixed left-0 top-1/3 z-40 flex w-72 max-w-[85vw] flex-col rounded-r-2xl border border-l-0 border-slate-300 bg-white/95 shadow-2xl backdrop-blur-md transition-transform duration-300 ease-out lg:hidden"
    >
      {/* The folder tab: only this icon sticks out when the drawer is closed */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Hide action log' : 'Show action log'}
        title="Action log"
        className="absolute left-full top-1/2 flex h-14 w-9 -translate-y-1/2 items-center justify-center rounded-r-xl border border-l-0 border-slate-300 bg-white/65 text-slate-700 shadow-md cursor-pointer"
      >
        <ScrollText className="h-5 w-5" aria-hidden="true" />
      </button>

      <div className="border-b border-slate-200 px-3 py-2 text-xs font-bold uppercase tracking-wide text-slate-700">
        Action log
      </div>

      <div className="min-h-0 p-2">
        <MoveHistory game={game} members={members} maxHeightClass="max-h-[60vh]" />
      </div>
    </div>
  );
}
