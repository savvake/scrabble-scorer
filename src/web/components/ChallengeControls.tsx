import React, {useMemo, useState} from 'react';
import {CheckCircle2, ShieldAlert, XCircle} from 'lucide-react';
import {getEligibleChallengerIds, normalizeChallengeSettings} from '../../engine/dictionary.ts';
import {getChallengeRemainingSeconds} from '../../engine/notice.ts';
import type {GameState, PlayerId, PlayerInfo} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

export {getChallengeRemainingSeconds};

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

interface ChallengeModalsProps {
  game: GameState;
  isHost: boolean;
  pickerOpen: boolean;
  eligibleChallengers: PlayerInfo[];
  onClosePicker: () => void;
  onConfirmChallenger: (challengerId: PlayerId, wordIndices: number[]) => void;
  onResolveManualChallenge?: (valid: boolean, wordValids?: boolean[]) => unknown;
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
  const [submitting, setSubmitting] = useState(false);

  const playerName = (id: PlayerId) => game.players.find((p) => p.id === id)?.name ?? 'Player';
  const dir = game.settings.tileSet.direction;
  const pending = game.pendingChallenge ?? null;
  const showManualModal = Boolean(pending && isHost && onResolveManualChallenge);
  const cfg = normalizeChallengeSettings(game.settings.challenge);

  const handleManualResolve = async (valid: boolean, wordValids?: boolean[]) => {
    if (!onResolveManualChallenge || submitting) return;
    setSubmitting(true);
    try {
      await onResolveManualChallenge(valid, wordValids);
    } finally {
      setSubmitting(false);
    }
  };

  const targetSeq = game.challengeWindow?.targetSeq;

  const targetMove = useMemo(
    () => game.events.find((event) => event.type === 'MOVE' && event.seq === targetSeq),
    [game.events, targetSeq],
  );

  const challengeWords = useMemo(
    () => (targetMove?.type === 'MOVE' ? targetMove.words : []),
    [targetMove],
  );

  const [selectedWordIndices, setSelectedWordIndices] = useState<number[]>(() =>
    challengeWords.map((_, index) => index),
  );
  const [lastTargetSeq, setLastTargetSeq] = useState<number | undefined>(targetSeq);
  if (targetSeq !== lastTargetSeq) {
    setLastTargetSeq(targetSeq);
    setSelectedWordIndices(challengeWords.map((_, index) => index));
  }

  const pendingWordsCount = pending?.words.length ?? 0;
  const [lastPendingSeq, setLastPendingSeq] = useState<number | undefined>(pending?.targetSeq);
  const [manualWordValids, setManualWordValids] = useState<boolean[]>(() =>
    Array(pendingWordsCount).fill(true),
  );
  if (pending?.targetSeq !== lastPendingSeq) {
    setLastPendingSeq(pending?.targetSeq);
    setManualWordValids(Array(pendingWordsCount).fill(true));
  }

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
              <p className="text-sm font-semibold text-slate-700">
                Select words to challenge:
              </p>

              <div dir={dir} className="flex flex-col gap-2">
                {challengeWords.map((word, index) => (
                  <label
                    key={index}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedWordIndices.includes(index)}
                      onChange={(e) => {
                        setSelectedWordIndices((current) =>
                          e.target.checked
                            ? [...current, index]
                            : current.filter((i) => i !== index),
                        );
                      }}
                    />
                    <bdi className="font-bold text-slate-900">{word.text}</bdi>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              {eligibleChallengers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    if (selectedWordIndices.length === 0) return;
                    onClosePicker();
                    onConfirmChallenger(p.id, selectedWordIndices);
                  }}
                  disabled={selectedWordIndices.length === 0}
                  className="flex min-h-[44px] items-center justify-between rounded-xl border-2 border-slate-700 bg-white px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-50 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
              <div className="pt-1 flex flex-col gap-1.5">
                <span className="font-semibold text-slate-600">
                  Challenged Words (Host Ruling):
                </span>
                <div dir={dir} className="flex flex-col gap-2">
                  {pending.words.map((w, idx) => {
                    const isValid = manualWordValids[idx] ?? true;
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2"
                      >
                        <bdi className="font-bold text-slate-900">{w.text}</bdi>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setManualWordValids((prev) => {
                                const next = [...prev];
                                next[idx] = true;
                                return next;
                              });
                            }}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer transition-colors ${
                              isValid
                                ? 'bg-emerald-700 text-white shadow-xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            Valid
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setManualWordValids((prev) => {
                                const next = [...prev];
                                next[idx] = false;
                                return next;
                              });
                            }}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer transition-colors ${
                              !isValid
                                ? 'bg-rose-700 text-white shadow-xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            Invalid
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 flex flex-col gap-1">
              <div>
                <strong>If Valid:</strong> Challenger{' '}
                {cfg.rules.validChallengerPts >= 0
                  ? `+${cfg.rules.validChallengerPts}`
                  : cfg.rules.validChallengerPts}{' '}
                pts{cfg.rules.validChallengerPerWord ? '/word' : ''}
                {cfg.rules.validChallengerBurn ? ' + Turn Burn' : ''}; Challenged{' '}
                {cfg.rules.validChallengedPts >= 0
                  ? `+${cfg.rules.validChallengedPts}`
                  : cfg.rules.validChallengedPts}{' '}
                pts{cfg.rules.validChallengedPerWord ? '/word' : ''}.
              </div>
              <div>
                <strong>If Invalid:</strong> Move void & lose turn; Challenged{' '}
                {cfg.rules.invalidChallengedPts >= 0
                  ? `+${cfg.rules.invalidChallengedPts}`
                  : cfg.rules.invalidChallengedPts}{' '}
                pts{cfg.rules.invalidChallengedPerWord ? '/word' : ''}; Challenger{' '}
                {cfg.rules.invalidChallengerPts >= 0
                  ? `+${cfg.rules.invalidChallengerPts}`
                  : cfg.rules.invalidChallengerPts}{' '}
                pts{cfg.rules.invalidChallengerPerWord ? '/word' : ''}.
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  const allValid = manualWordValids.every(Boolean);
                  void handleManualResolve(allValid, manualWordValids);
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                Confirm Ruling ({manualWordValids.filter(Boolean).length} Valid,{' '}
                {manualWordValids.filter((v) => !v).length} Invalid)
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const valids = Array(pendingWordsCount).fill(true);
                    setManualWordValids(valids);
                    void handleManualResolve(true, valids);
                  }}
                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  All Words Valid
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const valids = Array(pendingWordsCount).fill(false);
                    setManualWordValids(valids);
                    void handleManualResolve(false, valids);
                  }}
                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  All Words Invalid
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
