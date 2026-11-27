import type {Board, BoardLayout, Premium} from './types.ts';

const TW_COORDS: readonly [number, number][] = [
  [0, 0],
  [0, 7],
  [0, 14],
  [7, 0],
  [7, 14],
  [14, 0],
  [14, 7],
  [14, 14],
];

const DW_COORDS: readonly [number, number][] = [
  [1, 1],
  [2, 2],
  [3, 3],
  [4, 4],
  [1, 13],
  [2, 12],
  [3, 11],
  [4, 10],
  [13, 1],
  [12, 2],
  [11, 3],
  [10, 4],
  [13, 13],
  [12, 12],
  [11, 11],
  [10, 10],
  [7, 7],
];

const TL_COORDS: readonly [number, number][] = [
  [1, 5],
  [1, 9],
  [5, 1],
  [5, 5],
  [5, 9],
  [5, 13],
  [9, 1],
  [9, 5],
  [9, 9],
  [9, 13],
  [13, 5],
  [13, 9],
];

const DL_COORDS: readonly [number, number][] = [
  [0, 3],
  [0, 11],
  [2, 6],
  [2, 8],
  [3, 0],
  [3, 7],
  [3, 14],
  [6, 2],
  [6, 6],
  [6, 8],
  [6, 12],
  [7, 3],
  [7, 11],
  [8, 2],
  [8, 6],
  [8, 8],
  [8, 12],
  [11, 0],
  [11, 7],
  [11, 14],
  [12, 6],
  [12, 8],
  [14, 3],
  [14, 11],
];

function buildPremiumMap(): Record<string, Premium> {
  const map: Record<string, Premium> = {};
  for (const [r, c] of TW_COORDS) map[`${r},${c}`] = 'TW';
  for (const [r, c] of DW_COORDS) map[`${r},${c}`] = 'DW';
  for (const [r, c] of TL_COORDS) map[`${r},${c}`] = 'TL';
  for (const [r, c] of DL_COORDS) map[`${r},${c}`] = 'DL';
  return map;
}

export const STANDARD_LAYOUT: BoardLayout = {
  size: 15,
  center: {r: 7, c: 7},
  premiums: buildPremiumMap(),
};

export function getPremium(layout: BoardLayout, r: number, c: number): Premium | undefined {
  return layout.premiums[`${r},${c}`];
}

export function createEmptyBoard(size = STANDARD_LAYOUT.size): Board {
  return Array.from({length: size}, () => Array.from({length: size}, () => null));
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => row.map((cell) => (cell ? {...cell} : null)));
}

export function isBoardEmpty(board: Board): boolean {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      if (board[r][c] !== null) return false;
    }
  }
  return true;
}
