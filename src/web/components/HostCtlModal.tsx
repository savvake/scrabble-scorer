import React, {useEffect, useId, useState} from 'react';
import {
  ChevronDown,
  Clock,
  Edit3,
  Flag,
  Layers,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {getPlayerRemainingSeconds} from '../../engine/timer.ts';
import type {GameState, Member, PlayerId} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {parseRackInput} from './RackShelf.tsx';
import {formatClockSeconds} from './TimerDisplay.tsx';

export type HostModalFocus = 'all' | 'rack' | 'end';
type HostSectionId = 'rack' | 'time' | 'move' | 'score' | 'end';

interface HostCtlModalProps {
  game: GameState;
  members?: Member[];
  myMemberId?: string;
  clockOffsetMs?: number;
  isOpen: boolean;
  focusSection?: HostModalFocus;
  onClose: () => void;
  onAdjustScore: (playerId: PlayerId, delta: number, reason: string) => void;
  onAdjustTime?: (
    playerId: PlayerId,
    remainingSeconds: number,
  ) => Promise<{ok: boolean; message?: string}> | {ok: boolean; message?: string};
  onOpenAdjustMove?: (targetSeq: number) => void;
  onEndGame: () => void;
  onHostSetRack?: (playerId: PlayerId, symbols: string[]) => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
  requireRackConfirm?: boolean;
}

const HostCtlModalInner: React.FC<Omit<HostCtlModalProps, 'isOpen'>> = ({
  game,
  myMemberId,
  clockOffsetMs = 0,
  focusSection = 'all',
  onClose,
  onAdjustScore,
  onAdjustTime,
  onOpenAdjustMove,
  onEndGame,
  onHostSetRack,
  requireRackConfirm = false,
}) => {
  const [expandedSection, setExpandedSection] = useState<HostSectionId | null>(() => {
    if (focusSection === 'rack') return 'rack';
    if (focusSection === 'end') return 'end';
    return null;
  });

  const [adjPlayerId, setAdjPlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState<string | null>(null);

  const [timePlayerId, setTimePlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [timeDraftSeconds, setTimeDraftSeconds] = useState<number | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());

  useEffect(() => {
    if (expandedSection !== 'time' || game.status !== 'in_progress') return;
    const id = setInterval(() => setNowBaseMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [expandedSection, game.status]);

  const [rackPlayerId, setRackPlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [rackInput, setRackInput] = useState('');
  const [rackError, setRackError] = useState<string | null>(null);

  const [rackConfirmed, setRackConfirmed] = useState(false);

  const adjPlayerSelectId = useId();
  const adjDeltaId = useId();
  const adjReasonId = useId();
  const timePlayerSelectId = useId();
  const rackSelectId = useId();
  const rackInputId = useId();

  const effectiveAdjPlayerId = game.players.some((p) => p.id === adjPlayerId)
    ? adjPlayerId
    : (game.players[0]?.id ?? '');
  const effectiveTimePlayerId = game.players.some((p) => p.id === timePlayerId)
    ? timePlayerId
    : (game.players[0]?.id ?? '');
  const effectiveRackPlayerId = game.players.some((p) => p.id === rackPlayerId)
    ? rackPlayerId
    : (game.players[0]?.id ?? '');

  const isActivePhase =
    game.status === 'in_progress' || game.status === 'paused' || game.status === 'ending';

  const showRackSection =
    game.settings.distributionMode === 'manual' && Boolean(onHostSetRack) && isActivePhase;

  const showTimeSection =
    (game.settings.timer.mode === 'chess' || game.settings.timer.mode === 'fixed') &&
    Boolean(onAdjustTime) &&
    isActivePhase;

  const showMoveSection = isActivePhase;

  const myPrimaryPlayerId = myMemberId
    ? game.players.find((p) => p.memberId === myMemberId && !p.isLocal)?.id
    : undefined;
  const getVisibleRack = (playerId: string): string[] | undefined =>
    game.racks?.[playerId] ??
    game.myRacks?.[playerId] ??
    game.allRacks?.[playerId] ??
    (playerId === myPrimaryPlayerId ? game.myRack : undefined);

  const currentRack = getVisibleRack(effectiveRackPlayerId) ?? [];

  const canEndGame = game.status === 'in_progress' || game.status === 'paused';

  const toggleSection = (id: HostSectionId) => {
    setExpandedSection((prev) => (prev === id ? null : id));
  };

  // Current base time for selected player (rounded integer seconds, clamped >= 0)
  const activePlayer = game.players[game.turnIndex];
  const baseTimeSeconds = effectiveTimePlayerId
    ? Math.max(
        0,
        Math.min(
          7200,
          Math.round(
            getPlayerRemainingSeconds(
              game.clock,
              activePlayer?.id,
              effectiveTimePlayerId,
              game.settings.timer,
              nowBaseMs + clockOffsetMs,
              game.status === 'paused' || game.status === 'ending',
            ),
          ),
        ),
      )
    : 0;
  const displayedTimeSeconds = timeDraftSeconds ?? baseTimeSeconds;

  const stepTime = (delta: number) => {
    setTimeError(null);
    setTimeDraftSeconds((prev) => {
      const cur = prev ?? baseTimeSeconds;
      return Math.max(0, Math.min(7200, cur + delta));
    });
  };

  const handleApplyTime = async () => {
    if (!onAdjustTime || !effectiveTimePlayerId) return;
    setTimeError(null);
    try {
      const res = await onAdjustTime(effectiveTimePlayerId, displayedTimeSeconds);
      if (res && !res.ok) {
        setTimeError(res.message ?? 'Could not adjust time.');
      } else {
        setTimeDraftSeconds(null);
      }
    } catch (err) {
      setTimeError(err instanceof Error ? err.message : 'Could not adjust time.');
    }
  };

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
    setRackConfirmed(false);
    onClose();
  };

  const undoneSet = new Set(game.undoneSeqs);
  const retractedSet = new Set(game.retractedMoveSeqs ?? []);
  const effectiveMoves = [...game.events]
    .filter(
      (ev): ev is Extract<typeof ev, {type: 'MOVE'}> =>
        ev.type === 'MOVE' && !undoneSet.has(ev.seq) && !retractedSet.has(ev.seq),
    )
    .reverse();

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
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-3"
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
            className={`rounded-xl border ${
              expandedSection === 'rack'
                ? 'border-emerald-400 bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <button
              type="button"
              aria-expanded={expandedSection === 'rack'}
              onClick={() => toggleSection('rack')}
              className="flex w-full items-center justify-between gap-2 p-4 text-start text-sm font-bold text-slate-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-amber-800" aria-hidden="true" />
                <span>Host Rack Override</span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-slate-500 transition-transform ${
                  expandedSection === 'rack' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {expandedSection === 'rack' && (
              <div className="flex flex-col gap-3 border-t border-slate-200/70 p-4 pt-3">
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
                          const count =
                            getVisibleRack(p.id)?.length ?? game.rackCounts?.[p.id] ?? 0;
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
              </div>
            )}
          </section>
        )}

        {/* Adjust Time (Chess & Fixed modes) */}
        {showTimeSection && (
          <section
            aria-label={STRINGS.host.adjustTime}
            className="rounded-xl border border-slate-200 bg-slate-50/50"
          >
            <button
              type="button"
              aria-expanded={expandedSection === 'time'}
              onClick={() => toggleSection('time')}
              className="flex w-full items-center justify-between gap-2 p-4 text-start text-sm font-bold text-slate-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <span>{STRINGS.host.adjustTime}</span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-slate-500 transition-transform ${
                  expandedSection === 'time' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {expandedSection === 'time' && (
              <div className="flex flex-col gap-3 border-t border-slate-200/70 p-4 pt-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={timePlayerSelectId}
                    className="text-xs font-medium text-slate-600"
                  >
                    Player clock
                  </label>
                  <select
                    id={timePlayerSelectId}
                    value={effectiveTimePlayerId}
                    onChange={(e) => {
                      setTimePlayerId(e.target.value);
                      setTimeDraftSeconds(null);
                      setTimeError(null);
                    }}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                  >
                    {game.players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <span className="text-xs font-semibold text-slate-600">
                    {game.settings.timer.mode === 'fixed'
                      ? 'Next turn override'
                      : 'Remaining bank'}
                  </span>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-950">
                    {formatClockSeconds(displayedTimeSeconds)}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => stepTime(-60)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    -1m
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTime(-10)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    -10s
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTime(10)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    +10s
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTime(60)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    +1m
                  </button>
                </div>

                {timeError && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {timeError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTimeDraftSeconds(null);
                      setTimeError(null);
                    }}
                    disabled={timeDraftSeconds === null}
                    className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyTime}
                    className="min-h-[44px] rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                  >
                    {STRINGS.host.applyTime}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Adjust Move */}
        {showMoveSection && (
          <section
            aria-label={STRINGS.host.adjustMove}
            className="rounded-xl border border-slate-200 bg-slate-50/50"
          >
            <button
              type="button"
              aria-expanded={expandedSection === 'move'}
              onClick={() => toggleSection('move')}
              className="flex w-full items-center justify-between gap-2 p-4 text-start text-sm font-bold text-slate-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Edit3 className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <span>{STRINGS.host.adjustMove}</span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-slate-500 transition-transform ${
                  expandedSection === 'move' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {expandedSection === 'move' && (
              <div className="flex flex-col gap-2.5 border-t border-slate-200/70 p-4 pt-3">
                {game.settings.distributionMode === 'auto' ? (
                  <p className="text-xs text-slate-600">{STRINGS.host.adjustMoveAutoDisabled}</p>
                ) : effectiveMoves.length === 0 ? (
                  <p className="text-xs text-slate-500">{STRINGS.host.noMovesToAdjust}</p>
                ) : (
                  <ul className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                    {effectiveMoves.map((ev) => {
                      const player = game.players.find((p) => p.id === ev.playerId);
                      const wordsLabel =
                        ev.words.length > 0
                          ? ev.words.map((w) => w.text).join(', ')
                          : STRINGS.history.clearedMove;
                      return (
                        <li
                          key={ev.seq}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-mono text-slate-400 me-1.5">#{ev.seq}</span>
                            <strong className="text-slate-900">
                              <bdi>{player?.name ?? 'Player'}</bdi>
                            </strong>{' '}
                            <span className="text-slate-600">
                              · <bdi>{wordsLabel}</bdi>
                            </span>
                            <span className="ms-1.5 font-mono tabular-nums font-bold text-emerald-800">
                              +{ev.score}
                            </span>
                          </div>
                          {onOpenAdjustMove && (
                            <button
                              type="button"
                              onClick={() => {
                                handleClose();
                                onOpenAdjustMove(ev.seq);
                              }}
                              aria-label={`Edit #${ev.seq}`}
                              className="min-h-[34px] shrink-0 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                            >
                              Edit #{ev.seq}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}

        {/* Score Adjustment */}
        <section
          aria-label={STRINGS.host.adjustScore}
          className="rounded-xl border border-slate-200 bg-slate-50/50"
        >
          <button
            type="button"
            aria-expanded={expandedSection === 'score'}
            onClick={() => toggleSection('score')}
            className="flex w-full items-center justify-between gap-2 p-4 text-start text-sm font-bold text-slate-900 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <span>{STRINGS.host.adjustScore}</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-500 transition-transform ${
                expandedSection === 'score' ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {expandedSection === 'score' && (
            <form
              onSubmit={handleAdjustSubmit}
              noValidate
              className="flex flex-col gap-2.5 border-t border-slate-200/70 p-4 pt-3"
            >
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
          )}
        </section>

        {/* End Game Confirmation */}
        {canEndGame && (
          <section
            aria-label={STRINGS.host.endGame}
            className={`rounded-xl border ${
              expandedSection === 'end'
                ? 'border-red-300 bg-red-50/70'
                : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <button
              type="button"
              aria-expanded={expandedSection === 'end'}
              onClick={() => toggleSection('end')}
              className="flex w-full items-center justify-between gap-2 p-4 text-start text-sm font-bold text-slate-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Flag className="h-4 w-4 text-red-700" aria-hidden="true" />
                <span>{STRINGS.host.endGame}</span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-slate-500 transition-transform ${
                  expandedSection === 'end' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {expandedSection === 'end' && (
              <div className="flex flex-col gap-2.5 border-t border-red-200/70 p-4 pt-3">
                <p className="text-xs text-slate-700">
                  Start an Early Ending? Clocks will stop and players subtract their own remaining
                  tiles (no finisher bonus).
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSection(null)}
                    className="min-h-[40px] rounded-xl border-2 border-slate-700 bg-white px-3 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRackConfirmed(false);
                      onClose();
                      onEndGame();
                    }}
                    className="min-h-[40px] rounded-xl border-2 border-red-950 bg-red-700 px-3 text-xs font-bold text-white hover:bg-red-800 cursor-pointer whitespace-nowrap"
                  >
                    {STRINGS.host.endGame}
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

export const HostCtlModal: React.FC<HostCtlModalProps> = ({isOpen, ...rest}) => {
  if (!isOpen) return null;
  return <HostCtlModalInner key={rest.focusSection ?? 'all'} {...rest} />;
};
