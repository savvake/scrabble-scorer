import React, {useEffect, useState} from 'react';
import {Delete, ShieldAlert} from 'lucide-react';
import {computeEndgameRanking, sumLeftoverPoints} from '../../engine/endgame.ts';
import {isStrictRackMode} from '../../engine/index.ts';
import type {GameState, PlayerId} from '../../engine/types.ts';
import {
  ChallengeModals,
  getChallengeRemainingSeconds,
  useControllableEligibleChallengers,
} from '../components/ChallengeControls.tsx';
import {
  getFinalTimerPenalties,
  getPlayerRemainingSeconds,
  getOvertimeSeconds,
} from '../../engine/timer.ts';
import {
  AdjustmentBar,
  LeftoverTileGrid,
  PlayerStatusBadges,
  formatClockCompact,
} from '../components/EndgamePrimitives.tsx';
import {STRINGS} from '../strings.ts';

interface EndingViewProps {
  game: GameState;
  isHost: boolean;
  localMode?: boolean;
  myMemberId?: string;
  actionError?: string | null;
  onClearError?: () => void;
  onSetLeftovers: (playerId: PlayerId, symbols: string[]) => void;
  onCancelEnding: () => void;
  onFinalize: () => void;
  onRaiseChallenge?: (
    targetSeq?: number,
    challengerId?: PlayerId,
    wordIndices?: number[],
  ) => Promise<unknown> | unknown;
  onResolveManualChallenge?: (valid: boolean, wordValids?: boolean[]) => Promise<unknown> | unknown;
}

export const EndingView: React.FC<EndingViewProps> = ({
  game,
  isHost,
  localMode = false,
  myMemberId,
  actionError,
  onClearError,
  onSetLeftovers,
  onCancelEnding,
  onFinalize,
  onRaiseChallenge,
  onResolveManualChallenge,
}) => {
  const [challengePickerOpen, setChallengePickerOpen] = useState(false);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());
  const hasChallengeCountdown =
    game.challengeWindow?.expiresAtMs !== null && game.challengeWindow?.expiresAtMs !== undefined;

  useEffect(() => {
    if (!hasChallengeCountdown || game.status !== 'ending') return;
    const id = setInterval(() => setNowBaseMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [hasChallengeCountdown, game.status]);

  const challengeRemainingSec = getChallengeRemainingSeconds(game, nowBaseMs);
  const controllableChallengers = useControllableEligibleChallengers(game, nowBaseMs, {
    localMode,
    myMemberId,
    myRole: 'player',
  });
  const canChallengeFinal = Boolean(
    game.challengeWindow &&
    !game.pendingChallenge &&
    onRaiseChallenge &&
    controllableChallengers.length > 0 &&
    (challengeRemainingSec === null || challengeRemainingSec > 0),
  );

  const handleChallengeFinal = () => {
    if (!canChallengeFinal || !game.challengeWindow || !onRaiseChallenge) return;
    setChallengePickerOpen(true);
  };

  const isAutoMode = game.settings.distributionMode === 'auto';
  const ending = game.ending;
  if (!ending) return null;

  const {tileSet} = game.settings;
  const finisher = ending.finisherId
    ? game.players.find((p) => p.id === ending.finisherId)
    : undefined;

  const timerPenalties = getFinalTimerPenalties(
    game.clock,
    game.players.map((p) => p.id),
    game.players[game.turnIndex]?.id,
    game.settings.timer,
    nowBaseMs,
  );

  const previewScores = {...game.scores};

  for (const player of game.players) {
    previewScores[player.id] =
    (previewScores[player.id] ?? 0) -
    (timerPenalties[player.id] ?? 0);
  }

  const preview = computeEndgameRanking(
    previewScores,
    game.players,
    tileSet,
    ending.leftovers,
    ending.finisherId,
    game.forfeitedPlayerIds,
  );

  const maxScoreScale = Math.max(
    1,
    ...game.players.map((p) =>
      Math.max(Math.abs(game.scores[p.id] ?? 0), Math.abs(preview.finalScores[p.id] ?? 0)),
    ),
  );

  return (
  <main className="mx-auto max-w-5xl px-4 sm:px-6 py-8 flex flex-col gap-6">
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 flex items-center justify-between text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          {onClearError && (
            <button
              type="button"
              onClick={onClearError}
              className="text-xs font-semibold underline cursor-pointer ms-4"
            >
              Dismiss
            </button>
          )}
        </div>
      )}
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-950">Ending Game</h1>
          <p className="text-sm text-slate-700 mt-0.5">
            {finisher ? (
              (ending.leftovers[finisher.id]?.length ?? 0) > 0 ||
              (game.rackCounts?.[finisher.id] ?? 0) > 0 ||
              (game.racks?.[finisher.id]?.length ?? 0) > 0 ? (
                <>
                  Ending declared by <bdi className="font-semibold">{finisher.name}</bdi> (with
                  remaining tiles) — verify each player’s leftover tiles to finalize scores
                </>
              ) : (
                <>
                  <bdi className="font-semibold">{finisher.name}</bdi> is out of tiles and will
                  receive the sum of other players’ remaining tiles.
                </>
              )
            ) : (
              'Early Ending: each player subtracts their own remaining tiles.'
            )}
          </p>
          {isAutoMode && (
            <p className="text-xs font-medium text-slate-600 mt-1">
              {STRINGS.play.autoLeftoversNote}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canChallengeFinal && (
            <button
              type="button"
              onClick={handleChallengeFinal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border-2 border-amber-800 bg-white px-4 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100 cursor-pointer"
            >
              <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <span>{STRINGS.play.challengeFinalMoveButton}</span>
              {challengeRemainingSec !== null && (
                <span className="font-mono tabular-nums text-xs text-slate-600">
                  ({challengeRemainingSec}s)
                </span>
              )}
            </button>
          )}
          {isHost && (
            <>
              <button
                type="button"
                onClick={onCancelEnding}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                {STRINGS.host.cancelEnding}
              </button>
              <button
                type="button"
                onClick={onFinalize}
                className="min-h-[44px] rounded-lg bg-emerald-900 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                {STRINGS.host.finalize}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Leftover tile, overtime, and final score preview sections */}
        <section className="lg:col-span-12 flex flex-col gap-3">
          {game.players.map((p) => {
            const syms = ending.leftovers[p.id] ?? [];
            const pts = sumLeftoverPoints(syms, tileSet);
            const isFinisher = ending.finisherId === p.id;
            const canEditPlayer = !isAutoMode && (isHost || p.memberId === myMemberId);
            const showPicker =
              canEditPlayer && (!isFinisher || isStrictRackMode(game.settings.distributionMode));

            const leftoverDeduction = isFinisher ? 0 : pts;
            const finisherBonus =
              preview.ranking.find((r) => r.playerId === p.id)?.finisherBonus ?? 0;
            const overtimePenalty = timerPenalties[p.id] ?? 0;

            const timer = game.settings.timer;
            const activePlayerId = game.players[game.turnIndex]?.id;
            const nowMs = nowBaseMs;
            const remaining = getPlayerRemainingSeconds(
              game.clock,
              activePlayerId,
              p.id,
              timer,
              nowMs,
              true,
            );
            const overtime =
              (game.clock.cumulativeOvertime?.[p.id] ?? 0) +
              (p.id === activePlayerId
                ? getOvertimeSeconds(game.clock, p.id, timer, nowMs)
                : 0);
            const isForfeited = (game.forfeitedPlayerIds ?? []).includes(p.id);
            const isAbandoned = (game.abandonedPlayerIds ?? []).includes(p.id);

            const baseScore = game.scores[p.id] ?? 0;
            const finalScore = preview.finalScores[p.id] ?? 0;
            const netAdjustment = finalScore - baseScore;
            const netLabel = netAdjustment > 0 ? `+${netAdjustment}` : `${netAdjustment}`;

            return (
              <div
                key={p.id}
                className={`rounded-xl border p-4 flex flex-col gap-3 ${
                  isForfeited
                    ? 'border-rose-200 bg-rose-50/35'
                    : isFinisher
                      ? 'border-emerald-200 bg-emerald-50/25'
                      : 'border-slate-200 bg-white'
                }`}
              >
                {/* Header: player + status badges + net badge + projected final score */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-xs shrink-0"
                      style={{backgroundColor: p.color}}
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-slate-950">
                      <bdi>{p.name}</bdi>
                    </span>
                    <PlayerStatusBadges
                      isFinisher={isFinisher}
                      isForfeited={isForfeited}
                      isAbandoned={isAbandoned}
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {netAdjustment !== 0 && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-xs font-extrabold tabular-nums border ${
                          netAdjustment > 0
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                            : 'border-rose-300 bg-rose-100 text-rose-900'
                        }`}
                      >
                        {netLabel}
                      </span>
                    )}
                    <span
                      className={`font-mono tabular-nums text-lg font-extrabold ${
                        finalScore < 0 ? 'text-rose-700' : 'text-slate-950'
                      }`}
                    >
                      {finalScore} pts
                    </span>
                  </div>
                </div>

                {/* Leftover tiles (touch-editable when allowed, compact read-only grid otherwise) */}
                {canEditPlayer ? (
                  <div className="flex items-start justify-between gap-3">
                    <div
                      dir={tileSet.direction}
                      className="flex flex-wrap items-center gap-1.5 min-h-[36px] flex-1"
                    >
                      {syms.length === 0 ? (
                        <span className="text-xs text-slate-400">No leftover tiles</span>
                      ) : (
                        syms.map((s, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => onSetLeftovers(p.id, syms.filter((_, i) => i !== idx))}
                            title="Tap to remove"
                            className="min-h-[36px] min-w-[36px] px-2 rounded border border-amber-300 bg-[#FEF9E7] text-sm font-bold text-slate-900 cursor-pointer"
                          >
                            {s}
                          </button>
                        ))
                      )}
                      {syms.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSetLeftovers(p.id, syms.slice(0, -1))}
                          aria-label={`Remove last leftover for ${p.name}`}
                          className="min-h-[36px] px-2.5 rounded border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          <Delete className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {leftoverDeduction > 0 && (
                      <span className="font-mono tabular-nums text-sm font-bold text-rose-700 shrink-0 min-h-[36px] flex items-center">
                        −{leftoverDeduction} pts
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <LeftoverTileGrid
                      tiles={syms}
                      dir={tileSet.direction}
                      isFinisher={isFinisher}
                      emptyLabel="No leftover tiles"
                    />
                    {leftoverDeduction > 0 && (
                      <span className="font-mono tabular-nums text-sm font-bold text-rose-700 shrink-0">
                        −{leftoverDeduction} pts
                      </span>
                    )}
                  </div>
                )}

                {/* Tile picker */}
                {showPicker && (
                  <div
                    dir={tileSet.direction}
                    className="flex flex-wrap gap-1 pt-2 border-t border-slate-100"
                  >
                    {tileSet.tiles.map((t) => (
                      <button
                        key={t.symbol}
                        type="button"
                        onClick={() => onSetLeftovers(p.id, [...syms, t.symbol])}
                        className="min-h-[38px] min-w-[38px] px-1.5 rounded border border-slate-200 bg-slate-50 hover:bg-amber-50 text-xs font-bold text-slate-900 cursor-pointer"
                      >
                        {t.symbol}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => onSetLeftovers(p.id, [...syms, '?'])}
                      className="min-h-[38px] min-w-[38px] px-2 rounded border border-dashed border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      ?
                    </button>
                  </div>
                )}

                {/* Ledger equation + live clock */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-2 border-t border-slate-200/70 text-xs font-mono tabular-nums text-slate-700">
                  <div className="flex flex-wrap items-center gap-x-1.5">
                    <span>
                      <span className="font-sans text-slate-500">
                        {STRINGS.replay.breakdownColBase}
                      </span>{' '}
                      <strong className="text-slate-900">{baseScore}</strong>
                    </span>
                    {leftoverDeduction > 0 && (
                      <span className="text-rose-700 font-semibold">−{leftoverDeduction}</span>
                    )}
                    {finisherBonus > 0 && (
                      <span className="text-emerald-800 font-semibold">+{finisherBonus}</span>
                    )}
                    {overtimePenalty > 0 && (
                      <span className="text-rose-700 font-semibold">
                        −{overtimePenalty} {STRINGS.replay.overtimeShortLabel}
                      </span>
                    )}
                    <span className="text-slate-400">→</span>
                    <span className="font-extrabold text-slate-950">{finalScore}</span>
                  </div>
                  {timer.mode !== 'none' &&
                    (overtime > 0 ? (
                      <span className="text-xs font-semibold text-rose-700">
                        {STRINGS.replay.overtimeShortLabel} -{formatClockCompact(overtime)}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">
                        {formatClockCompact(Math.ceil(Math.max(0, remaining)))}{' '}
                        {STRINGS.replay.timeLeftShort}
                      </span>
                    ))}
                </div>

                {/* Single stacked Base + Projected Adjustment bar */}
                <AdjustmentBar
                  baseScore={baseScore}
                  finalScore={finalScore}
                  netAdjustment={netAdjustment}
                  maxScoreScale={maxScoreScale}
                />
              </div>
            );
          })}
        </section>
      </div>

      <ChallengeModals
        game={game}
        isHost={isHost}
        pickerOpen={challengePickerOpen}
        eligibleChallengers={controllableChallengers}
        onClosePicker={() => setChallengePickerOpen(false)}
        onConfirmChallenger={(challengerId, wordIndices) => {
          if (onRaiseChallenge && game.challengeWindow) {
            void onRaiseChallenge(game.challengeWindow.targetSeq, challengerId, wordIndices);
          }
        }}
        onResolveManualChallenge={onResolveManualChallenge}
      />
    </main>
  );
};
