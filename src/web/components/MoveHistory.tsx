import React from 'react';
import type {GameEvent, GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {MoveHistoryItem} from './MoveHistoryItem.tsx';

interface MoveHistoryProps {
  game: GameState;
  members?: Member[];
  maxHeightClass?: string;
  onEditMove?: (targetSeq: number) => void;
}

export const MoveHistory: React.FC<MoveHistoryProps> = ({
  game,
  members = [],
  maxHeightClass = 'max-h-96',
  onEditMove,
}) => {
  const undoneSet = new Set(game.undoneSeqs);
  const retractedSet = new Set(game.retractedMoveSeqs ?? []);
  const eventBySeq = new Map<number, GameEvent>();
  const undoByTarget = new Map<number, Extract<GameEvent, {type: 'UNDO'}>>();
  for (const ev of game.events) {
    eventBySeq.set(ev.seq, ev);
    if (ev.type === 'UNDO') {
      undoByTarget.set(ev.targetSeq, ev);
    }
  }

  const visibleEvents = [...game.events]
    .filter((ev): ev is Exclude<GameEvent, {type: 'START'}> => ev.type !== 'START')
    .reverse();

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold text-slate-900">{STRINGS.history.title}</h2>
        <span className="text-xs text-slate-500 tabular-nums">
          {visibleEvents.length} {STRINGS.history.entriesSuffix}
        </span>
      </div>

      {visibleEvents.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 text-center">{STRINGS.history.empty}</p>
      ) : (
        <ul className={`divide-y divide-slate-100 overflow-y-auto touch-pan-y ${maxHeightClass}`}>
          {visibleEvents.map((ev) => {
            const isUndone = undoneSet.has(ev.seq);
            const isRetracted = ev.type === 'MOVE' && retractedSet.has(ev.seq);
            const undoEv = undoByTarget.get(ev.seq);

            return (
              <li
                key={ev.seq}
                data-move-history-seq={ev.seq}
                className={`px-4 py-2.5 ${isUndone || isRetracted ? 'opacity-65 bg-slate-50/70' : ''}`}
              >
                <MoveHistoryItem
                  game={game}
                  members={members}
                  ev={ev}
                  isUndone={isUndone}
                  isRetracted={isRetracted}
                  undoEv={undoEv}
                  eventBySeq={eventBySeq}
                  onEditMove={onEditMove}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
