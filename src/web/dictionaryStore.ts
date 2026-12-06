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

const seededTestDictionaryIds = new Set<string>();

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
  seededTestDictionaryIds.add(meta.id);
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

const MIN_VALID_WESPA_WORDS = 100_000;
const MIN_VALID_WESPA_TEXT_BYTES = 1_000_000;
let builtInWespaLoadPromise: Promise<Set<string>> | null = null;

export function clearDictionaryMemoryCacheForTests(): void {
  seededTestDictionaryIds.clear();
  parsedWordsMemoryCache.clear();
  memoryFallbackStore.clear();
  builtInWespaLoadPromise = null;
}

export async function listOfflineDictionaries(): Promise<DictionarySummary[]> {
  const entries = await idbList();
  const hasBuiltInCached = entries.some(
    (e) =>
      e.id === BUILTIN_WESPA_DICTIONARY_ID &&
      typeof e.wordsText === 'string' &&
      e.wordsText.length >= MIN_VALID_WESPA_TEXT_BYTES,
  );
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

async function readBuiltInDictionaryResponse(response: Response): Promise<string> {
  if (typeof response.arrayBuffer === 'function') {
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const hasGzipMagic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (hasGzipMagic) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('This browser cannot decompress gzipped dictionary assets.');
      }
      const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(decompressed).text();
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
  return response.text();
}

function parseValidatedBuiltInWespaText(text: string): Set<string> | null {
  const trimmed = text.trimStart();
  if (!trimmed || trimmed.startsWith('<')) {
    return null;
  }
  const set = buildWordsSetFromText(text);
  if (set.size < MIN_VALID_WESPA_WORDS) {
    return null;
  }
  return set;
}

export async function loadBuiltInWespaWords(): Promise<Set<string>> {
  const mem = parsedWordsMemoryCache.get(BUILTIN_WESPA_DICTIONARY_ID);
  if (
    mem &&
    (mem.size >= MIN_VALID_WESPA_WORDS || seededTestDictionaryIds.has(BUILTIN_WESPA_DICTIONARY_ID))
  ) {
    return mem;
  }

  if (builtInWespaLoadPromise) {
    return builtInWespaLoadPromise;
  }

  builtInWespaLoadPromise = (async () => {
    const stored = await idbGet(BUILTIN_WESPA_DICTIONARY_ID);
    if (stored?.wordsText) {
      const storedSet = buildWordsSetFromText(stored.wordsText);
      if (storedSet.size >= MIN_VALID_WESPA_WORDS) {
        parsedWordsMemoryCache.set(BUILTIN_WESPA_DICTIONARY_ID, storedSet);
        return storedSet;
      }
    }

    let text = '';
    let lastError: unknown = null;
    try {
      const res = await fetch('/dictionaries/builtin-en-wespa.txt.gz');
      if (res.ok) {
        text = await readBuiltInDictionaryResponse(res);
      } else {
        lastError = new Error(`Failed to fetch built-in WESPA dictionary (HTTP ${res.status}).`);
      }
    } catch (err) {
      lastError = err;
    }

    let validatedSet = text ? parseValidatedBuiltInWespaText(text) : null;
    if (!validatedSet && typeof caches !== 'undefined') {
      try {
        const match = await caches.match('/dictionaries/builtin-en-wespa.txt.gz');
        if (match) {
          const cachedText = await readBuiltInDictionaryResponse(match);
          const cachedSet = parseValidatedBuiltInWespaText(cachedText);
          if (cachedSet) {
            text = cachedText;
            validatedSet = cachedSet;
          }
        }
      } catch (err) {
        if (!lastError) lastError = err;
      }
    }

    if (!validatedSet) {
      if (lastError instanceof Error) {
        throw lastError;
      }
      throw new Error('Failed to fetch built-in WESPA dictionary.');
    }

    parsedWordsMemoryCache.set(BUILTIN_WESPA_DICTIONARY_ID, validatedSet);
    const now = Date.now();
    await idbPut({
      id: BUILTIN_WESPA_DICTIONARY_ID,
      meta: BUILTIN_WESPA_DICTIONARY_META,
      wordsText: text,
      createdAt: now,
      updatedAt: now,
      canDelete: false,
    }).catch(() => {});
    return validatedSet;
  })();

  try {
    return await builtInWespaLoadPromise;
  } finally {
    builtInWespaLoadPromise = null;
  }
}

export function getCachedDictionaryWords(id: string): Set<string> | undefined {
  return parsedWordsMemoryCache.get(id);
}

export async function loadDictionaryWordsForLocalJudge(id: string): Promise<Set<string> | null> {
  const mem = parsedWordsMemoryCache.get(id);
  if (mem) {
    if (
      id !== BUILTIN_WESPA_DICTIONARY_ID ||
      mem.size >= MIN_VALID_WESPA_WORDS ||
      seededTestDictionaryIds.has(id)
    ) {
      return mem;
    }
  }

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
