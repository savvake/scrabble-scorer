import React, {useState} from 'react';
import {Flag, Layers, Pause, Play, RotateCcw, Settings2, Shield, SkipForward} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {GameState} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface HostBubblesProps {
  game: GameState;
  hasRackEdit?: boolean;
  onPause: () => void;
  onResume: () => void;
  onUndo: () => void;
  onSkipTurn: () => void;
  onOpenEndGame: () => void;
  onOpenRackEdit: () => void;
  onOpenHostModal: () => void;
}

function Bubble({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  warn = false,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  warn?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border shadow cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
        warn
          ? 'border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200'
          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function HostBubbles({
  game,
  hasRackEdit = true,
  onPause,
  onResume,
  onUndo,
  onSkipTurn,
  onOpenEndGame,
  onOpenRackEdit,
  onOpenHostModal,
}: HostBubblesProps) {
  const [open, setOpen] = useState(false);
  const paused = game.status === 'paused';
  const activeOrPaused = game.status === 'in_progress' || game.status === 'paused';
  const hasUndoable = game.events.some(
    (e) =>
      ['MOVE', 'PASS', 'EXCHANGE', 'SKIP_TURN', 'ADJUST', 'SET_RACK', 'HOST_SET_RACK'].includes(
        e.type,
      ) && !game.undoneSeqs.includes(e.seq),
  );
  const showRackEditBubble = game.settings.distributionMode === 'manual' && hasRackEdit;

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Hide host controls' : 'Show host controls'}
        title="Host controls"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-800 bg-emerald-900 text-white cursor-pointer"
      >
        <Shield className="h-4 w-4" aria-hidden="true" />
      </button>

      <div
        className={`flex items-center gap-1.5 overflow-hidden transition-all duration-300 ease-out ${
          open ? 'max-w-[360px] opacity-100' : 'invisible max-w-0 opacity-0'
        }`}
      >
        {activeOrPaused &&
          (paused ? (
            <Bubble label="Resume game" icon={Play} onClick={onResume} />
          ) : (
            <Bubble label="Pause game" icon={Pause} onClick={onPause} />
          ))}
        <Bubble
          label={STRINGS.host.undo}
          icon={RotateCcw}
          disabled={!hasUndoable || !activeOrPaused}
          onClick={onUndo}
        />
        <Bubble
          label={STRINGS.host.skipTurn}
          icon={SkipForward}
          disabled={game.status !== 'in_progress'}
          onClick={onSkipTurn}
        />
        {showRackEditBubble && (
          <Bubble label={STRINGS.host.editRack} icon={Layers} onClick={onOpenRackEdit} />
        )}
        {activeOrPaused && (
          <Bubble label={STRINGS.host.endGame} icon={Flag} onClick={onOpenEndGame} warn />
        )}
        <Bubble label={STRINGS.host.openControls} icon={Settings2} onClick={onOpenHostModal} />
      </div>
    </div>
  );
}
