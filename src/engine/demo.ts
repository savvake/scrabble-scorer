import {createEmptyBoard, STANDARD_LAYOUT} from './layout.ts';
import {scoreMove} from './scoring.ts';
import {BUILTIN_ENGLISH_SET, buildSymbolMap} from './tileset.ts';
import type {PlacedTile} from './types.ts';

function runE4Demo() {
  const board = createEmptyBoard();
  const map = buildSymbolMap(BUILTIN_ENGLISH_SET);

  const initialWord: PlacedTile[] = [...'HELLO'].map((symbol, idx) => ({
    r: 7,
    c: 3 + idx,
    symbol,
    blank: false,
  }));

  for (const t of initialWord) {
    const def = map.get(t.symbol)!;
    board[t.r][t.c] = {
      symbol: t.symbol,
      blank: false,
      points: def.points,
      moveSeq: 1,
      playerId: 'demo-p1',
    };
  }

  const moveTiles: PlacedTile[] = [
    {r: 8, c: 6, symbol: 'O', blank: false},
    {r: 8, c: 7, symbol: 'N', blank: false},
  ];

  const result = scoreMove(board, STANDARD_LAYOUT, BUILTIN_ENGLISH_SET, moveTiles);
  if (!result.ok) {
    console.error('Demo scoring failed:', result.code, result.message);
    process.exitCode = 1;
    return;
  }

  console.log('SPEC 5.7 Golden Case E4 Breakdown:');
  for (const w of result.move.words) {
    console.log(`  - ${w.text}: ${w.score} pts`);
  }
  console.log(`  Bingo bonus: ${result.move.bingo ? BUILTIN_ENGLISH_SET.bingoBonus : 0}`);
  console.log(`  Total: ${result.move.total} pts`);
}

runE4Demo();
