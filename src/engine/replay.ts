import type {Coord, GameEvent, GameState, PlayerId, PlayerInfo} from './types.ts';
import {foldEvents} from './reducer.ts';
import {stripBagSecretsFromGame} from './rack.ts';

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
  detail?: string;
  words?: ReplayBannerWord[];
  scoreDelta?: number;
  isHostOverride?: boolean;
  isUndoneLater?: boolean;
  isRetractedLater?: boolean;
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
}

export interface ReplayTimeline {
  game: GameState;
  steps: ReplayStep[];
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

  return {ok: true, game: stripBagSecretsFromGame(patchedFolded)};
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
      return {
        category: 'challenge_raised',
        severity: 'challenge',
        badge: 'Challenge Raised',
        actorName: challenger,
        secondaryActorName: challenged,
        headline: `challenged ${challenged}'s move #${ev.targetSeq}`,
        detail: 'Awaiting Host adjudication',
        isUndoneLater,
      };
    }

    case 'CHALLENGE_RESOLVED': {
      const challenger = playerName(ev.challengerId);
      const challenged = playerName(ev.challengedPlayerId);
      const words = ev.wordResults?.map((w) => ({text: w.text, valid: w.valid}));
      const swingParts: string[] = [];
      if (ev.challengerDelta !== 0) {
        const sign = ev.challengerDelta > 0 ? `+${ev.challengerDelta}` : `${ev.challengerDelta}`;
        swingParts.push(`${challenger} ${sign}`);
      }
      if (ev.challengedDelta !== 0) {
        const sign = ev.challengedDelta > 0 ? `+${ev.challengedDelta}` : `${ev.challengedDelta}`;
        swingParts.push(`${challenged} ${sign}`);
      }
      if (!ev.succeeded && ev.challengerTurnBurned) {
        swingParts.push(`${challenger} loses next turn`);
      }
      return {
        category: 'challenge_resolved',
        severity: ev.succeeded ? 'warning' : 'challenge',
        badge: ev.succeeded ? 'Challenge Won' : 'Challenge Failed',
        actorName: challenger,
        secondaryActorName: challenged,
        headline: ev.succeeded
          ? `won challenge against ${challenged} — move retracted`
          : `lost challenge against ${challenged} — move stands`,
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
          detail: 'Forfeited players rank below active finishers; turns auto-skip',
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
        detail: 'Turns auto-skip without ending the match',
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
      return {
        category: 'ending',
        severity: 'warning',
        badge: finisher ? 'Out of Tiles' : 'Early Ending',
        actorName: finisher,
        headline: finisher ? 'went out of tiles' : 'Early Ending started',
        detail: finisher
          ? `${finisher} receives opponent leftover points`
          : 'Subtracting remaining rack tiles for all players',
      };
    }

    case 'CANCEL_ENDING':
      return {
        category: 'cancel_ending',
        severity: 'info',
        badge: 'Ending Canceled',
        headline: 'Host returned match to active play',
      };

    case 'SET_LEFTOVERS': {
      const actor = playerName(ev.playerId);
      const summary = ev.symbols.length > 0 ? ev.symbols.join(' ') : 'No tiles remaining';
      return {
        category: 'leftovers',
        severity: 'info',
        badge: 'Leftovers Set',
        actorName: actor,
        headline: 'leftover tiles recorded',
        detail: summary,
      };
    }

    case 'ENDGAME_ADJUSTMENTS': {
      const details = ev.adjustments.map((a) => {
        const name = playerName(a.playerId);
        const parts = [
          a.leftoverDeduction > 0 ? `leftovers -${a.leftoverDeduction}` : '',
          a.finisherBonus > 0 ? `finisher bonus +${a.finisherBonus}` : '',
          a.overtimePenalty > 0 ? `overtime -${a.overtimePenalty}` : '',
        ].filter(Boolean);

        const net =
        a.netAdjustment > 0 ? `+${a.netAdjustment}` : `${a.netAdjustment}`;

        return `${name}: ${parts.join(', ') || 'no deductions'} (${net})`;
      });

      return {
        category: 'endgame_adjustments',
        severity: 'info',
        badge: 'Endgame Adjustments',
        headline: 'Final score adjustments applied',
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

      const rankingSummary = ranking
        .map((r) => `#${r.rank} ${playerName(r.playerId)} (${r.score})`)
        .join(' · ');

      const summary = [
        rankingSummary,
      ]
        .filter(Boolean)
        .join(' | ');
      return {
        category: 'finalize',
        severity: 'success',
        badge: 'Final Results',
        headline,
        detail: summary || undefined,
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

  const finalUndoneSet = new Set(resolvedFullGame.undoneSeqs);
  const finalRetractedSet = new Set(resolvedFullGame.retractedMoveSeqs ?? []);
  const eventBySeq = new Map<number, GameEvent>();
  for (const ev of events) {
    eventBySeq.set(ev.seq, ev);
  }

  const steps: ReplayStep[] = [];
  let prevScores: Record<PlayerId, number> = {};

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
    const cleanStepGame = stripBagSecretsFromGame(adjustedStep);

    const scoreDeltas: Record<PlayerId, number> = {};
    for (const p of cleanStepGame.players) {
      const cur = cleanStepGame.scores[p.id] ?? 0;
      const prev = i === 0 ? 0 : (prevScores[p.id] ?? 0);
      scoreDeltas[p.id] = cur - prev;
    }
    prevScores = {...cleanStepGame.scores};

    let highlightedCells: Coord[] = [];
    if (ev.type === 'MOVE') {
      highlightedCells = ev.tiles.map((t) => ({r: t.r, c: t.c}));
    } else if (ev.type === 'ADJUST_MOVE' || ev.type === 'CHALLENGE_RAISED') {
      const target = eventBySeq.get(ev.targetSeq);
      if (target?.type === 'MOVE') {
        highlightedCells = target.tiles.map((t) => ({r: t.r, c: t.c}));
      }
    }

    steps.push({
      index: i,
      seq: ev.seq,
      atMs: ev.atMs,
      event: ev,
      game: cleanStepGame,
      scoreDeltas,
      highlightedCells,
      banner: buildBannerForStep(ev, cleanStepGame, eventBySeq, finalUndoneSet, finalRetractedSet),
    });
  }

  return {
    game: stripBagSecretsFromGame(resolvedFullGame),
    steps,
  };
}
