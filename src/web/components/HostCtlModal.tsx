import React, {useId, useState} from 'react';
import {Flag, Layers, SlidersHorizontal, Users, X} from 'lucide-react';
import type {GameState, Member, PlayerId} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {parseRackInput} from './RackShelf.tsx';

export type HostModalFocus = 'all' | 'rack' | 'end';

interface HostCtlModalProps {
  game: GameState;
  members?: Member[];
  myMemberId?: string;
  isOpen: boolean;
  focusSection?: HostModalFocus;
  onClose: () => void;
  onAdjustScore: (playerId: PlayerId, delta: number, reason: string) => void;
  onEndGame: () => void;
  onHostSetRack?: (playerId: PlayerId, symbols: string[]) => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
  requireRackConfirm?: boolean;
}

export const HostCtlModal: React.FC<HostCtlModalProps> = ({
  game,
  members = [],
  myMemberId,
  isOpen,
  focusSection = 'all',
  onClose,
  onAdjustScore,
  onEndGame,
  onHostSetRack,
  onKick,
  onTransferHost,
  requireRackConfirm = false,
}) => {
  const [adjPlayerId, setAdjPlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState<string | null>(null);

  const [rackPlayerId, setRackPlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [rackInput, setRackInput] = useState('');
  const [rackError, setRackError] = useState<string | null>(null);

  const [confirmEndActive, setConfirmEndActive] = useState(false);
  const [rackConfirmed, setRackConfirmed] = useState(false);

  const adjPlayerSelectId = useId();
  const adjDeltaId = useId();
  const adjReasonId = useId();
  const rackSelectId = useId();
  const rackInputId = useId();

  if (!isOpen) return null;

  const effectiveAdjPlayerId = game.players.some((p) => p.id === adjPlayerId)
    ? adjPlayerId
    : (game.players[0]?.id ?? '');
  const effectiveRackPlayerId = game.players.some((p) => p.id === rackPlayerId)
    ? rackPlayerId
    : (game.players[0]?.id ?? '');

  const showRackSection =
    game.settings.distributionMode === 'manual' &&
    Boolean(onHostSetRack) &&
    (game.status === 'in_progress' || game.status === 'paused' || game.status === 'ending');

  const myPrimaryPlayerId = myMemberId
    ? game.players.find((p) => p.memberId === myMemberId && !p.isLocal)?.id
    : undefined;
  const getVisibleRack = (playerId: string): string[] | undefined =>
    game.racks?.[playerId] ??
    game.myRacks?.[playerId] ??
    game.allRacks?.[playerId] ??
    (playerId === myPrimaryPlayerId ? game.myRack : undefined);

  const currentRack = getVisibleRack(effectiveRackPlayerId) ?? [];

  const otherMembers = members.filter((m) => m.id !== myMemberId);
  const canEndGame = game.status === 'in_progress' || game.status === 'paused';
  const showEndConfirm = focusSection === 'end' || confirmEndActive;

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
  };

  const handleRackSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onHostSetRack) return;
    setRackError(null);
    const symbols = parseRackInput(rackInput, game.settings.tileSet);
    if (symbols.length > game.settings.tileSet.rackSize) {
      setRackError(`Rack cannot hold more than ${game.settings.tileSet.rackSize} tiles.`);
      return;
    }
    onHostSetRack(effectiveRackPlayerId, symbols);
    setRackInput('');
    setRackConfirmed(false);
    onClose();
  };

  const handleClose = () => {
    setConfirmEndActive(false);
    setRackConfirmed(false);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={STRINGS.host.controlsTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="font-display text-base font-bold text-slate-900">
            {STRINGS.host.controlsTitle}
          </h2>
          <button
            type="button"
            aria-label="Close Host Controls"
            onClick={handleClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-slate-700 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Host Rack Override (Manual mode only) */}
        {showRackSection && (
          <section
            aria-label="Host Rack Override"
            className={`flex flex-col gap-3 rounded-xl border p-4 ${
              focusSection === 'rack'
                ? 'border-emerald-400 bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Layers className="h-4 w-4 text-amber-800" aria-hidden="true" />
              <h3>Host Rack Override</h3>
            </div>

            {requireRackConfirm && !rackConfirmed ? (
              <div className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
                <p className="text-xs font-medium text-amber-950">
                  {STRINGS.host.confirmRackEditPrompt}
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setRackConfirmed(true)}
                    className="min-h-[44px] rounded-xl border-2 border-amber-950 bg-amber-400 px-4 text-xs font-bold text-amber-950 hover:bg-amber-300 cursor-pointer whitespace-nowrap"
                  >
                    {STRINGS.host.confirmRackEditButton}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={rackSelectId}
                    className="text-xs font-bold text-slate-700 uppercase tracking-wide"
                  >
                    Select Player
                  </label>
                  <select
                    id={rackSelectId}
                    value={effectiveRackPlayerId}
                    onChange={(e) => {
                      setRackPlayerId(e.target.value);
                      setRackInput('');
                      setRackError(null);
                    }}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {game.players.map((p) => {
                      const count = getVisibleRack(p.id)?.length ?? game.rackCounts?.[p.id] ?? 0;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.name} ({count} tiles)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-slate-500">Current Rack:</span>
                  <div
                    dir={game.settings.tileSet.direction}
                    className="flex flex-wrap gap-1 min-h-[36px] items-center p-2 bg-white border border-slate-200 rounded-lg"
                  >
                    {currentRack.length === 0 ? (
                      <span className="text-xs text-slate-400 italic">
                        {(game.rackCounts?.[effectiveRackPlayerId] ?? 0) > 0
                          ? `${game.rackCounts?.[effectiveRackPlayerId]} hidden tiles`
                          : 'Empty'}
                      </span>
                    ) : (
                      currentRack.map((sym, idx) => (
                        <div
                          key={idx}
                          className="w-7 h-7 rounded bg-[#FEF9E7] border border-amber-300 text-amber-950 font-bold text-xs flex items-center justify-center"
                        >
                          <bdi>{sym}</bdi>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <form onSubmit={handleRackSubmit} className="flex flex-col gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor={rackInputId}
                      className="text-xs font-bold text-slate-700 uppercase tracking-wide"
                    >
                      New Rack Symbols (leave empty to clear)
                    </label>
                    <input
                      id={rackInputId}
                      type="text"
                      dir={game.settings.tileSet.direction}
                      value={rackInput}
                      onChange={(e) => setRackInput(e.target.value)}
                      placeholder="e.g. AERST? or A, B, ?"
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>

                  {rackError && (
                    <p role="alert" className="text-xs text-rose-700 font-medium">
                      {rackError}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="min-h-[44px] px-4 rounded-xl border-2 border-emerald-950 bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
                    >
                      Apply Override
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>
        )}

        {/* Score Adjustment */}
        <section
          aria-label={STRINGS.host.adjustScore}
          className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <SlidersHorizontal className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h3>{STRINGS.host.adjustScore}</h3>
          </div>

          <form onSubmit={handleAdjustSubmit} noValidate className="flex flex-col gap-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor={adjPlayerSelectId} className="text-xs font-medium text-slate-600">
                  Player to adjust
                </label>
                <select
                  id={adjPlayerSelectId}
                  value={effectiveAdjPlayerId}
                  onChange={(e) => {
                    setAdjPlayerId(e.target.value);
                    setAdjError(null);
                  }}
                  aria-label="Player to adjust"
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                >
                  {game.players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={adjDeltaId} className="text-xs font-medium text-slate-600">
                  Score adjustment delta
                </label>
                <input
                  id={adjDeltaId}
                  type="number"
                  min={-1000}
                  max={1000}
                  aria-label="Score adjustment delta"
                  placeholder="Delta (-5 or 10)"
                  value={adjDelta}
                  onChange={(e) => {
                    setAdjDelta(e.target.value);
                    setAdjError(null);
                  }}
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={adjReasonId} className="text-xs font-medium text-slate-600">
                Score adjustment reason
              </label>
              <input
                id={adjReasonId}
                type="text"
                maxLength={80}
                aria-label="Score adjustment reason"
                placeholder="Reason"
                value={adjReason}
                onChange={(e) => {
                  setAdjReason(e.target.value);
                  setAdjError(null);
                }}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
            </div>

            {adjError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {adjError}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[44px] rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
              >
                Apply Score Adjustment
              </button>
            </div>
          </form>
        </section>

        {/* Room Members (Transfer Host / Kick) */}
        {otherMembers.length > 0 && (onKick || onTransferHost) && (
          <section
            aria-label="Room Members"
            className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-4"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h3>Room Members</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              {otherMembers.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <span className="font-medium text-slate-800">
                    <bdi>{m.name}</bdi> · {m.role}
                  </span>
                  {onTransferHost && (
                    <button
                      type="button"
                      aria-label={`Make ${m.name} Host`}
                      onClick={() => onTransferHost(m.id)}
                      className="text-emerald-800 font-semibold hover:underline cursor-pointer"
                    >
                      Make Host
                    </button>
                  )}
                  {onKick && (m.role === 'spectator' || game.status === 'finished') && (
                    <button
                      type="button"
                      aria-label={`Kick ${m.name}`}
                      onClick={() => onKick(m.id)}
                      className="text-red-700 font-semibold hover:underline cursor-pointer"
                    >
                      Kick
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">{STRINGS.host.tokenLossNote}</p>
          </section>
        )}

        {/* End Game Confirmation */}
        {canEndGame && (
          <section
            aria-label={STRINGS.host.endGame}
            className={`flex flex-col gap-2.5 rounded-xl border p-4 ${
              showEndConfirm ? 'border-red-300 bg-red-50/70' : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Flag className="h-4 w-4 text-red-700" aria-hidden="true" />
                <h3>{STRINGS.host.endGame}</h3>
              </div>
              {!showEndConfirm && (
                <button
                  type="button"
                  onClick={() => setConfirmEndActive(true)}
                  className="min-h-[40px] rounded-xl border-2 border-red-900 bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-700 cursor-pointer whitespace-nowrap"
                >
                  {STRINGS.host.endGame}
                </button>
              )}
            </div>

            {showEndConfirm && (
              <div className="flex flex-col gap-2.5">
                <p className="text-xs text-slate-700">
                  End the game? Clocks will stop and players can enter their leftover tiles before
                  final scores are calculated.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmEndActive(false)}
                    className="min-h-[40px] rounded-xl border-2 border-slate-700 bg-white px-3 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    Cancel End Game
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmEndActive(false);
                      setRackConfirmed(false);
                      onClose();
                      onEndGame();
                    }}
                    className="min-h-[40px] rounded-xl border-2 border-red-950 bg-red-700 px-3 text-xs font-bold text-white hover:bg-red-800 cursor-pointer whitespace-nowrap"
                  >
                    Enter Ending Phase
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
