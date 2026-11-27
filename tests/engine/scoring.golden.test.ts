import {describe, expect, it} from 'vitest';
import {createEmptyBoard, STANDARD_LAYOUT} from '../../src/engine/layout.ts';
import {scoreMove} from '../../src/engine/scoring.ts';
import {BUILTIN_ENGLISH_SET, buildSymbolMap, RTL_FIXTURE_SET} from '../../src/engine/tileset.ts';
import type {Board, PlacedTile, TileSet} from '../../src/engine/types.ts';

function placeOnBoard(
  board: Board,
  tiles: PlacedTile[],
  tileSet: TileSet = BUILTIN_ENGLISH_SET,
  seq = 1,
) {
  const map = buildSymbolMap(tileSet);
  for (const t of tiles) {
    const def = map.get(t.symbol);
    board[t.r][t.c] = {
      symbol: t.symbol,
      blank: t.blank,
      points: t.blank ? 0 : (def?.points ?? 0),
      moveSeq: seq,
      playerId: 'p1',
    };
  }
}

function makeWordTiles(
  word: string,
  r: number,
  c: number,
  axis: 'h' | 'v',
  blankIndices: number[] = [],
): PlacedTile[] {
  return [...word].map((ch, i) => ({
    r: axis === 'v' ? r + i : r,
    c: axis === 'h' ? c + i : c,
    symbol: ch,
    blank: blankIndices.includes(i),
  }));
}

describe('SPEC 5.7 Golden Scoring & Validation Examples (E1-E14)', () => {
  it('E1: HELLO on row 7, cols 3-7 scores 24', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('HELLO', 7, 3, 'h'),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.total).toBe(24);
      expect(res.move.words.map((w) => w.text)).toEqual(['HELLO']);
    }
  });

  it('E2: HELLO on row 7, cols 7-11 scores 18', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('HELLO', 7, 7, 'h'),
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.move.total).toBe(18);
  });

  it('E3: After E1, vertical JOY using existing O at (7,7) scores 13', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 6, c: 7, symbol: 'J', blank: false},
      {r: 8, c: 7, symbol: 'Y', blank: false},
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.total).toBe(13);
      expect(res.move.words[0].text).toBe('JOY');
    }
  });

  it('E4: After E1, O at (8,6) and N at (8,7) scores 8 across ON, LO, ON', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 8, c: 6, symbol: 'O', blank: false},
      {r: 8, c: 7, symbol: 'N', blank: false},
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.total).toBe(8);
      expect(res.move.words.map((w) => `${w.text}:${w.score}`)).toEqual(['ON:3', 'LO:3', 'ON:2']);
    }
  });

  it('E5: After E1, S at (7,8) extends to HELLOS for 9', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 8, symbol: 'S', blank: false},
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.total).toBe(9);
      expect(res.move.words[0].text).toBe('HELLOS');
    }
  });

  it('E6: STAINED on row 7, cols 1-7 scores 68 with bingo', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('STAINED', 7, 1, 'h'),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.bingo).toBe(true);
      expect(res.move.total).toBe(68);
    }
  });

  it('E7: E1 with H as blank scores 8', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('HELLO', 7, 3, 'h', [0]),
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.move.total).toBe(8);
  });

  it('E8: E1 with O as blank scores 22 (DW still applies)', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('HELLO', 7, 3, 'h', [4]),
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.move.total).toBe(22);
  });

  it('E9: HELLO missing center rejected with CENTER_REQUIRED', () => {
    const board = createEmptyBoard();
    const res = scoreMove(
      board,
      STANDARD_LAYOUT,
      BUILTIN_ENGLISH_SET,
      makeWordTiles('HELLO', 7, 8, 'h'),
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('CENTER_REQUIRED');
  });

  it('E10: Single tile at center on empty board rejected with SINGLE_TILE_FIRST_MOVE', () => {
    const board = createEmptyBoard();
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 7, symbol: 'A', blank: false},
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('SINGLE_TILE_FIRST_MOVE');
  });

  it('E11: Disconnected tile rejected with NOT_CONNECTED', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 5, c: 7, symbol: 'A', blank: false},
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('NOT_CONNECTED');
  });

  it('E12: Gap along vertical line rejected with GAP', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 6, c: 3, symbol: 'A', blank: false},
      {r: 4, c: 3, symbol: 'B', blank: false},
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('GAP');
  });

  it('E13: Two tiles not in line rejected with NOT_IN_LINE', () => {
    const board = createEmptyBoard();
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 7, symbol: 'A', blank: false},
      {r: 8, c: 8, symbol: 'B', blank: false},
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('NOT_IN_LINE');
  });

  it('E14: RTL fixture "كتاب" on row 7 cols 4-7 scores 16 in both RTL and LTR', () => {
    const tiles: PlacedTile[] = [
      {r: 7, c: 4, symbol: 'ك', blank: false},
      {r: 7, c: 5, symbol: 'ت', blank: false},
      {r: 7, c: 6, symbol: 'ا', blank: false},
      {r: 7, c: 7, symbol: 'ب', blank: false},
    ];
    const rtlBoard = createEmptyBoard();
    const rtlRes = scoreMove(rtlBoard, STANDARD_LAYOUT, RTL_FIXTURE_SET, tiles);
    expect(rtlRes.ok).toBe(true);
    if (rtlRes.ok) {
      expect(rtlRes.move.words[0].text).toBe('كتاب');
      expect(rtlRes.move.total).toBe(16);
    }

    const ltrFixture: TileSet = {...RTL_FIXTURE_SET, direction: 'ltr'};
    const ltrBoard = createEmptyBoard();
    const ltrRes = scoreMove(ltrBoard, STANDARD_LAYOUT, ltrFixture, tiles);
    expect(ltrRes.ok).toBe(true);
    if (ltrRes.ok) {
      expect(ltrRes.move.total).toBe(16);
    }
  });
});

describe('Additional Multiplier, Cross-Word & Validation Edge Cases', () => {
  it('computes x4 (two DW), x9 (two TW), and x6 (DW+TW) multipliers', () => {
    // x4: two DW along col 1? No, DW are on diagonals: (1,1), (2,2), (3,3), (4,4) -> not in one line.
    // Wait: (1,1) and (1,13) are on row 1! Spanning cols 1..13 needs existing tiles in between.
    // Let's place a bridge on row 1 cols 2..12!
    const board4 = createEmptyBoard();
    for (let c = 2; c <= 12; c++) {
      placeOnBoard(board4, [{r: 1, c, symbol: 'A', blank: false}]);
    }
    const res4 = scoreMove(board4, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 1, c: 1, symbol: 'A', blank: false},
      {r: 1, c: 13, symbol: 'A', blank: false},
    ]);
    // 13 A's = 13 pts * 2 * 2 = 52
    expect(res4.ok).toBe(true);
    if (res4.ok) expect(res4.move.total).toBe(52);

    // x9: two TW at (0,0) and (0,7) on row 0, bridged at (0,1)..(0,6)
    const board9 = createEmptyBoard();
    for (let c = 1; c <= 6; c++) {
      placeOnBoard(board9, [{r: 0, c, symbol: 'A', blank: false}]);
    }
    const res9 = scoreMove(board9, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 0, c: 0, symbol: 'A', blank: false},
      {r: 0, c: 7, symbol: 'A', blank: false},
    ]);
    // 8 A's: (0,3) is existing DL (spent), so 8 pts * 3 * 3 = 72
    expect(res9.ok).toBe(true);
    if (res9.ok) expect(res9.move.total).toBe(72);

    // x6: DW (4,4) and TW (0,4)? No, TW is (7,0) and DW is (7,7)! Wait: on row 7, (7,0)=TW and (7,7)=DW!
    const board6 = createEmptyBoard();
    for (let c = 1; c <= 6; c++) {
      placeOnBoard(board6, [{r: 7, c, symbol: 'A', blank: false}]);
    }
    const res6 = scoreMove(board6, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 0, symbol: 'A', blank: false},
      {r: 7, c: 7, symbol: 'A', blank: false},
    ]);
    // 8 A's = 8 pts * 3 (TW) * 2 (DW) = 48
    expect(res6.ok).toBe(true);
    if (res6.ok) expect(res6.move.total).toBe(48);
  });

  it('scores single tile forming words in both horizontal and vertical directions', () => {
    const board = createEmptyBoard();
    // Place A at (7,6) and T at (6,7)
    placeOnBoard(board, [
      {r: 7, c: 6, symbol: 'A', blank: false},
      {r: 6, c: 7, symbol: 'T', blank: false},
    ]);
    // Place S at (7,7) (center DW): forms horizontal "AS" (1+1)*2=4 and vertical "TS" (1+1)*2=4 => 8
    const res = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 7, symbol: 'S', blank: false},
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.move.words.map((w) => w.text)).toEqual(['AS', 'TS']);
      expect(res.move.total).toBe(8);
    }
  });

  it('enforces exact error precedence order and emits soft warnings', () => {
    const board = createEmptyBoard();
    placeOnBoard(board, makeWordTiles('HELLO', 7, 3, 'h'));

    // NO_TILES before everything
    expect(scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [])).toMatchObject({
      ok: false,
      code: 'NO_TILES',
    });

    // TOO_MANY_TILES before OUT_OF_BOUNDS
    const tooMany = Array.from({length: 8}, () => ({r: -1, c: 0, symbol: 'A', blank: false}));
    expect(scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, tooMany)).toMatchObject({
      ok: false,
      code: 'TOO_MANY_TILES',
    });

    // OUT_OF_BOUNDS before DUPLICATE_CELL
    expect(
      scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
        {r: -1, c: 0, symbol: 'A', blank: false},
        {r: -1, c: 0, symbol: 'A', blank: false},
      ]),
    ).toMatchObject({ok: false, code: 'OUT_OF_BOUNDS'});

    // OCCUPIED before UNKNOWN_SYMBOL
    expect(
      scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
        {r: 7, c: 3, symbol: '?', blank: false},
      ]),
    ).toMatchObject({ok: false, code: 'OCCUPIED'});

    // UNKNOWN_SYMBOL rejects marks-stripped or unmapped symbols (D18)
    expect(
      scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
        {r: 7, c: 8, symbol: 'Á', blank: false},
      ]),
    ).toMatchObject({ok: false, code: 'UNKNOWN_SYMBOL'});

    // Soft warnings: place 2 Z's (set has 1) and 3 blanks (set has 2)
    placeOnBoard(board, [
      {r: 6, c: 3, symbol: 'Z', blank: false},
      {r: 5, c: 3, symbol: 'A', blank: true},
      {r: 4, c: 3, symbol: 'A', blank: true},
    ]);
    const warnRes = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, [
      {r: 7, c: 8, symbol: 'Z', blank: false},
      {r: 7, c: 9, symbol: 'A', blank: true},
    ]);
    expect(warnRes.ok).toBe(true);
    if (warnRes.ok) {
      const codes = warnRes.move.warnings.map((w) => w.code);
      expect(codes).toContain('SYMBOL_OVER_COUNT');
      expect(codes).toContain('BLANK_OVER_COUNT');
    }
  });
});
