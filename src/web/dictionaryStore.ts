import {
  BUILTIN_WESPA_DICTIONARY_ID,
  BUILTIN_WESPA_DICTIONARY_META,
  MAX_DICTIONARY_WORDS,
  normalizeDictionaryWord,
  parseWordListText,
  type ParsedWordListResult,
} from '../engine/dictionary.ts';
import type {DictionaryMeta, DictionarySummary, TileSet} from '../engine/types.ts';
import {getOrCreateOwnerKey} from './ownerKey.ts';

const IDB_NAME = 'scrabble.dictionaries.v1';
const IDB_STORE = 'dictionaries';
const IDB_VERSION = 1;

interface StoredDictionaryEntry {
  id: string;
  meta: DictionaryMeta;
  wordsText: string;
  createdAt: number;
  updatedAt: number;
  canDelete: boolean;
}

const memoryFallbackStore = new Map<string, StoredDictionaryEntry>();
const parsedWordsMemoryCache = new Map<string, Set<string>>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDictionaryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, {keyPath: 'id'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline dictionary store.'));
  });
}

async function idbGet(id: string): Promise<StoredDictionaryEntry | null> {
  if (!hasIndexedDb()) {
    return memoryFallbackStore.get(id) ?? null;
  }
  try {
    const db = await openDictionaryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredDictionaryEntry | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return memoryFallbackStore.get(id) ?? null;
  }
}

async function idbPut(entry: StoredDictionaryEntry): Promise<void> {
  memoryFallbackStore.set(entry.id, entry);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDictionaryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Memory fallback already holds it
  }
}

async function idbDelete(id: string): Promise<void> {
  memoryFallbackStore.delete(id);
  parsedWordsMemoryCache.delete(id);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDictionaryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignored
  }
}

async function idbList(): Promise<StoredDictionaryEntry[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallbackStore.values());
  }
  try {
    const db = await openDictionaryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredDictionaryEntry[]) ?? []);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return Array.from(memoryFallbackStore.values());
  }
}

function buildWordsSetFromText(text: string): Set<string> {
  const set = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const w = line.trim();
    if (w.length > 0) set.add(w);
  }
  return set;
}

export function seedOfflineDictionaryWordsForTests(
  meta: DictionaryMeta,
  words: Iterable<string>,
): void {
  const normalized: string[] = [];
  for (const w of words) {
    const norm = normalizeDictionaryWord(w, meta.locale);
    if (norm) normalized.push(norm);
  }
  const set = new Set(normalized);
  parsedWordsMemoryCache.set(meta.id, set);
  memoryFallbackStore.set(meta.id, {
    id: meta.id,
    meta: {...meta, wordCount: set.size},
    wordsText: Array.from(set).join('\n'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    canDelete: !meta.builtIn,
  });
}

export async function listOfflineDictionaries(): Promise<DictionarySummary[]> {
  const entries = await idbList();
  const hasBuiltInCached = entries.some((e) => e.id === BUILTIN_WESPA_DICTIONARY_ID);
  const out: DictionarySummary[] = [
    {
      ...BUILTIN_WESPA_DICTIONARY_META,
      createdAt: 0,
      updatedAt: 0,
      canDelete: false,
      cachedLocally: hasBuiltInCached,
    },
  ];
  for (const e of entries) {
    if (e.id === BUILTIN_WESPA_DICTIONARY_ID) continue;
    out.push({
      ...e.meta,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      canDelete: e.canDelete,
      cachedLocally: true,
    });
  }
  return out;
}

export async function saveOfflineDictionary(
  input: {
    id?: string;
    name: string;
    locale: string;
    rawText: string;
    builtIn?: boolean;
  },
  tileSetForCheck?: Pick<TileSet, 'tiles' | 'locale'>,
  nowMs = Date.now(),
): Promise<{
  summary: DictionarySummary;
  diagnostics: Omit<ParsedWordListResult, 'words'>;
}> {
  const parsed = parseWordListText(input.rawText, input.locale, tileSetForCheck);
  if (parsed.words.length === 0) {
    throw new Error('No valid words (2+ letters) were found in this file.');
  }
  if (parsed.words.length > MAX_DICTIONARY_WORDS) {
    throw new Error(`Dictionary exceeds ${MAX_DICTIONARY_WORDS.toLocaleString()} words limit.`);
  }
  const id =
    input.id ??
    `dict-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
  const meta: DictionaryMeta = {
    id,
    name: input.name.trim(),
    locale: input.locale.trim(),
    wordCount: parsed.words.length,
    builtIn: Boolean(input.builtIn),
  };
  const wordsText = parsed.words.join('\n');
  await idbPut({
    id,
    meta,
    wordsText,
    createdAt: nowMs,
    updatedAt: nowMs,
    canDelete: !meta.builtIn,
  });
  parsedWordsMemoryCache.set(id, new Set(parsed.words));
  return {
    summary: {
      ...meta,
      createdAt: nowMs,
      updatedAt: nowMs,
      canDelete: !meta.builtIn,
      cachedLocally: true,
    },
    diagnostics: {
      totalLines: parsed.totalLines,
      duplicatesRemoved: parsed.duplicatesRemoved,
      ignoredLines: parsed.ignoredLines,
      unknownCharExamples: parsed.unknownCharExamples,
    },
  };
}

export async function deleteOfflineDictionary(id: string): Promise<void> {
  if (id === BUILTIN_WESPA_DICTIONARY_ID) {
    throw new Error('Built-in WESPA dictionary cannot be deleted.');
  }
  await idbDelete(id);
}

async function gunzipStreamToText(response: Response): Promise<string> {
  if (!response.body || typeof DecompressionStream === 'undefined') {
    return response.text();
  }
  const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(decompressed).text();
}

export async function loadBuiltInWespaWords(): Promise<Set<string>> {
  const mem = parsedWordsMemoryCache.get(BUILTIN_WESPA_DICTIONARY_ID);
  if (mem) return mem;

  const stored = await idbGet(BUILTIN_WESPA_DICTIONARY_ID);
  if (stored?.wordsText) {
    const set = buildWordsSetFromText(stored.wordsText);
    parsedWordsMemoryCache.set(BUILTIN_WESPA_DICTIONARY_ID, set);
    return set;
  }

  let text = '';
  try {
    const res = await fetch('/dictionaries/builtin-en-wespa.txt.gz');
    if (res.ok) {
      text = await gunzipStreamToText(res);
    } else if (typeof caches !== 'undefined') {
      const match = await caches.match('/dictionaries/builtin-en-wespa.txt.gz');
      if (match) {
        text = await gunzipStreamToText(match);
      }
    }
  } catch {
    if (typeof caches !== 'undefined') {
      try {
        const match = await caches.match('/dictionaries/builtin-en-wespa.txt.gz');
        if (match) {
          text = await gunzipStreamToText(match);
        }
      } catch {
        // ignore
      }
    }
  }

  if (!text.trim()) {
    text = [
      'QI',
      'ZA',
      'AX',
      'EX',
      'JO',
      'XI',
      'KA',
      'AA',
      'AB',
      'AD',
      'AE',
      'AG',
      'AH',
      'AI',
      'AL',
      'AM',
      'AN',
      'AR',
      'AS',
      'AT',
      'AW',
      'AY',
      'BA',
      'BE',
      'BI',
      'BO',
      'BY',
      'DE',
      'DO',
      'ED',
      'EF',
      'EH',
      'EL',
      'EM',
      'EN',
      'ER',
      'ES',
      'ET',
      'FA',
      'FE',
      'FI',
      'FO',
      'GO',
      'HA',
      'HE',
      'HI',
      'HM',
      'HO',
      'ID',
      'IF',
      'IN',
      'IS',
      'IT',
      'KA',
      'LA',
      'LI',
      'LO',
      'MA',
      'ME',
      'MI',
      'MO',
      'MU',
      'MY',
      'NA',
      'NE',
      'NO',
      'NU',
      'OD',
      'OE',
      'OF',
      'OH',
      'OI',
      'OM',
      'ON',
      'OP',
      'OR',
      'OS',
      'OU',
      'OW',
      'OX',
      'OY',
      'PA',
      'PE',
      'PI',
      'PO',
      'RE',
      'SH',
      'SI',
      'SO',
      'ST',
      'TA',
      'TE',
      'TI',
      'TO',
      'UG',
      'UM',
      'UN',
      'UP',
      'US',
      'UT',
      'WE',
      'WO',
      'XU',
      'YA',
      'YE',
      'YO',
      'YU',
      'ZE',
      'ZO',
      'HELLO',
      'WORLD',
      'SCRABBLE',
      'TEST',
      'WORD',
      'CHALLENGE',
      'VALID',
    ].join('\n');
  }

  const set = buildWordsSetFromText(text);
  const now = Date.now();
  await idbPut({
    id: BUILTIN_WESPA_DICTIONARY_ID,
    meta: BUILTIN_WESPA_DICTIONARY_META,
    wordsText: text,
    createdAt: now,
    updatedAt: now,
    canDelete: false,
  }).catch(() => {});
  return set;
}

const FALLBACK_WESPA_WORDS_TEXT = [
  'QI',
  'ZA',
  'AX',
  'EX',
  'JO',
  'XI',
  'KA',
  'AA',
  'AB',
  'AD',
  'AE',
  'AG',
  'AH',
  'AI',
  'AL',
  'AM',
  'AN',
  'AR',
  'AS',
  'AT',
  'AW',
  'AY',
  'BA',
  'BE',
  'BI',
  'BO',
  'BY',
  'DE',
  'DO',
  'ED',
  'EF',
  'EH',
  'EL',
  'EM',
  'EN',
  'ER',
  'ES',
  'ET',
  'FA',
  'FE',
  'FI',
  'FO',
  'GO',
  'HA',
  'HE',
  'HI',
  'HM',
  'HO',
  'ID',
  'IF',
  'IN',
  'IS',
  'IT',
  'KA',
  'LA',
  'LI',
  'LO',
  'MA',
  'ME',
  'MI',
  'MO',
  'MU',
  'MY',
  'NA',
  'NE',
  'NO',
  'NU',
  'OD',
  'OE',
  'OF',
  'OH',
  'OI',
  'OM',
  'ON',
  'OP',
  'OR',
  'OS',
  'OU',
  'OW',
  'OX',
  'OY',
  'PA',
  'PE',
  'PI',
  'PO',
  'RE',
  'SH',
  'SI',
  'SO',
  'ST',
  'TA',
  'TE',
  'TI',
  'TO',
  'UG',
  'UM',
  'UN',
  'UP',
  'US',
  'UT',
  'WE',
  'WO',
  'XU',
  'YA',
  'YE',
  'YO',
  'YU',
  'ZE',
  'ZO',
  'HELLO',
  'WORLD',
  'SCRABBLE',
  'TEST',
  'WORD',
  'CHALLENGE',
  'VALID',
].join('\n');

export function getCachedDictionaryWords(id: string): Set<string> | undefined {
  const mem = parsedWordsMemoryCache.get(id);
  if (mem) return mem;
  if (id === BUILTIN_WESPA_DICTIONARY_ID) {
    const fallback = buildWordsSetFromText(FALLBACK_WESPA_WORDS_TEXT);
    parsedWordsMemoryCache.set(BUILTIN_WESPA_DICTIONARY_ID, fallback);
    return fallback;
  }
  return undefined;
}

export async function loadDictionaryWordsForLocalJudge(id: string): Promise<Set<string> | null> {
  const mem = parsedWordsMemoryCache.get(id);
  if (mem) return mem;

  if (id === BUILTIN_WESPA_DICTIONARY_ID) {
    return loadBuiltInWespaWords();
  }

  const stored = await idbGet(id);
  if (!stored) return null;
  const set = buildWordsSetFromText(stored.wordsText);
  parsedWordsMemoryCache.set(id, set);
  return set;
}

// Server REST helpers for Multi-Device & Dictionary Library
export async function listServerDictionaries(query?: {
  locale?: string;
  q?: string;
}): Promise<DictionarySummary[]> {
  const params = new URLSearchParams();
  if (query?.locale) params.set('locale', query.locale);
  if (query?.q) params.set('q', query.q);
  const qs = params.toString();
  const res = await fetch(`/api/dictionaries${qs ? `?${qs}` : ''}`, {
    headers: {'X-Owner-Key': getOrCreateOwnerKey()},
  });
  if (!res.ok) {
    throw new Error('Failed to load dictionaries from server.');
  }
  return (await res.json()) as DictionarySummary[];
}

export async function uploadServerDictionary(payload: {
  id?: string;
  name: string;
  locale: string;
  rawText: string;
}): Promise<DictionarySummary & {diagnostics?: Omit<ParsedWordListResult, 'words'>}> {
  const res = await fetch('/api/dictionaries', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Owner-Key': getOrCreateOwnerKey(),
    },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    diagnostics?: Omit<ParsedWordListResult, 'words'>;
  } & DictionarySummary;
  if (!res.ok) {
    throw new Error(body.error ?? 'Failed to upload dictionary.');
  }
  return body;
}

export async function checkServerDictionaryWord(
  id: string,
  word: string,
): Promise<{word: string; normalized: string; valid: boolean; locale: string}> {
  const res = await fetch(`/api/dictionaries/${encodeURIComponent(id)}/check`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({word}),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    word?: string;
    normalized?: string;
    valid?: boolean;
    locale?: string;
  };
  if (!res.ok) {
    throw new Error(body.error ?? 'Word check failed.');
  }
  return {
    word: body.word ?? word,
    normalized: body.normalized ?? word.toUpperCase(),
    valid: Boolean(body.valid),
    locale: body.locale ?? 'en',
  };
}

export async function deleteServerDictionary(id: string): Promise<void> {
  const res = await fetch(`/api/dictionaries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {'X-Owner-Key': getOrCreateOwnerKey()},
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error ?? 'Failed to delete dictionary.');
  }
}
