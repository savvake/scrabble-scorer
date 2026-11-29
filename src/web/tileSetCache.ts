import {validateTileSetInput} from '../engine/tileset.ts';
import type {TileSet} from '../engine/types.ts';

export const TILE_SET_CACHE_STORAGE = 'scrabble.tileSetCache.v1';
export const MAX_CACHED_TILE_SETS = 50;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface CachedTileSetEntry {
  tileSet: TileSet;
  cachedAt: number;
}

export function isValidTileSetUuid(id: string): boolean {
  return UUID_REGEX.test(id.trim());
}

export function isBuiltInTileSet(tileSet: Pick<TileSet, 'id' | 'builtIn'>): boolean {
  return (
    tileSet.builtIn === true || tileSet.id === 'builtin-en-100' || tileSet.id === 'builtin-ar-100'
  );
}

function readRawEntries(): CachedTileSetEntry[] {
  try {
    const raw = window.localStorage.getItem(TILE_SET_CACHE_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    const byId = new Map<string, CachedTileSetEntry>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const candidate = item as {tileSet?: unknown; cachedAt?: unknown};
      if (!candidate.tileSet || typeof candidate.tileSet !== 'object') continue;
      const rawTileSet = candidate.tileSet as {id?: unknown; builtIn?: unknown};
      const rawId = typeof rawTileSet.id === 'string' ? rawTileSet.id.trim() : '';
      if (!rawId || !isValidTileSetUuid(rawId)) continue;
      if (isBuiltInTileSet({id: rawId, builtIn: rawTileSet.builtIn === true})) continue;

      const validated = validateTileSetInput(candidate.tileSet, {
        idOverride: rawId,
        builtIn: false,
      });
      if (!validated.ok) continue;

      const cachedAt =
        typeof candidate.cachedAt === 'number' && Number.isFinite(candidate.cachedAt)
          ? candidate.cachedAt
          : 0;
      const existing = byId.get(validated.tileSet.id);
      if (!existing || cachedAt >= existing.cachedAt) {
        byId.set(validated.tileSet.id, {tileSet: validated.tileSet, cachedAt});
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => b.cachedAt - a.cachedAt)
      .slice(0, MAX_CACHED_TILE_SETS);
  } catch {
    return [];
  }
}

function persistEntries(entries: CachedTileSetEntry[]): boolean {
  const sorted = [...entries]
    .sort((a, b) => b.cachedAt - a.cachedAt)
    .slice(0, MAX_CACHED_TILE_SETS);

  if (sorted.length === 0) {
    try {
      window.localStorage.removeItem(TILE_SET_CACHE_STORAGE);
      return true;
    } catch {
      return false;
    }
  }

  let candidate = sorted;
  while (candidate.length > 0) {
    try {
      window.localStorage.setItem(TILE_SET_CACHE_STORAGE, JSON.stringify(candidate));
      return true;
    } catch {
      // Storage quota exceeded: evict oldest half and retry
      const nextLen = candidate.length === 1 ? 0 : Math.ceil(candidate.length / 2);
      candidate = candidate.slice(0, nextLen);
    }
  }
  return false;
}

export function loadCachedTileSets(): TileSet[] {
  return readRawEntries().map((entry) => entry.tileSet);
}

export function getCachedTileSet(id: string): TileSet | null {
  const target = id.trim();
  if (!target) return null;
  return loadCachedTileSets().find((ts) => ts.id === target) ?? null;
}

export function cacheTileSet(raw: TileSet, nowMs = Date.now()): TileSet | null {
  if (!raw || isBuiltInTileSet(raw)) return null;
  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!rawId || !isValidTileSetUuid(rawId)) return null;

  const validated = validateTileSetInput(raw, {idOverride: rawId, builtIn: false});
  if (!validated.ok) return null;

  const current = readRawEntries().filter((entry) => entry.tileSet.id !== validated.tileSet.id);
  const next: CachedTileSetEntry[] = [
    {tileSet: validated.tileSet, cachedAt: nowMs},
    ...current,
  ].slice(0, MAX_CACHED_TILE_SETS);

  persistEntries(next);
  return validated.tileSet;
}

export function removeCachedTileSet(id: string): void {
  const target = id.trim();
  if (!target) return;
  const current = readRawEntries();
  const next = current.filter((entry) => entry.tileSet.id !== target);
  if (next.length !== current.length) {
    persistEntries(next);
  }
}
