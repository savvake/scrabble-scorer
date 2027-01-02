import type {
  Coord,
  GameEvent,
  GameState,
  PlayerId,
  PlayerInfo,
  ScoredWord,
} from './types.ts';
import {sumLeftoverPoints} from './endgame.ts';
import {foldEvents} from './reducer.ts';
import {
  computeBagCounts,
  effectiveTrackTiles,
  getBagTotal,
  getDistributionMode,
  stripBagSecretsFromGame,
} from './rack.ts';
import {
  computePenaltyFromOvertime,
  getAllowedSeconds,
  getPlayerRemainingSeconds,
} from './timer.ts';

export type ReplayBannerSeverity = 'info' | 'success' | 'warning' | 'danger' | 'challenge';

export type ReplayBannerCategory =
  | 'start'
  | 'move'
  | 'pass'
  | 'exchange'
  | 'skip'
  | 'adjust'
  | 'adjust_time'
  | 'adjust_move'
  | 'undo'
  | 'challenge_raised'
  | 'challenge_resolved'
  | 'pause'
  | 'resume'
  | 'abandon'
  | 'rack'
  | 'ending'
  | 'cancel_ending'
  | 'leftovers'
  | 'endgame_adjustments'
  | 'finalize';

export interface ReplayBannerWord {
  text: string;
  score?: number;
  valid?: boolean;
}

export interface ReplayEventBanner {
  category: ReplayBannerCategory;
  severity: ReplayBannerSeverity;
  badge: string;
  actorName?: string;
  secondaryActorName?: string;
  headline: string;
  howSummary?: string;
  detail?: string;
  words?: ReplayBannerWord[];
  scoreDelta?: number;
  isHostOverride?: boolean;
  isUndoneLater?: boolean;
  isRetractedLater?: boolean;
}

export interface ReplayTimeLog {
  matchElapsedSeconds: number;
  turnElapsedSeconds?: number;
  activePlayerId?: PlayerId;
  activeRemainingSeconds?: number;
  activeOvertimeSeconds?: number;
  activePenalty?: number;
}

export interface ReplayFinalizationRow {
  playerId: PlayerId;
  rank: number;
  baseScore: number;
  leftoverTiles: string[];
  leftoverDeduction: number;
  finisherBonus: number;
  overtimePenalty: number;
  netAdjustment: number;
  finalScore: number;
  remainingSeconds?: number;
  overtimeSeconds?: number;
  isFinisher: boolean;
  isForfeited: boolean;
  isAbandoned: boolean;
}

export interface ReplayStep {
  index: number;
  seq: number;
  atMs: number;
  event: GameEvent;
  game: GameState;
  scoreDeltas: Record<PlayerId, number>;
  highlightedCells: Coord[];
  banner: ReplayEventBanner;
  timeLog: ReplayTimeLog;
  racksSnapshot?: Record<PlayerId, string[]>;
  finalizationBreakdown?: ReplayFinalizationRow[];
}

export interface ReplayWordHighlight {
  text: string;
  score: number;
  length: number;
  playerId: PlayerId;
  moveSeq: number;
}

export interface ReplayMoveHighlight {
  seq: number;
  playerId: PlayerId;
  score: number;
  words: string[];
  tileCount: number;
  bingo: boolean;
  elapsedSeconds: number;
}

export interface ReplayPlayerStats {
  playerId: PlayerId;
  movesPlayed: number;
  tilesPlaced: number;
  movePoints: number;
  avgMoveScore: number;
  bestMoveScore: number;
  bingos: number;
  passes: number;
  exchanges: number;
  tilesExchanged: number;
  skips: number;
  totalTurnSeconds: number;
  avgTurnSeconds: number;
  challengesRaised: number;
  challengesWon: number;
  challengesLost: number;
  challengeNetPoints: number;
  turnsBurned: number;
}

export interface ReplayAuditCounts {
  scoreAdjustments: number;
  timeAdjustments: number;
  moveEdits: number;
  hostRackEdits: number;
  undos: number;
  pauses: number;
}

export interface ReplayMatchStats {
  durationSeconds: number;
  totalTurns: number;
  bagRemaining: number;
  endingType: 'out_of_tiles' | 'early_ending' | 'none';
  finisherId?: PlayerId;
  effectiveMoves: number;
  totalWordsPlayed: number;
  totalBingos: number;
  totalPasses: number;
  totalExchanges: number;
  totalChallenges: number;
  challengesWon: number;
  challengesLost: number;
  bestMove: ReplayMoveHighlight | null;
  bingoMoves: ReplayMoveHighlight[];
  highestWord: ReplayWordHighlight | null;
  longestWord: ReplayWordHighlight | null;
  allWords: ReplayWordHighlight[];
  playerStats: Record<PlayerId, ReplayPlayerStats>;
  audit: ReplayAuditCounts;
}

export interface ReplayTimeline {
  game: GameState;
  steps: ReplayStep[];
  matchStats: ReplayMatchStats;
}

const VALID_EVENT_TYPES = new Set<GameEvent['type']>([
  'START',
  'MOVE',
  'PASS',
  'EXCHANGE',
  'SKIP_TURN',
  'ADJUST',
  'ADJUST_TIME',
  'ADJUST_MOVE',
  'UNDO',
  'PAUSE',
  'RESUME',
  'BEGIN_ENDING',
  'CANCEL_ENDING',
  'SET_LEFTOVERS',
  'SET_RACK',
  'HOST_SET_RACK',
  'CHALLENGE_RAISED',
  'CHALLENGE_RESOLVED',
  'ABANDON',
  'ENDGAME_ADJUSTMENTS',
  'FINALIZE',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatSecondsShort(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function parseExportedGameJson(
  raw: unknown,
): {ok: true; game: GameState} | {ok: false; message: string} {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {ok: false, message: 'Selected JSON file is empty.'};
    }
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch {
      return {ok: false, message: 'Invalid JSON file. Please choose a valid exported game JSON.'};
    }
  }

  if (!isRecord(parsed)) {
    return {ok: false, message: 'Unsupported JSON structure: expected an exported game object.'};
  }

  const candidate = isRecord(parsed.game) ? parsed.game : parsed;
  if (!Array.isArray(candidate.events) || candidate.events.length === 0) {
    return {
      ok: false,
      message: 'This JSON file does not contain any replayable game events.',
    };
  }

  const eventsRaw = candidate.events;
  const first = eventsRaw[0];
  if (!isRecord(first) || first.type !== 'START') {
    return {
      ok: false,
      message: 'Missing START event at the beginning of the exported game log.',
    };
  }

  if (
    !isRecord(first.settings) ||
    !isRecord(first.settings.tileSet) ||
    !Array.isArray(first.settings.tileSet.tiles) ||
    !Array.isArray(first.players) ||
    first.players.length === 0
  ) {
    return {
      ok: false,
      message: 'Exported game is missing required tile set or player metadata.',
    };
  }

  for (const item of eventsRaw) {
    if (
      !isRecord(item) ||
      typeof item.seq !== 'number' ||
      !Number.isFinite(item.seq) ||
      typeof item.atMs !== 'number' ||
      !Number.isFinite(item.atMs) ||
      typeof item.type !== 'string' ||
      !VALID_EVENT_TYPES.has(item.type as GameEvent['type'])
    ) {
      return {
        ok: false,
        message: 'Exported game contains malformed or unrecognized event records.',
      };
    }
  }

  const candidateEnding = isRecord(candidate.ending)
    ? (candidate.ending as GameState['ending'])
    : undefined;
  const candidateResult = isRecord(candidate.result)
    ? (candidate.result as GameState['result'])
    : undefined;
  const candidateScores = isRecord(candidate.scores)
    ? (candidate.scores as Record<PlayerId, number>)
    : undefined;

  const events = eventsRaw as GameEvent[];
  let folded: GameState | null;
  try {
    folded = foldEvents(events);
  } catch {
    return {
      ok: false,
      message: 'Unable to reconstruct game state from the exported events.',
    };
  }

  if (!folded) {
    return {
      ok: false,
      message: 'Unable to replay this exported game file.',
    };
  }

  const startHasBag = 'bagOrder' in first && Array.isArray(first.bagOrder);
  const patchedFolded: GameState =
    folded.status === 'finished' && !startHasBag && candidateResult
      ? {
          ...folded,
          ...(candidateEnding ? {ending: candidateEnding} : {}),
          ...(candidateScores ? {scores: {...candidateScores}} : {}),
          result: candidateResult,
        }
      : folded;

  return {
    ok: true,
    game: patchedFolded.status === 'finished' ? patchedFolded : stripBagSecretsFromGame(patchedFolded),
  };
}

function summarizeUndoTarget(
  target: GameEvent | undefined,
  playerName: (id: PlayerId) => string,
): string | undefined {
  if (!target) return undefined;
  switch (target.type) {
    case 'MOVE': {
      const p = playerName(target.playerId);
      const words = target.words.map((w) => w.text).join(', ');
      return words
        ? `${p}'s move (${words}, +${target.score} pts)`
        : `${p}'s cleared move (+${target.score} pts)`;
    }
    case 'PASS':
      return `${playerName(target.playerId)}'s pass`;
    case 'EXCHANGE':
      return `${playerName(target.playerId)}'s exchange`;
    case 'SKIP_TURN':
      return `${playerName(target.playerId)}'s skipped turn`;
    case 'ADJUST': {
      const sign = target.delta >= 0 ? `+${target.delta}` : `${target.delta}`;
      return `${playerName(target.playerId)}'s score adjustment (${sign})`;
    }
    case 'SET_RACK':
    case 'HOST_SET_RACK':
      return `${playerName(target.playerId)}'s rack edit`;
    case 'CHALLENGE_RAISED':
      return `${playerName(target.challengerId)}'s challenge on #${target.targetSeq}`;
    case 'CHALLENGE_RESOLVED':
      return `challenge resolution on #${target.targetSeq}`;
    default:
      return `#${target.seq}`;
  }
}

function buildTimeLogForStep(
  ev: GameEvent,
  stepGame: GameState,
  prevStepGame: GameState | null,
  startAtMs: number,
): ReplayTimeLog {
  const matchElapsedSeconds = Math.max(0, Math.round((ev.atMs - startAtMs) / 1000));
  const turnElapsedSeconds =
    'elapsedSeconds' in ev && typeof ev.elapsedSeconds === 'number'
      ? Math.max(0, Math.round(ev.elapsedSeconds))
      : undefined;

  const {timer} = stepGame.settings;
  if (timer.mode === 'none') {
    return {
      matchElapsedSeconds,
      ...(turnElapsedSeconds !== undefined ? {turnElapsedSeconds} : {}),
    };
  }

  if (ev.type === 'ENDGAME_ADJUSTMENTS' || ev.type === 'FINALIZE') {
    return {
      matchElapsedSeconds,
      ...(turnElapsedSeconds !== undefined ? {turnElapsedSeconds} : {}),
    };
  }

  if (ev.type === 'MOVE' || ev.type === 'PASS' || ev.type === 'EXCHANGE' || ev.type === 'SKIP_TURN') {
    const subjectId = ev.playerId;
    const cumOt = stepGame.clock.cumulativeOvertime?.[subjectId] ?? 0;
    let activeRemainingSeconds: number;
    let activeOvertimeSeconds = 0;

    if (timer.mode === 'chess') {
      activeRemainingSeconds = Math.max(0, Math.round(stepGame.clock.banks[subjectId] ?? 0));
      activeOvertimeSeconds = cumOt > 0 ? Math.round(cumOt) : 0;
    } else {
      const allowed = prevStepGame
        ? getAllowedSeconds(prevStepGame.clock, subjectId, timer)
        : timer.seconds;
      const rem = allowed - ev.elapsedSeconds;
      if (rem < 0) {
        activeRemainingSeconds = 0;
        activeOvertimeSeconds = Math.round(Math.abs(rem));
      } else {
        activeRemainingSeconds = Math.round(rem);
      }
    }

    const activePenalty =
      timer.penaltyPerMinute > 0 ? computePenaltyFromOvertime(cumOt, timer.penaltyPerMinute) : 0;

    return {
      matchElapsedSeconds,
      ...(turnElapsedSeconds !== undefined ? {turnElapsedSeconds} : {}),
      activePlayerId: subjectId,
      activeRemainingSeconds,
      activeOvertimeSeconds,
      ...(activePenalty > 0 ? {activePenalty} : {}),
    };
  }

  if (ev.type === 'ADJUST_TIME') {
    const subjectId = ev.playerId;
    const cumOt = stepGame.clock.cumulativeOvertime?.[subjectId] ?? 0;
    const activePenalty =
      timer.penaltyPerMinute > 0 ? computePenaltyFromOvertime(cumOt, timer.penaltyPerMinute) : 0;
    return {
      matchElapsedSeconds,
      activePlayerId: subjectId,
      activeRemainingSeconds: Math.max(0, Math.round(ev.remainingSeconds)),
      activeOvertimeSeconds: cumOt > 0 ? Math.round(cumOt) : 0,
      ...(activePenalty > 0 ? {activePenalty} : {}),
    };
  }

  const activePlayerId = stepGame.players[stepGame.turnIndex]?.id;
  if (!activePlayerId) {
    return {
      matchElapsedSeconds,
      ...(turnElapsedSeconds !== undefined ? {turnElapsedSeconds} : {}),
    };
  }

  const rawRem = getPlayerRemainingSeconds(
    stepGame.clock,
    activePlayerId,
    activePlayerId,
    timer,
    ev.atMs,
    stepGame.status !== 'in_progress',
  );
  const cumOt = stepGame.clock.cumulativeOvertime?.[activePlayerId] ?? 0;

  let activeRemainingSeconds: number;
  let activeOvertimeSeconds = 0;
  let effectiveOvertime = cumOt;

  if (rawRem < 0) {
    activeRemainingSeconds = 0;
    effectiveOvertime = cumOt + Math.abs(rawRem);
    activeOvertimeSeconds = Math.round(effectiveOvertime);
  } else {
    activeRemainingSeconds = Math.round(rawRem);
    if (cumOt > 0 && timer.mode === 'chess') {
      activeOvertimeSeconds = Math.round(cumOt);
    }
  }

  const activePenalty =
    timer.penaltyPerMinute > 0
      ? computePenaltyFromOvertime(effectiveOvertime, timer.penaltyPerMinute)
      : 0;

  return {
    matchElapsedSeconds,
    ...(turnElapsedSeconds !== undefined ? {turnElapsedSeconds} : {}),
    activePlayerId,
    activeRemainingSeconds,
    activeOvertimeSeconds,
    ...(activePenalty > 0 ? {activePenalty} : {}),
  };
}

function buildRacksSnapshotForStep(
  stepGame: GameState,
  startHasBag: boolean,
): Record<PlayerId, string[]> | undefined {
  const mode = getDistributionMode(stepGame.settings);
  const isTracked = effectiveTrackTiles(stepGame.settings);
  const isEndingOrFinished = stepGame.status === 'ending' || stepGame.status === 'finished';

  if (isTracked) {
    if (mode === 'auto' && !startHasBag && !isEndingOrFinished) {
      return undefined;
    }
    const snapshot: Record<PlayerId, string[]> = {};
    for (const p of stepGame.players) {
      if (isEndingOrFinished && stepGame.ending?.leftovers[p.id] !== undefined) {
        snapshot[p.id] = [...stepGame.ending.leftovers[p.id]!];
      } else {
        snapshot[p.id] = [...(stepGame.racks?.[p.id] ?? [])];
      }
    }
    return snapshot;
  }

  if (stepGame.ending?.leftovers) {
    const snapshot: Record<PlayerId, string[]> = {};
    for (const p of stepGame.players) {
      snapshot[p.id] = [...(stepGame.ending.leftovers[p.id] ?? [])];
    }
    return snapshot;
  }

  return undefined;
}

function getFrozenPlayerClock(
  stepGame: GameState,
  playerId: PlayerId,
  atMs: number,
): {remainingSeconds?: number; overtimeSeconds?: number} {
  const {timer} = stepGame.settings;
  if (timer.mode === 'none') return {};

  const activePlayerId = stepGame.players[stepGame.turnIndex]?.id;
  const isActive = activePlayerId === playerId;
  const rawRem = getPlayerRemainingSeconds(
    stepGame.clock,
    activePlayerId,
    playerId,
    timer,
    atMs,
    true,
  );
  const cumOt = stepGame.clock.cumulativeOvertime?.[playerId] ?? 0;

  if (rawRem < 0) {
    return {
      remainingSeconds: 0,
      overtimeSeconds: Math.round(cumOt + Math.abs(rawRem)),
    };
  }
  if (cumOt > 0 && (timer.mode === 'chess' || !isActive)) {
    return {
      remainingSeconds: Math.round(rawRem),
      overtimeSeconds: Math.round(cumOt),
    };
  }
  if (timer.mode === 'fixed' && !isActive) {
    return {};
  }
  return {
    remainingSeconds: Math.round(rawRem),
    overtimeSeconds: 0,
  };
}

function buildFinalizationBreakdownForStep(
  ev: GameEvent,
  stepGame: GameState,
  prevStepGame: GameState | null,
  priorEndgameAdjustments: Extract<GameEvent, {type: 'ENDGAME_ADJUSTMENTS'}> | null,
): ReplayFinalizationRow[] | undefined {
  if (ev.type !== 'ENDGAME_ADJUSTMENTS' && ev.type !== 'FINALIZE') {
    return undefined;
  }

  const adjEvent = ev.type === 'ENDGAME_ADJUSTMENTS' ? ev : priorEndgameAdjustments;
  const ranking = ev.type === 'ENDGAME_ADJUSTMENTS' ? ev.ranking : (stepGame.result?.ranking ?? []);
  const adjByPlayer = new Map((adjEvent?.adjustments ?? []).map((a) => [a.playerId, a]));
  const rankByPlayer = new Map(ranking.map((r) => [r.playerId, r]));
  const finisherId = stepGame.ending?.finisherId;
  const forfeitedSet = new Set(stepGame.forfeitedPlayerIds ?? []);
  const abandonedSet = new Set(stepGame.abandonedPlayerIds ?? []);

  const rows: ReplayFinalizationRow[] = stepGame.players.map((p, index) => {
    const rankEntry = rankByPlayer.get(p.id);
    const adj = adjByPlayer.get(p.id);
    const leftoverTiles = [...(stepGame.ending?.leftovers[p.id] ?? [])];
    const isFinisher = Boolean(finisherId && finisherId === p.id);
    const isForfeited = Boolean(rankEntry?.forfeited || forfeitedSet.has(p.id));
    const isAbandoned = abandonedSet.has(p.id);
    const finalScore = rankEntry?.score ?? stepGame.scores[p.id] ?? 0;

    let leftoverDeduction: number;
    let finisherBonus: number;
    let overtimePenalty: number;
    let netAdjustment: number;
    let baseScore: number;

    if (adj) {
      leftoverDeduction = adj.leftoverDeduction;
      finisherBonus = adj.finisherBonus;
      overtimePenalty = adj.overtimePenalty;
      netAdjustment = adj.netAdjustment;
      baseScore =
        ev.type === 'ENDGAME_ADJUSTMENTS' && prevStepGame
          ? (prevStepGame.scores[p.id] ?? finalScore - netAdjustment)
          : finalScore - netAdjustment;
    } else {
      const legacyTimerPenalty = ev.type === 'FINALIZE' ? (ev.timerPenalties?.[p.id] ?? 0) : 0;
      const rawLeftoverPts =
        rankEntry?.leftoverPoints ?? sumLeftoverPoints(leftoverTiles, stepGame.settings.tileSet);
      leftoverDeduction = isFinisher ? 0 : rawLeftoverPts;
      finisherBonus = rankEntry?.finisherBonus ?? 0;
      overtimePenalty = legacyTimerPenalty;
      baseScore = prevStepGame ? (prevStepGame.scores[p.id] ?? finalScore) : finalScore;
      netAdjustment = finalScore - baseScore;
    }

    const clockInfo = getFrozenPlayerClock(stepGame, p.id, ev.atMs);

    return {
      playerId: p.id,
      rank: rankEntry?.rank ?? index + 1,
      baseScore,
      leftoverTiles,
      leftoverDeduction,
      finisherBonus,
      overtimePenalty,
      netAdjustment,
      finalScore,
      ...clockInfo,
      isFinisher,
      isForfeited,
      isAbandoned,
    };
  });

  rows.sort((a, b) => a.rank - b.rank);
  return rows;
}

function buildBannerForStep(
  ev: GameEvent,
  game: GameState,
  eventBySeq: Map<number, GameEvent>,
  finalUndoneSet: Set<number>,
  finalRetractedSet: Set<number>,
): ReplayEventBanner {
  const playerMap = new Map<PlayerId, PlayerInfo>(game.players.map((p) => [p.id, p]));
  const playerName = (id: PlayerId) => playerMap.get(id)?.name ?? 'Player';
  const isHostOverrideFor = (playerId: PlayerId, byMemberId: string) => {
    const p = playerMap.get(playerId);
    return Boolean(p && byMemberId !== p.memberId);
  };
  const isUndoneLater = finalUndoneSet.has(ev.seq);
  const isRetractedLater = ev.type === 'MOVE' && finalRetractedSet.has(ev.seq);

  switch (ev.type) {
    case 'START': {
      const names = game.players.map((p) => p.name).join(', ');
      const starter =
        game.players[ev.firstPlayerIndex]?.name ?? game.players[0]?.name ?? 'Player 1';
      return {
        category: 'start',
        severity: 'info',
        badge: 'Game Start',
        headline: `${game.settings.tileSet.name} match started`,
        detail: `${game.players.length} players (${names}) · First turn: ${starter}`,
      };
    }

    case 'MOVE': {
      const actor = playerName(ev.playerId);
      const bingoPart = ev.bingo ? ' · Bingo' : '';
      const words = ev.words.map((w) => ({text: w.text, score: w.score}));
      return {
        category: 'move',
        severity: isRetractedLater ? 'warning' : 'success',
        badge: isRetractedLater ? 'Move (Retracted Later)' : 'Move',
        actorName: actor,
        headline: ev.words.length > 0 ? `played for +${ev.score} pts` : 'cleared move (+0 pts)',
        detail: `${ev.tiles.length} tile${ev.tiles.length === 1 ? '' : 's'}${bingoPart}`,
        words: words.length > 0 ? words : undefined,
        scoreDelta: ev.score,
        isHostOverride: isHostOverrideFor(ev.playerId, ev.byMemberId),
        isUndoneLater,
        isRetractedLater,
      };
    }

    case 'PASS': {
      const actor = playerName(ev.playerId);
      return {
        category: 'pass',
        severity: 'info',
        badge: 'Pass',
        actorName: actor,
        headline: 'passed turn',
        isHostOverride: isHostOverrideFor(ev.playerId, ev.byMemberId),
        isUndoneLater,
      };
    }

    case 'EXCHANGE': {
      const actor = playerName(ev.playerId);
      const count = ev.tileCount ?? ev.symbols?.length ?? 0;
      const countLabel = count > 0 ? `${count} tile${count === 1 ? '' : 's'}` : 'tiles';
      const detailParts: string[] = [];
      if (ev.symbols && ev.symbols.length > 0) {
        detailParts.push(`Returned: ${ev.symbols.join(' ')}`);
      }
      return {
        category: 'exchange',
        severity: 'info',
        badge: 'Exchange',
        actorName: actor,
        headline: `exchanged ${countLabel}`,
        detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
        isHostOverride: isHostOverrideFor(ev.playerId, ev.byMemberId),
        isUndoneLater,
      };
    }

    case 'SKIP_TURN': {
      const actor = playerName(ev.playerId);
      return {
        category: 'skip',
        severity: 'warning',
        badge: 'Turn Skipped',
        actorName: actor,
        headline: 'turn skipped by Host',
        isUndoneLater,
      };
    }

    case 'ADJUST': {
      const actor = playerName(ev.playerId);
      const signed = ev.delta >= 0 ? `+${ev.delta}` : `${ev.delta}`;
      return {
        category: 'adjust',
        severity: 'warning',
        badge: 'Score Adjusted',
        actorName: actor,
        headline: `adjusted ${signed} pts`,
        detail: ev.reason,
        scoreDelta: ev.delta,
        isUndoneLater,
      };
    }

    case 'ADJUST_TIME': {
      const actor = playerName(ev.playerId);
      return {
        category: 'adjust_time',
        severity: 'warning',
        badge: 'Time Adjusted',
        actorName: actor,
        headline: `clock set to ${formatSecondsShort(ev.remainingSeconds)}`,
        detail: `Previous: ${formatSecondsShort(ev.previousRemainingSeconds)}`,
      };
    }

    case 'ADJUST_MOVE': {
      const actor = playerName(ev.playerId);
      const prev = ev.previousWords.length > 0 ? ev.previousWords.join(', ') : 'cleared';
      const next = ev.cleared ? 'cleared' : ev.newWords.join(', ');
      return {
        category: 'adjust_move',
        severity: 'warning',
        badge: 'Move Edited',
        actorName: actor,
        headline: `move #${ev.targetSeq} edited by Host`,
        detail: `${prev} (${ev.previousScore}) -> ${next} (${ev.newScore})`,
      };
    }

    case 'UNDO': {
      const target = eventBySeq.get(ev.targetSeq);
      const summary = summarizeUndoTarget(target, playerName);
      return {
        category: 'undo',
        severity: 'info',
        badge: 'Undo',
        headline: 'Host undid previous action',
        detail: summary ? `Reverted ${summary}` : `Reverted event #${ev.targetSeq}`,
      };
    }

    case 'PAUSE':
      return {
        category: 'pause',
        severity: 'warning',
        badge: 'Paused',
        headline: 'Game paused by Host',
        detail: 'All turn timers paused',
      };

    case 'RESUME':
      return {
        category: 'resume',
        severity: 'info',
        badge: 'Resumed',
        headline: 'Game resumed by Host',
        detail: 'Active turn timer running',
      };

    case 'CHALLENGE_RAISED': {
      const challenger = playerName(ev.challengerId);
      const challenged = playerName(ev.challengedPlayerId);
      const target = eventBySeq.get(ev.targetSeq);
      let challengedWords: ScoredWord[] = [];
      if (target?.type === 'MOVE') {
        challengedWords = ev.wordIndices
          ? ev.wordIndices
              .map((idx) => target.words[idx])
              .filter((w): w is ScoredWord => Boolean(w))
          : target.words;
      }
      const judgeMode = game.settings.challenge?.judgeMode ?? 'manual';
      const howSummary =
        judgeMode === 'dictionary'
          ? 'Dictionary auto-judge requested · Clocks paused'
          : 'Manual Host ruling requested · Clocks paused';
      const words = challengedWords.map((w) => ({text: w.text, score: w.score}));
      return {
        category: 'challenge_raised',
        severity: 'challenge',
        badge: 'Challenge Raised',
        actorName: challenger,
        secondaryActorName: challenged,
        headline: `challenged ${challenged}'s move #${ev.targetSeq}`,
        howSummary,
        words: words.length > 0 ? words : undefined,
        detail: 'Awaiting adjudication before play resumes',
        isUndoneLater,
      };
    }

    case 'CHALLENGE_RESOLVED': {
      const challenger = playerName(ev.challengerId);
      const challenged = playerName(ev.challengedPlayerId);
      const target = eventBySeq.get(ev.targetSeq);
      const words = ev.wordResults?.map((w) => ({text: w.text, valid: w.valid}));
      const howParts: string[] = [
        ev.mode === 'dictionary' ? 'Auto-judged by dictionary' : 'Ruled by Host',
      ];
      if (ev.succeeded) {
        if (target?.type === 'MOVE' && target.score > 0) {
          howParts.push(`-${target.score} pts voided & tiles returned to rack`);
        } else {
          howParts.push('Tiles returned to rack');
        }
      } else if (ev.challengerTurnBurned) {
        howParts.push(`${challenger} loses next turn`);
      } else {
        howParts.push('No turn penalty');
      }

      const swingParts: string[] = [];
      if (ev.challengerDelta !== 0) {
        const sign = ev.challengerDelta > 0 ? `+${ev.challengerDelta}` : `${ev.challengerDelta}`;
        swingParts.push(`${challenger} ${sign} pts`);
      }
      if (ev.challengedDelta !== 0) {
        const sign = ev.challengedDelta > 0 ? `+${ev.challengedDelta}` : `${ev.challengedDelta}`;
        swingParts.push(`${challenged} ${sign} pts`);
      }
      if (!ev.succeeded && ev.challengerTurnBurned) {
        swingParts.push(`${challenger} turn burned`);
      }
      return {
        category: 'challenge_resolved',
        severity: ev.succeeded ? 'warning' : 'challenge',
        badge: ev.succeeded ? 'Challenge Won' : 'Challenge Failed',
        actorName: challenger,
        secondaryActorName: challenged,
        headline: ev.succeeded
          ? `won challenge vs ${challenged} — move #${ev.targetSeq} retracted`
          : `lost challenge vs ${challenged} — move #${ev.targetSeq} stands`,
        howSummary: howParts.join(' · '),
        detail: swingParts.length > 0 ? swingParts.join(' · ') : undefined,
        words: words && words.length > 0 ? words : undefined,
        isUndoneLater,
      };
    }

    case 'ABANDON': {
      const names = ev.playerIds.map((id) => playerName(id)).join(', ');
      if (ev.forfeit) {
        return {
          category: 'abandon',
          severity: 'danger',
          badge: 'Forfeited',
          actorName: names || undefined,
          headline: 'forfeited due to overtime',
          howSummary: 'Hit max overtime deadline · Ranked below active finishers; turns auto-skip',
          detail: 'Match continues for remaining players',
        };
      }
      return {
        category: 'abandon',
        severity: 'danger',
        badge: 'Player Left',
        actorName: names || undefined,
        headline:
          ev.playerIds.length > 1
            ? 'left room and were marked abandoned'
            : 'left room and was marked abandoned',
        howSummary: 'Exited active room · Turns auto-skip without ending the match',
      };
    }

    case 'SET_RACK':
    case 'HOST_SET_RACK': {
      const actor = playerName(ev.playerId);
      const count = ev.tileCount ?? ev.symbols.length;
      const summary =
        ev.symbols.length > 0
          ? ev.symbols.join(' ')
          : count > 0
            ? `${count} tile${count === 1 ? '' : 's'}`
            : 'empty';
      return {
        category: 'rack',
        severity: 'info',
        badge: ev.type === 'HOST_SET_RACK' ? 'Host Rack Edit' : 'Rack Updated',
        actorName: actor,
        headline: ev.type === 'HOST_SET_RACK' ? 'rack updated by Host' : 'updated drawn tiles',
        detail: summary,
        isUndoneLater,
      };
    }

    case 'BEGIN_ENDING': {
      const finisher = ev.declaredBy ? playerName(ev.declaredBy) : undefined;
      const mode = getDistributionMode(game.settings);
      return {
        category: 'ending',
        severity: 'warning',
        badge: finisher ? 'Out of Tiles' : 'Early Ending',
        actorName: finisher,
        headline: finisher ? 'went out of tiles' : 'Host started Early Ending',
        howSummary: finisher
          ? mode === 'auto'
            ? `Auto-collected remaining racks · ${finisher} gains all opponent leftover points`
            : `Clocks stopped · ${finisher} gains opponent leftover points once tallied`
          : 'Clocks stopped · No finisher bonus; every player subtracts own leftovers',
        detail: finisher
          ? `${finisher} keeps own rack & receives opponent leftover points`
          : 'Subtracting remaining rack tiles for all players',
      };
    }

    case 'CANCEL_ENDING':
      return {
        category: 'cancel_ending',
        severity: 'info',
        badge: 'Ending Canceled',
        headline: 'Host canceled ending phase',
        howSummary: 'Returned match to active play and resumed turn clocks',
      };

    case 'SET_LEFTOVERS': {
      const actor = playerName(ev.playerId);
      const pts = sumLeftoverPoints(ev.symbols, game.settings.tileSet);
      const count = ev.symbols.length;
      const finisherId = game.ending?.finisherId;
      let howSummary: string;
      if (finisherId === ev.playerId) {
        howSummary = `${count} tile${count === 1 ? '' : 's'} (${pts} pts) on finisher rack — not deducted`;
      } else if (finisherId) {
        howSummary = `-${pts} pts from ${actor} & +${pts} bonus to ${playerName(finisherId)}`;
      } else {
        howSummary = `-${pts} pts deducted from ${actor} (Early Ending)`;
      }
      const summary = ev.symbols.length > 0 ? ev.symbols.join(' ') : 'No tiles remaining';
      return {
        category: 'leftovers',
        severity: 'info',
        badge: 'Leftovers Set',
        actorName: actor,
        headline: `leftovers recorded (${count} tile${count === 1 ? '' : 's'}, ${pts} pts)`,
        howSummary,
        detail: summary,
      };
    }

    case 'ENDGAME_ADJUSTMENTS': {
      const details = ev.adjustments.map((a) => {
        const name = playerName(a.playerId);
        const net = a.netAdjustment > 0 ? `+${a.netAdjustment}` : `${a.netAdjustment}`;
        return `${name} (${net})`;
      });

      return {
        category: 'endgame_adjustments',
        severity: 'info',
        badge: 'Endgame Adjustments',
        headline: 'Final score adjustments applied',
        howSummary: 'Applied leftover deductions, finisher bonus & overtime penalties',
        detail: details.join(' · '),
      };
    }

    case 'FINALIZE': {
      const ranking = game.result?.ranking ?? [];
      const top = ranking[0];
      const tied = ranking.filter((r) => top && r.rank === top.rank);
      let headline = 'Final scores calculated';
      if (top) {
        if (tied.length > 1) {
          const names = tied.map((r) => playerName(r.playerId)).join(' & ');
          headline = `Tie for 1st: ${names} (${top.score} pts)`;
        } else {
          headline = `Winner: ${playerName(top.playerId)} with ${top.score} pts`;
        }
      }

      const hasForfeit = ranking.some((r) => r.forfeited) || (game.forfeitedPlayerIds?.length ?? 0) > 0;
      const endingType = game.ending?.finisherId ? 'Out of Tiles ending' : 'Early Ending';
      const howSummary = hasForfeit
        ? `Match finalized after ${endingType} with overtime forfeit ranking`
        : `Match finalized after ${endingType} · Clocks locked`;

      const rankingSummary = ranking
        .map((r) => `#${r.rank} ${playerName(r.playerId)} (${r.score})`)
        .join(' · ');

      return {
        category: 'finalize',
        severity: 'success',
        badge: 'Final Results',
        headline,
        howSummary,
        detail: rankingSummary || undefined,
      };
    }
  }
}

export function buildReplayTimeline(gameOrEvents: GameState | GameEvent[]): ReplayTimeline {
  const sourceGame = Array.isArray(gameOrEvents) ? null : gameOrEvents;
  const events = Array.isArray(gameOrEvents) ? gameOrEvents : gameOrEvents.events;
  const fullGame = foldEvents(events);
  if (!fullGame) {
    throw new Error('Cannot build replay timeline without a valid START event.');
  }

  const startEv = events[0];
  const startAtMs = startEv?.atMs ?? 0;
  const startHasBag =
    startEv?.type === 'START' && 'bagOrder' in startEv && Array.isArray(startEv.bagOrder);
  const preserveSourceEndgame = Boolean(
    sourceGame && sourceGame.status === 'finished' && !startHasBag && sourceGame.result,
  );

  const resolvedFullGame: GameState =
    preserveSourceEndgame && sourceGame
      ? {
          ...fullGame,
          ...(sourceGame.ending ? {ending: sourceGame.ending} : {}),
          scores: {...sourceGame.scores},
          result: sourceGame.result,
        }
      : fullGame;

  const isFinishedGame = resolvedFullGame.status === 'finished';
  const finalUndoneSet = new Set(resolvedFullGame.undoneSeqs);
  const finalRetractedSet = new Set(resolvedFullGame.retractedMoveSeqs ?? []);
  const eventBySeq = new Map<number, GameEvent>();
  for (const ev of events) {
    eventBySeq.set(ev.seq, ev);
  }

  const steps: ReplayStep[] = [];
  let prevScores: Record<PlayerId, number> = {};
  let prevStepGame: GameState | null = null;
  let lastEndgameAdjustments: Extract<GameEvent, {type: 'ENDGAME_ADJUSTMENTS'}> | null = null;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    const foldedStep = foldEvents(events.slice(0, i + 1));
    if (!foldedStep) {
      throw new Error(`Failed folding replay step ${i}`);
    }
    let adjustedStep = foldedStep;
    if (preserveSourceEndgame && sourceGame) {
      if (ev.type === 'BEGIN_ENDING' && sourceGame.ending) {
        adjustedStep = {
          ...foldedStep,
          ending: sourceGame.ending,
        };
      } else if (ev.type === 'FINALIZE' && sourceGame.result) {
        adjustedStep = {
          ...foldedStep,
          ...(sourceGame.ending ? {ending: sourceGame.ending} : {}),
          scores: {...sourceGame.scores},
          result: sourceGame.result,
        };
      }
    }

    if (ev.type === 'CANCEL_ENDING' || (ev.type === 'CHALLENGE_RESOLVED' && ev.succeeded)) {
      lastEndgameAdjustments = null;
    } else if (ev.type === 'ENDGAME_ADJUSTMENTS' && adjustedStep.status === 'ending') {
      lastEndgameAdjustments = ev;
    }

    const stepGame = isFinishedGame ? adjustedStep : stripBagSecretsFromGame(adjustedStep);

    const scoreDeltas: Record<PlayerId, number> = {};
    for (const p of stepGame.players) {
      const cur = stepGame.scores[p.id] ?? 0;
      const prev = i === 0 ? 0 : (prevScores[p.id] ?? 0);
      scoreDeltas[p.id] = cur - prev;
    }
    prevScores = {...stepGame.scores};

    let highlightedCells: Coord[] = [];
    if (ev.type === 'MOVE') {
      highlightedCells = ev.tiles.map((t) => ({r: t.r, c: t.c}));
    } else if (ev.type === 'ADJUST_MOVE' || ev.type === 'CHALLENGE_RAISED') {
      const target = eventBySeq.get(ev.targetSeq);
      if (target?.type === 'MOVE') {
        highlightedCells = target.tiles.map((t) => ({r: t.r, c: t.c}));
      }
    }

    const timeLog = buildTimeLogForStep(ev, stepGame, prevStepGame, startAtMs);
    const racksSnapshot = buildRacksSnapshotForStep(stepGame, startHasBag);
    const finalizationBreakdown = buildFinalizationBreakdownForStep(
      ev,
      stepGame,
      prevStepGame,
      lastEndgameAdjustments,
    );

    steps.push({
      index: i,
      seq: ev.seq,
      atMs: ev.atMs,
      event: ev,
      game: stepGame,
      scoreDeltas,
      highlightedCells,
      banner: buildBannerForStep(ev, stepGame, eventBySeq, finalUndoneSet, finalRetractedSet),
      timeLog,
      ...(racksSnapshot ? {racksSnapshot} : {}),
      ...(finalizationBreakdown ? {finalizationBreakdown} : {}),
    });

    prevStepGame = stepGame;
  }

  const matchStats = buildMatchStats(resolvedFullGame, events, finalUndoneSet, finalRetractedSet);

  return {
    game: isFinishedGame ? resolvedFullGame : stripBagSecretsFromGame(resolvedFullGame),
    steps,
    matchStats,
  };
}

export interface ReplayMatchSummary {
  rows: ReplayFinalizationRow[];
  matchStats: ReplayMatchStats;
  hasPriorAdjustments: boolean;
}

export function buildMatchSummary(game: GameState): ReplayMatchSummary {
  const events = game.events;
  const finalUndoneSet = new Set(game.undoneSeqs);
  const finalRetractedSet = new Set(game.retractedMoveSeqs ?? []);

  let lastEndgameAdjustments: Extract<GameEvent, {type: 'ENDGAME_ADJUSTMENTS'}> | null = null;
  let lastFinalize: Extract<GameEvent, {type: 'FINALIZE'}> | null = null;
  let hasPriorAdjustments = false;

  for (const ev of events) {
    if (ev.type === 'CANCEL_ENDING' || (ev.type === 'CHALLENGE_RESOLVED' && ev.succeeded)) {
      lastEndgameAdjustments = null;
    } else if (ev.type === 'ENDGAME_ADJUSTMENTS') {
      lastEndgameAdjustments = ev;
      hasPriorAdjustments = true;
    } else if (ev.type === 'FINALIZE') {
      lastFinalize = ev;
    }
  }

  const targetEv = lastFinalize ?? lastEndgameAdjustments;
  const rows = targetEv
    ? (buildFinalizationBreakdownForStep(targetEv, game, null, lastEndgameAdjustments) ?? []).map(
        (row) => {
          if (lastEndgameAdjustments) return row;
          const reconstructedBase =
            row.finalScore + row.leftoverDeduction - row.finisherBonus + row.overtimePenalty;
          return {
            ...row,
            baseScore: reconstructedBase,
            netAdjustment: row.finalScore - reconstructedBase,
          };
        },
      )
    : [];

  const matchStats = buildMatchStats(game, events, finalUndoneSet, finalRetractedSet);
  return {rows, matchStats, hasPriorAdjustments};
}

function buildMatchStats(
  game: GameState,
  events: GameEvent[],
  undoneSet: Set<number>,
  retractedSet: Set<number>,
): ReplayMatchStats {
  const startAtMs = events[0]?.atMs ?? 0;
  const endAtMs = events[events.length - 1]?.atMs ?? startAtMs;
  const durationSeconds = Math.max(0, Math.round((endAtMs - startAtMs) / 1000));

  const playerStats: Record<PlayerId, ReplayPlayerStats> = {};
  for (const p of game.players) {
    playerStats[p.id] = {
      playerId: p.id,
      movesPlayed: 0,
      tilesPlaced: 0,
      movePoints: 0,
      avgMoveScore: 0,
      bestMoveScore: 0,
      bingos: 0,
      passes: 0,
      exchanges: 0,
      tilesExchanged: 0,
      skips: 0,
      totalTurnSeconds: 0,
      avgTurnSeconds: 0,
      challengesRaised: 0,
      challengesWon: 0,
      challengesLost: 0,
      challengeNetPoints: 0,
      turnsBurned: 0,
    };
  }

  const audit: ReplayAuditCounts = {
    scoreAdjustments: 0,
    timeAdjustments: 0,
    moveEdits: 0,
    hostRackEdits: 0,
    undos: 0,
    pauses: 0,
  };

  let bestMove: ReplayMoveHighlight | null = null;
  const bingoMoves: ReplayMoveHighlight[] = [];
  let highestWord: ReplayWordHighlight | null = null;
  let longestWord: ReplayWordHighlight | null = null;
  const allWords: ReplayWordHighlight[] = [];
  let effectiveMoves = 0;
  let totalBingos = 0;
  let totalPasses = 0;
  let totalExchanges = 0;
  let totalChallenges = 0;
  let challengesWon = 0;
  let challengesLost = 0;

  for (const ev of events) {
    if (ev.type === 'UNDO') {
      audit.undos += 1;
      continue;
    }
    if (ev.type === 'PAUSE') {
      audit.pauses += 1;
      continue;
    }
    if (ev.type === 'ADJUST_TIME') {
      audit.timeAdjustments += 1;
      continue;
    }
    if (ev.type === 'ADJUST_MOVE') {
      audit.moveEdits += 1;
      continue;
    }
    if (ev.type === 'HOST_SET_RACK' && !undoneSet.has(ev.seq)) {
      audit.hostRackEdits += 1;
      continue;
    }
    if (ev.type === 'ADJUST' && !undoneSet.has(ev.seq)) {
      audit.scoreAdjustments += 1;
      continue;
    }

    if (undoneSet.has(ev.seq)) continue;

    if (ev.type === 'MOVE') {
      if (retractedSet.has(ev.seq)) continue;
      const ps = playerStats[ev.playerId];
      if (ps) {
        ps.movesPlayed += 1;
        ps.tilesPlaced += ev.tiles.length;
        ps.movePoints += ev.score;
        ps.totalTurnSeconds += Math.max(0, ev.elapsedSeconds);
        if (ev.bingo) ps.bingos += 1;
        if (ev.score > ps.bestMoveScore) ps.bestMoveScore = ev.score;
      }
      effectiveMoves += 1;
      if (ev.bingo) {
        totalBingos += 1;
        bingoMoves.push({
          seq: ev.seq,
          playerId: ev.playerId,
          score: ev.score,
          words: ev.words.map((w) => w.text),
          tileCount: ev.tiles.length,
          bingo: true,
          elapsedSeconds: Math.max(0, Math.round(ev.elapsedSeconds)),
        });
      }

      if (ev.words.length > 0 && (!bestMove || ev.score > bestMove.score)) {
        bestMove = {
          seq: ev.seq,
          playerId: ev.playerId,
          score: ev.score,
          words: ev.words.map((w) => w.text),
          tileCount: ev.tiles.length,
          bingo: ev.bingo,
          elapsedSeconds: Math.max(0, Math.round(ev.elapsedSeconds)),
        };
      }

      for (const w of ev.words) {
        const entry: ReplayWordHighlight = {
          text: w.text,
          score: w.score,
          length: Array.from(w.text).length,
          playerId: ev.playerId,
          moveSeq: ev.seq,
        };
        allWords.push(entry);
        if (!highestWord || entry.score > highestWord.score) {
          highestWord = entry;
        }
        if (
          !longestWord ||
          entry.length > longestWord.length ||
          (entry.length === longestWord.length && entry.score > longestWord.score)
        ) {
          longestWord = entry;
        }
      }
      continue;
    }

    if (ev.type === 'PASS') {
      totalPasses += 1;
      const ps = playerStats[ev.playerId];
      if (ps) {
        ps.passes += 1;
        ps.totalTurnSeconds += Math.max(0, ev.elapsedSeconds);
      }
      continue;
    }

    if (ev.type === 'EXCHANGE') {
      totalExchanges += 1;
      const ps = playerStats[ev.playerId];
      const count = ev.tileCount ?? ev.symbols?.length ?? 0;
      if (ps) {
        ps.exchanges += 1;
        ps.tilesExchanged += count;
        ps.totalTurnSeconds += Math.max(0, ev.elapsedSeconds);
      }
      continue;
    }

    if (ev.type === 'SKIP_TURN') {
      const ps = playerStats[ev.playerId];
      if (ps) {
        ps.skips += 1;
        ps.totalTurnSeconds += Math.max(0, ev.elapsedSeconds);
      }
      continue;
    }

    if (ev.type === 'CHALLENGE_RESOLVED') {
      totalChallenges += 1;
      if (ev.succeeded) challengesWon += 1;
      else challengesLost += 1;

      const challenger = playerStats[ev.challengerId];
      if (challenger) {
        challenger.challengesRaised += 1;
        challenger.challengeNetPoints += ev.challengerDelta;
        if (ev.succeeded) challenger.challengesWon += 1;
        else challenger.challengesLost += 1;
        if (ev.challengerTurnBurned) challenger.turnsBurned += 1;
      }
      const defender = playerStats[ev.challengedPlayerId];
      if (defender) {
        defender.challengeNetPoints += ev.challengedDelta;
      }
    }
  }

  for (const ps of Object.values(playerStats)) {
    ps.avgMoveScore = ps.movesPlayed > 0 ? Math.round((ps.movePoints / ps.movesPlayed) * 10) / 10 : 0;
    const timedActions = ps.movesPlayed + ps.passes + ps.exchanges + ps.skips;
    ps.avgTurnSeconds = timedActions > 0 ? Math.round(ps.totalTurnSeconds / timedActions) : 0;
  }

  const endingType: ReplayMatchStats['endingType'] = game.ending
    ? game.ending.finisherId
      ? 'out_of_tiles'
      : 'early_ending'
    : 'none';

  const bagRemaining = Array.isArray(game.bag)
    ? game.bag.length
    : typeof game.bagTotal === 'number'
      ? game.bagTotal
      : getBagTotal(
          computeBagCounts(
            game.settings.tileSet,
            game.board,
            game.racks ?? game.ending?.leftovers ?? {},
          ),
        );

  return {
    durationSeconds,
    totalTurns: game.turnNumber,
    bagRemaining,
    endingType,
    ...(game.ending?.finisherId ? {finisherId: game.ending.finisherId} : {}),
    effectiveMoves,
    totalWordsPlayed: allWords.length,
    totalBingos,
    totalPasses,
    totalExchanges,
    totalChallenges,
    challengesWon,
    challengesLost,
    bestMove,
    bingoMoves,
    highestWord,
    longestWord,
    allWords,
    playerStats,
    audit,
  };
}
