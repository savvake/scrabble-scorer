import crypto from 'crypto';
import type Database from 'better-sqlite3';
import express, {type Request, type Response, type Router} from 'express';
import {getTileSetTotals, MAX_TILESET_JSON_BYTES, validateTileSetInput} from '../engine/tileset.ts';
import type {TileSet, TileSetRecord, TileSetSummary} from '../engine/types.ts';
import {BUILTIN_OWNER_HASH} from './db.ts';
import {SlidingWindowLimiter} from './rateLimit.ts';

export interface TileSetServiceOptions {
  maxTileSets?: number;
  maxTileSetsPerOwner?: number;
  skipRateLimit?: boolean;
}

interface TileSetRow {
  id: string;
  name: string;
  locale: string;
  direction: 'ltr' | 'rtl';
  json: string;
  owner_key_hash: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function hashSecret(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

export class TileSetService {
  private db: Database.Database;
  private maxTileSets: number;
  private maxTileSetsPerOwner: number;

  constructor(db: Database.Database, options: TileSetServiceOptions = {}) {
    this.db = db;
    this.maxTileSets = options.maxTileSets ?? 500;
    this.maxTileSetsPerOwner = options.maxTileSetsPerOwner ?? 50;
  }

  private toRecord(row: TileSetRow, ownerKeyHash: string | null): TileSetRecord {
    const parsed = JSON.parse(row.json) as TileSet;
    return {
      ...parsed,
      id: row.id,
      builtIn: row.owner_key_hash === BUILTIN_OWNER_HASH || Boolean(parsed.builtIn),
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canEdit:
        Boolean(ownerKeyHash) &&
        row.owner_key_hash !== BUILTIN_OWNER_HASH &&
        row.owner_key_hash === ownerKeyHash,
    };
  }

  list(query: {locale?: string; q?: string}, ownerKey: string | null): TileSetSummary[] {
    const ownerHash = ownerKey ? hashSecret(ownerKey) : null;
    const rows = this.db
      .prepare('SELECT * FROM tile_sets ORDER BY (owner_key_hash = ?) DESC, updated_at DESC')
      .all(BUILTIN_OWNER_HASH) as TileSetRow[];

    const localeFilter = query.locale?.trim().toLowerCase() ?? '';
    const qFilter = query.q?.trim().toLowerCase() ?? '';

    const out: TileSetSummary[] = [];
    for (const row of rows) {
      if (localeFilter && row.locale.toLowerCase() !== localeFilter) continue;
      if (
        qFilter &&
        !row.name.toLowerCase().includes(qFilter) &&
        !row.locale.toLowerCase().includes(qFilter)
      ) {
        continue;
      }
      const parsed = JSON.parse(row.json) as TileSet;
      const totals = getTileSetTotals(parsed);
      out.push({
        id: row.id,
        name: row.name,
        locale: row.locale,
        direction: row.direction,
        tileCount: totals.tileCount,
        totalPoints: totals.totalPoints,
        blanks: parsed.blanks,
        rackSize: parsed.rackSize,
        bingoBonus: parsed.bingoBonus,
        builtIn: row.owner_key_hash === BUILTIN_OWNER_HASH,
        revision: row.revision,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        canEdit:
          Boolean(ownerHash) &&
          row.owner_key_hash !== BUILTIN_OWNER_HASH &&
          row.owner_key_hash === ownerHash,
      });
    }
    return out;
  }

  getById(id: string, ownerKey: string | null): TileSetRecord | null {
    const row = this.db.prepare('SELECT * FROM tile_sets WHERE id = ?').get(id) as
      TileSetRow | undefined;
    if (!row) return null;
    const ownerHash = ownerKey ? hashSecret(ownerKey) : null;
    return this.toRecord(row, ownerHash);
  }

  getRawTileSet(id: string): TileSet | null {
    const row = this.db
      .prepare('SELECT json, id, owner_key_hash FROM tile_sets WHERE id = ?')
      .get(id) as Pick<TileSetRow, 'json' | 'id' | 'owner_key_hash'> | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.json) as TileSet;
    return {
      ...parsed,
      id: row.id,
      builtIn: row.owner_key_hash === BUILTIN_OWNER_HASH,
    };
  }

  create(
    rawBody: unknown,
    ownerKey: string,
    nowMs = Date.now(),
  ):
    | {ok: true; status: 201; record: TileSetRecord}
    | {
        ok: false;
        status: number;
        error: string;
        fieldErrors?: Record<string, string>;
        current?: TileSetRecord;
      } {
    const ownerHash = hashSecret(ownerKey);

    const rawId =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? (rawBody as {id?: unknown}).id
        : undefined;
    const requestedId =
      typeof rawId === 'string' && UUID_REGEX.test(rawId.trim())
        ? rawId.trim().toLowerCase()
        : null;

    if (requestedId) {
      const existing = this.db.prepare('SELECT * FROM tile_sets WHERE id = ?').get(requestedId) as
        TileSetRow | undefined;
      if (existing) {
        return {
          ok: false,
          status: 409,
          error: 'Tile set already exists.',
          current: this.toRecord(existing, ownerHash),
        };
      }
    }

    const totalRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM tile_sets').get() as {
      cnt: number;
    };
    if (totalRow.cnt >= this.maxTileSets) {
      return {ok: false, status: 429, error: 'Tile set library limit reached.'};
    }
    const ownerRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM tile_sets WHERE owner_key_hash = ?')
      .get(ownerHash) as {cnt: number};
    if (ownerRow.cnt >= this.maxTileSetsPerOwner) {
      return {ok: false, status: 429, error: 'Per-owner tile set limit reached.'};
    }

    const id = requestedId ?? crypto.randomUUID();
    const validated = validateTileSetInput(rawBody, {idOverride: id, builtIn: false});
    if (!validated.ok) {
      return {
        ok: false,
        status: 400,
        error: validated.message,
        fieldErrors: validated.fieldErrors,
      };
    }

    const ts = validated.tileSet;
    this.db
      .prepare(
        `INSERT INTO tile_sets (id, name, locale, direction, json, owner_key_hash, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(ts.id, ts.name, ts.locale, ts.direction, JSON.stringify(ts), ownerHash, nowMs, nowMs);

    const created = this.getById(ts.id, ownerKey)!;
    return {ok: true, status: 201, record: created};
  }

  update(
    id: string,
    rawBody: unknown,
    ownerKey: string,
    expectedRevision: number,
    nowMs = Date.now(),
  ):
    | {ok: true; status: 200; record: TileSetRecord}
    | {
        ok: false;
        status: number;
        error: string;
        fieldErrors?: Record<string, string>;
        current?: TileSetRecord;
      } {
    const row = this.db.prepare('SELECT * FROM tile_sets WHERE id = ?').get(id) as
      TileSetRow | undefined;
    if (!row) {
      return {ok: false, status: 404, error: 'Tile set not found.'};
    }
    const ownerHash = hashSecret(ownerKey);
    if (row.owner_key_hash === BUILTIN_OWNER_HASH || row.owner_key_hash !== ownerHash) {
      return {ok: false, status: 403, error: 'You do not have permission to edit this tile set.'};
    }
    if (row.revision !== expectedRevision) {
      return {
        ok: false,
        status: 409,
        error: 'Tile set was modified elsewhere. Reload and retry.',
        current: this.toRecord(row, ownerHash),
      };
    }

    const validated = validateTileSetInput(rawBody, {idOverride: id, builtIn: false});
    if (!validated.ok) {
      return {
        ok: false,
        status: 400,
        error: validated.message,
        fieldErrors: validated.fieldErrors,
      };
    }

    const ts = validated.tileSet;
    const nextRevision = row.revision + 1;
    this.db
      .prepare(
        `UPDATE tile_sets
         SET name = ?, locale = ?, direction = ?, json = ?, revision = ?, updated_at = ?
         WHERE id = ? AND revision = ?`,
      )
      .run(
        ts.name,
        ts.locale,
        ts.direction,
        JSON.stringify(ts),
        nextRevision,
        nowMs,
        id,
        expectedRevision,
      );

    const updated = this.getById(id, ownerKey)!;
    return {ok: true, status: 200, record: updated};
  }

  delete(id: string, ownerKey: string): {ok: true} | {ok: false; status: number; error: string} {
    const row = this.db.prepare('SELECT * FROM tile_sets WHERE id = ?').get(id) as
      TileSetRow | undefined;
    if (!row) {
      return {ok: false, status: 404, error: 'Tile set not found.'};
    }
    const ownerHash = hashSecret(ownerKey);
    if (row.owner_key_hash === BUILTIN_OWNER_HASH || row.owner_key_hash !== ownerHash) {
      return {ok: false, status: 403, error: 'You do not have permission to delete this tile set.'};
    }
    this.db.prepare('DELETE FROM tile_sets WHERE id = ?').run(id);
    return {ok: true};
  }
}

function getOwnerKeyHeader(req: Request): string | null {
  const val = req.header('X-Owner-Key')?.trim();
  return val && val.length >= 8 && val.length <= 256 ? val : null;
}

export function createTileSetsRouter(
  service: TileSetService,
  options: TileSetServiceOptions = {},
): Router {
  const router = express.Router();
  const limiter = new SlidingWindowLimiter();

  router.use((req, res, next) => {
    const len = Number(req.headers['content-length'] ?? 0);
    if (len > MAX_TILESET_JSON_BYTES) {
      res.status(413).json({error: 'Payload exceeds 32 KB limit.'});
      return;
    }
    next();
  });

  router.use(
    express.json({
      limit: `${MAX_TILESET_JSON_BYTES}b`,
    }),
  );

  // Handle body-parser PayloadTooLargeError
  router.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as {type?: string}).type === 'entity.too.large'
    ) {
      res.status(413).json({error: 'Payload exceeds 32 KB limit.'});
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({error: 'Malformed JSON body.'});
      return;
    }
    next(err);
  });

  router.get('/', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    const locale = typeof req.query.locale === 'string' ? req.query.locale : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json(service.list({locale, q}, ownerKey));
  });

  router.get('/:id', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    const found = service.getById(req.params.id, ownerKey);
    if (!found) {
      res.status(404).json({error: 'Tile set not found.'});
      return;
    }
    res.json(found);
  });

  router.post('/', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    if (!ownerKey) {
      res.status(403).json({error: 'Missing X-Owner-Key header.'});
      return;
    }
    if (!options.skipRateLimit) {
      const ip = req.ip || 'unknown';
      if (!limiter.check(`ts-write:${ip}`, 10, 60_000)) {
        res.status(429).json({error: 'Too many tile set updates. Please wait a minute.'});
        return;
      }
    }
    const result = service.create(req.body, ownerKey);
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        fieldErrors: result.fieldErrors,
        current: result.current,
      });
      return;
    }
    res.status(201).json(result.record);
  });

  router.put('/:id', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    if (!ownerKey) {
      res.status(403).json({error: 'Missing X-Owner-Key header.'});
      return;
    }
    if (!options.skipRateLimit) {
      const ip = req.ip || 'unknown';
      if (!limiter.check(`ts-write:${ip}`, 10, 60_000)) {
        res.status(429).json({error: 'Too many tile set updates. Please wait a minute.'});
        return;
      }
    }
    const ifMatchRaw = req.header('If-Match')?.replace(/^"|"$/g, '').trim();
    const expectedRevision = ifMatchRaw ? Number(ifMatchRaw) : NaN;
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      res.status(409).json({error: 'Missing or invalid If-Match revision header.'});
      return;
    }

    const result = service.update(req.params.id, req.body, ownerKey, expectedRevision);
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        fieldErrors: result.fieldErrors,
        current: result.current,
      });
      return;
    }
    res.json(result.record);
  });

  router.delete('/:id', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    if (!ownerKey) {
      res.status(403).json({error: 'Missing X-Owner-Key header.'});
      return;
    }
    if (!options.skipRateLimit) {
      const ip = req.ip || 'unknown';
      if (!limiter.check(`ts-write:${ip}`, 10, 60_000)) {
        res.status(429).json({error: 'Too many tile set updates. Please wait a minute.'});
        return;
      }
    }
    const result = service.delete(req.params.id, ownerKey);
    if (!result.ok) {
      res.status(result.status).json({error: result.error});
      return;
    }
    res.json({ok: true});
  });

  return router;
}
