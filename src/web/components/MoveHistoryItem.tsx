import React from 'react';
import {Pencil} from 'lucide-react';
import type {GameEvent, GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';
import {formatClockSeconds} from './TimerDisplay.tsx';

interface MoveHistoryItemProps {
  game: GameState;
  members?: Member[];
  ev: GameEvent;
  isUndone?: boolean;
  isRetracted?: boolean;
  undoEv?: Extract<GameEvent, {type: 'UNDO'}>;
  eventBySeq?: Map<number, GameEvent>;
  onEditMove?: (targetSeq: number) => void;
}

export const MoveHistoryItem: React.FC<MoveHistoryItemProps> = ({
  game,
  members = [],
  ev,
  isUndone = false,
  isRetracted = false,
  undoEv,
  eventBySeq = new Map(),
  onEditMove,
}) => {
  const playerById = (id: string) => game.players.find((p) => p.id === id);
  const playerName = (id: string) => playerById(id)?.name ?? 'Player';
  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.name ??
    game.players.find((p) => p.memberId === id)?.name ??
    STRINGS.play.roleHost;

  const dir = game.settings.tileSet.direction;
  const evMemberId = (ev as {byMemberId?: string}).byMemberId ?? 'host';
  const actor = memberName(evMemberId);

  let auditKind: 'override' | 'host' | null = null;
  let auditPrefix = STRINGS.history.byActor;

  if (ev.type === 'MOVE' || ev.type === 'PASS' || ev.type === 'EXCHANGE') {
    const targetPlayer = playerById(ev.playerId);
    if (targetPlayer && evMemberId !== targetPlayer.memberId) {
      auditKind = 'override';
      auditPrefix = STRINGS.history.enteredBy;
    }
  } else if (ev.type === 'CHALLENGE_RAISED') {
    const challengerPlayer = playerById(ev.challengerId);
    if (challengerPlayer && evMemberId !== challengerPlayer.memberId && evMemberId !== 'host') {
      auditKind = 'override';
      auditPrefix = STRINGS.history.enteredBy;
    }
  } else if (ev.type === 'CHALLENGE_RESOLVED') {
    if (ev.mode === 'manual') {
      auditKind = 'host';
      auditPrefix = STRINGS.history.byActor;
    } else {
      const challengerPlayer = playerById(ev.challengerId);
      if (challengerPlayer && evMemberId !== challengerPlayer.memberId && evMemberId !== 'host') {
        auditKind = 'override';
        auditPrefix = STRINGS.history.enteredBy;
      }
    }
  } else if (ev.type === 'BEGIN_ENDING') {
    if (ev.declaredBy) {
      const finisher = playerById(ev.declaredBy);
      if (finisher && evMemberId !== finisher.memberId && evMemberId !== 'host') {
        auditKind = 'override';
        auditPrefix = STRINGS.history.enteredBy;
      } else if (evMemberId === 'host') {
        auditKind = 'host';
        auditPrefix = STRINGS.history.byActor;
      }
    } else {
      auditKind = 'host';
      auditPrefix = STRINGS.history.byActor;
    }
  } else if (ev.type === 'SET_LEFTOVERS') {
    const targetPlayer = playerById(ev.playerId);
    if (targetPlayer && evMemberId !== targetPlayer.memberId) {
      auditKind = evMemberId === 'host' ? 'host' : 'override';
      auditPrefix = STRINGS.history.enteredBy;
    }
  } else if (ev.type === 'SET_RACK') {
    const targetPlayer = playerById(ev.playerId);
    if (targetPlayer && evMemberId !== targetPlayer.memberId && evMemberId !== 'host') {
      auditKind = 'override';
      auditPrefix = STRINGS.history.enteredBy;
    }
  } else if (ev.type === 'HOST_SET_RACK') {
    auditKind = 'override';
    auditPrefix = STRINGS.history.enteredBy;
  } else {
    auditKind = 'host';
    auditPrefix = STRINGS.history.byActor;
  }

  const renderTargetSummary = (target: GameEvent | undefined) => {
    if (!target) return null;
    if (target.type === 'MOVE') {
      const wordsText =
        target.words.length > 0
          ? target.words.map((w) => w.text).join(', ')
          : STRINGS.history.clearedMove;
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi>{' '}
          {target.words.length > 0 ? (
            <>
              {STRINGS.history.played} <bdi>{wordsText}</bdi>
            </>
          ) : (
            wordsText
          )}{' '}
          +{target.score})
        </span>
      );
    }
    if (target.type === 'PASS') {
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi> {STRINGS.history.passed})
        </span>
      );
    }
    if (target.type === 'EXCHANGE') {
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi> {STRINGS.history.exchanged})
        </span>
      );
    }
    if (target.type === 'SKIP_TURN') {
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi> {STRINGS.history.turnSkipped})
        </span>
      );
    }
    if (target.type === 'ADJUST') {
      const signedDelta = target.delta >= 0 ? `+${target.delta}` : `${target.delta}`;
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi> {STRINGS.history.scoreAdjusted} {signedDelta})
        </span>
      );
    }
    if (target.type === 'SET_RACK' || target.type === 'HOST_SET_RACK') {
      const count = target.tileCount ?? target.symbols.length;
      const summary =
        target.symbols.length > 0
          ? target.symbols.join(' ')
          : count > 0
            ? `${count} ${count === 1 ? STRINGS.history.tileSingular : STRINGS.history.tilePlural}`
            : STRINGS.history.rackEmpty;
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi>{' '}
          {target.type === 'HOST_SET_RACK'
            ? STRINGS.history.rackHostSet
            : STRINGS.history.rackUpdated}
          : <bdi>{summary}</bdi>)
        </span>
      );
    }
    if (target.type === 'CHALLENGE_RAISED') {
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.challengerId)}</bdi> {STRINGS.history.challengeRaised} #
          {target.targetSeq})
        </span>
      );
    }
    if (target.type === 'CHALLENGE_RESOLVED') {
      return (
        <span className="text-slate-600">
          {' '}
          (
          {target.succeeded
            ? STRINGS.history.challengeResolvedInvalid
            : STRINGS.history.challengeResolvedValid}{' '}
          #{target.targetSeq})
        </span>
      );
    }
    return null;
  };

  return (
    <div className={`text-sm ${isUndone || isRetracted ? 'opacity-65 bg-slate-50/70' : ''}`}>
      <div
        className={`flex items-baseline justify-between gap-2 ${isUndone || isRetracted ? 'line-through' : ''}`}
      >
        <div className="min-w-0 w-full">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums me-1.5">
            #{ev.seq}
          </span>

          {ev.type === 'MOVE' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              {ev.words.length === 0 ? (
                <span className="text-slate-600 italic">{STRINGS.history.clearedMove}</span>
              ) : (
                <span dir={dir} className="text-slate-700">
                  {STRINGS.history.played}{' '}
                  {ev.words.map((w, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && ', '}
                      <strong className="font-semibold text-slate-900">
                        <bdi>{w.text}</bdi>
                      </strong>
                    </React.Fragment>
                  ))}
                  {ev.bingo && ` ${STRINGS.history.bingoSuffix}`}
                </span>
              )}
            </>
          )}

          {ev.type === 'PASS' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-600">{STRINGS.history.passed}</span>
            </>
          )}

          {ev.type === 'EXCHANGE' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-600">
                {STRINGS.history.exchanged}
                {ev.tileCount
                  ? ` ${ev.tileCount} ${ev.tileCount === 1 ? STRINGS.history.tileSingular : STRINGS.history.tilePlural}`
                  : ''}
              </span>
            </>
          )}

          {ev.type === 'SKIP_TURN' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">{STRINGS.history.turnSkipped}</span>
            </>
          )}

          {ev.type === 'ABANDON' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{ev.playerIds.map((id) => playerName(id)).join(', ')}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {ev.forfeit ? STRINGS.history.forfeitedGame : STRINGS.history.abandonedGame}
              </span>
            </>
          )}

          {ev.type === 'ADJUST' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {STRINGS.history.scoreAdjusted} · <bdi>{ev.reason}</bdi>
              </span>
            </>
          )}

          {ev.type === 'ADJUST_TIME' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {STRINGS.history.timeAdjusted}{' '}
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatClockSeconds(ev.previousRemainingSeconds)} →{' '}
                  {formatClockSeconds(ev.remainingSeconds)}
                </span>
              </span>
            </>
          )}

          {ev.type === 'ADJUST_MOVE' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span dir={dir} className="text-slate-700">
                {STRINGS.history.moveAdjusted} #{ev.targetSeq}:{' '}
                <bdi>
                  {ev.previousWords.length > 0
                    ? ev.previousWords.join(', ')
                    : STRINGS.history.clearedMove}
                </bdi>{' '}
                →{' '}
                <strong className="font-semibold text-slate-900">
                  <bdi>{ev.cleared ? STRINGS.history.clearedMove : ev.newWords.join(', ')}</bdi>
                </strong>{' '}
                <span className="font-mono tabular-nums text-xs text-slate-600">
                  ({ev.previousScore} → {ev.newScore})
                </span>
              </span>
            </>
          )}

          {ev.type === 'UNDO' && (
            <span className="text-slate-800">
              <strong className="font-semibold">
                {STRINGS.history.undidAction} #{ev.targetSeq}
              </strong>
              {renderTargetSummary(eventBySeq.get(ev.targetSeq))}
            </span>
          )}

          {ev.type === 'PAUSE' && (
            <span className="font-medium text-slate-800">{STRINGS.history.gamePaused}</span>
          )}

          {ev.type === 'RESUME' && (
            <span className="font-medium text-slate-800">{STRINGS.history.gameResumed}</span>
          )}

          {ev.type === 'BEGIN_ENDING' &&
            (ev.declaredBy ? (
              <>
                <span className="font-semibold text-slate-900">
                  <bdi>{playerName(ev.declaredBy)}</bdi>
                </span>{' '}
                <span className="text-slate-700">{STRINGS.history.declaredOutOfTiles}</span>
              </>
            ) : (
              <span className="font-medium text-slate-800">{STRINGS.history.endingStarted}</span>
            ))}

          {ev.type === 'CANCEL_ENDING' && (
            <span className="font-medium text-slate-800">{STRINGS.history.endingCancelled}</span>
          )}

          {ev.type === 'SET_LEFTOVERS' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {STRINGS.history.leftoversSet}:{' '}
                <bdi>
                  {ev.symbols.length > 0 ? ev.symbols.join(' ') : STRINGS.history.leftoversNone}
                </bdi>
              </span>
            </>
          )}

          {ev.type === 'SET_RACK' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {STRINGS.history.rackUpdated}:{' '}
                <bdi>
                  {ev.symbols.length > 0
                    ? ev.symbols.join(' ')
                    : (ev.tileCount ?? 0) > 0
                      ? `${ev.tileCount} ${ev.tileCount === 1 ? STRINGS.history.tileSingular : STRINGS.history.tilePlural}`
                      : STRINGS.history.rackEmpty}
                </bdi>
              </span>
            </>
          )}

          {ev.type === 'HOST_SET_RACK' && (
            <>
              <span className="font-semibold text-slate-900">
                <bdi>{playerName(ev.playerId)}</bdi>
              </span>{' '}
              <span className="text-slate-700">
                {STRINGS.history.rackHostSet}:{' '}
                <bdi>
                  {ev.symbols.length > 0
                    ? ev.symbols.join(' ')
                    : (ev.tileCount ?? 0) > 0
                      ? `${ev.tileCount} ${ev.tileCount === 1 ? STRINGS.history.tileSingular : STRINGS.history.tilePlural}`
                      : STRINGS.history.rackEmpty}
                </bdi>
              </span>
            </>
          )}

          {ev.type === 'CHALLENGE_RAISED' && (
            <span className="text-slate-800">
              <strong className="font-semibold text-slate-900">
                <bdi>{playerName(ev.challengerId)}</bdi>
              </strong>{' '}
              {STRINGS.history.challengeRaised} #{ev.targetSeq} (
              <bdi>{playerName(ev.challengedPlayerId)}</bdi>)
            </span>
          )}

          {ev.type === 'CHALLENGE_RESOLVED' && (
            <span dir={dir} className="text-slate-800">
              <strong className="font-semibold text-slate-900">
                {ev.succeeded
                  ? STRINGS.history.challengeResolvedInvalid
                  : STRINGS.history.challengeResolvedValid}
              </strong>{' '}
              #{ev.targetSeq} · <bdi>{playerName(ev.challengerId)}</bdi> vs{' '}
              <bdi>{playerName(ev.challengedPlayerId)}</bdi>
              {ev.wordResults && ev.wordResults.length > 0 && (
                <span className="ms-1.5 text-xs text-slate-700">
                  [
                  {ev.wordResults.map((wr, idx) => (
                    <React.Fragment key={idx}>
                      {idx > 0 && ', '}
                      <bdi className="font-semibold">{wr.text}</bdi> {wr.valid ? '✓' : '✗'}
                    </React.Fragment>
                  ))}
                  ]
                </span>
              )}
              {(ev.challengerDelta !== 0 || ev.challengedDelta !== 0) && (
                <span className="ms-1.5 font-mono text-xs text-slate-700 tabular-nums">
                  (
                  {ev.challengerDelta !== 0
                    ? `${playerName(ev.challengerId)} ${ev.challengerDelta >= 0 ? `+${ev.challengerDelta}` : ev.challengerDelta}`
                    : ''}
                  {ev.challengerDelta !== 0 && ev.challengedDelta !== 0 ? ', ' : ''}
                  {ev.challengedDelta !== 0
                    ? `${playerName(ev.challengedPlayerId)} ${ev.challengedDelta >= 0 ? `+${ev.challengedDelta}` : ev.challengedDelta}`
                    : ''}
                  )
                </span>
              )}
              {ev.challengerTurnBurned && (
                <span className="ms-1.5 text-xs font-semibold text-amber-900">
                  · {STRINGS.play.burnNextTurnBadge}
                </span>
              )}
            </span>
          )}

          {ev.type === 'ENDGAME_ADJUSTMENTS' && (
            <div className="font-medium text-slate-800">
              {ev.adjustments.map((a) => {
                const player = playerById(a.playerId);
                if (!player) return null;

                return (
                  <div key={a.playerId} className="mt-1 flex items-center gap-2">
                    <div>
                      <bdi>{player.name}</bdi>:
                      {a.leftoverDeduction > 0 &&
                        ` leftovers -${a.leftoverDeduction}`}
                      {a.finisherBonus > 0 &&
                        ` bonus +${a.finisherBonus}`}
                      {a.overtimePenalty > 0 &&
                        ` overtime -${a.overtimePenalty}`}
                    </div>
                    <span className={`ml-auto shrink-0 text-right ${
                      a.netAdjustment >= 0 ? 'text-emerald-800' : 'text-red-700'
                    }`}>
                      {a.netAdjustment > 0 ? '+' : ''}{a.netAdjustment}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {ev.type === 'FINALIZE' && (
            <span className="font-medium text-slate-800">
              {STRINGS.history.scoresFinalized}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono tabular-nums text-xs font-bold shrink-0">
          {ev.type === 'MOVE' && <span className="text-emerald-800">+{ev.score}</span>}
          {isRetracted && (
            <span className="rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase text-rose-800">
              {STRINGS.history.retractedBadge}
            </span>
          )}
          {ev.type === 'MOVE' &&
            !isUndone &&
            !isRetracted &&
            onEditMove &&
            game.settings.distributionMode !== 'auto' &&
            (game.status === 'in_progress' ||
              game.status === 'paused' ||
              game.status === 'ending') && (
              <button
                type="button"
                onClick={() => onEditMove(ev.seq)}
                aria-label={`Edit move #${ev.seq}`}
                title={`Edit move #${ev.seq}`}
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 font-sans text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
          {ev.type === 'ADJUST' && (
            <span className={ev.delta >= 0 ? 'text-emerald-800' : 'text-red-700'}>
              {ev.delta >= 0 ? `+${ev.delta}` : ev.delta}
            </span>
          )}
        </div>
      </div>

      {auditKind && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          <span
            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
              auditKind === 'override'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-slate-300 bg-slate-100 text-slate-800'
            }`}
          >
            {auditKind === 'override'
              ? STRINGS.history.hostOverrideBadge
              : STRINGS.history.hostActionBadge}
          </span>
          <span>
            {auditPrefix} <bdi className="font-medium text-slate-800">{actor}</bdi>
          </span>
        </div>
      )}

      {isUndone && undoEv && (
        <div className="mt-1 text-xs text-slate-600">
          {STRINGS.history.undoneBy}{' '}
          <bdi className="font-medium text-slate-800">{memberName(undoEv.byMemberId)}</bdi>
        </div>
      )}
    </div>
  );
};
