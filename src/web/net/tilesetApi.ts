import type {TileSet, TileSetRecord, TileSetSummary} from '../../engine/types.ts';
import {getOrCreateOwnerKey} from '../ownerKey.ts';
import {STRINGS} from '../strings.ts';
import {
  cacheTileSet,
  getCachedTileSet,
  isValidTileSetUuid,
  loadCachedTileSets,
  removeCachedTileSet,
} from '../tileSetCache.ts';

export class TileSetConflictError extends Error {
  current?: TileSetRecord;
  constructor(message: string, current?: TileSetRecord) {
    super(message);
    this.current = current;
  }
}

export class TileSetValidationError extends Error {
  fieldErrors: Record<string, string>;
  constructor(message: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.fieldErrors = fieldErrors;
  }
}

export class TileSetRateLimitError extends Error {}

export interface TileSetSyncResult {
  sets: TileSetSummary[];
  restoredCount: number;
  syncWarning: string | null;
}

export async function listTileSets(query?: {
  locale?: string;
  q?: string;
}): Promise<TileSetSummary[]> {
  const params = new URLSearchParams();
  if (query?.locale) params.set('locale', query.locale);
  if (query?.q) params.set('q', query.q);
  const qs = params.toString();
  const res = await fetch(`/api/tilesets${qs ? `?${qs}` : ''}`, {
    headers: {'X-Owner-Key': getOrCreateOwnerKey()},
  });
  if (!res.ok) throw new Error('Failed to load tile sets.');
  return (await res.json()) as TileSetSummary[];
}

async function fetchTileSetFromServer(id: string): Promise<Response> {
  return fetch(`/api/tilesets/${encodeURIComponent(id)}`, {
    headers: {'X-Owner-Key': getOrCreateOwnerKey()},
  });
}

export async function getTileSet(id: string): Promise<TileSetRecord> {
  const res = await fetchTileSetFromServer(id);
  if (res.ok) {
    const rec = (await res.json()) as TileSetRecord;
    if (!rec.builtIn) {
      cacheTileSet(rec);
    }
    return rec;
  }

  if (res.status === 404) {
    const cached = getCachedTileSet(id);
    if (cached) {
      try {
        const restored = await createTileSet(
          {
            name: cached.name,
            locale: cached.locale,
            direction: cached.direction,
            tiles: cached.tiles,
            blanks: cached.blanks,
            rackSize: cached.rackSize,
            bingoBonus: cached.bingoBonus,
          },
          isValidTileSetUuid(cached.id) ? {id: cached.id} : undefined,
        );
        if (restored.id !== cached.id) {
          removeCachedTileSet(cached.id);
        }
        return restored;
      } catch (err) {
        if (err instanceof TileSetConflictError) {
          if (err.current) {
            if (!err.current.builtIn) cacheTileSet(err.current);
            return err.current;
          }
          const retry = await fetchTileSetFromServer(id);
          if (retry.ok) {
            const rec = (await retry.json()) as TileSetRecord;
            if (!rec.builtIn) cacheTileSet(rec);
            return rec;
          }
        }
      }
    }
  }

  throw new Error('Tile set not found.');
}

export async function createTileSet(
  payload: Omit<TileSet, 'id' | 'version' | 'builtIn'>,
  options?: {id?: string},
): Promise<TileSetRecord> {
  const res = await fetch('/api/tilesets', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Owner-Key': getOrCreateOwnerKey(),
    },
    body: JSON.stringify({
      ...payload,
      ...(options?.id ? {id: options.id} : {}),
      version: 1,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    fieldErrors?: Record<string, string>;
    current?: TileSetRecord;
  } & TileSetRecord;
  if (!res.ok) {
    if (res.status === 409) {
      throw new TileSetConflictError(body.error ?? 'Tile set already exists.', body.current);
    }
    if (res.status === 400) {
      throw new TileSetValidationError(body.error ?? 'Validation error', body.fieldErrors);
    }
    if (res.status === 429) {
      throw new TileSetRateLimitError(
        body.error ?? 'Too many tile set updates. Please wait a minute.',
      );
    }
    throw new Error(body.error ?? 'Failed to save tile set.');
  }
  if (!body.builtIn) {
    cacheTileSet(body);
  }
  return body;
}

export async function updateTileSet(
  id: string,
  revision: number,
  payload: Omit<TileSet, 'id' | 'version' | 'builtIn'>,
): Promise<TileSetRecord> {
  const res = await fetch(`/api/tilesets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Owner-Key': getOrCreateOwnerKey(),
      'If-Match': String(revision),
    },
    body: JSON.stringify({...payload, version: 1}),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    fieldErrors?: Record<string, string>;
    current?: TileSetRecord;
  } & TileSetRecord;
  if (!res.ok) {
    if (res.status === 409) {
      throw new TileSetConflictError(
        body.error ?? 'Conflict: set was updated elsewhere.',
        body.current,
      );
    }
    if (res.status === 400) {
      throw new TileSetValidationError(body.error ?? 'Validation error', body.fieldErrors);
    }
    if (res.status === 429) {
      throw new TileSetRateLimitError(
        body.error ?? 'Too many tile set updates. Please wait a minute.',
      );
    }
    throw new Error(body.error ?? 'Failed to update tile set.');
  }
  if (!body.builtIn) {
    cacheTileSet(body);
  }
  return body;
}

export async function deleteTileSet(id: string): Promise<void> {
  const res = await fetch(`/api/tilesets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {'X-Owner-Key': getOrCreateOwnerKey()},
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error ?? 'Failed to delete tile set.');
  }
  removeCachedTileSet(id);
}

let inFlightRestore: Promise<TileSetSyncResult> | null = null;

export async function restoreMissingTileSets(
  serverSets: TileSetSummary[],
): Promise<TileSetSyncResult> {
  if (inFlightRestore) {
    return inFlightRestore;
  }

  const cached = loadCachedTileSets();
  if (cached.length === 0) {
    return {sets: serverSets, restoredCount: 0, syncWarning: null};
  }

  const serverIds = new Set(serverSets.map((s) => s.id));
  const missing = cached.filter((c) => !serverIds.has(c.id));
  if (missing.length === 0) {
    return {sets: serverSets, restoredCount: 0, syncWarning: null};
  }

  const run = (async (): Promise<TileSetSyncResult> => {
    let restoredCount = 0;
    let sawConflict = false;
    let syncWarning: string | null = null;

    for (const ts of missing) {
      try {
        const created = await createTileSet(
          {
            name: ts.name,
            locale: ts.locale,
            direction: ts.direction,
            tiles: ts.tiles,
            blanks: ts.blanks,
            rackSize: ts.rackSize,
            bingoBonus: ts.bingoBonus,
          },
          isValidTileSetUuid(ts.id) ? {id: ts.id} : undefined,
        );
        if (created.id !== ts.id) {
          removeCachedTileSet(ts.id);
        }
        restoredCount++;
      } catch (err) {
        if (err instanceof TileSetConflictError) {
          sawConflict = true;
          if (err.current && !err.current.builtIn) {
            cacheTileSet(err.current);
          }
          continue;
        }
        if (err instanceof TileSetRateLimitError) {
          syncWarning = STRINGS.tileSets.syncPartialWarning;
          break;
        }
        syncWarning = err instanceof Error ? err.message : STRINGS.tileSets.syncPartialWarning;
        break;
      }
    }

    let sets = serverSets;
    if (restoredCount > 0 || sawConflict) {
      try {
        sets = await listTileSets();
      } catch {
        // Keep previously loaded server list if refresh fails
      }
    }

    return {sets, restoredCount, syncWarning};
  })();

  inFlightRestore = run;
  try {
    return await run;
  } finally {
    if (inFlightRestore === run) {
      inFlightRestore = null;
    }
  }
}
