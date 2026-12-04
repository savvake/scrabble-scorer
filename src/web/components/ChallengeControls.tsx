import React, {useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, Flame, ShieldAlert, XCircle} from 'lucide-react';
import {getEligibleChallengerIds, normalizeChallengeSettings} from '../../engine/dictionary.ts';
import type {GameState, PlayerId, PlayerInfo} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

export function useControllableEligibleChallengers(
  game: GameState,
  nowMs: number,
  options: {localMode?: boolean; myMemberId?: string; myRole?: 'player' | 'spectator'},
): PlayerInfo[] {
  return useMemo(() => {
    const eligibleIds = getEligibleChallengerIds(game, nowMs);
    if (eligibleIds.length === 0) return [];
    const eligibleSet = new Set(eligibleIds);
    if (options.localMode) {
      return game.players.filter((p) => eligibleSet.has(p.id));
    }
    const myOwned = new Set(
      game.players
        .filter(
          (p) =>
            p.memberId === options.myMemberId &&
            (options.myRole === 'player' || Boolean(p.isLocal)),
        )
        .map((p) => p.id),
    );
    return game.players.filter((p) => eligibleSet.has(p.id) && myOwned.has(p.id));
  }, [game, nowMs, options.localMode, options.myMemberId, options.myRole]);
}

export function getChallengeRemainingSeconds(game: GameState, nowMs: number): number | null {
  const win = game.challengeWindow;
  if (!win || game.settings.challenge?.windowMode !== 'countdown') return null;
  if (win.pausedRemainingMs !== null) {
    return Math.max(0, Math.ceil(win.pausedRemainingMs / 1000));
  }
  if (win.expiresAtMs === null) return null;
  return Math.max(0, Math.ceil((win.expiresAtMs - nowMs) / 1000));
}

interface ChallengeModalsProps {
  game: GameState;
  isHost: boolean;
  pickerOpen: boolean;
  eligibleChallengers: PlayerInfo[];
  onClosePicker: () => void;
  onConfirmChallenger: (challengerId: PlayerId) => void;
  onResolveManualChallenge?: (valid: boolean) => unknown;
}

export const ChallengeModals: React.FC<ChallengeModalsProps> = ({
  game,
  isHost,
  pickerOpen,
  eligibleChallengers,
  onClosePicker,
  onConfirmChallenger,
  onResolveManualChallenge,
}) => {
  const [dismissedOutcomeSeq, setDismissedOutcomeSeq] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const playerName = (id: PlayerId) => game.players.find((p) => p.id === id)?.name ?? 'Player';
  const dir = game.settings.tileSet.direction;
  const pending = game.pendingChallenge ?? null;
  const outcome = game.lastChallengeOutcome ?? null;
  const showManualModal = Boolean(pending && isHost && onResolveManualChallenge);
  const showVerdictModal = Boolean(
    outcome && !pending && dismissedOutcomeSeq !== outcome.seq,
  );
  const cfg = normalizeChallengeSettings(game.settings.challenge);

  const handleManualResolve = async (valid: boolean) => {
    if (!onResolveManualChallenge || submitting) return;
    setSubmitting(true);
    try {
      await onResolveManualChallenge(valid);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {pickerOpen && eligibleChallengers.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={STRINGS.play.challengePickerTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          onClick={onClosePicker}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-4"
          >
            <div>
              <h2 className="font-display text-lg font-bold text-slate-950">
                {STRINGS.play.challengePickerTitle}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{STRINGS.play.challengePickerSubtitle}</p>
            </div>
            <div className="flex flex-col gap-2">
              {eligibleChallengers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onClosePicker();
                    onConfirmChallenger(p.id);
                  }}
                  className="flex min-h-[44px] items-center justify-between rounded-xl border-2 border-slate-700 bg-white px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-50 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-xs shrink-0"
                      style={{backgroundColor: p.color}}
                      aria-hidden="true"
                    />
                    <bdi>{p.name}</bdi>
                  </span>
                  <span className="text-xs font-semibold text-amber-800">
                    {STRINGS.play.challengeButton}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClosePicker}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {showManualModal && pending && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={STRINGS.play.manualChallengeModalTitle}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-amber-500 bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-4">
            <div className="flex items-center gap-2.5 text-amber-950">
              <ShieldAlert className="h-6 w-6 text-amber-700 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold">
                {STRINGS.play.manualChallengeModalTitle}
              </h2>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-800 flex flex-col gap-1.5">
              <div>
                <span className="font-semibold text-slate-600">Challenger: </span>
                <strong className="text-slate-950">
                  <bdi>{playerName(pending.challengerId)}</bdi>
                </strong>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Challenged Move: </span>
                <strong className="text-slate-950">
                  <bdi>{playerName(pending.challengedPlayerId)}</bdi>
                </strong>{' '}
                (#{pending.targetSeq})
              </div>
              <div className="pt-1">
                <span className="font-semibold text-slate-600">Words Played: </span>
                <span dir={dir} className="inline-flex flex-wrap gap-1.5 align-middle">
                  {pending.words.map((w, idx) => (
                    <span
                      key={idx}
                      className="rounded border border-amber-300 bg-[#FEF9E7] px-2 py-0.5 text-xs font-bold text-slate-950"
                    >
                      <bdi>{w.text}</bdi>
                    </span>
                  ))}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 flex flex-col gap-1">
              <div>
                <strong>If Valid:</strong> Challenger{' '}
                {cfg.rules.validChallengerPts >= 0
                  ? `+${cfg.rules.validChallengerPts}`
                  : cfg.rules.validChallengerPts}{' '}
                pts
                {cfg.rules.validChallengerBurn ? ' + Turn Burn' : ''}; Challenged{' '}
                {cfg.rules.validChallengedPts >= 0
                  ? `+${cfg.rules.validChallengedPts}`
                  : cfg.rules.validChallengedPts}{' '}
                pts.
              </div>
              <div>
                <strong>If Invalid:</strong> Move void & lose turn; Challenged{' '}
                {cfg.rules.invalidChallengedPts >= 0
                  ? `+${cfg.rules.invalidChallengedPts}`
                  : cfg.rules.invalidChallengedPts}{' '}
                pts; Challenger{' '}
                {cfg.rules.invalidChallengerPts >= 0
                  ? `+${cfg.rules.invalidChallengerPts}`
                  : cfg.rules.invalidChallengerPts}{' '}
                pts.
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleManualResolve(true)}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {STRINGS.play.manualChallengeAccept}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleManualResolve(false)}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border-2 border-rose-950 bg-rose-700 px-4 text-sm font-bold text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
              >
                <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                {STRINGS.play.manualChallengeReject}
              </button>
            </div>
          </div>
        </div>
      )}

      {showVerdictModal && outcome && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            outcome.succeeded
              ? STRINGS.play.challengeVerdictInvalidTitle
              : STRINGS.play.challengeVerdictValidTitle
          }
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          onClick={() => setDismissedOutcomeSeq(outcome.seq)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border-2 bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-4 ${
              outcome.succeeded ? 'border-rose-500' : 'border-emerald-700'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {outcome.succeeded ? (
                <AlertTriangle className="h-6 w-6 text-rose-700 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-6 w-6 text-emerald-700 shrink-0" aria-hidden="true" />
              )}
              <h2 className="font-display text-lg font-bold text-slate-950">
                {outcome.succeeded
                  ? STRINGS.play.challengeVerdictInvalidTitle
                  : STRINGS.play.challengeVerdictValidTitle}
              </h2>
            </div>

            <p className="text-sm text-slate-700">
              <strong className="text-slate-950">
                <bdi>{playerName(outcome.challengerId)}</bdi>
              </strong>{' '}
              challenged{' '}
              <strong className="text-slate-950">
                <bdi>{playerName(outcome.challengedPlayerId)}</bdi>
              </strong>
              ’s move (#{outcome.targetSeq}).
            </p>

            {outcome.wordResults && outcome.wordResults.length > 0 && (
              <div
                dir={dir}
                className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
              >
                {outcome.wordResults.map((wr, idx) => (
                  <span
                    key={idx}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                      wr.valid
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                        : 'border-rose-300 bg-rose-50 text-rose-950'
                    }`}
                  >
                    <bdi>{wr.text}</bdi>
                    <span aria-hidden="true">{wr.valid ? '✓' : '✗'}</span>
                    <span className="font-normal">({wr.valid ? 'Valid' : 'Invalid'})</span>
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-1.5 text-xs text-slate-700">
              {outcome.succeeded && (
                <div className="font-semibold text-rose-800">
                  Move #{outcome.targetSeq} was retracted and tiles returned.
                </div>
              )}
              {(outcome.challengerDelta !== 0 || outcome.challengedDelta !== 0) && (
                <div className="font-mono tabular-nums font-semibold text-slate-900">
                  Score updates:{' '}
                  {outcome.challengerDelta !== 0 && (
                    <span>
                      <bdi>{playerName(outcome.challengerId)}</bdi>{' '}
                      {outcome.challengerDelta >= 0
                        ? `+${outcome.challengerDelta}`
                        : outcome.challengerDelta}
                    </span>
                  )}
                  {outcome.challengerDelta !== 0 && outcome.challengedDelta !== 0 ? ' · ' : ''}
                  {outcome.challengedDelta !== 0 && (
                    <span>
                      <bdi>{playerName(outcome.challengedPlayerId)}</bdi>{' '}
                      {outcome.challengedDelta >= 0
                        ? `+${outcome.challengedDelta}`
                        : outcome.challengedDelta}
                    </span>
                  )}
                </div>
              )}
              {outcome.challengerTurnBurned && (
                <div className="inline-flex w-fit items-center gap-1 rounded border border-amber-400 bg-amber-50 px-2 py-1 font-bold text-amber-950">
                  <Flame className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  <span>
                    <bdi>{playerName(outcome.challengerId)}</bdi>:{' '}
                    {outcome.activeTurnEnded
                      ? 'Current turn burned.'
                      : 'Next turn will be burned.'}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDismissedOutcomeSeq(outcome.seq)}
              className="min-h-[44px] w-full rounded-xl border-2 border-slate-900 bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800 cursor-pointer"
            >
              {STRINGS.play.dismiss}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
