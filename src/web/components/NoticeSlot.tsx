import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Pause,
  ShieldAlert,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {resolveNotice, type ResolvedNotice} from '../../engine/notice.ts';
import type {GameState, PlayerId} from '../../engine/types.ts';
import {STRINGS} from '../strings.ts';

interface NoticeSlotProps {
  game: GameState;
  nowMs: number;
  localMode: boolean;
  connectionStatus: string;
  actionError: string | null;
  isHost: boolean;
  controlledPlayerIds: PlayerId[];
  canRaiseChallenge: boolean;
  canPlaceIdle: boolean;
  onDismissError: () => void;
  onResume: () => void;
  onChallenge: () => void;
  onEndGame: () => void;
}

function getToneClasses(notice: ResolvedNotice): string {
  switch (notice.severity) {
    case 'danger':
      return 'border-red-300 bg-red-50 text-red-900';
    case 'warning':
      return 'border-amber-300 bg-amber-50 text-amber-950';
    case 'challenge':
      return 'border-amber-300 bg-amber-50/90 text-slate-900';
    default:
      return 'border-slate-200 bg-white text-slate-700';
  }
}

function renderIcon(notice: ResolvedNotice): React.ReactNode {
  switch (notice.kind) {
    case 'connection':
      return <WifiOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
    case 'pending_challenge':
    case 'challenge_window':
      return <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
    case 'action_error':
      return <XCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />;
    case 'paused':
      return <Pause className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
    case 'scoreless_limit':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
    case 'overtime_warning':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
    case 'event_challenge_result':
      return notice.succeeded ? (
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
      );
    default:
      return <Info className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />;
  }
}

export const NoticeSlot: React.FC<NoticeSlotProps> = ({
  game,
  nowMs,
  localMode,
  connectionStatus,
  actionError,
  isHost,
  controlledPlayerIds,
  canRaiseChallenge,
  canPlaceIdle,
  onDismissError,
  onResume,
  onChallenge,
  onEndGame,
}) => {
  const notice = resolveNotice({
    game,
    nowMs,
    localMode,
    connectionStatus,
    actionError,
    isHost,
    controlledPlayerIds,
    canRaiseChallenge,
    canPlaceIdle,
  });

  const dir = game.settings.tileSet.direction;
  const nStrings = STRINGS.play.notice;

  const renderMessage = () => {
    switch (notice.kind) {
      case 'connection':
        return (
          <span className="truncate font-medium">
            {notice.state === 'reconnecting' ? nStrings.reconnecting : nStrings.disconnected}
          </span>
        );

      case 'pending_challenge':
        if (notice.challenger.isYou) {
          return (
            <span className="truncate font-semibold">
              {nStrings.youAreChallenging}{' '}
              <strong className="font-bold text-slate-950">
                <bdi>{notice.challenged.name}</bdi>
              </strong>
            </span>
          );
        }
        if (notice.challenged.isYou) {
          return (
            <span className="truncate font-semibold">
              <strong className="font-bold text-slate-950">
                <bdi>{notice.challenger.name}</bdi>
              </strong>{' '}
              {nStrings.isChallengingYou}
            </span>
          );
        }
        return (
          <span className="truncate font-semibold">
            <strong className="font-bold text-slate-950">
              <bdi>{notice.challenger.name}</bdi>
            </strong>{' '}
            {nStrings.isChallenging}{' '}
            <strong className="font-bold text-slate-950">
              <bdi>{notice.challenged.name}</bdi>
            </strong>
          </span>
        );

      case 'action_error':
        return <span className="truncate font-medium">{notice.message}</span>;

      case 'paused':
        return <span className="truncate font-semibold">{nStrings.paused}</span>;

      case 'challenge_window':
        return (
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <strong className="shrink-0 font-semibold text-slate-950">
              {notice.mover.isYou ? nStrings.you : <bdi>{notice.mover.name}</bdi>}
            </strong>{' '}
            <span className="shrink-0 text-slate-600">{nStrings.played}</span>{' '}
            <span dir={dir} className="min-w-0 truncate font-bold text-slate-950">
              {notice.words.map((w, idx) => (
                <React.Fragment key={idx}>
                  {idx > 0 && ', '}
                  <bdi>{w.text}</bdi>
                </React.Fragment>
              ))}
            </span>{' '}
            <span className="shrink-0 font-mono tabular-nums font-bold text-emerald-800">
              +{notice.score}
            </span>
            {notice.remainingSeconds !== null && (
              <>
                {' '}
                <span
                  data-testid="challenge-countdown"
                  className="shrink-0 font-mono tabular-nums text-[11px] font-semibold text-slate-500"
                >
                  ({notice.remainingSeconds}s)
                </span>
              </>
            )}
          </span>
        );

      case 'scoreless_limit':
        return (
          <span className="truncate font-semibold">
            {nStrings.scoreless}{' '}
            <span className="font-mono tabular-nums">
              {notice.consecutiveScoreless}/{notice.limit}
            </span>
          </span>
        );

      case 'overtime_warning':
        return <span className="truncate font-semibold">{nStrings.overtime}</span>;

      case 'event_move':
        return (
          <span className="truncate">
            <strong className="font-semibold text-slate-900">
              {notice.actor.isYou ? nStrings.you : <bdi>{notice.actor.name}</bdi>}
            </strong>{' '}
            {nStrings.scored}{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {notice.score}
            </span>{' '}
            {nStrings.ptsSuffix}
          </span>
        );

      case 'event_pass':
        return (
          <span className="truncate">
            <strong className="font-semibold text-slate-900">
              {notice.actor.isYou ? nStrings.you : <bdi>{notice.actor.name}</bdi>}
            </strong>{' '}
            {nStrings.passed}
          </span>
        );

      case 'event_exchange':
        return (
          <span className="truncate">
            <strong className="font-semibold text-slate-900">
              {notice.actor.isYou ? nStrings.you : <bdi>{notice.actor.name}</bdi>}
            </strong>{' '}
            {nStrings.exchanged}
            {notice.tileCount !== null ? (
              <>
                {' '}
                <span className="font-mono tabular-nums font-semibold">
                  {notice.tileCount}
                </span>{' '}
                {notice.tileCount === 1 ? nStrings.letterSingular : nStrings.letterPlural}
              </>
            ) : (
              ` ${nStrings.letterPlural}`
            )}
          </span>
        );

      case 'event_skip':
        return notice.actor.isYou ? (
          <span className="truncate font-semibold text-slate-900">{nStrings.youWereSkipped}</span>
        ) : (
          <span className="truncate">
            <strong className="font-semibold text-slate-900">
              <bdi>{notice.actor.name}</bdi>
            </strong>{' '}
            {nStrings.wasSkipped}
          </span>
        );

      case 'event_undo':
        return (
          <span className="truncate font-medium text-slate-800">
            {nStrings.hostUndid} {nStrings.undoTargets[notice.targetType]}
          </span>
        );

      case 'event_challenge_result':
        if (notice.succeeded) {
          return (
            <span className="truncate font-medium text-amber-950">
              {nStrings.challengeSucceeded}{' '}
              {notice.challenged.isYou ? (
                nStrings.yourMoveRemoved
              ) : (
                <>
                  <bdi className="font-semibold">{notice.challenged.name}</bdi>
                  {nStrings.moveRemovedSuffix}
                </>
              )}
            </span>
          );
        }
        return (
          <span className="truncate font-medium text-slate-800">{nStrings.challengeFailed}</span>
        );

      case 'idle':
        if (notice.canPlace) {
          return <span className="truncate text-slate-600">{nStrings.idleTapToStart}</span>;
        }
        if (notice.activePlayer && !notice.activePlayer.isYou) {
          return (
            <span className="truncate text-slate-500">
              {nStrings.idleWaitingFor}{' '}
              <bdi className="font-medium text-slate-700">{notice.activePlayer.name}</bdi>
            </span>
          );
        }
        return <span className="truncate text-slate-500">{nStrings.idleWaitingOpening}</span>;
    }
  };

  const renderAction = () => {
    switch (notice.action) {
      case 'dismiss':
        return (
          <button
            type="button"
            onClick={onDismissError}
            className="inline-flex h-8 shrink-0 items-center rounded-lg border-2 border-red-700 bg-white px-2.5 text-xs font-bold text-red-800 hover:bg-red-100 cursor-pointer whitespace-nowrap"
          >
            {STRINGS.play.dismiss}
          </button>
        );
      case 'resume':
        return (
          <button
            type="button"
            onClick={onResume}
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-indigo-800 px-3 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer whitespace-nowrap"
          >
            {STRINGS.host.resume}
          </button>
        );
      case 'challenge':
        return (
          <button
            type="button"
            onClick={onChallenge}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border-2 border-amber-800 bg-white px-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            {STRINGS.play.challengeButton}
          </button>
        );
      case 'end_game':
        return (
          <button
            type="button"
            onClick={onEndGame}
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-amber-600 px-2.5 text-xs font-bold text-white hover:bg-amber-700 cursor-pointer whitespace-nowrap"
          >
            {STRINGS.host.endGame}
          </button>
        );
      default:
        return null;
    }
  };

  return (
    <div
      data-testid="notice-slot"
      role={notice.kind === 'action_error' ? 'alert' : 'status'}
      aria-label={nStrings.ariaLabel}
      className={`flex h-[44px] w-full shrink-0 items-center justify-between gap-2 overflow-hidden rounded-xl border px-3 text-xs sm:text-sm ${getToneClasses(notice)}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {renderIcon(notice)}
        {renderMessage()}
      </div>
      {renderAction()}
    </div>
  );
};
