import type {
  Board,
  ClockState,
  GameEvent,
  GameSettings,
  GameState,
  GameStatus,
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
]);

export function isUndoableEvent(event: GameEvent): boolean {
  return UNDOABLE_TYPES.has(event.type);
}

export function isTurnEndingEvent(
  event: GameEvent,
): event is Extract<GameEvent, {type: 'MOVE' | 'PASS' | 'EXCHANGE' | 'SKIP_TURN'}> {
  return TURN_ENDING_TYPES.has(event.type);
}

interface CoreMutableState {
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
  ending?: {
    finisherId?: PlayerId;
    leftovers: Record<PlayerId, string[]>;
  };
  result?: GameState['result'];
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
  // Compute multiset diff (priorRack -> targetSymbols) and apply to currentRack (SPEC 14.6)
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

function applySingleEffectiveEvent(
  state: CoreMutableState,
  event: GameEvent,
  priorRacksBySeq?: Map<number, string[]>,
): void {
  const symbolMap = buildSymbolMap(state.settings.tileSet);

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
        (state.scores[event.playerId] ?? 0) + event.score - event.penalty;
      state.consecutiveScoreless = 0;
      state.lastMoveSeq = event.seq;
      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
      state.turnNumber += 1;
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
      state.scores[event.playerId] = (state.scores[event.playerId] ?? 0) - event.penalty;
      state.consecutiveScoreless += 1;
      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
      state.turnNumber += 1;
      break;
    }
    case 'PASS':
    case 'SKIP_TURN': {
      state.scores[event.playerId] = (state.scores[event.playerId] ?? 0) - event.penalty;
      state.consecutiveScoreless += 1;
      const {nextClock} = applyTurnEndClock(
        state.clock,
        event.playerId,
        state.settings.timer,
        event.atMs,
      );
      state.clock = nextClock;
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
      state.turnNumber += 1;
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
    case 'PAUSE': {
      if (state.status === 'in_progress') {
        const elapsed = getElapsedSeconds(state.clock, event.atMs);
        state.clock = {
          banks: {...state.clock.banks},
          carrySeconds: elapsed,
          turnStartedAtMs: null,
          cumulativeOvertime: {...state.clock.cumulativeOvertime},
        };
        state.status = 'paused';
      }
      break;
    }
    case 'RESUME': {
      if (state.status === 'paused') {
        state.clock = {
          banks: {...state.clock.banks},
          carrySeconds: state.clock.carrySeconds,
          turnStartedAtMs: state.settings.timer.mode === 'none' ? null : event.atMs,
          cumulativeOvertime: {...state.clock.cumulativeOvertime},
        };
        state.status = 'in_progress';
      }
      break;
    }
    case 'BEGIN_ENDING': {
      if (state.status === 'in_progress' || state.status === 'paused') {
        if (state.status === 'in_progress') {
          const elapsed = getElapsedSeconds(state.clock, event.atMs);
          state.clock = {
            banks: {...state.clock.banks},
            carrySeconds: elapsed,
            turnStartedAtMs: null,
            cumulativeOvertime: {...state.clock.cumulativeOvertime},
          };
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
        state.clock = {
          banks: {...state.clock.banks},
          carrySeconds: state.clock.carrySeconds,
          turnStartedAtMs: state.settings.timer.mode === 'none' ? null : event.atMs,
          cumulativeOvertime: {...state.clock.cumulativeOvertime},
        };
        state.status = 'in_progress';
      }
      break;
    }
    case 'SET_LEFTOVERS': {
      if (state.status === 'ending' && state.ending) {
        if (state.racks) {
          // SPEC.md §14.4: SET_LEFTOVERS updates racks[playerId] in addition to ending.leftovers[playerId].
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
    case 'FINALIZE': {
      if (state.status === 'ending' && state.ending) {
        const {finalScores, ranking} = computeEndgameRanking(
          state.scores,
          state.players,
          state.settings.tileSet,
          state.ending.leftovers,
          state.ending.finisherId,
        );
        state.scores = finalScores;
        state.result = {ranking};
        state.status = 'finished';
      }
      break;
    }
  }
}

function initFromStart(start: Extract<GameEvent, {type: 'START'}>): CoreMutableState {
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

      // Recompute deterministic core state from START up to i using non-undone events
      const rebuilt = initFromStart(start);
      for (let j = 1; j < i; j++) {
        const prevEv = events[j];
        if (prevEv.type === 'UNDO' || undoneSeqs.has(prevEv.seq)) continue;
        applySingleEffectiveEvent(rebuilt, prevEv, priorRacksBySeq);
      }

      if (target && isTurnEndingEvent(target)) {
        rebuilt.status = prevStatus === 'paused' ? 'paused' : 'in_progress';
        rebuilt.clock = {
          banks: {...rebuilt.clock.banks},
          carrySeconds: target.elapsedSeconds,
          turnStartedAtMs:
            rebuilt.settings.timer.mode === 'none' || rebuilt.status === 'paused' ? null : ev.atMs,
          cumulativeOvertime: {...rebuilt.clock.cumulativeOvertime},
        };
      } else {
        // ADJUST / SET_RACK undo: keep current clock running undisturbed
        rebuilt.status = prevStatus;
        rebuilt.clock = {
          banks: {...prevClock.banks},
          carrySeconds: prevClock.carrySeconds,
          turnStartedAtMs: prevClock.turnStartedAtMs,
          cumulativeOvertime: {...prevClock.cumulativeOvertime},
        };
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
