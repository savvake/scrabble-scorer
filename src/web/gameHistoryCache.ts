import {stripBagSecretsFromGame} from '../engine/index.ts';
import type {Direction, GameState} from '../engine/types.ts';

const GAME_HISTORY_STORAGE = 'scrabble.gameHistory.v1';
const MAX_ARCHIVED_REPLAYS = 15;

export interface ArchivedReplayEntry {
  id: string;
  savedAtMs: number;
  playerNames: string[];
  winnerName: string | null;
  topScore: number | null;
  tileSetName: string;
  direction: Direction;
  turnCount: number;
  eventCount: number;
  game: GameState;
}

function buildReplayFingerprint(game: GameState): string {
  const start = game.events[0];
  const startAt = start?.atMs ?? 0;
  const names = game.players.map((p) => p.name.trim()).join('|');
  const fin = game.events[game.events.length - 1];
  const finSeq = fin?.seq ?? game.events.length;
  return `${startAt}:${names}:${finSeq}`;
}

export function buildArchiveEntry(game: GameState, savedAtMs = Date.now()): ArchivedReplayEntry {
  const cleanGame = game.status === 'finished' ? game : stripBagSecretsFromGame(game);
  const ranking = cleanGame.result?.ranking ?? [];
  const top = ranking[0];
  const tied = ranking.filter((r) => top && r.rank === top.rank);
  const playerMap = new Map(cleanGame.players.map((p) => [p.id, p.name]));
  const winnerName =
    tied.length > 1
      ? tied.map((r) => playerMap.get(r.playerId) ?? 'Player').join(' & ')
      : top
        ? (playerMap.get(top.playerId) ?? null)
        : null;

  return {
    id: buildReplayFingerprint(cleanGame),
    savedAtMs,
    playerNames: cleanGame.players.map((p) => p.name),
    winnerName,
    topScore: top ? top.score : null,
    tileSetName: cleanGame.settings.tileSet.name,
    direction: cleanGame.settings.tileSet.direction,
    turnCount: cleanGame.turnNumber,
    eventCount: cleanGame.events.length,
    game: cleanGame,
  };
}

export function loadArchivedReplays(): ArchivedReplayEntry[] {
  try {
    const raw = window.localStorage.getItem(GAME_HISTORY_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ArchivedReplayEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ArchivedReplayEntry).id === 'string' &&
        typeof (item as ArchivedReplayEntry).savedAtMs === 'number' &&
        Array.isArray((item as ArchivedReplayEntry).playerNames) &&
        Boolean((item as ArchivedReplayEntry).game?.events?.length),
    );
  } catch {
    return [];
  }
}

function persistArchivedReplays(entries: ArchivedReplayEntry[]): ArchivedReplayEntry[] {
  let trimmed = entries.slice(0, MAX_ARCHIVED_REPLAYS);
  while (trimmed.length >= 0) {
    try {
      window.localStorage.setItem(GAME_HISTORY_STORAGE, JSON.stringify(trimmed));
      return trimmed;
    } catch {
      if (trimmed.length <= 1) {
        return trimmed;
      }
      trimmed = trimmed.slice(0, trimmed.length - 1);
    }
  }
  return trimmed;
}

export function archiveFinishedGame(game: GameState): ArchivedReplayEntry[] {
  if (game.status !== 'finished' || game.events.length === 0) {
    return loadArchivedReplays();
  }
  const existing = loadArchivedReplays();
  const nextEntry = buildArchiveEntry(game);
  const existingMatch = existing.find((e) => e.id === nextEntry.id);
  const resolvedEntry = existingMatch
    ? {...nextEntry, savedAtMs: existingMatch.savedAtMs}
    : nextEntry;
  const filtered = existing.filter((e) => e.id !== nextEntry.id);
  const next = [resolvedEntry, ...filtered].slice(0, MAX_ARCHIVED_REPLAYS);
  return persistArchivedReplays(next);
}

export function deleteArchivedReplay(id: string): ArchivedReplayEntry[] {
  const next = loadArchivedReplays().filter((e) => e.id !== id);
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(GAME_HISTORY_STORAGE);
    } else {
      window.localStorage.setItem(GAME_HISTORY_STORAGE, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearArchivedReplays(): void {
  try {
    window.localStorage.removeItem(GAME_HISTORY_STORAGE);
  } catch {
    // ignore storage errors
  }
}
