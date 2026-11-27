import type {
  GameEvent,
  GameSettings,
  GameState,
  MemberId,
  MoveErrorCode,
  PlacedTile,
  PlayerId,
  PlayerInfo,
} from './types.ts';
import {STANDARD_LAYOUT} from './layout.ts';
import {scoreMove} from './scoring.ts';
import {applyTurnEndClock} from './timer.ts';
import {validateLeftoverSymbols} from './endgame.ts';
import {getLatestUndoableEvent} from './reducer.ts';
import {validateName} from './text.ts';
import {
  buildShuffledBag,
  computeBagCounts,
  consumeRackForExchange,
  consumeRackForMove,
  getBagTotal,
  getDistributionMode,
  isStrictRackMode,
  normalizeRackSymbols,
  shuffleWithRng,
  validateRackSymbols,
  type RngFn,
} from './rack.ts';

export type CommandErrorCode =
  'WRONG_PHASE' | 'NOT_YOUR_TURN' | 'BAD_REQUEST' | 'INVALID_MOVE' | 'NOTHING_TO_UNDO';

export type CommandOutcome =
  | {ok: true; event: GameEvent}
  | {ok: false; code: CommandErrorCode; message: string; details?: MoveErrorCode};

function nextSeq(state: GameState): number {
  const last = state.events[state.events.length - 1];
  return last ? last.seq + 1 : 1;
}

export function createStartEvent(
  settings: GameSettings,
  players: PlayerInfo[],
  firstPlayerIndex: number,
  nowMs: number,
  bagOrder?: string[],
): GameEvent {
  return {
    seq: 1,
    atMs: nowMs,
    type: 'START',
    settings,
    players,
    firstPlayerIndex:
      firstPlayerIndex >= 0 && firstPlayerIndex < players.length ? firstPlayerIndex : 0,
    ...(bagOrder ? {bagOrder} : {}),
  };
}

export function startGameCommand(
  settings: GameSettings,
  players: PlayerInfo[],
  firstPlayerIndex: number,
  nowMs: number,
  rng?: RngFn,
): CommandOutcome {
  if (settings.distributionMode === 'auto') {
    if (!rng) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: 'Server RNG is required to start an Auto Deal game.',
      };
    }
    const bagOrder = buildShuffledBag(settings.tileSet, rng);
    return {
      ok: true,
      event: createStartEvent(settings, players, firstPlayerIndex, nowMs, bagOrder),
    };
  }
  return {
    ok: true,
    event: createStartEvent(settings, players, firstPlayerIndex, nowMs),
  };
}

export function playMoveCommand(
  state: GameState,
  playerId: PlayerId,
  tiles: PlacedTile[],
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Moves can only be played while game is in progress.',
    };
  }
  const activePlayer = state.players[state.turnIndex];
  if (!activePlayer || activePlayer.id !== playerId) {
    return {
      ok: false,
      code: 'NOT_YOUR_TURN',
      message: `It is ${activePlayer?.name ?? 'another player'}'s turn.`,
    };
  }
  const scored = scoreMove(state.board, STANDARD_LAYOUT, state.settings.tileSet, tiles);
  if (!scored.ok) {
    return {
      ok: false,
      code: 'INVALID_MOVE',
      message: scored.message,
      details: scored.code,
    };
  }

  let drawn: string[] | undefined;
  if (isStrictRackMode(state.settings.distributionMode)) {
    const rack = state.racks?.[playerId] ?? [];
    const check = consumeRackForMove(rack, scored.normalizedTiles, state.settings.tileSet.locale);
    if (!check.ok) {
      return {
        ok: false,
        code: 'INVALID_MOVE',
        message: `Rack does not contain "${check.missing}". Update your rack or ask the host to adjust it.`,
      };
    }
    if (getDistributionMode(state.settings) === 'auto') {
      const bag = state.bag ?? [];
      const neededToFill = Math.max(0, state.settings.tileSet.rackSize - check.nextRack.length);
      const drawCount = Math.min(scored.normalizedTiles.length, neededToFill, bag.length);
      drawn = bag.slice(0, drawCount);
    }
  }

  const {elapsedSeconds, penalty} = applyTurnEndClock(
    state.clock,
    playerId,
    state.settings.timer,
    nowMs,
  );

  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'MOVE',
      playerId,
      tiles: scored.normalizedTiles,
      words: scored.move.words,
      score: scored.move.total,
      bingo: scored.move.bingo,
      ...(drawn !== undefined ? {drawn} : {}),
      elapsedSeconds,
      penalty,
      byMemberId,
    },
  };
}

export function passCommand(
  state: GameState,
  playerId: PlayerId,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Cannot pass unless game is in progress.'};
  }
  const activePlayer = state.players[state.turnIndex];
  if (!activePlayer || activePlayer.id !== playerId) {
    return {
      ok: false,
      code: 'NOT_YOUR_TURN',
      message: `It is ${activePlayer?.name ?? 'another player'}'s turn.`,
    };
  }
  const {elapsedSeconds, penalty} = applyTurnEndClock(
    state.clock,
    playerId,
    state.settings.timer,
    nowMs,
  );
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'PASS',
      playerId,
      elapsedSeconds,
      penalty,
      byMemberId,
    },
  };
}

export function exchangeCommand(
  state: GameState,
  playerId: PlayerId,
  tileCount: number | undefined,
  byMemberId: MemberId,
  nowMs: number,
  symbols?: string[],
  rng?: RngFn,
): CommandOutcome {
  if (state.status !== 'in_progress') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Cannot exchange unless game is in progress.'};
  }
  const activePlayer = state.players[state.turnIndex];
  if (!activePlayer || activePlayer.id !== playerId) {
    return {
      ok: false,
      code: 'NOT_YOUR_TURN',
      message: `It is ${activePlayer?.name ?? 'another player'}'s turn.`,
    };
  }

  let resolvedTileCount = tileCount;
  let normalizedSymbols: string[] | undefined;
  let drawn: string[] | undefined;
  let nextBagOrder: string[] | undefined;

  const mode = getDistributionMode(state.settings);
  if (isStrictRackMode(mode)) {
    if (!symbols || symbols.length < 1 || symbols.length > state.settings.tileSet.rackSize) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: `Select between 1 and ${state.settings.tileSet.rackSize} rack tiles to exchange.`,
      };
    }
    if (tileCount !== undefined && tileCount !== symbols.length) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: 'Exchange tile count does not match selected tiles.',
      };
    }
    const norm = normalizeRackSymbols(symbols, state.settings.tileSet);
    if (!norm.ok) {
      return {ok: false, code: 'BAD_REQUEST', message: norm.message};
    }
    const rack = state.racks?.[playerId] ?? [];
    const consumed = consumeRackForExchange(rack, norm.normalized, state.settings.tileSet.locale);
    if (!consumed.ok) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: `Rack does not contain "${consumed.missing}" to exchange.`,
      };
    }

    if (mode === 'auto') {
      const bag = state.bag ?? [];
      if (bag.length < state.settings.tileSet.rackSize) {
        return {
          ok: false,
          code: 'BAD_REQUEST',
          message: `Cannot exchange tiles: at least ${state.settings.tileSet.rackSize} tiles must remain in the bag (${bag.length} left).`,
        };
      }
      if (!rng) {
        return {
          ok: false,
          code: 'BAD_REQUEST',
          message: 'Server RNG is required to exchange tiles in Auto Deal mode.',
        };
      }
      drawn = bag.slice(0, norm.normalized.length);
      const remainingBag = bag.slice(norm.normalized.length);
      nextBagOrder = shuffleWithRng([...remainingBag, ...norm.normalized], rng);
    } else {
      const bagTotal = getBagTotal(
        computeBagCounts(state.settings.tileSet, state.board, state.racks ?? {}),
      );
      if (norm.normalized.length > bagTotal) {
        return {
          ok: false,
          code: 'BAD_REQUEST',
          message: `Cannot exchange ${norm.normalized.length} tile(s): only ${bagTotal} tile(s) left in the bag.`,
        };
      }
    }

    resolvedTileCount = norm.normalized.length;
    normalizedSymbols = norm.normalized;
  } else if (
    tileCount !== undefined &&
    (!Number.isInteger(tileCount) || tileCount < 1 || tileCount > state.settings.tileSet.rackSize)
  ) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: `Exchange tile count must be between 1 and ${state.settings.tileSet.rackSize}.`,
    };
  }

  const {elapsedSeconds, penalty} = applyTurnEndClock(
    state.clock,
    playerId,
    state.settings.timer,
    nowMs,
  );
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'EXCHANGE',
      playerId,
      tileCount: resolvedTileCount,
      ...(normalizedSymbols ? {symbols: normalizedSymbols} : {}),
      ...(drawn !== undefined ? {drawn} : {}),
      ...(nextBagOrder !== undefined ? {nextBagOrder} : {}),
      elapsedSeconds,
      penalty,
      byMemberId,
    },
  };
}

export function skipTurnCommand(
  state: GameState,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Cannot skip turn unless game is in progress.',
    };
  }
  const activePlayer = state.players[state.turnIndex];
  const {elapsedSeconds, penalty} = applyTurnEndClock(
    state.clock,
    activePlayer.id,
    state.settings.timer,
    nowMs,
  );
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'SKIP_TURN',
      playerId: activePlayer.id,
      elapsedSeconds,
      penalty,
      byMemberId,
    },
  };
}

export function adjustScoreCommand(
  state: GameState,
  playerId: PlayerId,
  delta: number,
  reason: string,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress' && state.status !== 'paused' && state.status !== 'ending') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Cannot adjust score in this phase.'};
  }
  if (!state.players.some((p) => p.id === playerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown player.'};
  }
  if (!Number.isInteger(delta) || delta === 0 || delta < -1000 || delta > 1000) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Score adjustment must be a non-zero integer.',
    };
  }
  const nameCheck = validateName(reason, 1, 80);
  if (!nameCheck.ok) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Adjustment reason must be 1 to 80 characters.',
    };
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'ADJUST',
      playerId,
      delta,
      reason: nameCheck.name,
      byMemberId,
    },
  };
}

export function undoCommand(state: GameState, byMemberId: MemberId, nowMs: number): CommandOutcome {
  if (state.status !== 'in_progress' && state.status !== 'paused') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Undo is only allowed during play.'};
  }
  const target = getLatestUndoableEvent(state);
  if (!target) {
    return {
      ok: false,
      code: 'NOTHING_TO_UNDO',
      message: 'There are no moves or adjustments to undo.',
    };
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'UNDO',
      targetSeq: target.seq,
      byMemberId,
    },
  };
}

export function pauseCommand(
  state: GameState,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Game is not running.'};
  }
  return {
    ok: true,
    event: {seq: nextSeq(state), atMs: nowMs, type: 'PAUSE', byMemberId},
  };
}

export function resumeCommand(
  state: GameState,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'paused') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Game is not paused.'};
  }
  return {
    ok: true,
    event: {seq: nextSeq(state), atMs: nowMs, type: 'RESUME', byMemberId},
  };
}

export function beginEndingCommand(
  state: GameState,
  declaredBy: PlayerId | undefined,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress' && state.status !== 'paused') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Game cannot enter ending from this state.'};
  }
  if (declaredBy !== undefined && !state.players.some((p) => p.id === declaredBy)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown finisher player.'};
  }
  return {
    ok: true,
    event: {seq: nextSeq(state), atMs: nowMs, type: 'BEGIN_ENDING', declaredBy, byMemberId},
  };
}

export function cancelEndingCommand(
  state: GameState,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'ending') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Game is not in ending phase.'};
  }
  return {
    ok: true,
    event: {seq: nextSeq(state), atMs: nowMs, type: 'CANCEL_ENDING', byMemberId},
  };
}

export function setLeftoversCommand(
  state: GameState,
  playerId: PlayerId,
  symbols: string[],
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'ending') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Leftover tiles can only be set while ending.',
    };
  }
  if (getDistributionMode(state.settings) === 'auto') {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Leftover tiles are tracked automatically from server racks in Auto Deal mode.',
    };
  }
  if (!state.players.some((p) => p.id === playerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown player.'};
  }
  // SPEC.md §14.4: In manual mode, SET_LEFTOVERS validates against remaining pool & rackSize; off mode keeps v1.0 check.
  const check = isStrictRackMode(state.settings.distributionMode)
    ? validateRackSymbols(symbols, state.settings.tileSet, state.board, state.racks ?? {}, playerId)
    : validateLeftoverSymbols(symbols, state.settings.tileSet);
  if (!check.ok) {
    return {ok: false, code: 'BAD_REQUEST', message: check.message};
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'SET_LEFTOVERS',
      playerId,
      symbols: check.normalized,
      byMemberId,
    },
  };
}

export function setRackCommand(
  state: GameState,
  playerId: PlayerId,
  symbols: string[],
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (getDistributionMode(state.settings) !== 'manual') {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Manual rack entry is only enabled in Manual Rack mode.',
    };
  }
  if (state.status !== 'in_progress' && state.status !== 'paused') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Racks can only be updated while game is active.',
    };
  }
  if (!state.players.some((p) => p.id === playerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown player.'};
  }
  const check = validateRackSymbols(
    symbols,
    state.settings.tileSet,
    state.board,
    state.racks ?? {},
    playerId,
  );
  if (!check.ok) {
    return {ok: false, code: 'BAD_REQUEST', message: check.message};
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'SET_RACK',
      playerId,
      symbols: check.normalized,
      tileCount: check.normalized.length,
      byMemberId,
    },
  };
}

export function hostSetRackCommand(
  state: GameState,
  playerId: PlayerId,
  symbols: string[],
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (getDistributionMode(state.settings) !== 'manual') {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Host rack editing is only enabled in Manual Rack mode.',
    };
  }
  if (state.status !== 'in_progress' && state.status !== 'paused' && state.status !== 'ending') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Cannot edit racks in this phase.',
    };
  }
  if (!state.players.some((p) => p.id === playerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown player.'};
  }
  const check = validateRackSymbols(
    symbols,
    state.settings.tileSet,
    state.board,
    state.racks ?? {},
    playerId,
  );
  if (!check.ok) {
    return {ok: false, code: 'BAD_REQUEST', message: check.message};
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'HOST_SET_RACK',
      playerId,
      symbols: check.normalized,
      tileCount: check.normalized.length,
      byMemberId,
    },
  };
}

export function finalizeCommand(
  state: GameState,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'ending') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Game must be in ending phase to finalize.'};
  }
  return {
    ok: true,
    event: {seq: nextSeq(state), atMs: nowMs, type: 'FINALIZE', byMemberId},
  };
}
