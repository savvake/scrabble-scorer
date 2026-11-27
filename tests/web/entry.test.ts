import {describe, expect, it} from 'vitest';
import {createEmptyBoard, STANDARD_LAYOUT} from '../../src/engine/layout.ts';
import {scoreMove} from '../../src/engine/scoring.ts';
import {BUILTIN_ENGLISH_SET, RTL_FIXTURE_SET} from '../../src/engine/tileset.ts';
import {
  applyTypedInputString,
  backspaceDraftTile,
  handleBoardCellTap,
  placeSymbolAtCursor,
} from '../../src/web/entry/moveEntry.ts';

describe('SPEC 10.2 & 5.5.1 Move Entry UX Helpers', () => {
  it('skips occupied cells when advancing cursor and backspaces to the last placed tile', () => {
    const board = createEmptyBoard();
    // Existing 'E' at (7, 5)
    board[7][5] = {symbol: 'E', blank: false, points: 1, moveSeq: 1, playerId: 'p1'};

    // Tap (7,4) -> cursor set to (7,4) along
    let state = handleBoardCellTap(board, [], null, 7, 4);
    expect(state.nextCursor).toEqual({r: 7, c: 4, dir: 'along'});

    // Tap (7,4) again -> toggles direction to down, then again -> back to along
    state = handleBoardCellTap(board, [], state.nextCursor, 7, 4);
    expect(state.nextCursor?.dir).toBe('down');
    state = handleBoardCellTap(board, [], state.nextCursor, 7, 4);
    expect(state.nextCursor?.dir).toBe('along');

    // Type 'H' -> places at (7,4), skips occupied (7,5), lands cursor at (7,6)!
    const r1 = placeSymbolAtCursor(
      board,
      state.nextDraft,
      BUILTIN_ENGLISH_SET,
      state.nextCursor,
      'h',
      false,
    );
    expect(r1.ok).toBe(true);
    expect(r1.nextDraft).toEqual([{r: 7, c: 4, symbol: 'H', blank: false}]);
    expect(r1.nextCursor).toEqual({r: 7, c: 6, dir: 'along'});

    // Type 'Y' -> places at (7,6), cursor moves to (7,7)
    const r2 = placeSymbolAtCursor(
      board,
      r1.nextDraft,
      BUILTIN_ENGLISH_SET,
      r1.nextCursor,
      'y',
      false,
    );
    expect(r2.nextDraft).toEqual([
      {r: 7, c: 4, symbol: 'H', blank: false},
      {r: 7, c: 6, symbol: 'Y', blank: false},
    ]);

    // Backspace -> removes (7,6) and returns cursor to (7,6)
    const bs = backspaceDraftTile(r2.nextDraft, r2.nextCursor);
    expect(bs.nextDraft).toEqual([{r: 7, c: 4, symbol: 'H', blank: false}]);
    expect(bs.nextCursor).toEqual({r: 7, c: 6, dir: 'along'});
  });

  it('supports blank placement and rejects symbols not in active tile set (D18)', () => {
    const board = createEmptyBoard();
    const cursor = {r: 7, c: 7, dir: 'along' as const};

    const bad = applyTypedInputString(board, [], BUILTIN_ENGLISH_SET, cursor, 'é', false);
    expect(bad.error).toBe('Not in this tile set');
    expect(bad.nextDraft).toEqual([]);

    const blankRes = applyTypedInputString(board, [], BUILTIN_ENGLISH_SET, cursor, 'q', true);
    expect(blankRes.consumedBlank).toBe(true);
    expect(blankRes.nextDraft).toEqual([{r: 7, c: 7, symbol: 'Q', blank: true}]);
  });

  it('supports RTL logical coordinate entry (c increases along reading order) and scores E14 = 16', () => {
    const board = createEmptyBoard();
    const cursor = {r: 7, c: 4, dir: 'along' as const};
    const typed = applyTypedInputString(board, [], RTL_FIXTURE_SET, cursor, 'كتاب', false);
    expect(typed.error).toBeUndefined();
    expect(typed.nextDraft.map((t) => `${t.c}:${t.symbol}`)).toEqual(['4:ك', '5:ت', '6:ا', '7:ب']);
    const scored = scoreMove(board, STANDARD_LAYOUT, RTL_FIXTURE_SET, typed.nextDraft);
    expect(scored.ok).toBe(true);
    if (scored.ok) {
      expect(scored.move.words[0].text).toBe('كتاب');
      expect(scored.move.total).toBe(16);
    }
  });
});
