import {normalizeSymbol, splitGraphemes} from '../../engine/text.ts';
import {buildSymbolMap} from '../../engine/tileset.ts';
import type {Board, PlacedTile, TileSet} from '../../engine/types.ts';

export type EntryDirection = 'along' | 'down';

export interface EntryCursor {
  r: number;
  c: number;
  dir: EntryDirection;
}

export function isCellAvailableForPlacement(
  board: Board,
  draftTiles: PlacedTile[],
  r: number,
  c: number,
): boolean {
  if (r < 0 || r >= board.length || c < 0 || c >= board[0].length) return false;
  if (board[r][c] !== null) return false;
  return !draftTiles.some((t) => t.r === r && t.c === c);
}

export function findNextAvailableCell(
  board: Board,
  draftTiles: PlacedTile[],
  r: number,
  c: number,
  dir: EntryDirection,
): {r: number; c: number} | null {
  const size = board.length;
  let cr = r;
  let cc = c;
  while (cr >= 0 && cr < size && cc >= 0 && cc < size) {
    if (isCellAvailableForPlacement(board, draftTiles, cr, cc)) {
      return {r: cr, c: cc};
    }
    if (dir === 'along') cc += 1;
    else cr += 1;
  }
  return null;
}

export function handleBoardCellTap(
  board: Board,
  draftTiles: PlacedTile[],
  cursor: EntryCursor | null,
  r: number,
  c: number,
): {nextCursor: EntryCursor | null; nextDraft: PlacedTile[]} {
  // Tapping a newly placed draft tile removes it and puts cursor there
  const draftIdx = draftTiles.findIndex((t) => t.r === r && t.c === c);
  if (draftIdx !== -1) {
    const nextDraft = draftTiles.filter((_, i) => i !== draftIdx);
    return {
      nextDraft,
      nextCursor: {r, c, dir: cursor?.dir ?? 'along'},
    };
  }

  // Occupied board tile cannot hold cursor
  if (board[r][c] !== null) {
    return {nextCursor: cursor, nextDraft: draftTiles};
  }

  // Tapping the current cursor cell toggles along <-> down
  if (cursor && cursor.r === r && cursor.c === c) {
    return {
      nextDraft: draftTiles,
      nextCursor: {r, c, dir: cursor.dir === 'along' ? 'down' : 'along'},
    };
  }

  return {
    nextDraft: draftTiles,
    nextCursor: {r, c, dir: cursor?.dir ?? 'along'},
  };
}

export function placeSymbolAtCursor(
  board: Board,
  draftTiles: PlacedTile[],
  tileSet: TileSet,
  cursor: EntryCursor | null,
  rawSymbol: string,
  blank: boolean,
): {
  ok: boolean;
  nextDraft: PlacedTile[];
  nextCursor: EntryCursor | null;
  error?: string;
} {
  if (!cursor) {
    return {
      ok: false,
      nextDraft: draftTiles,
      nextCursor: cursor,
      error: 'Select a board square first.',
    };
  }

  const symbolMap = buildSymbolMap(tileSet);
  const norm = normalizeSymbol(rawSymbol, tileSet.locale);
  if (!norm || !symbolMap.has(norm)) {
    return {
      ok: false,
      nextDraft: draftTiles,
      nextCursor: cursor,
      error: 'Not in this tile set',
    };
  }

  if (draftTiles.length >= tileSet.rackSize) {
    return {
      ok: false,
      nextDraft: draftTiles,
      nextCursor: cursor,
      error: `Maximum ${tileSet.rackSize} tiles per turn.`,
    };
  }

  // Locate target cell (if cursor is occupied, advance to next empty cell)
  const target = findNextAvailableCell(board, draftTiles, cursor.r, cursor.c, cursor.dir);
  if (!target) {
    return {
      ok: false,
      nextDraft: draftTiles,
      nextCursor: cursor,
      error: 'Reached the edge of the board.',
    };
  }

  const nextDraft = [...draftTiles, {r: target.r, c: target.c, symbol: norm, blank}];
  const stepR = cursor.dir === 'down' ? target.r + 1 : target.r;
  const stepC = cursor.dir === 'along' ? target.c + 1 : target.c;
  const advanced = findNextAvailableCell(board, nextDraft, stepR, stepC, cursor.dir);

  return {
    ok: true,
    nextDraft,
    nextCursor: advanced
      ? {r: advanced.r, c: advanced.c, dir: cursor.dir}
      : {...target, dir: cursor.dir},
  };
}

export function backspaceDraftTile(
  draftTiles: PlacedTile[],
  cursor: EntryCursor | null,
): {nextDraft: PlacedTile[]; nextCursor: EntryCursor | null} {
  if (draftTiles.length === 0) {
    return {nextDraft: draftTiles, nextCursor: cursor};
  }
  const last = draftTiles[draftTiles.length - 1];
  const nextDraft = draftTiles.slice(0, -1);
  return {
    nextDraft,
    nextCursor: {r: last.r, c: last.c, dir: cursor?.dir ?? 'along'},
  };
}

export function applyTypedInputString(
  board: Board,
  draftTiles: PlacedTile[],
  tileSet: TileSet,
  cursor: EntryCursor | null,
  text: string,
  blankPending: boolean,
): {
  nextDraft: PlacedTile[];
  nextCursor: EntryCursor | null;
  error?: string;
  consumedBlank: boolean;
} {
  const graphemes = splitGraphemes(text.normalize('NFC'), tileSet.locale);
  let curDraft = draftTiles;
  let curCursor = cursor;
  let consumedBlank = false;
  let lastError: string | undefined;

  for (const g of graphemes) {
    const res = placeSymbolAtCursor(
      board,
      curDraft,
      tileSet,
      curCursor,
      g,
      blankPending && !consumedBlank,
    );
    if (!res.ok) {
      lastError = res.error;
      break;
    }
    curDraft = res.nextDraft;
    curCursor = res.nextCursor;
    if (blankPending && !consumedBlank) {
      consumedBlank = true;
    }
  }

  return {
    nextDraft: curDraft,
    nextCursor: curCursor,
    error: lastError,
    consumedBlank,
  };
}
