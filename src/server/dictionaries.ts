import crypto from 'crypto';
import zlib from 'zlib';
import type Database from 'better-sqlite3';
import express, {type Request, type Response, type Router} from 'express';
import {
  MAX_DICTIONARY_BYTES,
  MAX_DICTIONARY_WORDS,
  normalizeDictionaryWord,
  parseWordListText,
  type ParsedWordListResult,
} from '../engine/dictionary.ts';
import {isValidLocale, stripBidiAndControlChars} from '../engine/text.ts';
import type {DictionaryMeta, DictionarySummary, TileSet} from '../engine/types.ts';
import {BUILTIN_OWNER_HASH} from './db.ts';
import {SlidingWindowLimiter} from './rateLimit.ts';
import {hashSecret} from './tilesets.ts';

export interface DictionaryServiceOptions {
  maxDictionaries?: number;
  maxDictionariesPerOwner?: number;
  skipRateLimit?: boolean;
}

interface DictionaryRow {
  id: string;
  name: string;
  locale: string;
  word_count: number;
  owner_key_hash: string;
  words_gz: Buffer;
  created_at: number;
  updated_at: number;
}

interface DictionaryMetaRow {
  id: string;
  name: string;
  locale: string;
  word_count: number;
  owner_key_hash: string;
  created_at: number;
  updated_at: number;
}

export class DictionaryService {
  private db: Database.Database;
  private maxDictionaries: number;
  private maxDictionariesPerOwner: number;
  private wordsCache = new Map<string, Set<string>>();

  constructor(db: Database.Database, options: DictionaryServiceOptions = {}) {
    this.db = db;
    this.maxDictionaries = options.maxDictionaries ?? 200;
    this.maxDictionariesPerOwner = options.maxDictionariesPerOwner ?? 20;
  }

  private toSummary(row: DictionaryMetaRow, ownerKeyHash: string | null): DictionarySummary {
    return {
      id: row.id,
      name: row.name,
      locale: row.locale,
      wordCount: row.word_count,
      builtIn: row.owner_key_hash === BUILTIN_OWNER_HASH,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      canDelete:
        Boolean(ownerKeyHash) &&
        row.owner_key_hash !== BUILTIN_OWNER_HASH &&
        row.owner_key_hash === ownerKeyHash,
    };
  }

  list(query: {locale?: string; q?: string}, ownerKey: string | null): DictionarySummary[] {
    const ownerHash = ownerKey ? hashSecret(ownerKey) : null;
    const rows = this.db
      .prepare(
        `SELECT id, name, locale, word_count, owner_key_hash, created_at, updated_at
         FROM dictionaries
         ORDER BY (owner_key_hash = ?) DESC, updated_at DESC`,
      )
      .all(BUILTIN_OWNER_HASH) as DictionaryMetaRow[];

    const localeFilter = query.locale?.trim().toLowerCase() ?? '';
    const qFilter = query.q?.trim().toLowerCase() ?? '';

    const out: DictionarySummary[] = [];
    for (const row of rows) {
      if (localeFilter && row.locale.toLowerCase() !== localeFilter) continue;
      if (
        qFilter &&
        !row.name.toLowerCase().includes(qFilter) &&
        !row.locale.toLowerCase().includes(qFilter)
      ) {
        continue;
      }
      out.push(this.toSummary(row, ownerHash));
    }
    return out;
  }

  getMeta(id: string): DictionaryMeta | null {
    const row = this.db
      .prepare('SELECT id, name, locale, word_count, owner_key_hash FROM dictionaries WHERE id = ?')
      .get(id) as
      | Pick<DictionaryMetaRow, 'id' | 'name' | 'locale' | 'word_count' | 'owner_key_hash'>
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      locale: row.locale,
      wordCount: row.word_count,
      builtIn: row.owner_key_hash === BUILTIN_OWNER_HASH,
    };
  }

  getWordsSet(id: string): Set<string> | null {
    const cached = this.wordsCache.get(id);
    if (cached) return cached;

    const row = this.db
      .prepare('SELECT id, locale, words_gz FROM dictionaries WHERE id = ?')
      .get(id) as Pick<DictionaryRow, 'id' | 'locale' | 'words_gz'> | undefined;
    if (!row) return null;

    const text = zlib.gunzipSync(row.words_gz).toString('utf8');
    const set = new Set<string>();
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const w = line.trim();
      if (w.length > 0) set.add(w);
    }

    if (this.wordsCache.size >= 24) {
      for (const k of this.wordsCache.keys()) {
        if (k !== 'builtin-en-wespa') {
          this.wordsCache.delete(k);
          break;
        }
      }
    }
    this.wordsCache.set(id, set);
    return set;
  }

  create(
    rawBody: unknown,
    ownerKey: string,
    tileSetForCheck?: Pick<TileSet, 'tiles' | 'locale'>,
    nowMs = Date.now(),
  ):
    | {
        ok: true;
        status: 201;
        record: DictionarySummary;
        diagnostics: Omit<ParsedWordListResult, 'words'>;
      }
    | {ok: false; status: number; error: string; fieldErrors?: Record<string, string>} {
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return {ok: false, status: 400, error: 'Invalid dictionary payload.'};
    }
    const body = rawBody as {
      id?: unknown;
      name?: unknown;
      locale?: unknown;
      rawText?: unknown;
      words?: unknown;
    };

    const name = typeof body.name === 'string' ? stripBidiAndControlChars(body.name) : '';
    const locale = typeof body.locale === 'string' ? stripBidiAndControlChars(body.locale) : '';
    const fieldErrors: Record<string, string> = {};
    if (!name || name.length > 80) {
      fieldErrors.name = 'Name must be between 1 and 80 characters.';
    }
    if (!locale || !isValidLocale(locale)) {
      fieldErrors.locale = 'Enter a valid language code (for example en, ar, fr).';
    }

    let rawText = '';
    if (typeof body.rawText === 'string') {
      rawText = body.rawText;
    } else if (Array.isArray(body.words)) {
      rawText = body.words.filter((w): w is string => typeof w === 'string').join('\n');
    } else {
      fieldErrors.rawText = 'Provide a word list text file.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return {
        ok: false,
        status: 400,
        error: Object.values(fieldErrors)[0] ?? 'Validation failed.',
        fieldErrors,
      };
    }

    const ownerHash = hashSecret(ownerKey);
    const totalRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM dictionaries').get() as {
      cnt: number;
    };
    if (totalRow.cnt >= this.maxDictionaries) {
      return {ok: false, status: 429, error: 'Dictionary library limit reached.'};
    }
    const ownerRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM dictionaries WHERE owner_key_hash = ?')
      .get(ownerHash) as {cnt: number};
    if (ownerRow.cnt >= this.maxDictionariesPerOwner) {
      return {ok: false, status: 429, error: 'Per-owner dictionary limit reached.'};
    }

    const parsed = parseWordListText(rawText, locale, tileSetForCheck);
    if (parsed.words.length === 0) {
      return {
        ok: false,
        status: 400,
        error: 'No valid words (2+ letters) were found in the uploaded file.',
        fieldErrors: {rawText: 'No valid words (2+ letters) were found.'},
      };
    }
    if (parsed.words.length > MAX_DICTIONARY_WORDS) {
      return {
        ok: false,
        status: 400,
        error: `Dictionary exceeds the ${MAX_DICTIONARY_WORDS.toLocaleString()} word limit.`,
        fieldErrors: {rawText: 'Too many words in dictionary.'},
      };
    }

    const requestedId =
      typeof body.id === 'string' &&
      /^[a-z0-9-]{4,64}$/i.test(body.id.trim()) &&
      body.id.trim() !== 'builtin-en-wespa'
        ? body.id.trim().toLowerCase()
        : null;
    const id = requestedId ?? `dict-${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT id FROM dictionaries WHERE id = ?').get(id) as
      {id: string} | undefined;
    if (existing) {
      return {ok: false, status: 409, error: 'A dictionary with this ID already exists.'};
    }

    const wordsGz = zlib.gzipSync(Buffer.from(parsed.words.join('\n'), 'utf8'));
    this.db
      .prepare(
        `INSERT INTO dictionaries (
          id, name, locale, word_count, owner_key_hash, words_gz, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, locale, parsed.words.length, ownerHash, wordsGz, nowMs, nowMs);

    this.wordsCache.set(id, new Set(parsed.words));

    const record: DictionarySummary = {
      id,
      name,
      locale,
      wordCount: parsed.words.length,
      builtIn: false,
      createdAt: nowMs,
      updatedAt: nowMs,
      canDelete: true,
    };

    return {
      ok: true,
      status: 201,
      record,
      diagnostics: {
        totalLines: parsed.totalLines,
        duplicatesRemoved: parsed.duplicatesRemoved,
        ignoredLines: parsed.ignoredLines,
        unknownCharExamples: parsed.unknownCharExamples,
      },
    };
  }

  checkWord(
    id: string,
    rawWord: string,
  ):
    | {ok: true; word: string; normalized: string; valid: boolean; locale: string}
    | {ok: false; status: number; error: string} {
    const meta = this.getMeta(id);
    if (!meta) {
      return {ok: false, status: 404, error: 'Dictionary not found.'};
    }
    const words = this.getWordsSet(id);
    if (!words) {
      return {ok: false, status: 404, error: 'Dictionary words could not be loaded.'};
    }
    const normalized = normalizeDictionaryWord(rawWord, meta.locale);
    return {
      ok: true,
      word: rawWord.trim(),
      normalized,
      valid: normalized.length >= 2 && words.has(normalized),
      locale: meta.locale,
    };
  }

  delete(id: string, ownerKey: string): {ok: true} | {ok: false; status: number; error: string} {
    const row = this.db
      .prepare('SELECT id, owner_key_hash FROM dictionaries WHERE id = ?')
      .get(id) as Pick<DictionaryMetaRow, 'id' | 'owner_key_hash'> | undefined;
    if (!row) {
      return {ok: false, status: 404, error: 'Dictionary not found.'};
    }
    const ownerHash = hashSecret(ownerKey);
    if (row.owner_key_hash === BUILTIN_OWNER_HASH || row.owner_key_hash !== ownerHash) {
      return {
        ok: false,
        status: 403,
        error: 'You do not have permission to delete this dictionary.',
      };
    }
    this.db.prepare('DELETE FROM dictionaries WHERE id = ?').run(id);
    this.wordsCache.delete(id);
    return {ok: true};
  }
}

function getOwnerKeyHeader(req: Request): string | null {
  const val = req.header('X-Owner-Key')?.trim();
  return val && val.length >= 8 && val.length <= 256 ? val : null;
}

export function createDictionariesRouter(
  service: DictionaryService,
  options: DictionaryServiceOptions = {},
): Router {
  const router = express.Router();
  const limiter = new SlidingWindowLimiter();

  router.use((req, res, next) => {
    const len = Number(req.headers['content-length'] ?? 0);
    if (len > MAX_DICTIONARY_BYTES) {
      res.status(413).json({error: 'Dictionary payload exceeds 10 MB limit.'});
      return;
    }
    next();
  });

  router.use(
    express.json({
      limit: `${MAX_DICTIONARY_BYTES}b`,
    }),
  );

  router.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as {type?: string}).type === 'entity.too.large'
    ) {
      res.status(413).json({error: 'Dictionary payload exceeds 10 MB limit.'});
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

  router.post('/', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    if (!ownerKey) {
      res.status(403).json({error: 'Missing X-Owner-Key header.'});
      return;
    }
    if (!options.skipRateLimit) {
      const ip = req.ip || 'unknown';
      if (!limiter.check(`dict-write:${ip}`, 10, 60_000)) {
        res.status(429).json({error: 'Too many dictionary uploads. Please wait a minute.'});
        return;
      }
    }
    const result = service.create(req.body, ownerKey);
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        fieldErrors: result.fieldErrors,
      });
      return;
    }
    res.status(201).json({
      ...result.record,
      diagnostics: result.diagnostics,
    });
  });

  router.post('/:id/check', (req, res) => {
    const word =
      req.body &&
      typeof req.body === 'object' &&
      typeof (req.body as {word?: unknown}).word === 'string'
        ? (req.body as {word: string}).word
        : '';
    if (!word.trim()) {
      res.status(400).json({error: 'Enter a word to check.'});
      return;
    }
    const result = service.checkWord(req.params.id, word);
    if (!result.ok) {
      res.status(result.status).json({error: result.error});
      return;
    }
    res.json({
      word: result.word,
      normalized: result.normalized,
      valid: result.valid,
      locale: result.locale,
    });
  });

  router.delete('/:id', (req, res) => {
    const ownerKey = getOwnerKeyHeader(req);
    if (!ownerKey) {
      res.status(403).json({error: 'Missing X-Owner-Key header.'});
      return;
    }
    if (!options.skipRateLimit) {
      const ip = req.ip || 'unknown';
      if (!limiter.check(`dict-write:${ip}`, 10, 60_000)) {
        res.status(429).json({error: 'Too many dictionary updates. Please wait a minute.'});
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
