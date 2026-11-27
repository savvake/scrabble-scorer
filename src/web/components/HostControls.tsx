import React, {useState} from 'react';
import {Pause, Play, RotateCcw, SkipForward, SlidersHorizontal, Flag} from 'lucide-react';
import type {GameState, Member, PlayerId} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';

interface HostControlsProps {
  game: GameState;
  members?: Member[];
  myMemberId?: string;
  onPause: () => void;
  onResume: () => void;
  onUndo: () => void;
  onSkipTurn: () => void;
  onAdjustScore: (playerId: PlayerId, delta: number, reason: string) => void;
  onEndGame: () => void;
  onOpenRackEdit?: () => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
}

export const HostControls: React.FC<HostControlsProps> = ({
  game,
  members = [],
  myMemberId,
  onPause,
  onResume,
  onUndo,
  onSkipTurn,
  onAdjustScore,
  onEndGame,
  onOpenRackEdit,
  onKick,
  onTransferHost,
}) => {
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjPlayerId, setAdjPlayerId] = useState(game.players[0]?.id ?? '');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState<string | null>(null);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);

  const effectiveAdjPlayerId = game.players.some((p) => p.id === adjPlayerId)
    ? adjPlayerId
    : (game.players[0]?.id ?? '');

  const hasUndoable = game.events.some(
    (e) =>
      ['MOVE', 'PASS', 'EXCHANGE', 'SKIP_TURN', 'ADJUST', 'SET_RACK', 'HOST_SET_RACK'].includes(
        e.type,
      ) && !game.undoneSeqs.includes(e.seq),
  );

  const handleAdjustSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(adjDelta);
    if (!effectiveAdjPlayerId) {
      setAdjError('Select a player to adjust.');
      return;
    }
    if (!adjDelta.trim() || !Number.isInteger(num) || num === 0) {
      setAdjError('Delta must be a non-zero integer.');
      return;
    }
    if (num < -1000 || num > 1000) {
      setAdjError('Delta must be between -1000 and 1000.');
      return;
    }
    if (!adjReason.trim()) {
      setAdjError('Enter a reason for the score adjustment.');
      return;
    }
    setAdjError(null);
    onAdjustScore(effectiveAdjPlayerId, num, adjReason.trim());
    setAdjDelta('');
    setAdjReason('');
    setShowAdjust(false);
  };

  const otherMembers = members.filter((m) => m.id !== myMemberId);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-sm font-bold text-slate-900">
          {STRINGS.host.controlsTitle}
        </h3>
      </div>

      <div className="flex flex-wrap gap-2">
        {game.status === 'in_progress' && (
          <button
            type="button"
            onClick={onPause}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            {STRINGS.host.pause}
          </button>
        )}

        {game.status === 'paused' && (
          <button
            type="button"
            onClick={onResume}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg bg-emerald-900 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {STRINGS.host.resume}
          </button>
        )}

        <button
          type="button"
          disabled={!hasUndoable || (game.status !== 'in_progress' && game.status !== 'paused')}
          onClick={onUndo}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          {STRINGS.host.undo}
        </button>

        <button
          type="button"
          disabled={game.status !== 'in_progress'}
          onClick={onSkipTurn}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
          {STRINGS.host.skipTurn}
        </button>

        <button
          type="button"
          onClick={() => {
            setAdjError(null);
            setShowAdjust((s) => !s);
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          {STRINGS.host.adjustScore}
        </button>

        {game.settings.distributionMode === 'manual' && onOpenRackEdit && (
          <button
            type="button"
            onClick={onOpenRackEdit}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
          >
            {STRINGS.host.editRack}
          </button>
        )}

        {(game.status === 'in_progress' || game.status === 'paused') && (
          <button
            type="button"
            onClick={() => setConfirmEndOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer whitespace-nowrap"
          >
            <Flag className="w-3.5 h-3.5" aria-hidden="true" />
            {STRINGS.host.endGame}
          </button>
        )}
      </div>

      {showAdjust && (
        <form
          onSubmit={handleAdjustSubmit}
          noValidate
          className="mt-1 flex flex-col gap-2 border-t border-slate-100 pt-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select
              value={effectiveAdjPlayerId}
              onChange={(e) => {
                setAdjPlayerId(e.target.value);
                setAdjError(null);
              }}
              aria-label="Player to adjust"
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
            >
              {game.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={-1000}
              max={1000}
              placeholder="Delta (e.g. -5 or 10)"
              value={adjDelta}
              onChange={(e) => {
                setAdjDelta(e.target.value);
                setAdjError(null);
              }}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
            />
            <input
              type="text"
              maxLength={80}
              placeholder="Reason"
              value={adjReason}
              onChange={(e) => {
                setAdjReason(e.target.value);
                setAdjError(null);
              }}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Apply
            </button>
          </div>
          {adjError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {adjError}
            </p>
          )}
        </form>
      )}

      {otherMembers.length > 0 && (onKick || onTransferHost) && (
        <div className="border-t border-slate-100 pt-3 flex flex-col gap-2">
          <div className="text-xs font-semibold text-slate-500">Room Members</div>
          <div className="flex flex-wrap gap-2">
            {otherMembers.map((m) => (
              <div
                key={m.id}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium text-slate-800">
                  <bdi>{m.name}</bdi> · {m.role}
                </span>
                {onTransferHost && (
                  <button
                    type="button"
                    onClick={() => onTransferHost(m.id)}
                    className="text-emerald-800 font-semibold hover:underline cursor-pointer"
                  >
                    Make Host
                  </button>
                )}
                {onKick && (m.role === 'spectator' || game.status === 'finished') && (
                  <button
                    type="button"
                    onClick={() => onKick(m.id)}
                    className="text-red-700 font-semibold hover:underline cursor-pointer"
                  >
                    Kick
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {(onTransferHost || onKick) && (
        <p className="border-t border-slate-100 pt-2 text-[11px] text-slate-500">
          {STRINGS.host.tokenLossNote}
        </p>
      )}

      <ConfirmDialog
        open={confirmEndOpen}
        title="End the game?"
        description="Clocks will stop and players can enter their leftover tiles before final scores are calculated."
        confirmLabel="Enter Ending Phase"
        onCancel={() => setConfirmEndOpen(false)}
        onConfirm={() => {
          setConfirmEndOpen(false);
          onEndGame();
        }}
      />
    </div>
  );
};
