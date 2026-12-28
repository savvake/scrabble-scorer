import type {ClockState, PlayerId, PlayerInfo, TimerSettings} from './types.ts';

export function createInitialClock(
  players: PlayerInfo[],
  timer: TimerSettings,
  startedAtMs: number | null,
): ClockState {
  const banks: Record<PlayerId, number> = {};
  const cumulativeOvertime: Record<PlayerId, number> = {};
  for (const p of players) {
    banks[p.id] = timer.mode === 'chess' ? timer.seconds : 0;
    cumulativeOvertime[p.id] = 0;
  }
  return {
    banks,
    turnStartedAtMs: timer.mode === 'none' ? null : startedAtMs,
    carrySeconds: 0,
    cumulativeOvertime,
  };
}

export function getElapsedSeconds(clock: ClockState, nowMs: number): number {
  const running =
    clock.turnStartedAtMs !== null ? Math.max(0, (nowMs - clock.turnStartedAtMs) / 1000) : 0;
  return clock.carrySeconds + running;
}

export function getAllowedSeconds(
  clock: ClockState,
  activePlayerId: PlayerId,
  timer: TimerSettings,
): number {
  if (timer.mode === 'chess') {
    return clock.banks[activePlayerId] ?? 0;
  }
  if (timer.mode === 'fixed') {
    return clock.fixedOverrides?.[activePlayerId] ?? timer.seconds;
  }
  return Infinity;
}

export function getPlayerRemainingSeconds(
  clock: ClockState,
  activePlayerId: PlayerId | undefined,
  playerId: PlayerId,
  timer: TimerSettings,
  nowMs: number,
  isPausedOrEnding = false,
): number {
  if (timer.mode === 'none') return 0;
  const base =
    timer.mode === 'chess'
      ? (clock.banks[playerId] ?? 0)
      : (clock.fixedOverrides?.[playerId] ?? timer.seconds);
  if (activePlayerId === playerId) {
    const elapsed = isPausedOrEnding ? clock.carrySeconds : getElapsedSeconds(clock, nowMs);
    return base - elapsed;
  }
  return base;
}

export function getOvertimeSeconds(
  clock: ClockState,
  activePlayerId: PlayerId,
  timer: TimerSettings,
  nowMs: number,
): number {
  if (timer.mode === 'none') return 0;
  const elapsed = getElapsedSeconds(clock, nowMs);
  const allowed = getAllowedSeconds(clock, activePlayerId, timer);
  return Math.max(0, elapsed - allowed);
}

export function hasHitOvertimeDeadline(
  clock: ClockState,
  activePlayerId: PlayerId,
  timer: TimerSettings,
  nowMs: number,
): boolean {
  if (timer.mode === 'none' || timer.maxOvertimeSeconds <= 0) return false;

  return getOvertimeSeconds(clock, activePlayerId, timer, nowMs) >=
  timer.maxOvertimeSeconds;
}

export function computePenaltyFromOvertime(
  overtimeSeconds: number,
  penaltyPerMinute: number,
): number {
  if (overtimeSeconds <= 0 || penaltyPerMinute <= 0) return 0;
  return Math.ceil(overtimeSeconds / 60) * penaltyPerMinute;
}

export function getProjectedPenalty(
  clock: ClockState,
  activePlayerId: PlayerId,
  timer: TimerSettings,
  nowMs: number,
): number {
  if (timer.mode === 'none') return 0;
  const overtime = getOvertimeSeconds(clock, activePlayerId, timer, nowMs);
  const prevCumulative = clock.cumulativeOvertime?.[activePlayerId] ?? 0;
  const totalOvertime = prevCumulative + overtime;
  return computePenaltyFromOvertime(totalOvertime, timer.penaltyPerMinute);
}

export function getFinalTimerPenalties(
  clock: ClockState,
  playerIds: PlayerId[],
  activePlayerId: PlayerId | undefined,
  timer: TimerSettings,
  nowMs: number,
): Record<PlayerId, number> {
  const penalties: Record<PlayerId, number> = {};

  for (const playerId of playerIds) {
    const cumulative = clock.cumulativeOvertime?.[playerId] ?? 0;
    const pending =
    playerId === activePlayerId
    ? getOvertimeSeconds(clock, playerId, timer, nowMs)
    : 0;

    penalties[playerId] = computePenaltyFromOvertime(
      cumulative + pending,
      timer.penaltyPerMinute,
    );
  }

  return penalties;
}

export function applyTurnEndClock(
  clock: ClockState,
  activePlayerId: PlayerId,
  timer: TimerSettings,
  nowMs: number,
): {elapsedSeconds: number; penalty: number; nextClock: ClockState} {
  if (timer.mode === 'none') {
    return {
      elapsedSeconds: 0,
      penalty: 0,
      nextClock: {
        banks: {...clock.banks},
        turnStartedAtMs: null,
        carrySeconds: 0,
        cumulativeOvertime: {...(clock.cumulativeOvertime ?? {})},
      },
    };
  }

  const elapsedSeconds = getElapsedSeconds(clock, nowMs);
  const allowed = getAllowedSeconds(clock, activePlayerId, timer);
  const turnOvertime = Math.max(0, elapsedSeconds - allowed);

  const prevCumulative = clock.cumulativeOvertime?.[activePlayerId] ?? 0;
  const newCumulative = prevCumulative + turnOvertime;

  const prevTotalPenalty = computePenaltyFromOvertime(prevCumulative, timer.penaltyPerMinute);
  const newTotalPenalty = computePenaltyFromOvertime(newCumulative, timer.penaltyPerMinute);
  const penalty = Math.max(0, newTotalPenalty - prevTotalPenalty);

  const nextBanks = {...clock.banks};
  if (timer.mode === 'chess') {
    nextBanks[activePlayerId] = Math.max(0, (nextBanks[activePlayerId] ?? 0) - elapsedSeconds);
  }

  let nextFixedOverrides: Record<PlayerId, number> | undefined;
  if (timer.mode === 'fixed' && clock.fixedOverrides) {
    const rest: Record<PlayerId, number> = {};
    let hasRest = false;
    for (const [pid, secs] of Object.entries(clock.fixedOverrides)) {
      if (pid !== activePlayerId) {
        rest[pid] = secs;
        hasRest = true;
      }
    }
    if (hasRest) {
      nextFixedOverrides = rest;
    }
  }

  const nextCumulativeOvertime = {
    ...(clock.cumulativeOvertime ?? {}),
    [activePlayerId]: newCumulative,
  };

  return {
    elapsedSeconds,
    penalty,
    nextClock: {
      banks: nextBanks,
      turnStartedAtMs: nowMs,
      carrySeconds: 0,
      cumulativeOvertime: nextCumulativeOvertime,
      ...(nextFixedOverrides ? {fixedOverrides: nextFixedOverrides} : {}),
    },
  };
}
