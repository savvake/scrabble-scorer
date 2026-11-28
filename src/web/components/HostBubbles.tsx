import React, {useState} from 'react';
import {Flag, Layers, Pause, Play, RotateCcw, Settings2, Shield, SkipForward} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {GameState} from '../../engine/types.ts';

interface HostBubblesProps {
    game: GameState;
    onPause: () => void;
    onResume: () => void;
    onUndo: () => void;
    onSkipTurn: () => void;
    onEndGame: () => void;
    onOpenRackEdit: () => void;
    onOpenFullDrawer: () => void;
}

function Bubble({
    label,
    icon: Icon,
    onClick,
    warn = false,
}: {
    label: string;
    icon: LucideIcon;
    onClick: () => void;
    warn?: boolean;
}) {
    return (
        <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onClick}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border shadow cursor-pointer ${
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
    onPause,
    onResume,
    onUndo,
    onSkipTurn,
    onEndGame,
    onOpenRackEdit,
    onOpenFullDrawer,
}: HostBubblesProps) {
    const [open, setOpen] = useState(false);
    const paused = game.status === 'paused';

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
        {paused ? (
            <Bubble label="Resume game" icon={Play} onClick={onResume} />
        ) : (
            <Bubble label="Pause game" icon={Pause} onClick={onPause} />
        )}
        <Bubble label="Undo last move" icon={RotateCcw} onClick={onUndo} />
        <Bubble label="Skip turn" icon={SkipForward} onClick={onSkipTurn} />
        <Bubble label="Edit rack" icon={Layers} onClick={onOpenRackEdit} />
        <Bubble label="End game" icon={Flag} onClick={onEndGame} warn />
        <Bubble label="More host controls" icon={Settings2} onClick={onOpenFullDrawer} />
        </div>
        </div>
    );
}
