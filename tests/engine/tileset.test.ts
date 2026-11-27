import {describe, expect, it} from 'vitest';
import {
  BUILTIN_ENGLISH_SET,
  getTileSetTotals,
  validateTileSetInput,
} from '../../src/engine/tileset.ts';

describe('SPEC 5.2 & 7.2 Tile Sets', () => {
  it('default English set has 100 tiles and 187 total letter points', () => {
    const totals = getTileSetTotals(BUILTIN_ENGLISH_SET);
    expect(totals.tileCount).toBe(100);
    expect(totals.totalPoints).toBe(187);
  });

  it('detects duplicate symbols after NFC and locale normalization', () => {
    const res = validateTileSetInput({
      name: 'Turkish Duplicate Test',
      locale: 'tr',
      direction: 'ltr',
      tiles: [
        {symbol: 'i', count: 2, points: 1},
        {symbol: 'İ', count: 2, points: 1},
      ],
      blanks: 2,
      rackSize: 7,
      bingoBonus: 50,
    });
    expect(res.ok).toBe(false);
  });

  it('rejects sets with all zero counts or invalid bounds', () => {
    const res = validateTileSetInput({
      name: '',
      locale: 'not a locale !!!',
      direction: 'sideways',
      tiles: [{symbol: 'A', count: 0, points: 1}],
      blanks: 11,
      rackSize: 0,
      bingoBonus: 201,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fieldErrors.name).toBeDefined();
      expect(res.fieldErrors.locale).toBeDefined();
      expect(res.fieldErrors.direction).toBeDefined();
      expect(res.fieldErrors.tiles).toBeDefined();
      expect(res.fieldErrors.blanks).toBeDefined();
      expect(res.fieldErrors.rackSize).toBeDefined();
      expect(res.fieldErrors.bingoBonus).toBeDefined();
    }
  });
});
