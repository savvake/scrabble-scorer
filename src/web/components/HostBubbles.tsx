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
      className={`flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl border-2 shadow-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
        warn
          ? 'border-amber-800 bg-amber-400 text-amber-950 hover:bg-amber-300'
          : 'border-slate-700 bg-white text-slate-900 hover:bg-slate-100'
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
    <div className="relative flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Hide host controls' : 'Show host controls'}
        title="Host controls"
        className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl border-2 border-emerald-950 bg-emerald-800 text-white shadow-sm hover:bg-emerald-700 cursor-pointer"
      >
        <Shield className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute top-full mt-2 start-0 z-50 flex items-center gap-1.5 rounded-2xl border-2 border-slate-700 bg-white/95 p-2.5 shadow-2xl backdrop-blur-md">
          {activeOrPaused &&
            (paused ? (
              <Bubble
                label="Resume game"
                icon={Play}
                onClick={() => {
                  setOpen(false);
                  onResume();
                }}
              />
            ) : (
              <Bubble
                label="Pause game"
                icon={Pause}
                onClick={() => {
                  setOpen(false);
                  onPause();
                }}
              />
            ))}
          <Bubble
            label={STRINGS.host.undo}
            icon={RotateCcw}
            disabled={!hasUndoable || !activeOrPaused}
            onClick={() => {
              setOpen(false);
              onUndo();
            }}
          />
          <Bubble
            label={STRINGS.host.skipTurn}
            icon={SkipForward}
            disabled={game.status !== 'in_progress'}
            onClick={() => {
              setOpen(false);
              onSkipTurn();
            }}
          />
          {showRackEditBubble && (
            <Bubble
              label={STRINGS.host.editRack}
              icon={Layers}
              onClick={() => {
                setOpen(false);
                onOpenRackEdit();
              }}
            />
          )}
          {activeOrPaused && (
            <Bubble
              label={STRINGS.host.endGame}
              icon={Flag}
              onClick={() => {
                setOpen(false);
                onOpenEndGame();
              }}
              warn
            />
          )}
          <Bubble
            label={STRINGS.host.openControls}
            icon={Settings2}
            onClick={() => {
              setOpen(false);
              onOpenHostModal();
            }}
          />
        </div>
      )}
    </div>
  );
}
