import type {
  ChallengeRules,
  ChallengeWordResult,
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
import {applyTurnEndClock, getFinalTimerPenalties, getPlayerRemainingSeconds} from './timer.ts';
import {
  computeEndgameRanking,
  sumLeftoverPoints,
  validateLeftoverSymbols,
} from './endgame.ts';
import {
  applySingleEffectiveEvent,
  foldEvents,
  getLatestUndoableEvent,
  initFromStart,
} from './reducer.ts';
import {normalizeSymbol, validateName} from './text.ts';
import {evaluateWordsAgainstSet, normalizeChallengeSettings} from './dictionary.ts';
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

export type FinalizeCommandOutcome =
| {
    ok: true;
    events: [
      Extract<GameEvent, {type: 'ENDGAME_ADJUSTMENTS'}>,
      Extract<GameEvent, {type: 'FINALIZE'}>,
    ];
  }
| Extract<CommandOutcome, {ok: false}>;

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
  options?: {
    dictionaryWords?: ReadonlySet<string>;
  },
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

  const challengeCfg = state.settings.challenge
    ? normalizeChallengeSettings(state.settings.challenge)
    : null;
  if (challengeCfg?.judgeMode === 'dictionary' && challengeCfg.strictReject) {
    if (!options?.dictionaryWords) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: 'Active dictionary is not loaded for strict move validation.',
      };
    }
    const evalRes = evaluateWordsAgainstSet(
      scored.move.words,
      options.dictionaryWords,
      state.settings.tileSet.locale,
    );
    if (!evalRes.allValid) {
      const invalidWords = evalRes.wordResults
        .filter((w) => !w.valid)
        .map((w) => w.text)
        .join(', ');
      return {
        ok: false,
        code: 'INVALID_MOVE',
        message: `Word not found in dictionary: ${invalidWords || 'played word'}.`,
        details: 'INVALID_WORD',
      };
    }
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

  const {elapsedSeconds} = applyTurnEndClock(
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
  const {elapsedSeconds} = applyTurnEndClock(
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

  const {elapsedSeconds} = applyTurnEndClock(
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
  const {elapsedSeconds} = applyTurnEndClock(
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
      byMemberId,
    },
  };
}

export function abandonCommand(
  state: GameState,
  playerIds: PlayerId[],
  byMemberId: MemberId,
  nowMs: number,
  forfeit = false,
): CommandOutcome {
  if (state.status === 'lobby' || state.status === 'finished') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Cannot abandon seats unless a game is active.',
    };
  }
  const alreadyAbandoned = new Set(state.abandonedPlayerIds ?? []);
  const validIds = new Set(state.players.map((p) => p.id));
  const uniqueIds = Array.from(
    new Set(playerIds.filter((pid) => validIds.has(pid) && !alreadyAbandoned.has(pid))),
  );
  if (uniqueIds.length === 0) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'No active player seats to abandon.',
    };
  }
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'ABANDON',
      playerIds: uniqueIds,
      byMemberId,
      ...(forfeit ? {forfeit: true} : {}),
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
  if (state.pendingChallenge) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Resolve the pending challenge before resuming.',
    };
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
  if (state.pendingChallenge) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Resolve the pending challenge before ending.',
    };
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
  if (state.pendingChallenge) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Resolve the pending challenge first.',
    };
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
  if (state.pendingChallenge) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Resolve the pending challenge before editing leftovers.',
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
): FinalizeCommandOutcome {
  if (state.status !== 'ending' || !state.ending) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Game must be in ending phase to finalize.',
    };
  }

  if (state.pendingChallenge) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Resolve the pending challenge before finalizing.',
    };
  }

  const activePlayerId = state.players[state.turnIndex]?.id;

  const timerPenalties = getFinalTimerPenalties(
    state.clock,
    state.players.map((p) => p.id),
    activePlayerId,
    state.settings.timer,
    nowMs,
  );

  const baseScores = {...state.scores};

  for (const player of state.players) {
    baseScores[player.id] =
    (baseScores[player.id] ?? 0) - (timerPenalties[player.id] ?? 0);
  }

  const {ranking} = computeEndgameRanking(
    baseScores,
    state.players,
    state.settings.tileSet,
    state.ending.leftovers,
    state.ending.finisherId,
    state.forfeitedPlayerIds,
  );

  const adjustments = state.players.map((player) => {
    const leftoverPoints = sumLeftoverPoints(
      state.ending!.leftovers[player.id] ?? [],
      state.settings.tileSet,
    );

    const isFinisher = state.ending!.finisherId === player.id;
    const leftoverDeduction = isFinisher ? 0 : leftoverPoints;
    const finisherBonus =
    ranking.find((r) => r.playerId === player.id)?.finisherBonus ?? 0;
    const overtimePenalty = timerPenalties[player.id] ?? 0;

    return {
      playerId: player.id,
      leftoverDeduction,
      finisherBonus,
      overtimePenalty,
      netAdjustment: finisherBonus - leftoverDeduction - overtimePenalty,
    };
  });

  const seq = nextSeq(state);

  return {
    ok: true,
    events: [
      {
        seq,
        atMs: nowMs,
        type: 'ENDGAME_ADJUSTMENTS',
        adjustments,
        ranking,
        byMemberId,
      },
      {
        seq: seq + 1,
        atMs: nowMs,
        type: 'FINALIZE',
        byMemberId,
      },
    ],
  };
}

function buildAutoRetractBagOrder(
  state: GameState,
  targetMove: Extract<GameEvent, {type: 'MOVE'}>,
  rng?: RngFn,
): {ok: true; nextBagOrder?: string[]} | {ok: false; message: string} {
  if (getDistributionMode(state.settings) !== 'auto') {
    return {ok: true};
  }
  if (!rng) {
    return {ok: false, message: 'Server RNG is required to retract tiles in Auto Deal mode.'};
  }
  const moverRack = state.racks?.[targetMove.playerId] ?? [];
  const tempRack = [...moverRack];
  const returnedToBag: string[] = [];
  for (const drawnSym of targetMove.drawn ?? []) {
    const idx = tempRack.indexOf(drawnSym);
    if (idx !== -1) {
      tempRack.splice(idx, 1);
      returnedToBag.push(drawnSym);
    }
  }
  const nextBagOrder = shuffleWithRng([...(state.bag ?? []), ...returnedToBag], rng);
  return {ok: true, nextBagOrder};
}

export function computeChallengeDeltas(
  rules: ChallengeRules,
  validCount: number,
  invalidCount: number,
  succeeded: boolean,
): {challengerDelta: number; challengedDelta: number} {
  const challengerValid = rules.validChallengerPerWord
    ? validCount * rules.validChallengerPts
    : !succeeded
      ? rules.validChallengerPts
      : 0;
  const challengerInvalid = rules.invalidChallengerPerWord
    ? invalidCount * rules.invalidChallengerPts
    : succeeded
      ? rules.invalidChallengerPts
      : 0;

  const challengedValid = rules.validChallengedPerWord
    ? validCount * rules.validChallengedPts
    : !succeeded
      ? rules.validChallengedPts
      : 0;
  const challengedInvalid = rules.invalidChallengedPerWord
    ? invalidCount * rules.invalidChallengedPts
    : succeeded
      ? rules.invalidChallengedPts
      : 0;

  return {
    challengerDelta: challengerValid + challengerInvalid,
    challengedDelta: challengedValid + challengedInvalid,
  };
}

export function raiseChallengeCommand(
  state: GameState,
  challengerId: PlayerId | undefined,
  byMemberId: MemberId,
  nowMs: number,
  options?: {
    targetSeq?: number;
    wordIndices?: number[];
    dictionaryWords?: ReadonlySet<string>;
    rng?: RngFn;
  },
): CommandOutcome {
  const cfg = state.settings.challenge
    ? normalizeChallengeSettings(state.settings.challenge)
    : null;
  if (!cfg || !cfg.enabled) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Challenges are disabled for this game.'};
  }
  if (state.status !== 'in_progress' && state.status !== 'ending') {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'Challenges cannot be raised while paused or finished.',
    };
  }
  if (state.pendingChallenge) {
    return {ok: false, code: 'WRONG_PHASE', message: 'A challenge is already pending Host ruling.'};
  }
  const win = state.challengeWindow;
  if (!win) {
    return {ok: false, code: 'WRONG_PHASE', message: 'No move is currently open to challenge.'};
  }
  if (options?.targetSeq !== undefined && options.targetSeq !== win.targetSeq) {
    return {
      ok: false,
      code: 'WRONG_PHASE',
      message: 'The challenge window for that move has closed.',
    };
  }
  if (cfg.windowMode === 'countdown' && win.expiresAtMs !== null && nowMs > win.expiresAtMs) {
    return {ok: false, code: 'WRONG_PHASE', message: 'The challenge countdown has expired.'};
  }

  const targetMove = state.events.find(
    (e): e is Extract<GameEvent, {type: 'MOVE'}> => e.type === 'MOVE' && e.seq === win.targetSeq,
  );
  if (!targetMove || (state.retractedMoveSeqs ?? []).includes(targetMove.seq)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Challenged move could not be found.'};
  }

  const wordIndices = options?.wordIndices ??
  targetMove.words.map((_, index) => index);

  if (
    wordIndices.length === 0 ||
    new Set(wordIndices).size !== wordIndices.length ||
    wordIndices.some(
      (index) =>
      !Number.isInteger(index) ||
      index < 0 ||
      index >= targetMove.words.length,
    )
  ) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Select at least one valid word to challenge.',
    };
  }
  const activePlayer = state.players[state.turnIndex];
  const resolvedChallengerId = challengerId ?? activePlayer?.id;
  if (!resolvedChallengerId || !state.players.some((p) => p.id === resolvedChallengerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown challenger.'};
  }
  if (resolvedChallengerId === targetMove.playerId) {
    return {ok: false, code: 'BAD_REQUEST', message: 'A player cannot challenge their own move.'};
  }
  if (cfg.challengerScope === 'next_player' && resolvedChallengerId !== activePlayer?.id) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Only the next player in turn order may challenge.',
    };
  }

  if (cfg.judgeMode === 'manual') {
    return {
      ok: true,
      event: {
        seq: nextSeq(state),
        atMs: nowMs,
        type: 'CHALLENGE_RAISED',
        wordIndices,
        targetSeq: targetMove.seq,
        challengerId: resolvedChallengerId,
        challengedPlayerId: targetMove.playerId,
        byMemberId,
      },
    };
  }

  if (!options?.dictionaryWords) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Active dictionary is not loaded for automatic judging.',
    };
  }

  const challengedWords = wordIndices.map((index) => targetMove.words[index]!);
  const evalRes = evaluateWordsAgainstSet(
    challengedWords,
    options.dictionaryWords,
    state.settings.tileSet.locale,
  );
  const validCount = evalRes.wordResults.filter((r) => r.valid).length;
  const invalidCount = evalRes.wordResults.filter((r) => !r.valid).length;
  const succeeded = invalidCount > 0;
  const {challengerDelta, challengedDelta} = computeChallengeDeltas(
    cfg.rules,
    validCount,
    invalidCount,
    succeeded,
  );
  const challengerTurnBurned = !succeeded && cfg.rules.validChallengerBurn;

  let nextBagOrder: string[] | undefined;
  if (succeeded) {
    const bagRes = buildAutoRetractBagOrder(state, targetMove, options?.rng);
    if (!bagRes.ok) {
      return {ok: false, code: 'BAD_REQUEST', message: bagRes.message};
    }
    nextBagOrder = bagRes.nextBagOrder;
  }

  let elapsedSeconds: number | undefined;
  if (
    !succeeded &&
    challengerTurnBurned &&
    state.status === 'in_progress' &&
    activePlayer?.id === resolvedChallengerId
  ) {
    const clockRes = applyTurnEndClock(
      state.clock,
      resolvedChallengerId,
      state.settings.timer,
      nowMs,
    );
    elapsedSeconds = clockRes.elapsedSeconds;
  }

  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'CHALLENGE_RESOLVED',
      targetSeq: targetMove.seq,
      challengerId: resolvedChallengerId,
      challengedPlayerId: targetMove.playerId,
      mode: 'dictionary',
      wordResults: evalRes.wordResults,
      succeeded,
      challengerDelta,
      challengedDelta,
      challengerTurnBurned,
      ...(nextBagOrder !== undefined ? {nextBagOrder} : {}),
      ...(elapsedSeconds !== undefined ? {elapsedSeconds} : {}),
      byMemberId,
    },
  };
}

export function resolveManualChallengeCommand(
  state: GameState,
  valid: boolean,
  byMemberId: MemberId,
  nowMs: number,
  rng?: RngFn,
  wordValids?: boolean[],
): CommandOutcome {
  const cfg = state.settings.challenge
    ? normalizeChallengeSettings(state.settings.challenge)
    : null;
  if (!cfg || !cfg.enabled) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Challenges are disabled for this game.'};
  }
  const pending = state.pendingChallenge;
  if (!pending) {
    return {ok: false, code: 'WRONG_PHASE', message: 'No manual challenge is currently pending.'};
  }

  const targetMove = state.events.find(
    (e): e is Extract<GameEvent, {type: 'MOVE'}> =>
      e.type === 'MOVE' && e.seq === pending.targetSeq,
  );
  if (!targetMove) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Challenged move could not be found.'};
  }

  if (wordValids !== undefined && wordValids.length !== pending.words.length) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: `Expected ${pending.words.length} word verdict(s), received ${wordValids.length}.`,
    };
  }

  const wordResults: ChallengeWordResult[] = pending.words.map((w, idx) => ({
    text: w.text,
    valid: wordValids ? wordValids[idx]! : valid,
  }));
  const validCount = wordResults.filter((r) => r.valid).length;
  const invalidCount = wordResults.filter((r) => !r.valid).length;
  const succeeded = invalidCount > 0;

  const {challengerDelta, challengedDelta} = computeChallengeDeltas(
    cfg.rules,
    validCount,
    invalidCount,
    succeeded,
  );
  const challengerTurnBurned = !succeeded && cfg.rules.validChallengerBurn;

  let nextBagOrder: string[] | undefined;
  if (succeeded) {
    const bagRes = buildAutoRetractBagOrder(state, targetMove, rng);
    if (!bagRes.ok) {
      return {ok: false, code: 'BAD_REQUEST', message: bagRes.message};
    }
    nextBagOrder = bagRes.nextBagOrder;
  }

  const activePlayer = state.players[state.turnIndex];
  let elapsedSeconds: number | undefined;
  if (
    !succeeded &&
    challengerTurnBurned &&
    pending.preChallengeStatus === 'in_progress' &&
    activePlayer?.id === pending.challengerId
  ) {
    const clockRes = applyTurnEndClock(
      state.clock,
      pending.challengerId,
      state.settings.timer,
      nowMs,
    );
    elapsedSeconds = clockRes.elapsedSeconds;
  }

  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'CHALLENGE_RESOLVED',
      targetSeq: pending.targetSeq,
      challengerId: pending.challengerId,
      challengedPlayerId: pending.challengedPlayerId,
      mode: 'manual',
      wordResults,
      succeeded,
      challengerDelta,
      challengedDelta,
      challengerTurnBurned,
      ...(nextBagOrder !== undefined ? {nextBagOrder} : {}),
      ...(elapsedSeconds !== undefined ? {elapsedSeconds} : {}),
      byMemberId,
    },
  };
}

export function adjustTimeCommand(
  state: GameState,
  playerId: PlayerId,
  remainingSeconds: number,
  byMemberId: MemberId,
  nowMs: number,
): CommandOutcome {
  if (state.status !== 'in_progress' && state.status !== 'paused' && state.status !== 'ending') {
    return {ok: false, code: 'WRONG_PHASE', message: 'Cannot adjust time in this phase.'};
  }
  if (state.settings.timer.mode === 'none') {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Timer is disabled; time adjustments require Chess or Fixed timer mode.',
    };
  }
  if (!state.players.some((p) => p.id === playerId)) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Unknown player.'};
  }
  if (!Number.isInteger(remainingSeconds) || remainingSeconds < 0 || remainingSeconds > 7200) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Remaining seconds must be an integer between 0 and 7200.',
    };
  }
  const activePlayer = state.players[state.turnIndex];
  const isPausedOrEnding = state.status === 'paused' || state.status === 'ending';
  const previousRemainingSeconds = Math.max(
    0,
    Math.round(
      getPlayerRemainingSeconds(
        state.clock,
        activePlayer?.id,
        playerId,
        state.settings.timer,
        nowMs,
        isPausedOrEnding,
      ),
    ),
  );
  return {
    ok: true,
    event: {
      seq: nextSeq(state),
      atMs: nowMs,
      type: 'ADJUST_TIME',
      playerId,
      remainingSeconds,
      previousRemainingSeconds,
      byMemberId,
    },
  };
}

export type AdjustMoveOutcome =
  | {
      ok: true;
      updatedEvents: GameEvent[];
      modifiedMoves: Extract<GameEvent, {type: 'MOVE'}>[];
      auditEvent: Extract<GameEvent, {type: 'ADJUST_MOVE'}>;
      nextState: GameState;
    }
  | {
      ok: false;
      code: CommandErrorCode;
      message: string;
      failingSeq?: number;
      details?: MoveErrorCode;
    };

export type AdjustMovePreviewOutcome =
  | {
      ok: true;
      previousScore: number;
      newScore: number;
      previousWords: string[];
      newWords: string[];
      cleared: boolean;
      nextState: GameState;
    }
  | {
      ok: false;
      code: CommandErrorCode;
      message: string;
      failingSeq?: number;
      details?: MoveErrorCode;
    };

function normalizeAndSortTiles(tiles: PlacedTile[], locale: string): PlacedTile[] {
  return [...tiles]
    .map((t) => ({
      r: t.r,
      c: t.c,
      symbol: normalizeSymbol(t.symbol, locale),
      blank: Boolean(t.blank),
    }))
    .sort((a, b) => a.r - b.r || a.c - b.c);
}

function placedTilesEqual(a: PlacedTile[], b: PlacedTile[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i]!.r !== b[i]!.r ||
      a[i]!.c !== b[i]!.c ||
      a[i]!.symbol !== b[i]!.symbol ||
      a[i]!.blank !== b[i]!.blank
    ) {
      return false;
    }
  }
  return true;
}

function runAdjustMoveDryRun(
  events: GameEvent[],
  targetSeq: number,
  rawTiles: PlacedTile[],
  byMemberId: MemberId,
  nowMs: number,
  options?: {skipRackValidation?: boolean; allowUnchanged?: boolean},
): AdjustMoveOutcome {
  const currentState = foldEvents(events);
  if (!currentState) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Game has not started.'};
  }
  if (
    currentState.status !== 'in_progress' &&
    currentState.status !== 'paused' &&
    currentState.status !== 'ending'
  ) {
    return {ok: false, code: 'WRONG_PHASE', message: 'Cannot adjust moves in this phase.'};
  }
  const mode = getDistributionMode(currentState.settings);
  if (mode === 'auto') {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Move adjustment is disabled in Auto Deal mode.',
    };
  }

  const undoneSet = new Set(currentState.undoneSeqs);
  const retractedSet = new Set(currentState.retractedMoveSeqs ?? []);
  const targetIndex = events.findIndex((e) => e.seq === targetSeq);
  const targetRaw = targetIndex >= 0 ? events[targetIndex] : undefined;
  if (!targetRaw || targetRaw.type !== 'MOVE' || undoneSet.has(targetRaw.seq)) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Target move was not found or has already been undone.',
    };
  }
  if (retractedSet.has(targetRaw.seq)) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'Cannot adjust a move that was retracted by a challenge.',
    };
  }

  const start = events[0];
  if (!start || start.type !== 'START') {
    return {ok: false, code: 'BAD_REQUEST', message: 'Missing START event.'};
  }

  const tileSet = currentState.settings.tileSet;
  const skipRacks = Boolean(options?.skipRackValidation);
  const strictManualRacks = mode === 'manual' && !skipRacks;
  const normalizedTargetTiles = normalizeAndSortTiles(rawTiles, tileSet.locale);
  const normalizedOriginalTiles = normalizeAndSortTiles(targetRaw.tiles, tileSet.locale);

  if (
    !options?.allowUnchanged &&
    placedTilesEqual(normalizedTargetTiles, normalizedOriginalTiles)
  ) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'No changes were made to the move.',
    };
  }

  const playerNameMap = new Map(currentState.players.map((p) => [p.id, p.name]));
  const playerLabel = (pid: PlayerId) => playerNameMap.get(pid) ?? 'Player';

  const workingEvents: GameEvent[] = events.map((e) => ({...e}));
  const modifiedMovesMap = new Map<number, Extract<GameEvent, {type: 'MOVE'}>>();
  const priorRacksBySeq = new Map<number, string[]>();
  const activeUndone = new Set<number>();
  let replayState = initFromStart(start);

  const eventBySeq = new Map<number, GameEvent>();
  for (const e of workingEvents) {
    eventBySeq.set(e.seq, e);
  }

  for (let i = 1; i < workingEvents.length; i++) {
    const ev = workingEvents[i]!;
    if (ev.type === 'SET_RACK' || ev.type === 'HOST_SET_RACK') {
      priorRacksBySeq.set(ev.seq, [...(replayState.racks?.[ev.playerId] ?? [])]);
    }

    if (ev.type === 'UNDO') {
      activeUndone.add(ev.targetSeq);
      const target = eventBySeq.get(ev.targetSeq);
      const prevStatus = replayState.status;
      const prevClock = replayState.clock;

      const rebuilt = initFromStart(start);
      for (let j = 1; j < i; j++) {
        const prevEv = workingEvents[j]!;
        if (prevEv.type === 'UNDO' || activeUndone.has(prevEv.seq)) continue;
        applySingleEffectiveEvent(rebuilt, prevEv, priorRacksBySeq);
      }

      if (
        target &&
        (target.type === 'MOVE' ||
          target.type === 'PASS' ||
          target.type === 'EXCHANGE' ||
          target.type === 'SKIP_TURN')
      ) {
        rebuilt.status = prevStatus === 'paused' ? 'paused' : 'in_progress';
        rebuilt.clock = {
          banks: {...rebuilt.clock.banks},
          carrySeconds: target.elapsedSeconds,
          turnStartedAtMs:
            rebuilt.settings.timer.mode === 'none' || rebuilt.status === 'paused' ? null : ev.atMs,
          cumulativeOvertime: {...rebuilt.clock.cumulativeOvertime},
          ...(rebuilt.clock.fixedOverrides
            ? {fixedOverrides: {...rebuilt.clock.fixedOverrides}}
            : {}),
        };
      } else {
        rebuilt.status = prevStatus;
        rebuilt.clock = {
          banks: {...prevClock.banks},
          carrySeconds: prevClock.carrySeconds,
          turnStartedAtMs: prevClock.turnStartedAtMs,
          cumulativeOvertime: {...prevClock.cumulativeOvertime},
          ...(prevClock.fixedOverrides ? {fixedOverrides: {...prevClock.fixedOverrides}} : {}),
        };
      }
      replayState = rebuilt;
      continue;
    }

    // Events before targetSeq or already-undone effective events do not need re-validation
    if (i < targetIndex || undoneSet.has(ev.seq)) {
      applySingleEffectiveEvent(replayState, ev, priorRacksBySeq);
      continue;
    }

    if (ev.type === 'MOVE') {
      const candidateTiles = ev.seq === targetSeq ? normalizedTargetTiles : ev.tiles;
      let nextMoveEvent: Extract<GameEvent, {type: 'MOVE'}>;

      if (candidateTiles.length === 0) {
        nextMoveEvent = {
          ...ev,
          tiles: [],
          words: [],
          score: 0,
          bingo: false,
        };
      } else {
        const scored = scoreMove(replayState.board, STANDARD_LAYOUT, tileSet, candidateTiles);
        if (!scored.ok) {
          return {
            ok: false,
            code: 'INVALID_MOVE',
            failingSeq: ev.seq,
            details: scored.code,
            message:
              ev.seq === targetSeq
                ? scored.message
                : `Move #${ev.seq} (${playerLabel(ev.playerId)}) becomes invalid: ${scored.message}`,
          };
        }

        // Strict counting enforced across ALL modes (including 'off' where warnings become hard rejections)
        const countWarn = scored.move.warnings.find(
          (w) => w.code === 'SYMBOL_OVER_COUNT' || w.code === 'BLANK_OVER_COUNT',
        );
        if (countWarn) {
          return {
            ok: false,
            code: 'INVALID_MOVE',
            failingSeq: ev.seq,
            message:
              ev.seq === targetSeq
                ? countWarn.message
                : `Move #${ev.seq} (${playerLabel(ev.playerId)}) exceeds tile count: ${countWarn.message}`,
          };
        }

        if (strictManualRacks && replayState.racks) {
          const rack = replayState.racks[ev.playerId] ?? [];
          const rackCheck = consumeRackForMove(rack, scored.normalizedTiles, tileSet.locale);
          if (!rackCheck.ok) {
            return {
              ok: false,
              code: 'INVALID_MOVE',
              failingSeq: ev.seq,
              message:
                ev.seq === targetSeq
                  ? `${playerLabel(ev.playerId)}'s rack does not contain "${rackCheck.missing}".`
                  : `Move #${ev.seq} (${playerLabel(ev.playerId)}) fails rack check: missing "${rackCheck.missing}".`,
            };
          }
        }

        nextMoveEvent = {
          ...ev,
          tiles: scored.normalizedTiles,
          words: scored.move.words,
          score: scored.move.total,
          bingo: scored.move.bingo,
        };
      }

      const changed =
        ev.seq === targetSeq ||
        nextMoveEvent.score !== ev.score ||
        nextMoveEvent.bingo !== ev.bingo ||
        nextMoveEvent.words.length !== ev.words.length ||
        nextMoveEvent.words.some(
          (w, idx) => w.text !== ev.words[idx]?.text || w.score !== ev.words[idx]?.score,
        );

      workingEvents[i] = nextMoveEvent;
      eventBySeq.set(nextMoveEvent.seq, nextMoveEvent);
      if (changed) {
        modifiedMovesMap.set(nextMoveEvent.seq, nextMoveEvent);
      }
      applySingleEffectiveEvent(replayState, nextMoveEvent, priorRacksBySeq);
      continue;
    }

    if (strictManualRacks && replayState.racks) {
      if (ev.type === 'EXCHANGE' && ev.symbols && ev.symbols.length > 0) {
        const rack = replayState.racks[ev.playerId] ?? [];
        const exCheck = consumeRackForExchange(rack, ev.symbols, tileSet.locale);
        if (!exCheck.ok) {
          return {
            ok: false,
            code: 'INVALID_MOVE',
            failingSeq: ev.seq,
            message: `Turn #${ev.seq} (${playerLabel(ev.playerId)}) exchange fails rack check: missing "${exCheck.missing}".`,
          };
        }
        const bagTotal = getBagTotal(
          computeBagCounts(tileSet, replayState.board, replayState.racks),
        );
        if (ev.symbols.length > bagTotal) {
          return {
            ok: false,
            code: 'INVALID_MOVE',
            failingSeq: ev.seq,
            message: `Turn #${ev.seq} (${playerLabel(ev.playerId)}) exchange exceeds remaining bag (${bagTotal} left).`,
          };
        }
      } else if (
        ev.type === 'SET_RACK' ||
        ev.type === 'HOST_SET_RACK' ||
        ev.type === 'SET_LEFTOVERS'
      ) {
        const check = validateRackSymbols(
          ev.symbols,
          tileSet,
          replayState.board,
          replayState.racks,
          ev.playerId,
        );
        if (!check.ok) {
          return {
            ok: false,
            code: 'INVALID_MOVE',
            failingSeq: ev.seq,
            message: `Turn #${ev.seq} (${playerLabel(ev.playerId)}): ${check.message}`,
          };
        }
      }
    }

    applySingleEffectiveEvent(replayState, ev, priorRacksBySeq);
  }

  const updatedTarget = eventBySeq.get(targetSeq) as Extract<GameEvent, {type: 'MOVE'}>;
  const auditEvent: Extract<GameEvent, {type: 'ADJUST_MOVE'}> = {
    seq: nextSeq(currentState),
    atMs: nowMs,
    type: 'ADJUST_MOVE',
    targetSeq,
    playerId: targetRaw.playerId,
    previousWords: targetRaw.words.map((w) => w.text),
    newWords: updatedTarget.words.map((w) => w.text),
    previousScore: targetRaw.score,
    newScore: updatedTarget.score,
    ...(updatedTarget.tiles.length === 0 ? {cleared: true} : {}),
    byMemberId,
  };

  const nextState = foldEvents([...workingEvents, auditEvent]);
  if (!nextState) {
    return {ok: false, code: 'BAD_REQUEST', message: 'Failed to rebuild game state.'};
  }

  return {
    ok: true,
    updatedEvents: workingEvents,
    modifiedMoves: Array.from(modifiedMovesMap.values()),
    auditEvent,
    nextState,
  };
}

export function adjustMoveCommand(
  events: GameEvent[],
  targetSeq: number,
  tiles: PlacedTile[],
  byMemberId: MemberId,
  nowMs: number,
): AdjustMoveOutcome {
  return runAdjustMoveDryRun(events, targetSeq, tiles, byMemberId, nowMs, {
    skipRackValidation: false,
    allowUnchanged: false,
  });
}

export function previewAdjustMove(
  events: GameEvent[],
  targetSeq: number,
  tiles: PlacedTile[],
  options?: {skipRackValidation?: boolean},
): AdjustMovePreviewOutcome {
  const res = runAdjustMoveDryRun(events, targetSeq, tiles, 'preview', 0, {
    skipRackValidation: options?.skipRackValidation,
    allowUnchanged: true,
  });
  if (!res.ok) {
    return res;
  }
  return {
    ok: true,
    previousScore: res.auditEvent.previousScore,
    newScore: res.auditEvent.newScore,
    previousWords: res.auditEvent.previousWords,
    newWords: res.auditEvent.newWords,
    cleared: Boolean(res.auditEvent.cleared),
    nextState: res.nextState,
  };
}

export function getPreMoveContext(
  events: GameEvent[],
  targetSeq: number,
):
  | {
      ok: true;
      preState: GameState;
      targetEvent: Extract<GameEvent, {type: 'MOVE'}>;
      postMoveCells: Set<string>;
      postMoveBoard: GameState['board'];
    }
  | {ok: false; message: string} {
  const currentState = foldEvents(events);
  if (!currentState) {
    return {ok: false, message: 'Game has not started.'};
  }
  const undoneSet = new Set(currentState.undoneSeqs);
  const targetIndex = events.findIndex((e) => e.seq === targetSeq);
  const target = targetIndex >= 0 ? events[targetIndex] : undefined;
  if (!target || target.type !== 'MOVE' || undoneSet.has(target.seq)) {
    return {ok: false, message: 'Target move was not found or has already been undone.'};
  }

  // Build board immediately before targetSeq by replaying all effective events prior to targetIndex
  const start = events[0];
  if (!start || start.type !== 'START') {
    return {ok: false, message: 'Missing START event.'};
  }
  const priorRacksBySeq = new Map<number, string[]>();
  const activeUndone = new Set<number>();
  let preCore = initFromStart(start);
  const eventBySeq = new Map(events.map((e) => [e.seq, e]));

  for (let i = 1; i < targetIndex; i++) {
    const ev = events[i]!;
    if (ev.type === 'SET_RACK' || ev.type === 'HOST_SET_RACK') {
      priorRacksBySeq.set(ev.seq, [...(preCore.racks?.[ev.playerId] ?? [])]);
    }
    if (ev.type === 'UNDO') {
      activeUndone.add(ev.targetSeq);
      const undoTarget = eventBySeq.get(ev.targetSeq);
      const prevStatus = preCore.status;
      const prevClock = preCore.clock;
      const rebuilt = initFromStart(start);
      for (let j = 1; j < i; j++) {
        const prevEv = events[j]!;
        if (prevEv.type === 'UNDO' || activeUndone.has(prevEv.seq)) continue;
        applySingleEffectiveEvent(rebuilt, prevEv, priorRacksBySeq);
      }
      rebuilt.status =
        undoTarget &&
        (undoTarget.type === 'MOVE' ||
          undoTarget.type === 'PASS' ||
          undoTarget.type === 'EXCHANGE' ||
          undoTarget.type === 'SKIP_TURN')
          ? prevStatus === 'paused'
            ? 'paused'
            : 'in_progress'
          : prevStatus;
      rebuilt.clock = {...prevClock};
      preCore = rebuilt;
    } else if (!undoneSet.has(ev.seq)) {
      applySingleEffectiveEvent(preCore, ev, priorRacksBySeq);
    }
  }

  const preState: GameState = {
    ...preCore,
    events: events.slice(0, targetIndex),
    undoneSeqs: currentState.undoneSeqs.filter((s) => s < targetSeq),
  };

  const postMoveCells = new Set<string>();
  const postMoveBoard: GameState['board'] = currentState.board.map((row) =>
    row.map((cell) => (cell && cell.moveSeq > targetSeq ? {...cell} : null)),
  );
  for (let r = 0; r < postMoveBoard.length; r++) {
    for (let c = 0; c < postMoveBoard[r]!.length; c++) {
      if (postMoveBoard[r]![c] !== null) {
        postMoveCells.add(`${r},${c}`);
      }
    }
  }

  return {
    ok: true,
    preState,
    targetEvent: target,
    postMoveCells,
    postMoveBoard,
  };
}
