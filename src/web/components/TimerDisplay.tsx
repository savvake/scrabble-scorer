import React, {useEffect, useState} from 'react';
import {computePenaltyFromOvertime, getElapsedSeconds} from '../../engine/timer.ts';
import type {GameState, PlayerId} from '../../engine/types.ts';

export function formatClockSeconds(seconds: number): string {
  const neg = seconds < 0;
  const abs = Math.ceil(Math.abs(seconds));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  const str = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return neg ? `-${str}` : str;
}

interface TimerDisplayProps {
  game: GameState;
  playerId: PlayerId;
  clockOffsetMs: number;
  compact?: boolean;
  className?: string;
}

export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  game,
  playerId,
  clockOffsetMs,
  compact = false,
  className,
}) => {
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());
  const timer = game.settings.timer;
  const activePlayer = game.players[game.turnIndex];
  const isActive = activePlayer?.id === playerId && game.status === 'in_progress';

  useEffect(() => {
    if (timer.mode === 'none' || !isActive) return;
    const id = setInterval(() => setNowBaseMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [timer.mode, isActive]);

  if (timer.mode === 'none') return null;

  const nowMs = nowBaseMs + clockOffsetMs;

  let remaining: number;
  if (isActive) {
    const allowed = timer.mode === 'chess' ? (game.clock.banks[playerId] ?? 0) : timer.seconds;
    const elapsed = getElapsedSeconds(game.clock, nowMs);
    remaining = allowed - elapsed;
  } else if (
    activePlayer?.id === playerId &&
    (game.status === 'paused' || game.status === 'ending')
  ) {
    const allowed = timer.mode === 'chess' ? (game.clock.banks[playerId] ?? 0) : timer.seconds;
    remaining = allowed - game.clock.carrySeconds;
  } else if (timer.mode === 'chess') {
    remaining = game.clock.banks[playerId] ?? 0;
  } else {
    remaining = timer.seconds;
  }

  const isActiveOrPausedTurn =
    activePlayer?.id === playerId && (game.status === 'in_progress' || game.status === 'paused');
  const turnOvertime = Math.max(0, -remaining);
  const prevCumulative = game.clock.cumulativeOvertime?.[playerId] ?? 0;
  const totalOvertime = prevCumulative + (isActiveOrPausedTurn ? turnOvertime : 0);
  const totalPenalty = computePenaltyFromOvertime(totalOvertime, timer.penaltyPerMinute);
  const inOvertime = isActiveOrPausedTurn && turnOvertime > 0;

  return (
    <span
      className={`font-mono tabular-nums font-semibold ${
        compact ? 'text-xs' : 'text-sm'
      } ${
        className
          ? className
          : inOvertime
            ? 'text-red-700'
            : isActive
              ? 'text-emerald-900'
              : 'text-slate-600'
      }`}
    >
      {formatClockSeconds(remaining)}
      {totalPenalty > 0 && (
        <span
          className={`ms-1.5 font-sans text-xs font-semibold ${
            className ? 'text-red-400' : 'text-red-700'
          }`}
        >
          (-{totalPenalty} pts)
        </span>
      )}
    </span>
  );
};
