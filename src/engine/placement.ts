import type {Board, BoardLayout, MoveErrorCode, MoveWarning, PlacedTile, TileSet} from './types.ts';
import {isBoardEmpty} from './layout.ts';
import {normalizeSymbol} from './text.ts';
import {buildSymbolMap} from './tileset.ts';

export const MOVE_ERROR_MESSAGES: Record<MoveErrorCode, string> = {
  NO_TILES: 'Place at least one tile on the board.',
  TOO_MANY_TILES: 'You placed more tiles than the rack size allows.',
  OUT_OF_BOUNDS: 'One or more tiles are outside the board.',
  DUPLICATE_CELL: 'Two tiles cannot occupy the same square.',
  OCCUPIED: 'A tile cannot be placed on an already occupied square.',
  UNKNOWN_SYMBOL: 'That symbol is not in this tile set.',
  NOT_IN_LINE: 'All placed tiles must be in a single row or column.',
  GAP: 'Placed tiles cannot leave an empty gap along the line.',
  SINGLE_TILE_FIRST_MOVE: 'The first word must be at least two tiles long.',
  CENTER_REQUIRED: 'The first word must cover the center star.',
  NOT_CONNECTED: 'New tiles must connect to existing tiles on the board.',
  NO_WORD_FORMED: 'Placed tiles must form at least one word of two or more letters.',
  INVALID_WORD: 'Word not found in dictionary.',
};

export type MoveValidationOutcome =
  | {
      ok: true;
      normalizedTiles: PlacedTile[];
      axis: 'horizontal' | 'vertical' | 'single';
      warnings: MoveWarning[];
    }
  | {
      ok: false;
      code: MoveErrorCode;
      message: string;
    };

export function validatePlacement(
  board: Board,
  layout: BoardLayout,
  tileSet: TileSet,
  rawTiles: PlacedTile[],
): MoveValidationOutcome {
  if (rawTiles.length === 0) {
    return {ok: false, code: 'NO_TILES', message: MOVE_ERROR_MESSAGES.NO_TILES};
  }

  if (rawTiles.length > tileSet.rackSize) {
    return {
      ok: false,
      code: 'TOO_MANY_TILES',
      message: `Cannot place more than ${tileSet.rackSize} tiles in one turn.`,
    };
  }

  for (const t of rawTiles) {
    if (
      !Number.isInteger(t.r) ||
      !Number.isInteger(t.c) ||
      t.r < 0 ||
      t.r >= layout.size ||
      t.c < 0 ||
      t.c >= layout.size
    ) {
      return {ok: false, code: 'OUT_OF_BOUNDS', message: MOVE_ERROR_MESSAGES.OUT_OF_BOUNDS};
    }
  }

  const seenCells = new Set<string>();
  for (const t of rawTiles) {
    const key = `${t.r},${t.c}`;
    if (seenCells.has(key)) {
      return {ok: false, code: 'DUPLICATE_CELL', message: MOVE_ERROR_MESSAGES.DUPLICATE_CELL};
    }
    seenCells.add(key);
  }

  for (const t of rawTiles) {
    if (board[t.r][t.c] !== null) {
      return {ok: false, code: 'OCCUPIED', message: MOVE_ERROR_MESSAGES.OCCUPIED};
    }
  }

  const symbolMap = buildSymbolMap(tileSet);
  const normalizedTiles: PlacedTile[] = [];
  for (const t of rawTiles) {
    const norm = normalizeSymbol(t.symbol, tileSet.locale);
    if (!norm || !symbolMap.has(norm)) {
      return {
        ok: false,
        code: 'UNKNOWN_SYMBOL',
        message: `Symbol "${t.symbol}" is not in this tile set.`,
      };
    }
    normalizedTiles.push({
      r: t.r,
      c: t.c,
      symbol: norm,
      blank: Boolean(t.blank),
    });
  }

  const allSameRow = normalizedTiles.every((t) => t.r === normalizedTiles[0].r);
  const allSameCol = normalizedTiles.every((t) => t.c === normalizedTiles[0].c);
  if (!allSameRow && !allSameCol) {
    return {ok: false, code: 'NOT_IN_LINE', message: MOVE_ERROR_MESSAGES.NOT_IN_LINE};
  }

  const placedKeys = new Set(normalizedTiles.map((t) => `${t.r},${t.c}`));

  if (normalizedTiles.length > 1) {
    if (allSameRow) {
      const r = normalizedTiles[0].r;
      const cols = normalizedTiles.map((t) => t.c);
      const minC = Math.min(...cols);
      const maxC = Math.max(...cols);
      for (let c = minC; c <= maxC; c++) {
        if (!placedKeys.has(`${r},${c}`) && board[r][c] === null) {
          return {ok: false, code: 'GAP', message: MOVE_ERROR_MESSAGES.GAP};
        }
      }
    } else {
      const c = normalizedTiles[0].c;
      const rows = normalizedTiles.map((t) => t.r);
      const minR = Math.min(...rows);
      const maxR = Math.max(...rows);
      for (let r = minR; r <= maxR; r++) {
        if (!placedKeys.has(`${r},${c}`) && board[r][c] === null) {
          return {ok: false, code: 'GAP', message: MOVE_ERROR_MESSAGES.GAP};
        }
      }
    }
  }

  const boardEmpty = isBoardEmpty(board);
  if (boardEmpty) {
    if (normalizedTiles.length === 1) {
      return {
        ok: false,
        code: 'SINGLE_TILE_FIRST_MOVE',
        message: MOVE_ERROR_MESSAGES.SINGLE_TILE_FIRST_MOVE,
      };
    }
    const coversCenter = normalizedTiles.some(
      (t) => t.r === layout.center.r && t.c === layout.center.c,
    );
    if (!coversCenter) {
      return {
        ok: false,
        code: 'CENTER_REQUIRED',
        message: MOVE_ERROR_MESSAGES.CENTER_REQUIRED,
      };
    }
  } else {
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    let connected = false;
    for (const t of normalizedTiles) {
      for (const [dr, dc] of dirs) {
        const nr = t.r + dr;
        const nc = t.c + dc;
        if (nr >= 0 && nr < layout.size && nc >= 0 && nc < layout.size && board[nr][nc] !== null) {
          connected = true;
          break;
        }
      }
      if (connected) break;
    }
    if (!connected) {
      return {
        ok: false,
        code: 'NOT_CONNECTED',
        message: MOVE_ERROR_MESSAGES.NOT_CONNECTED,
      };
    }
  }

  // Soft warnings for over-count symbols or blanks
  const warnings: MoveWarning[] = [];
  const symbolCounts = new Map<string, number>();
  let blankCount = 0;

  for (let r = 0; r < layout.size; r++) {
    for (let c = 0; c < layout.size; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      if (cell.blank) {
        blankCount++;
      } else {
        const norm = normalizeSymbol(cell.symbol, tileSet.locale);
        symbolCounts.set(norm, (symbolCounts.get(norm) ?? 0) + 1);
      }
    }
  }

  for (const t of normalizedTiles) {
    if (t.blank) {
      blankCount++;
    } else {
      symbolCounts.set(t.symbol, (symbolCounts.get(t.symbol) ?? 0) + 1);
    }
  }

  const warnedSymbols = new Set<string>();
  for (const t of normalizedTiles) {
    if (!t.blank && !warnedSymbols.has(t.symbol)) {
      const def = symbolMap.get(t.symbol);
      const used = symbolCounts.get(t.symbol) ?? 0;
      if (def && used > def.count) {
        warnedSymbols.add(t.symbol);
        warnings.push({
          code: 'SYMBOL_OVER_COUNT',
          symbol: t.symbol,
          message: `More "${t.symbol}" tiles on board (${used}) than in set (${def.count}).`,
        });
      }
    }
  }

  if (blankCount > tileSet.blanks) {
    warnings.push({
      code: 'BLANK_OVER_COUNT',
      message: `More blank tiles on board (${blankCount}) than in set (${tileSet.blanks}).`,
    });
  }

  const axis = normalizedTiles.length === 1 ? 'single' : allSameRow ? 'horizontal' : 'vertical';

  return {ok: true, normalizedTiles, axis, warnings};
}
