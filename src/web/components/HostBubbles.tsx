import React, {useEffect, useRef, useState} from 'react';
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
      className={`flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full shadow-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
        warn
          ? 'bg-amber-400 text-amber-950 hover:bg-amber-300'
          : 'bg-blue-600 text-white hover:bg-blue-400'
      }`}
    >
      <Icon className="h-4 w-4 shadow-lg drop-shadow-2xl" aria-hidden="true" />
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

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    return () => document.removeEventListener('pointerdown', handleOutsideClick);
  }, [open]);

  return (
    <div ref={containerRef} className="relative flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Hide host controls' : 'Show host controls'}
        title="Host controls"
        className={`flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl cursor-pointer shadow-lg ${
          open
            ? 'bg-white text-blue-600 hover:bg-blue-100'
            : 'bg-blue-600 text-white hover:bg-blue-400'
        }`}
      >
        <Shield className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute top-full mt-2 end-0 z-50 flex flex-nowrap items-center gap-1.5 rounded-2xl ps-2.5 py-2.5 pe-0 animate-bubble-in">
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
