import type {
  Board,
  ChallengeResolutionSummary,
  ChallengeWindowState,
  ClockState,
  GameEvent,
  GameSettings,
  GameState,
  GameStatus,
  PendingChallengeState,
  PlayerId,
  PlayerInfo,
} from './types.ts';
import {createEmptyBoard, STANDARD_LAYOUT} from './layout.ts';
import {applyTurnEndClock, createInitialClock, getElapsedSeconds} from './timer.ts';
import {computeEndgameRanking} from './endgame.ts';
import {buildSymbolMap} from './tileset.ts';
import {
  consumeRackForExchange,
  consumeRackForMove,
  getDistributionMode,
  isStrictRackMode,
} from './rack.ts';

const TURN_ENDING_TYPES = new Set(['MOVE', 'PASS', 'EXCHANGE', 'SKIP_TURN']);
const UNDOABLE_TYPES = new Set([
  'MOVE',
  'PASS',
  'EXCHANGE',
  'SKIP_TURN',
  'ADJUST',
  'SET_RACK',
  'HOST_SET_RACK',
  'CHALLENGE_RAISED',
  'CHALLENGE_RESOLVED',
]);

export function isUndoableEvent(event: GameEvent): boolean {
  return UNDOABLE_TYPES.has(event.type);
}

export function isTurnEndingEvent(
  event: GameEvent,
): event is Extract<GameEvent, {type: 'MOVE' | 'PASS' | 'EXCHANGE' | 'SKIP_TURN'}> {
  return TURN_ENDING_TYPES.has(event.type);
}

export interface CoreMutableState {
  status: GameStatus;
  settings: GameSettings;
  players: PlayerInfo[];
  board: Board;
  scores: Record<PlayerId, number>;
  turnIndex: number;
  turnNumber: number;
  consecutiveScoreless: number;
  clock: ClockState;
  lastMoveSeq: number | null;
  bag?: string[];
  racks?: Record<PlayerId, string[]>;
  challengeWindow: ChallengeWindowState | null;
  pendingChallenge: PendingChallengeState | null;
  queuedTurnBurns: Record<PlayerId, number>;
  retractedMoveSeqs: number[];
  lastChallengeOutcome: ChallengeResolutionSummary | null;
  abandonedPlayerIds: PlayerId[];
  forfeitedPlayerIds: PlayerId[];
  ending?: {
    finisherId?: PlayerId;
    leftovers: Record<PlayerId, string[]>;
  };
  result?: GameState['result'];
}

const replayMovesByState = new WeakMap<CoreMutableState, Extract<GameEvent, {type: 'MOVE'}>[]>();

function getMovesList(state: CoreMutableState): Extract<GameEvent, {type: 'MOVE'}>[] {
  let list = replayMovesByState.get(state);
  if (!list) {
    list = [];
    replayMovesByState.set(state, list);
  }
  return list;
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function applyRackEditWithPrior(
  currentRack: string[],
  priorRack: string[] | undefined,
  targetSymbols: string[],
): string[] {
  if (!priorRack || arraysEqual(currentRack, priorRack)) {
    return [...targetSymbols];
  }
  const keptFromTarget = [...targetSymbols];
  const removed: string[] = [];
  for (const sym of priorRack) {
    const idx = keptFromTarget.indexOf(sym);
    if (idx !== -1) {
      keptFromTarget.splice(idx, 1);
    } else {
      removed.push(sym);
    }
  }
  const next = [...currentRack];
  for (const sym of removed) {
    const idx = next.indexOf(sym);
    if (idx !== -1) {
      next.splice(idx, 1);
    }
  }
  return [...next, ...keptFromTarget];
}

function cloneClockWith(clock: ClockState, patch: Partial<ClockState>): ClockState {
  const fixedOverrides = patch.fixedOverrides ?? clock.fixedOverrides;
  return {
    banks: patch.banks ? {...patch.banks} : {...clock.banks},
    turnStartedAtMs:
      patch.turnStartedAtMs !== undefined ? patch.turnStartedAtMs : clock.turnStartedAtMs,
    carrySeconds: patch.carrySeconds !== undefined ? patch.carrySeconds : clock.carrySeconds,
    cumulativeOvertime: patch.cumulativeOvertime
      ? {...patch.cumulativeOvertime}
      : {...clock.cumulativeOvertime},
    ...(fixedOverrides && Object.keys(fixedOverrides).length > 0
      ? {fixedOverrides: {...fixedOverrides}}
      : {}),
  };
}

function advanceTurnWithBurns(state: CoreMutableState): PlayerId[] {
  if (state.players.length === 0) return [];
  const abandonedSet = new Set(state.abandonedPlayerIds);
  state.turnIndex = (state.turnIndex + 1) % state.players.length;
  state.turnNumber += 1;

  const autoBurned: PlayerId[] = [];
  const maxSkips = state.players.length * 4;
  let steps = 0;
  let skippedAbandoned = 0;
  while (steps < maxSkips) {
    const candidateId = state.players[state.turnIndex]?.id;
    if (!candidateId) break;
    if (abandonedSet.has(candidateId)) {
      delete state.queuedTurnBurns[candidateId];
      skippedAbandoned += 1;
      if (skippedAbandoned >= state.players.length) {
        break;
      }
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
      steps += 1;
      continue;
    }
    skippedAbandoned = 0;
    const burnCount = state.queuedTurnBurns[candidateId] ?? 0;
    if (burnCount <= 0) break;

    if (burnCount === 1) {
      delete state.queuedTurnBurns[candidateId];
    } else {
      state.queuedTurnBurns[candidateId] = burnCount - 1;
    }
    autoBurned.push(candidateId);
    state.consecutiveScoreless += 1;
    state.turnIndex = (state.turnIndex + 1) % state.players.length;
    state.turnNumber += 1;
    steps += 1;
  }
  return autoBurned;
}

function freezeChallengeWindowOnPause(state: CoreMutableState, atMs: number): void {
  const win = state.challengeWindow;
  if (!win || win.expiresAtMs === null || win.pausedRemainingMs !== null) return;
  const remaining = Math.max(0, win.expiresAtMs - atMs);
  if (remaining <= 0) {
    state.challengeWindow = null;
  } else {
    state.challengeWindow = {
      ...win,
      pausedRemainingMs: remaining,
    };
  }
}

function resumeChallengeWindow(state: CoreMutableState, atMs: number): void {
  const win = state.challengeWindow;
  if (!win || win.pausedRemainingMs === null) return;
  state.challengeWindow = {
    ...win,
    expiresAtMs: atMs + win.pausedRemainingMs,
    pausedRemainingMs: null,
  };
}

export function applySingleEffectiveEvent(
  state: CoreMutableState,
  event: GameEvent,
  priorRacksBySeq?: Map<number, string[]>,
): void {
  const symbolMap = buildSymbolMap(state.settings.tileSet);
  const challengeCfg = state.settings.challenge;

  switch (event.type) {
    case 'MOVE': {
      for (const t of event.tiles) {
        const def = symbolMap.get(t.symbol);
        state.board[t.r][t.c] = {
          symbol: t.symbol,
          blank: t.blank,
          points: t.blank ? 0 : (def?.points ?? 0),
          moveSeq: event.seq,
          playerId: event.playerId,
        };
      }
      if (state.racks) {
        const currentRack = state.racks[event.playerId] ?? [];
        const consumed = consumeRackForMove(
          currentRack,
          event.tiles,
          state.settings.tileSet.locale,
        );
        if (consumed.ok) {
          let nextRack = consumed.nextRack;
          if (state.bag && event.drawn && event.drawn.length > 0) {
            nextRack = [...nextRack, ...event.drawn];
            state.bag = state.bag.slice(event.drawn.length);
          }
          state.racks[event.playerId] = nextRack;
        }
      }
      state.scores[event.playerId] =
        (state.scores[event.playerId] ?? 0) + event.score;
      state.consecutiveScoreless = 0;
      if (event.tiles.length > 0) {
        state.lastMoveSeq = event.seq;
      }
      getMovesList(state).push(event);

      if (challengeCfg?.enabled && !challengeCfg.strictReject && event.tiles.length > 0) {
        state.challengeWindow = {
          targetSeq: event.seq,
          playerId: event.playerId,
          words: event.words,
          score: event.score,
          openedAtMs: event.atMs,
          expiresAtMs:
            challengeCfg.windowMode === 'countdown'
              ? event.atMs + challengeCfg.windowSeconds * 1000
              : null,
          pausedRemainingMs: null,
        };
      } else {
        state.challengeWindow = null;
      }

      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      advanceTurnWithBurns(state);
      break;
    }
    case 'EXCHANGE': {
      if (state.racks && event.symbols && event.symbols.length > 0) {
        const currentRack = state.racks[event.playerId] ?? [];
        const consumed = consumeRackForExchange(
          currentRack,
          event.symbols,
          state.settings.tileSet.locale,
        );
        if (consumed.ok) {
          let nextRack = consumed.nextRack;
          if (event.drawn && event.drawn.length > 0) {
            nextRack = [...nextRack, ...event.drawn];
          }
          state.racks[event.playerId] = nextRack;
        }
        if (state.bag) {
          if (event.nextBagOrder) {
            state.bag = [...event.nextBagOrder];
          } else if (event.drawn) {
            state.bag = state.bag.slice(event.drawn.length);
          }
        }
      }
      state.consecutiveScoreless += 1;
      if (!challengeCfg?.enabled || challengeCfg.windowMode === 'action') {
        state.challengeWindow = null;
      }
      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      advanceTurnWithBurns(state);
      break;
    }
    case 'PASS':
    case 'SKIP_TURN': {
      state.consecutiveScoreless += 1;
      if (!challengeCfg?.enabled || challengeCfg.windowMode === 'action') {
        state.challengeWindow = null;
      }
      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      advanceTurnWithBurns(state);
      break;
    }
    case 'SET_RACK':
    case 'HOST_SET_RACK': {
      if (state.racks) {
        const current = state.racks[event.playerId] ?? [];
        const prior = priorRacksBySeq?.get(event.seq);
        state.racks[event.playerId] = applyRackEditWithPrior(current, prior, event.symbols);
        if (state.status === 'ending' && state.ending) {
          state.ending = {
            ...state.ending,
            leftovers: {
              ...state.ending.leftovers,
              [event.playerId]: [...state.racks[event.playerId]],
            },
          };
        }
      }
      break;
    }
    case 'ADJUST': {
      state.scores[event.playerId] = (state.scores[event.playerId] ?? 0) + event.delta;
      break;
    }
    case 'ADJUST_TIME': {
      const activePlayer = state.players[state.turnIndex];
      const isActivePlayer = activePlayer?.id === event.playerId;
      if (state.settings.timer.mode === 'chess') {
        const nextBanks = {...state.clock.banks, [event.playerId]: event.remainingSeconds};
        state.clock = cloneClockWith(state.clock, {
          banks: nextBanks,
          ...(isActivePlayer
            ? {
                carrySeconds: 0,
                turnStartedAtMs: state.status === 'in_progress' ? event.atMs : null,
              }
            : {}),
        });
      } else if (state.settings.timer.mode === 'fixed') {
        const nextOverrides = {
          ...(state.clock.fixedOverrides ?? {}),
          [event.playerId]: event.remainingSeconds,
        };
        state.clock = cloneClockWith(state.clock, {
          fixedOverrides: nextOverrides,
          ...(isActivePlayer
            ? {
                carrySeconds: 0,
                turnStartedAtMs: state.status === 'in_progress' ? event.atMs : null,
              }
            : {}),
        });
      }
      break;
    }
    case 'ADJUST_MOVE': {
      // Audit log marker; effective MOVE updates are applied during replay.
      break;
    }
    case 'PAUSE': {
      if (state.status === 'in_progress') {
        const elapsed = getElapsedSeconds(state.clock, event.atMs);
        state.clock = cloneClockWith(state.clock, {
          carrySeconds: elapsed,
          turnStartedAtMs: null,
        });
        freezeChallengeWindowOnPause(state, event.atMs);
        state.status = 'paused';
      }
      break;
    }
    case 'RESUME': {
      if (state.status === 'paused' && !state.pendingChallenge) {
        state.clock = cloneClockWith(state.clock, {
          turnStartedAtMs: state.settings.timer.mode === 'none' ? null : event.atMs,
        });
        resumeChallengeWindow(state, event.atMs);
        state.status = 'in_progress';
      }
      break;
    }
    case 'CHALLENGE_RAISED': {
      const preChallengeStatus: 'in_progress' | 'ending' =
        state.status === 'ending' ? 'ending' : 'in_progress';
      const targetMove = getMovesList(state).find((m) => m.seq === event.targetSeq);
      if (state.status === 'in_progress') {
        const elapsed = getElapsedSeconds(state.clock, event.atMs);
        state.clock = cloneClockWith(state.clock, {
          carrySeconds: elapsed,
          turnStartedAtMs: null,
        });
        freezeChallengeWindowOnPause(state, event.atMs);
      }
      state.pendingChallenge = {
        targetSeq: event.targetSeq,
        challengerId: event.challengerId,
        challengedPlayerId: event.challengedPlayerId,
        words: targetMove
        ? (event.wordIndices
        ? event.wordIndices.map((index) => targetMove.words[index]!)
        : targetMove.words)
        : [],
        raisedAtMs: event.atMs,
        preChallengeStatus,
      };
      state.status = 'paused';
      break;
    }
    case 'CHALLENGE_RESOLVED': {
      const prevPending = state.pendingChallenge;
      const preStatus: 'in_progress' | 'ending' =
        prevPending?.preChallengeStatus ?? (state.status === 'ending' ? 'ending' : 'in_progress');
      state.pendingChallenge = null;
      state.challengeWindow = null;

      state.scores[event.challengerId] =
        (state.scores[event.challengerId] ?? 0) + event.challengerDelta;
      state.scores[event.challengedPlayerId] =
        (state.scores[event.challengedPlayerId] ?? 0) + event.challengedDelta;

      let activeTurnEnded = false;
      let queuedBurn = false;
      let autoBurnedPlayerIds: PlayerId[] = [];

      if (event.succeeded) {
        if (!state.retractedMoveSeqs.includes(event.targetSeq)) {
          state.retractedMoveSeqs.push(event.targetSeq);
        }
        const moves = getMovesList(state);
        const targetMove = moves.find((m) => m.seq === event.targetSeq);

        for (let r = 0; r < state.board.length; r++) {
          for (let c = 0; c < state.board[r]!.length; c++) {
            if (state.board[r]![c]?.moveSeq === event.targetSeq) {
              state.board[r]![c] = null;
            }
          }
        }

        if (targetMove) {
          state.scores[targetMove.playerId] =
            (state.scores[targetMove.playerId] ?? 0) - targetMove.score;

          if (state.racks) {
            const nextRack = [...(state.racks[targetMove.playerId] ?? [])];
            if (targetMove.drawn && targetMove.drawn.length > 0) {
              for (const drawnSym of targetMove.drawn) {
                const idx = nextRack.indexOf(drawnSym);
                if (idx !== -1) {
                  nextRack.splice(idx, 1);
                }
              }
            }
            for (const t of targetMove.tiles) {
              nextRack.push(t.blank ? '?' : t.symbol);
            }
            state.racks[targetMove.playerId] = nextRack;
          }
          if (state.bag && event.nextBagOrder) {
            state.bag = [...event.nextBagOrder];
          }
        }

        state.consecutiveScoreless += 1;

        const retractedSet = new Set(state.retractedMoveSeqs);
        let prevSeq: number | null = null;
        for (let idx = moves.length - 1; idx >= 0; idx--) {
          const m = moves[idx]!;
          if (!retractedSet.has(m.seq) && m.tiles.length > 0) {
            prevSeq = m.seq;
            break;
          }
        }
        state.lastMoveSeq = prevSeq;

        state.ending = undefined;
        state.status = 'in_progress';
        if (state.settings.timer.mode !== 'none' && state.clock.turnStartedAtMs === null) {
          state.clock = cloneClockWith(state.clock, {
            turnStartedAtMs: event.atMs,
          });
        }
      } else {
        if (preStatus === 'ending' && state.ending) {
          state.status = 'ending';
          if (event.challengerTurnBurned) {
            state.queuedTurnBurns[event.challengerId] =
              (state.queuedTurnBurns[event.challengerId] ?? 0) + 1;
            queuedBurn = true;
          }
        } else {
          state.status = 'in_progress';
          const activePlayer = state.players[state.turnIndex];
          if (event.challengerTurnBurned) {
            if (activePlayer?.id === event.challengerId) {
              const {nextClock} = applyTurnEndClock(
                state.clock,
                event.challengerId,
                state.settings.timer,
                event.atMs,
              );
              state.clock = nextClock;
              autoBurnedPlayerIds = advanceTurnWithBurns(state);
              activeTurnEnded = true;
            } else {
              if (state.settings.timer.mode !== 'none' && state.clock.turnStartedAtMs === null) {
                state.clock = cloneClockWith(state.clock, {
                  turnStartedAtMs: event.atMs,
                });
              }
              state.queuedTurnBurns[event.challengerId] =
                (state.queuedTurnBurns[event.challengerId] ?? 0) + 1;
              queuedBurn = true;
            }
          } else if (state.settings.timer.mode !== 'none' && state.clock.turnStartedAtMs === null) {
            state.clock = cloneClockWith(state.clock, {
              turnStartedAtMs: event.atMs,
            });
          }
        }
      }

      state.lastChallengeOutcome = {
        seq: event.seq,
        targetSeq: event.targetSeq,
        challengerId: event.challengerId,
        challengedPlayerId: event.challengedPlayerId,
        mode: event.mode,
        ...(event.wordResults ? {wordResults: event.wordResults} : {}),
        succeeded: event.succeeded,
        challengerDelta: event.challengerDelta,
        challengedDelta: event.challengedDelta,
        challengerTurnBurned: event.challengerTurnBurned,
        activeTurnEnded,
        queuedBurn,
        autoBurnedPlayerIds,
        atMs: event.atMs,
      };
      break;
    }
    case 'BEGIN_ENDING': {
      if (state.status === 'in_progress' || state.status === 'paused') {
        if (state.status === 'in_progress') {
          const elapsed = getElapsedSeconds(state.clock, event.atMs);
          state.clock = cloneClockWith(state.clock, {
            carrySeconds: elapsed,
            turnStartedAtMs: null,
          });
        }
        const leftovers: Record<PlayerId, string[]> = {};
        for (const p of state.players) {
          leftovers[p.id] = state.racks ? [...(state.racks[p.id] ?? [])] : [];
        }
        state.ending = {
          finisherId: event.declaredBy,
          leftovers,
        };
        state.status = 'ending';
      }
      break;
    }
    case 'CANCEL_ENDING': {
      if (state.status === 'ending') {
        state.ending = undefined;
        state.clock = cloneClockWith(state.clock, {
          turnStartedAtMs: state.settings.timer.mode === 'none' ? null : event.atMs,
        });
        state.status = 'in_progress';
      }
      break;
    }
    case 'SET_LEFTOVERS': {
      if (state.status === 'ending' && state.ending) {
        if (state.racks) {
          state.racks[event.playerId] = [...event.symbols];
        }
        state.ending = {
          ...state.ending,
          leftovers: {
            ...state.ending.leftovers,
            [event.playerId]: [...event.symbols],
          },
        };
      }
      break;
    }
    case 'ABANDON': {
      const existing = new Set(state.abandonedPlayerIds);
      for (const pid of event.playerIds) {
        if (state.players.some((p) => p.id === pid)) {
          existing.add(pid);
        }
        delete state.queuedTurnBurns[pid];
      }
      state.abandonedPlayerIds = Array.from(existing);

      if (event.forfeit) {
        const forfeited = new Set(state.forfeitedPlayerIds);
        for (const pid of event.playerIds) {
          if (state.players.some((p) => p.id === pid)) {
            forfeited.add(pid);
          }
        }
        state.forfeitedPlayerIds = Array.from(forfeited);
      }

      if (state.status === 'in_progress' || state.status === 'paused') {
        const activePlayer = state.players[state.turnIndex];
        if (activePlayer && existing.has(activePlayer.id)) {
          if (state.status === 'in_progress') {
            const {nextClock} = applyTurnEndClock(
              state.clock,
              activePlayer.id,
              state.settings.timer,
              event.atMs,
            );
            state.clock = nextClock;
          } else {
            state.clock = cloneClockWith(state.clock, {
              carrySeconds: 0,
              turnStartedAtMs: null,
            });
          }
          advanceTurnWithBurns(state);
        }
      }
      break;
    }
    case 'ENDGAME_ADJUSTMENTS': {
      if (state.status === 'ending' && state.ending) {
        for (const adjustment of event.adjustments) {
          state.scores[adjustment.playerId] =
          (state.scores[adjustment.playerId] ?? 0) +
          adjustment.netAdjustment;
        }
        state.result = {ranking: event.ranking};
      }
      break;
    }
    case 'FINALIZE': {
      if (state.status === 'ending' && state.ending) {
        // Backward compatibility for games exported before
        // ENDGAME_ADJUSTMENTS was introduced.
        if (!state.result) {
          const baseScores = {...state.scores};

          for (const player of state.players) {
            baseScores[player.id] =
            (baseScores[player.id] ?? 0) -
            (event.timerPenalties?.[player.id] ?? 0);
          }

          const {finalScores, ranking} = computeEndgameRanking(
            baseScores,
            state.players,
            state.settings.tileSet,
            state.ending.leftovers,
            state.ending.finisherId,
            state.forfeitedPlayerIds,
          );

          state.scores = finalScores;
          state.result = {ranking};
        }

        state.challengeWindow = null;
        state.pendingChallenge = null;
        state.status = 'finished';
      }
      break;
    }
  }
}

export function initFromStart(start: Extract<GameEvent, {type: 'START'}>): CoreMutableState {
  const scores: Record<PlayerId, number> = {};
  const mode = getDistributionMode(start.settings);
  const strictRacks = isStrictRackMode(mode);
  const racks: Record<PlayerId, string[]> | undefined = strictRacks ? {} : undefined;
  let bag: string[] | undefined;

  if (mode === 'auto') {
    const deck = [...(start.bagOrder ?? [])];
    for (const p of start.players) {
      scores[p.id] = 0;
      const dealCount = Math.min(start.settings.tileSet.rackSize, deck.length);
      if (racks) {
        racks[p.id] = deck.splice(0, dealCount);
      }
    }
    bag = deck;
  } else {
    for (const p of start.players) {
      scores[p.id] = 0;
      if (racks) {
        racks[p.id] = [];
      }
    }
  }

  return {
    status: 'in_progress',
    settings: start.settings,
    players: start.players,
    board: createEmptyBoard(STANDARD_LAYOUT.size),
    scores,
    turnIndex: start.firstPlayerIndex,
    turnNumber: 1,
    consecutiveScoreless: 0,
    clock: createInitialClock(start.players, start.settings.timer, start.atMs),
    lastMoveSeq: null,
    challengeWindow: null,
    pendingChallenge: null,
    queuedTurnBurns: {},
    retractedMoveSeqs: [],
    lastChallengeOutcome: null,
    abandonedPlayerIds: [],
    forfeitedPlayerIds: [],
    ...(bag !== undefined ? {bag} : {}),
    ...(racks ? {racks} : {}),
  };
}

export function foldEvents(events: GameEvent[]): GameState | null {
  if (events.length === 0) return null;
  const start = events[0];
  if (start.type !== 'START') return null;

  const eventBySeq = new Map<number, GameEvent>();
  for (const e of events) {
    eventBySeq.set(e.seq, e);
  }

  const undoneSeqs = new Set<number>();
  const priorRacksBySeq = new Map<number, string[]>();
  let state = initFromStart(start);

  for (let i = 1; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'SET_RACK' || ev.type === 'HOST_SET_RACK') {
      priorRacksBySeq.set(ev.seq, [...(state.racks?.[ev.playerId] ?? [])]);
    }
    if (ev.type === 'UNDO') {
      undoneSeqs.add(ev.targetSeq);
      const target = eventBySeq.get(ev.targetSeq);
      const prevStatus = state.status;
      const prevClock = state.clock;

      const rebuilt = initFromStart(start);
      for (let j = 1; j < i; j++) {
        const prevEv = events[j];
        if (prevEv.type === 'UNDO' || undoneSeqs.has(prevEv.seq)) continue;
        applySingleEffectiveEvent(rebuilt, prevEv, priorRacksBySeq);
      }

      if (target && isTurnEndingEvent(target)) {
        rebuilt.status = prevStatus === 'paused' ? 'paused' : 'in_progress';
        rebuilt.clock = cloneClockWith(rebuilt.clock, {
          carrySeconds: target.elapsedSeconds,
          turnStartedAtMs:
            rebuilt.settings.timer.mode === 'none' || rebuilt.status === 'paused' ? null : ev.atMs,
        });
      } else if (
        target &&
        (target.type === 'CHALLENGE_RAISED' || target.type === 'CHALLENGE_RESOLVED')
      ) {
        if (rebuilt.challengeWindow && rebuilt.challengeWindow.expiresAtMs !== null) {
          const remaining = Math.max(0, rebuilt.challengeWindow.expiresAtMs - target.atMs);
          rebuilt.challengeWindow = {
            ...rebuilt.challengeWindow,
            expiresAtMs: ev.atMs + remaining,
            pausedRemainingMs: null,
          };
        }
        if (rebuilt.status === 'in_progress') {
          rebuilt.clock = cloneClockWith(rebuilt.clock, {
            turnStartedAtMs: rebuilt.settings.timer.mode === 'none' ? null : ev.atMs,
          });
        }
      } else {
        rebuilt.status = prevStatus;
        rebuilt.clock = cloneClockWith(prevClock, {});
      }
      state = rebuilt;
    } else {
      applySingleEffectiveEvent(state, ev, priorRacksBySeq);
    }
  }

  return {
    ...state,
    events: [...events],
    undoneSeqs: Array.from(undoneSeqs),
  };
}

export function getLatestUndoableEvent(state: GameState): GameEvent | null {
  const undone = new Set(state.undoneSeqs);
  for (let i = state.events.length - 1; i >= 0; i--) {
    const ev = state.events[i];
    if (isUndoableEvent(ev) && !undone.has(ev.seq)) {
      return ev;
    }
  }
  return null;
}
