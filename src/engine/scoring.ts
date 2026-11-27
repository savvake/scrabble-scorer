import type {
  Board,
  BoardLayout,
  Coord,
  MoveErrorCode,
  PlacedTile,
  ScoredMove,
  ScoredWord,
  TileSet,
} from './types.ts';
import {getPremium} from './layout.ts';
import {MOVE_ERROR_MESSAGES, validatePlacement} from './placement.ts';
import {buildSymbolMap} from './tileset.ts';

interface VirtualCell {
  symbol: string;
  blank: boolean;
  points: number;
  isNew: boolean;
}

function getRun(
  grid: (VirtualCell | null)[][],
  size: number,
  r: number,
  c: number,
  axis: 'horizontal' | 'vertical',
): Coord[] {
  const dr = axis === 'vertical' ? 1 : 0;
  const dc = axis === 'horizontal' ? 1 : 0;

  let sr = r;
  let sc = c;
  while (sr - dr >= 0 && sc - dc >= 0 && grid[sr - dr][sc - dc] !== null) {
    sr -= dr;
    sc -= dc;
  }

  const cells: Coord[] = [];
  let cr = sr;
  let cc = sc;
  while (cr < size && cc < size && grid[cr][cc] !== null) {
    cells.push({r: cr, c: cc});
    cr += dr;
    cc += dc;
  }
  return cells;
}

function scoreWordRun(
  grid: (VirtualCell | null)[][],
  layout: BoardLayout,
  cells: Coord[],
): ScoredWord {
  let letterSum = 0;
  let wordMultiplier = 1;
  let text = '';

  for (const {r, c} of cells) {
    const cell = grid[r][c]!;
    text += cell.symbol;
    let letterPts = cell.blank ? 0 : cell.points;
    if (cell.isNew) {
      const prem = getPremium(layout, r, c);
      if (prem === 'DL') letterPts *= 2;
      else if (prem === 'TL') letterPts *= 3;
      else if (prem === 'DW') wordMultiplier *= 2;
      else if (prem === 'TW') wordMultiplier *= 3;
    }
    letterSum += letterPts;
  }

  return {
    text,
    cells,
    score: letterSum * wordMultiplier,
  };
}

export type ScoreMoveOutcome =
  | {ok: true; move: ScoredMove; normalizedTiles: PlacedTile[]}
  | {ok: false; code: MoveErrorCode; message: string};

export function scoreMove(
  board: Board,
  layout: BoardLayout,
  tileSet: TileSet,
  rawTiles: PlacedTile[],
): ScoreMoveOutcome {
  const validation = validatePlacement(board, layout, tileSet, rawTiles);
  if (!validation.ok) {
    return validation;
  }

  const {normalizedTiles, axis, warnings} = validation;
  const symbolMap = buildSymbolMap(tileSet);

  const grid: (VirtualCell | null)[][] = board.map((row) =>
    row.map((cell) =>
      cell
        ? {
            symbol: cell.symbol,
            blank: cell.blank,
            points: cell.points,
            isNew: false,
          }
        : null,
    ),
  );

  for (const t of normalizedTiles) {
    const def = symbolMap.get(t.symbol)!;
    grid[t.r][t.c] = {
      symbol: t.symbol,
      blank: t.blank,
      points: t.blank ? 0 : def.points,
      isNew: true,
    };
  }

  const seenRuns = new Set<string>();
  const words: ScoredWord[] = [];

  const addRunIfWord = (r: number, c: number, runAxis: 'horizontal' | 'vertical') => {
    const cells = getRun(grid, layout.size, r, c, runAxis);
    if (cells.length < 2) return;
    const key = `${runAxis}:${cells[0].r},${cells[0].c}`;
    if (seenRuns.has(key)) return;
    seenRuns.add(key);
    words.push(scoreWordRun(grid, layout, cells));
  };

  if (axis === 'single') {
    const t = normalizedTiles[0];
    addRunIfWord(t.r, t.c, 'horizontal');
    addRunIfWord(t.r, t.c, 'vertical');
  } else {
    const first = normalizedTiles[0];
    addRunIfWord(first.r, first.c, axis);
    const perpAxis = axis === 'horizontal' ? 'vertical' : 'horizontal';
    for (const t of normalizedTiles) {
      addRunIfWord(t.r, t.c, perpAxis);
    }
  }

  if (words.length === 0) {
    return {
      ok: false,
      code: 'NO_WORD_FORMED',
      message: MOVE_ERROR_MESSAGES.NO_WORD_FORMED,
    };
  }

  const bingo = normalizedTiles.length === tileSet.rackSize;
  const wordTotal = words.reduce((acc, w) => acc + w.score, 0);
  const total = wordTotal + (bingo ? tileSet.bingoBonus : 0);

  return {
    ok: true,
    normalizedTiles,
    move: {
      words,
      bingo,
      total,
      warnings,
    },
  };
}
