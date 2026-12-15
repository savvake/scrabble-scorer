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
import {getFinalTimerPenalties} from '../../engine/timer.ts';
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
  onRaiseChallenge?: (targetSeq?: number, challengerId?: PlayerId) => Promise<unknown> | unknown;
  onResolveManualChallenge?: (valid: boolean) => Promise<unknown> | unknown;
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
    if (controllableChallengers.length === 1) {
      void onRaiseChallenge(game.challengeWindow.targetSeq, controllableChallengers[0]!.id);
    } else {
      setChallengePickerOpen(true);
    }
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
    Date.now(),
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
        {/* Left: Leftover tile entry per player */}
        <section className="lg:col-span-7 flex flex-col gap-1">
          {game.players.map((p) => {
            const syms = ending.leftovers[p.id] ?? [];
            const pts = sumLeftoverPoints(syms, tileSet);
            const canEditPlayer = !isAutoMode && (isHost || p.memberId === myMemberId);
            const isFinisher = ending.finisherId === p.id;

            return (
              <div
                key={p.id}
                className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-xs shrink-0"
                      style={{backgroundColor: p.color}}
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-slate-900">
                      <bdi>{p.name}</bdi>
                    </span>
                    {isFinisher && (
                      <span className="text-xs font-semibold text-emerald-800">· Finisher</span>
                    )}
                    {(game.abandonedPlayerIds ?? []).includes(p.id) && (
                      <span className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {STRINGS.play.abandonedBadge}
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-700">
                    -{pts} pts ({syms.length} tiles)
                  </span>
                </div>

                {/* Current leftover chips */}
                <div
                  dir={tileSet.direction}
                  className="flex flex-wrap items-center gap-1.5 min-h-[36px]"
                >
                  {syms.length === 0 ? (
                    <span className="text-xs text-slate-400">No leftover tiles</span>
                  ) : (
                    syms.map((s, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={!canEditPlayer}
                        onClick={() => {
                          if (!canEditPlayer) return;
                          onSetLeftovers(
                            p.id,
                            syms.filter((_, i) => i !== idx),
                          );
                        }}
                        title={canEditPlayer ? 'Tap to remove' : undefined}
                        className="min-h-[36px] min-w-[36px] px-2 rounded border border-amber-300 bg-[#FEF9E7] text-sm font-bold text-slate-900 cursor-pointer disabled:cursor-default"
                      >
                        {s}
                      </button>
                    ))
                  )}
                  {canEditPlayer && syms.length > 0 && (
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

                {canEditPlayer &&
                  (!isFinisher || isStrictRackMode(game.settings.distributionMode)) && (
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
              </div>
            );
          })}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold text-slate-900 mb-3">
            Final score preview
          </h2>

          <div className="flex flex-col gap-3">
            {game.players.map((player) => {
              const leftoverPoints = sumLeftoverPoints(
                ending.leftovers[player.id] ?? [],
                tileSet,
              );
              const isFinisher = ending.finisherId === player.id;
              const leftoverDeduction = isFinisher ? 0 : leftoverPoints;
              const finisherBonus =
                preview.ranking.find((r) => r.playerId === player.id)
                  ?.finisherBonus ?? 0;
              const overtimePenalty = timerPenalties[player.id] ?? 0;
              const net = finisherBonus - leftoverDeduction - overtimePenalty;

              return (
                <div
                  key={player.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 last:border-0"
                >
                  <bdi className="font-semibold text-slate-800">
                    {player.name}
                  </bdi>

                  <div className="text-right text-xs text-slate-600">
                    <div>
                      Leftovers: -{leftoverDeduction}
                      {' · '}Finisher bonus: +{finisherBonus}
                      {' · '}Overtime: -{overtimePenalty}
                    </div>
                    <div className="font-mono font-bold text-sm text-slate-900">
                      {game.scores[player.id] ?? 0}
                      {' '}
                      {net >= 0 ? '+' : ''}{net}
                      {' = '}{preview.finalScores[player.id] ?? 0} pts
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <ChallengeModals
        game={game}
        isHost={isHost}
        pickerOpen={challengePickerOpen}
        eligibleChallengers={controllableChallengers}
        onClosePicker={() => setChallengePickerOpen(false)}
        onConfirmChallenger={(challengerId) => {
          if (onRaiseChallenge && game.challengeWindow) {
            void onRaiseChallenge(game.challengeWindow.targetSeq, challengerId);
          }
        }}
        onResolveManualChallenge={onResolveManualChallenge}
      />
    </main>
  );
};
