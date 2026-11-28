import type {TileDefinition, TileSet} from './types.ts';
import {
  isValidLocale,
  normalizeSymbol,
  splitGraphemes,
  stripBidiAndControlChars,
  validateSymbol,
} from './text.ts';

export const MAX_TILESET_JSON_BYTES = 32 * 1024;
export const MAX_TILESET_SYMBOLS = 120;

export const BUILTIN_ENGLISH_SET: TileSet = {
  id: 'builtin-en-100',
  name: 'English (100)',
  version: 1,
  builtIn: true,
  locale: 'en',
  direction: 'ltr',
  tiles: [
    {symbol: 'A', count: 9, points: 1},
    {symbol: 'B', count: 2, points: 3},
    {symbol: 'C', count: 2, points: 3},
    {symbol: 'D', count: 4, points: 2},
    {symbol: 'E', count: 12, points: 1},
    {symbol: 'F', count: 2, points: 4},
    {symbol: 'G', count: 3, points: 2},
    {symbol: 'H', count: 2, points: 4},
    {symbol: 'I', count: 9, points: 1},
    {symbol: 'J', count: 1, points: 8},
    {symbol: 'K', count: 1, points: 5},
    {symbol: 'L', count: 4, points: 1},
    {symbol: 'M', count: 2, points: 3},
    {symbol: 'N', count: 6, points: 1},
    {symbol: 'O', count: 8, points: 1},
    {symbol: 'P', count: 2, points: 3},
    {symbol: 'Q', count: 1, points: 10},
    {symbol: 'R', count: 6, points: 1},
    {symbol: 'S', count: 4, points: 1},
    {symbol: 'T', count: 6, points: 1},
    {symbol: 'U', count: 4, points: 1},
    {symbol: 'V', count: 2, points: 4},
    {symbol: 'W', count: 2, points: 4},
    {symbol: 'X', count: 1, points: 8},
    {symbol: 'Y', count: 2, points: 4},
    {symbol: 'Z', count: 1, points: 10},
  ],
  blanks: 2,
  rackSize: 7,
  bingoBonus: 50,
};

export const BUILTIN_ARABIC_SET: TileSet = {
  "id": "builtin-ar-100",
  "name": "Arabic (100-official)",
  "version": 1,
  "builtIn": true,
  "locale": "ar",
  "direction": "rtl",
  "tiles": [
    {"symbol": "ا", "count": 8, "points": 1},
    {"symbol": "ب", "count": 4, "points": 2},
    {"symbol": "ت", "count": 4, "points": 2},
    {"symbol": "ث", "count": 3, "points": 2},
    {"symbol": "ج", "count": 4, "points": 1},
    {"symbol": "ح", "count": 3, "points": 1},
    {"symbol": "خ", "count": 3, "points": 1},
    {"symbol": "د", "count": 3, "points": 2},
    {"symbol": "ذ", "count": 3, "points": 1},
    {"symbol": "ر", "count": 3, "points": 2},
    {"symbol": "ز", "count": 3, "points": 3},
    {"symbol": "س", "count": 3, "points": 2},
    {"symbol": "ش", "count": 3, "points": 3},
    {"symbol": "ص", "count": 3, "points": 4},
    {"symbol": "ض", "count": 3, "points": 4},
    {"symbol": "ط", "count": 2, "points": 4},
    {"symbol": "ظ", "count": 2, "points": 5},
    {"symbol": "ع", "count": 3, "points": 4},
    {"symbol": "غ", "count": 2, "points": 8},
    {"symbol": "ف", "count": 3, "points": 3},
    {"symbol": "ق", "count": 3, "points": 3},
    {"symbol": "ك", "count": 3, "points": 4},
    {"symbol": "ل", "count": 4, "points": 1},
    {"symbol": "م", "count": 3, "points": 1},
    {"symbol": "ن", "count": 3, "points": 1},
    {"symbol": "و", "count": 3, "points": 1},
    {"symbol": "ه", "count": 3, "points": 1},
    {"symbol": "ي", "count": 3, "points": 1},
    {"symbol": "ؤ", "count": 2, "points": 10},
    {"symbol": "ء", "count": 2, "points": 8},
    {"symbol": "ئ", "count": 2, "points": 6},
    {"symbol": "أ", "count": 1, "points": 10},
    {"symbol": "إ", "count": 1, "points": 10}
  ],
  "blanks": 2,
  "rackSize": 7,
  "bingoBonus": 50,
};

export const RTL_FIXTURE_SET: TileSet = {
  id: 'rtl-fixture',
  name: 'Arabic Test Fixture',
  version: 1,
  locale: 'ar',
  direction: 'rtl',
  tiles: [
    {symbol: 'ا', count: 5, points: 1},
    {symbol: 'ب', count: 5, points: 2},
    {symbol: 'ت', count: 5, points: 2},
    {symbol: 'ك', count: 5, points: 3},
    {symbol: 'ل', count: 5, points: 1},
    {symbol: 'م', count: 5, points: 2},
    {symbol: 'ن', count: 5, points: 1},
    {symbol: 'ر', count: 5, points: 1},
  ],
  blanks: 2,
  rackSize: 7,
  bingoBonus: 50,
};

export function getTileSetTotals(tileSet: TileSet): {tileCount: number; totalPoints: number} {
  let tileCount = tileSet.blanks;
  let totalPoints = 0;
  for (const t of tileSet.tiles) {
    tileCount += t.count;
    totalPoints += t.count * t.points;
  }
  return {tileCount, totalPoints};
}

export function buildSymbolMap(tileSet: TileSet): Map<string, TileDefinition> {
  const map = new Map<string, TileDefinition>();
  for (const t of tileSet.tiles) {
    map.set(normalizeSymbol(t.symbol, tileSet.locale), t);
  }
  return map;
}

export function validateTileSetInput(
  raw: unknown,
  options?: {idOverride?: string; builtIn?: boolean},
):
  {ok: true; tileSet: TileSet} | {ok: false; fieldErrors: Record<string, string>; message: string} {
  const fieldErrors: Record<string, string> = {};

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      fieldErrors: {root: 'Tile set must be an object.'},
      message: 'Invalid tile set payload.',
    };
  }

  const byteLen = new TextEncoder().encode(JSON.stringify(raw)).length;
  if (byteLen > MAX_TILESET_JSON_BYTES) {
    return {
      ok: false,
      fieldErrors: {root: 'Tile set JSON exceeds 32 KB limit.'},
      message: 'Tile set JSON exceeds 32 KB limit.',
    };
  }

  const obj = raw as Record<string, unknown>;

  const rawName = typeof obj.name === 'string' ? stripBidiAndControlChars(obj.name) : '';
  const nameGraphemes = splitGraphemes(rawName);
  if (nameGraphemes.length < 1 || nameGraphemes.length > 40) {
    fieldErrors.name = 'Name must be 1 to 40 characters.';
  }

  const rawLocale = typeof obj.locale === 'string' ? obj.locale.trim() : '';
  if (!isValidLocale(rawLocale)) {
    fieldErrors.locale = 'Locale must be a valid BCP 47 tag (e.g. "en", "ar", "tr").';
  }
  const locale = rawLocale || 'en';

  const direction = obj.direction;
  if (direction !== 'ltr' && direction !== 'rtl') {
    fieldErrors.direction = 'Direction must be "ltr" or "rtl".';
  }

  const blanks = obj.blanks;
  if (typeof blanks !== 'number' || !Number.isInteger(blanks) || blanks < 0 || blanks > 10) {
    fieldErrors.blanks = 'Blanks must be an integer between 0 and 10.';
  }

  const rackSize = obj.rackSize;
  if (
    typeof rackSize !== 'number' ||
    !Number.isInteger(rackSize) ||
    rackSize < 1 ||
    rackSize > 10
  ) {
    fieldErrors.rackSize = 'Rack size must be an integer between 1 and 10.';
  }

  const bingoBonus = obj.bingoBonus;
  if (
    typeof bingoBonus !== 'number' ||
    !Number.isInteger(bingoBonus) ||
    bingoBonus < 0 ||
    bingoBonus > 200
  ) {
    fieldErrors.bingoBonus = 'Bingo bonus must be an integer between 0 and 200.';
  }

  const rawTiles = obj.tiles;
  const normalizedTiles: TileDefinition[] = [];
  if (!Array.isArray(rawTiles)) {
    fieldErrors.tiles = 'Tiles must be an array.';
  } else {
    if (rawTiles.length === 0) {
      fieldErrors.tiles = 'At least one tile symbol is required.';
    } else if (rawTiles.length > MAX_TILESET_SYMBOLS) {
      fieldErrors.tiles = `At most ${MAX_TILESET_SYMBOLS} distinct symbols are allowed.`;
    }

    const seen = new Set<string>();
    let hasPositiveCount = false;

    rawTiles.forEach((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        fieldErrors[`tiles.${idx}`] = 'Invalid tile entry.';
        return;
      }
      const entry = item as Record<string, unknown>;
      const symRaw = typeof entry.symbol === 'string' ? entry.symbol : '';
      const symRes = validateSymbol(symRaw, locale);
      if (!symRes.ok) {
        fieldErrors[`tiles.${idx}.symbol`] = symRes.error;
      } else {
        if (seen.has(symRes.symbol)) {
          fieldErrors[`tiles.${idx}.symbol`] = `Duplicate symbol "${symRes.symbol}".`;
        } else {
          seen.add(symRes.symbol);
        }
      }

      const count = entry.count;
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 99) {
        fieldErrors[`tiles.${idx}.count`] = 'Count must be an integer 0–99.';
      } else if (count >= 1) {
        hasPositiveCount = true;
      }

      const points = entry.points;
      if (typeof points !== 'number' || !Number.isInteger(points) || points < 0 || points > 99) {
        fieldErrors[`tiles.${idx}.points`] = 'Points must be an integer 0–99.';
      }

      if (symRes.ok && typeof count === 'number' && typeof points === 'number') {
        normalizedTiles.push({
          symbol: symRes.symbol,
          count,
          points,
        });
      }
    });

    if (rawTiles.length > 0 && !hasPositiveCount) {
      fieldErrors.tiles = 'At least one tile must have count >= 1.';
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstMsg = Object.values(fieldErrors)[0] ?? 'Tile set validation failed.';
    return {ok: false, fieldErrors, message: firstMsg};
  }

  const id =
    options?.idOverride ??
    (typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : 'custom-tileset');

  return {
    ok: true,
    tileSet: {
      id,
      name: rawName,
      version: 1,
      builtIn: options?.builtIn,
      locale: Intl.getCanonicalLocales(locale)[0] ?? locale,
      direction: direction as 'ltr' | 'rtl',
      tiles: normalizedTiles,
      blanks: blanks as number,
      rackSize: rackSize as number,
      bingoBonus: bingoBonus as number,
    },
  };
}

export function exportTileSetJson(tileSet: TileSet): string {
  const payload = {
    name: tileSet.name,
    version: 1 as const,
    locale: tileSet.locale,
    direction: tileSet.direction,
    tiles: tileSet.tiles,
    blanks: tileSet.blanks,
    rackSize: tileSet.rackSize,
    bingoBonus: tileSet.bingoBonus,
  };
  return JSON.stringify(payload, null, 2);
}
