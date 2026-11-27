import {describe, expect, it} from 'vitest';
import {getPremium, STANDARD_LAYOUT} from '../../src/engine/layout.ts';

describe('SPEC 5.1 Board Layout', () => {
  it('has exact premium square counts: 8 TW, 17 DW, 12 TL, 24 DL', () => {
    const counts = {TW: 0, DW: 0, TL: 0, DL: 0};
    for (let r = 0; r < STANDARD_LAYOUT.size; r++) {
      for (let c = 0; c < STANDARD_LAYOUT.size; c++) {
        const p = getPremium(STANDARD_LAYOUT, r, c);
        if (p) counts[p]++;
      }
    }
    expect(counts).toEqual({TW: 8, DW: 17, TL: 12, DL: 24});
    expect(getPremium(STANDARD_LAYOUT, 7, 7)).toBe('DW');
  });

  it('is symmetric under horizontal flip, vertical flip, and transpose', () => {
    const N = STANDARD_LAYOUT.size;
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const p = getPremium(STANDARD_LAYOUT, r, c);
        expect(getPremium(STANDARD_LAYOUT, r, N - 1 - c)).toBe(p);
        expect(getPremium(STANDARD_LAYOUT, N - 1 - r, c)).toBe(p);
        expect(getPremium(STANDARD_LAYOUT, c, r)).toBe(p);
      }
    }
  });
});
