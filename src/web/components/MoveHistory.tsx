import React from 'react';
import type {GameEvent, GameState, Member} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface MoveHistoryProps {
  game: GameState;
  members?: Member[];
  maxHeightClass?: string;
}

export const MoveHistory: React.FC<MoveHistoryProps> = ({
  game,
  members = [],
  maxHeightClass = 'max-h-96',
}) => {
  const undoneSet = new Set(game.undoneSeqs);
  const eventBySeq = new Map<number, GameEvent>();
  const undoByTarget = new Map<number, Extract<GameEvent, {type: 'UNDO'}>>();
  for (const ev of game.events) {
    eventBySeq.set(ev.seq, ev);
    if (ev.type === 'UNDO') {
      undoByTarget.set(ev.targetSeq, ev);
    }
  }

  const playerById = (id: string) => game.players.find((p) => p.id === id);
  const playerName = (id: string) => playerById(id)?.name ?? 'Player';
  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.name ??
    game.players.find((p) => p.memberId === id)?.name ??
    STRINGS.play.roleHost;

  const visibleEvents = [...game.events]
    .filter((ev): ev is Exclude<GameEvent, {type: 'START'}> => ev.type !== 'START')
    .reverse();

  const renderTargetSummary = (target: GameEvent | undefined) => {
    if (!target) return null;
    if (target.type === 'MOVE') {
      const wordsText = target.words.map((w) => w.text).join(', ');
      return (
        <span className="text-slate-600">
          {' '}
          (<bdi>{playerName(target.playerId)}</bdi> {STRINGS.history.played} <bdi>{wordsText}</bdi>{' '}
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
    return null;
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold text-slate-900">{STRINGS.history.title}</h2>
        <span className="text-xs text-slate-500 tabular-nums">
          {visibleEvents.length} {STRINGS.history.entriesSuffix}
        </span>
      </div>

      {visibleEvents.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 text-center">{STRINGS.history.empty}</p>
      ) : (
        <ul className={`divide-y divide-slate-100 overflow-y-auto ${maxHeightClass}`}>
          {visibleEvents.map((ev) => {
            const isUndone = undoneSet.has(ev.seq);
            const undoEv = undoByTarget.get(ev.seq);
            const dir = game.settings.tileSet.direction;
            const actor = memberName(ev.byMemberId);

            let auditKind: 'override' | 'host' | null = null;
            let auditPrefix = STRINGS.history.byActor;

            if (ev.type === 'MOVE' || ev.type === 'PASS' || ev.type === 'EXCHANGE') {
              const targetPlayer = playerById(ev.playerId);
              if (targetPlayer && ev.byMemberId !== targetPlayer.memberId) {
                auditKind = 'override';
                auditPrefix = STRINGS.history.enteredBy;
              }
            } else if (ev.type === 'BEGIN_ENDING') {
              if (ev.declaredBy) {
                const finisher = playerById(ev.declaredBy);
                if (finisher && ev.byMemberId !== finisher.memberId && ev.byMemberId !== 'host') {
                  auditKind = 'override';
                  auditPrefix = STRINGS.history.enteredBy;
                } else if (ev.byMemberId === 'host') {
                  auditKind = 'host';
                  auditPrefix = STRINGS.history.byActor;
                }
              } else {
                auditKind = 'host';
                auditPrefix = STRINGS.history.byActor;
              }
            } else if (ev.type === 'SET_LEFTOVERS') {
              const targetPlayer = playerById(ev.playerId);
              if (targetPlayer && ev.byMemberId !== targetPlayer.memberId) {
                auditKind = ev.byMemberId === 'host' ? 'host' : 'override';
                auditPrefix = STRINGS.history.enteredBy;
              }
            } else if (ev.type === 'SET_RACK') {
              const targetPlayer = playerById(ev.playerId);
              if (
                targetPlayer &&
                ev.byMemberId !== targetPlayer.memberId &&
                ev.byMemberId !== 'host'
              ) {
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

            return (
              <li
                key={ev.seq}
                className={`px-4 py-2.5 text-sm ${isUndone ? 'opacity-65 bg-slate-50/70' : ''}`}
              >
                <div
                  className={`flex items-baseline justify-between gap-2 ${isUndone ? 'line-through' : ''}`}
                >
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums me-1.5">
                      #{ev.seq}
                    </span>

                    {ev.type === 'MOVE' && (
                      <>
                        <span className="font-semibold text-slate-900">
                          <bdi>{playerName(ev.playerId)}</bdi>
                        </span>{' '}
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

                    {ev.type === 'UNDO' && (
                      <span className="text-slate-800">
                        <strong className="font-semibold">
                          {STRINGS.history.undidAction} #{ev.targetSeq}
                        </strong>
                        {renderTargetSummary(eventBySeq.get(ev.targetSeq))}
                      </span>
                    )}

                    {ev.type === 'PAUSE' && (
                      <span className="font-medium text-slate-800">
                        {STRINGS.history.gamePaused}
                      </span>
                    )}

                    {ev.type === 'RESUME' && (
                      <span className="font-medium text-slate-800">
                        {STRINGS.history.gameResumed}
                      </span>
                    )}

                    {ev.type === 'BEGIN_ENDING' &&
                      (ev.declaredBy ? (
                        <>
                          <span className="font-semibold text-slate-900">
                            <bdi>{playerName(ev.declaredBy)}</bdi>
                          </span>{' '}
                          <span className="text-slate-700">
                            {STRINGS.history.declaredOutOfTiles}
                          </span>
                        </>
                      ) : (
                        <span className="font-medium text-slate-800">
                          {STRINGS.history.endingStarted}
                        </span>
                      ))}

                    {ev.type === 'CANCEL_ENDING' && (
                      <span className="font-medium text-slate-800">
                        {STRINGS.history.endingCancelled}
                      </span>
                    )}

                    {ev.type === 'SET_LEFTOVERS' && (
                      <>
                        <span className="font-semibold text-slate-900">
                          <bdi>{playerName(ev.playerId)}</bdi>
                        </span>{' '}
                        <span className="text-slate-700">
                          {STRINGS.history.leftoversSet}:{' '}
                          <bdi>
                            {ev.symbols.length > 0
                              ? ev.symbols.join(' ')
                              : STRINGS.history.leftoversNone}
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

                    {ev.type === 'FINALIZE' && (
                      <span className="font-medium text-slate-800">
                        {STRINGS.history.scoresFinalized}
                      </span>
                    )}
                  </div>

                  <div className="font-mono tabular-nums text-xs font-bold shrink-0">
                    {ev.type === 'MOVE' && <span className="text-emerald-800">+{ev.score}</span>}
                    {ev.type === 'ADJUST' && (
                      <span className={ev.delta >= 0 ? 'text-emerald-800' : 'text-red-700'}>
                        {ev.delta >= 0 ? `+${ev.delta}` : ev.delta}
                      </span>
                    )}
                    {'penalty' in ev && ev.penalty > 0 && (
                      <span className="ms-1.5 text-red-700">-{ev.penalty} time</span>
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
                    <bdi className="font-medium text-slate-800">
                      {memberName(undoEv.byMemberId)}
                    </bdi>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
