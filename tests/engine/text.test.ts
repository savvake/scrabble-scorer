import {describe, expect, it} from 'vitest';
import {
  bulkSplitSymbols,
  fallbackSplitGraphemes,
  normalizeSymbol,
  splitGraphemes,
  stripBidiAndControlChars,
  validateSymbol,
} from '../../src/engine/text.ts';

describe('SPEC 7.2 Unicode Text Rules', () => {
  it('splits graphemes including combining marks using Intl.Segmenter and fallback', () => {
    const composed = 'e\u0301'; // e + combining acute
    expect(splitGraphemes(composed)).toEqual([composed]);
    expect(fallbackSplitGraphemes(composed)).toEqual([composed]);

    const arabicWithDiacritic = 'بَ';
    expect(splitGraphemes(arabicWithDiacritic, 'ar')).toEqual([arabicWithDiacritic]);
    expect(fallbackSplitGraphemes(arabicWithDiacritic)).toEqual([arabicWithDiacritic]);
  });

  it('normalizes NFC and respects locale-aware uppercasing (tr: i -> İ)', () => {
    const nfd = 'e\u0301';
    const nfc = 'é';
    expect(normalizeSymbol(nfd, 'en')).toBe(nfc.toLocaleUpperCase('en'));
    expect(normalizeSymbol('i', 'tr')).toBe('İ');
    expect(normalizeSymbol('i', 'en')).toBe('I');
    // Unknown locale falls back gracefully
    expect(normalizeSymbol('a', 'zz-invalid-xyz')).toBe('A');
  });

  it('never strips diacritics: Arabic letter with mark differs from bare letter', () => {
    const bare = validateSymbol('ا', 'ar');
    const hamza = validateSymbol('أ', 'ar');
    expect(bare.ok && hamza.ok).toBe(true);
    if (bare.ok && hamza.ok) {
      expect(bare.symbol).not.toBe(hamza.symbol);
    }
  });

  it('rejects forbidden characters: ?, whitespace, punctuation, emoji, bidi controls, ZWJ/ZWNJ', () => {
    expect(validateSymbol('?', 'en').ok).toBe(false);
    expect(validateSymbol('A B', 'en').ok).toBe(false);
    expect(validateSymbol('A!', 'en').ok).toBe(false);
    expect(validateSymbol('😀', 'en').ok).toBe(false);
    expect(validateSymbol('A\u202E', 'en').ok).toBe(false);
    expect(validateSymbol('ب\u200D', 'ar').ok).toBe(false);
    expect(validateSymbol('ب\u200C', 'ar').ok).toBe(false);
    expect(validateSymbol('1234', 'en').ok).toBe(false); // > 3 graphemes
    expect(validateSymbol('CH', 'en')).toEqual({ok: true, symbol: 'CH'});
  });

  it('strips bidi controls from names', () => {
    expect(stripBidiAndControlChars('Alice\u202E\u200F')).toBe('Alice');
  });

  it('bulk-splits pasted letters into unique valid symbols', () => {
    const added = bulkSplitSymbols('أ ب ت ث أ 1 ?', 'ar', ['أ']);
    expect(added).toEqual(['ب', 'ت', 'ث', '1']);
  });
});
