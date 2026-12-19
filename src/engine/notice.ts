import type {GameEvent, GameState, PlayerId, ScoredWord} from './types.ts';
import {getOvertimeSeconds} from './timer.ts';

export type NoticeSeverity = 'info' | 'warning' | 'danger' | 'challenge';

export type NoticeAction = 'dismiss' | 'resume' | 'challenge' | 'end_game';

export interface NoticeSubject {
  id: PlayerId;
  name: string;
  isYou: boolean;
}

export type ResolvedNotice =
  | {
      tier: 1;
      kind: 'connection';
      severity: 'warning';
      state: 'reconnecting' | 'disconnected';
      action: null;
    }
  | {
      tier: 2;
      kind: 'pending_challenge';
      severity: 'challenge';
      challenger: NoticeSubject;
      challenged: NoticeSubject;
      action: null;
    }
  | {
      tier: 3;
      kind: 'action_error';
      severity: 'danger';
      message: string;
      action: 'dismiss';
    }
  | {
      tier: 4;
      kind: 'paused';
      severity: 'warning';
      action: 'resume' | null;
    }
  | {
      tier: 5;
      kind: 'challenge_window';
      severity: 'challenge';
      mover: NoticeSubject;
      words: ScoredWord[];
      score: number;
      remainingSeconds: number | null;
      action: 'challenge' | null;
    }
  | {
      tier: 6;
      kind: 'scoreless_limit';
      severity: 'warning';
      consecutiveScoreless: number;
      limit: number;
      action: 'end_game' | null;
    }
  | {
    tier: 6;
    kind: 'overtime_warning';
    severity: 'warning';
    action: 'end_game' | null;
  }
  | {
      tier: 7;
      kind: 'event_move';
      severity: 'info';
      actor: NoticeSubject;
      score: number;
      action: null;
    }
  | {
      tier: 7;
      kind: 'event_pass';
      severity: 'info';
      actor: NoticeSubject;
      action: null;
    }
  | {
      tier: 7;
      kind: 'event_exchange';
      severity: 'info';
      actor: NoticeSubject;
      tileCount: number | null;
      action: null;
    }
  | {
      tier: 7;
      kind: 'event_skip';
      severity: 'info';
      actor: NoticeSubject;
      action: null;
    }
  | {
      tier: 7;
      kind: 'event_undo';
      severity: 'info';
      targetType: 'move' | 'pass' | 'exchange' | 'skip';
      action: null;
    }
  | {
      tier: 7;
      kind: 'event_challenge_result';
      severity: 'warning' | 'info';
      succeeded: boolean;
      challenged: NoticeSubject;
      action: null;
    }
  | {
      tier: 8;
      kind: 'idle';
      severity: 'info';
      canPlace: boolean;
      activePlayer: NoticeSubject | null;
      action: null;
    };

export interface ResolveNoticeInput {
  game: GameState;
  nowMs: number;
  localMode: boolean;
  connectionStatus: string;
  actionError: string | null;
  isHost: boolean;
  controlledPlayerIds: PlayerId[];
  canRaiseChallenge: boolean;
  canPlaceIdle: boolean;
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

export function resolveNotice(input: ResolveNoticeInput): ResolvedNotice {
  const {
    game,
    nowMs,
    localMode,
    connectionStatus,
    actionError,
    isHost,
    controlledPlayerIds,
    canRaiseChallenge,
    canPlaceIdle,
  } = input;

  const singleYouId =
    !localMode && controlledPlayerIds.length === 1 ? controlledPlayerIds[0]! : null;
  const playerMap = new Map(game.players.map((p) => [p.id, p]));
  const subject = (id: PlayerId): NoticeSubject => ({
    id,
    name: playerMap.get(id)?.name ?? 'Player',
    isYou: Boolean(singleYouId && singleYouId === id),
  });

  // 1. Connection lost or reconnecting (Multi-Device only)
  if (!localMode && connectionStatus !== 'connected') {
    return {
      tier: 1,
      kind: 'connection',
      severity: 'warning',
      state: connectionStatus === 'reconnecting' ? 'reconnecting' : 'disconnected',
      action: null,
    };
  }

  // 2. Pending challenge
  if (game.pendingChallenge) {
    return {
      tier: 2,
      kind: 'pending_challenge',
      severity: 'challenge',
      challenger: subject(game.pendingChallenge.challengerId),
      challenged: subject(game.pendingChallenge.challengedPlayerId),
      action: null,
    };
  }

  // 3. Action error
  if (actionError && actionError.trim().length > 0) {
    return {
      tier: 3,
      kind: 'action_error',
      severity: 'danger',
      message: actionError,
      action: 'dismiss',
    };
  }

  // 4. Paused (outranks Open challenge window so Resume stays reachable and explains frozen countdown)
  if (game.status === 'paused') {
    return {
      tier: 4,
      kind: 'paused',
      severity: 'warning',
      action: isHost ? 'resume' : null,
    };
  }

  // 5. Open challenge window
  const win = game.challengeWindow ?? null;
  const remainingSeconds = getChallengeRemainingSeconds(game, nowMs);
  const isChallengeWindowOpen = Boolean(
    win && game.status === 'in_progress' && (remainingSeconds === null || remainingSeconds > 0),
  );
  if (isChallengeWindowOpen && win) {
    return {
      tier: 5,
      kind: 'challenge_window',
      severity: 'challenge',
      mover: subject(win.playerId),
      words: win.words,
      score: win.score,
      remainingSeconds,
      action: canRaiseChallenge ? 'challenge' : null,
    };
  }

  // 6. Scoreless limit reached
  if (
    game.settings.scorelessTurnLimit > 0 &&
    game.consecutiveScoreless >= game.settings.scorelessTurnLimit
  ) {
    return {
      tier: 6,
      kind: 'scoreless_limit',
      severity: 'warning',
      consecutiveScoreless: game.consecutiveScoreless,
      limit: game.settings.scorelessTurnLimit,
      action: isHost ? 'end_game' : null,
    };
  }

  // 6.b Overtime warning (scoreless limit takes precedence)
  const overtimeWarning = game.settings.overtimeWarning ?? 'none';

  if (overtimeWarning !== 'none' && game.settings.timer.mode !== 'none') {
    const activePlayer = game.players[game.turnIndex];

    const playersInOvertime = game.players.filter((player) => {
      const cumulative = game.clock.cumulativeOvertime?.[player.id] ?? 0;
      const current =
      activePlayer?.id === player.id
      ? getOvertimeSeconds(game.clock, player.id, game.settings.timer, nowMs)
      : 0;

      return cumulative + current > 0;
    }).length;

    const shouldWarn =
    overtimeWarning === 'anyone'
    ? playersInOvertime > 0
    : game.players.length > 0 && playersInOvertime === game.players.length;

    if (shouldWarn) {
      return {
        tier: 6,
        kind: 'overtime_warning',
        severity: 'warning',
        action: isHost ? 'end_game' : null,
      };
    }
  }

  // 7. Latest announced event (persisted until next announced event)
  const undoneSet = new Set(game.undoneSeqs);
  const eventBySeq = new Map<number, GameEvent>();
  for (const ev of game.events) {
    eventBySeq.set(ev.seq, ev);
  }

  for (let i = game.events.length - 1; i >= 0; i--) {
    const ev = game.events[i]!;
    if (undoneSet.has(ev.seq)) continue;

    switch (ev.type) {
      case 'MOVE':
        return {
          tier: 7,
          kind: 'event_move',
          severity: 'info',
          actor: subject(ev.playerId),
          score: ev.score,
          action: null,
        };
      case 'PASS':
        return {
          tier: 7,
          kind: 'event_pass',
          severity: 'info',
          actor: subject(ev.playerId),
          action: null,
        };
      case 'EXCHANGE': {
        const tileCount =
          typeof ev.tileCount === 'number'
            ? ev.tileCount
            : Array.isArray(ev.symbols)
              ? ev.symbols.length
              : null;
        return {
          tier: 7,
          kind: 'event_exchange',
          severity: 'info',
          actor: subject(ev.playerId),
          tileCount,
          action: null,
        };
      }
      case 'SKIP_TURN':
        return {
          tier: 7,
          kind: 'event_skip',
          severity: 'info',
          actor: subject(ev.playerId),
          action: null,
        };
      case 'CHALLENGE_RESOLVED':
        return {
          tier: 7,
          kind: 'event_challenge_result',
          severity: ev.succeeded ? 'warning' : 'info',
          succeeded: ev.succeeded,
          challenged: subject(ev.challengedPlayerId),
          action: null,
        };
      case 'UNDO': {
        const target = eventBySeq.get(ev.targetSeq);
        const targetType =
          target?.type === 'MOVE'
            ? 'move'
            : target?.type === 'PASS'
              ? 'pass'
              : target?.type === 'EXCHANGE'
                ? 'exchange'
                : target?.type === 'SKIP_TURN'
                  ? 'skip'
                  : null;
        if (targetType) {
          return {
            tier: 7,
            kind: 'event_undo',
            severity: 'info',
            targetType,
            action: null,
          };
        }
        break;
      }
      default:
        break;
    }
  }

  // 8. Idle (Turn 1 before first announced event)
  const activePlayer = game.players[game.turnIndex];
  return {
    tier: 8,
    kind: 'idle',
    severity: 'info',
    canPlace: canPlaceIdle,
    activePlayer: activePlayer ? subject(activePlayer.id) : null,
    action: null,
  };
}
