const COMBINING_MARK_RE = /\p{M}/u;
const ALLOWED_CODEPOINTS_RE = /^[\p{L}\p{M}\p{N}]+$/u;
const DISALLOWED_FORMAT_RE =
  /(?:\u200C|\u200D|[\u200E\u200F\u202A-\u202E\u2066-\u2069]|[\uFE00-\uFE0F])/u;
const BIDI_AND_CONTROL_RE = /(?:\p{Cc}|\u200E|\u200F|[\u202A-\u202E]|[\u2066-\u2069])/gu;

export function fallbackSplitGraphemes(input: string): string[] {
  const result: string[] = [];
  for (const cp of input) {
    if (result.length > 0 && COMBINING_MARK_RE.test(cp)) {
      result[result.length - 1] += cp;
    } else {
      result.push(cp);
    }
  }
  return result;
}

export function splitGraphemes(input: string, locale = 'en'): string[] {
  if (!input) return [];
  const IntlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      locales?: string | string[],
      options?: {granularity?: 'grapheme' | 'word' | 'sentence'},
    ) => {segment(input: string): Iterable<{segment: string}>};
  };

  if (typeof IntlWithSegmenter.Segmenter === 'function') {
    try {
      const segmenter = new IntlWithSegmenter.Segmenter(locale || 'en', {
        granularity: 'grapheme',
      });
      const out: string[] = [];
      for (const seg of segmenter.segment(input)) {
        out.push(seg.segment);
      }
      return out;
    } catch {
      return fallbackSplitGraphemes(input);
    }
  }
  return fallbackSplitGraphemes(input);
}

export function isValidLocale(locale: string): boolean {
  const trimmed = locale.trim();
  if (!trimmed) return false;
  try {
    const canonical = Intl.getCanonicalLocales(trimmed);
    return canonical.length > 0;
  } catch {
    return false;
  }
}

export function toLocaleUpper(input: string, locale: string): string {
  try {
    return input.toLocaleUpperCase(locale || undefined);
  } catch {
    return input.toUpperCase();
  }
}

export function normalizeSymbol(raw: string, locale: string): string {
  const nfc = raw.trim().normalize('NFC');
  return toLocaleUpper(nfc, locale).normalize('NFC');
}

export function validateSymbol(
  raw: string,
  locale: string,
): {ok: true; symbol: string} | {ok: false; error: string} {
  const trimmed = raw.trim().normalize('NFC');
  if (!trimmed) {
    return {ok: false, error: 'Symbol cannot be empty.'};
  }
  if (trimmed === '?') {
    return {ok: false, error: 'The "?" symbol is reserved for blanks.'};
  }
  if (DISALLOWED_FORMAT_RE.test(trimmed)) {
    return {ok: false, error: 'Symbol contains disallowed format or bidi control characters.'};
  }
  if (!ALLOWED_CODEPOINTS_RE.test(trimmed)) {
    return {
      ok: false,
      error:
        'Symbol may only contain letters, combining marks, or numbers (no spaces, punctuation, or emoji).',
    };
  }
  const graphemes = splitGraphemes(trimmed, locale);
  if (graphemes.length < 1 || graphemes.length > 3) {
    return {ok: false, error: 'Symbol must be 1 to 3 grapheme clusters.'};
  }
  const normalized = normalizeSymbol(trimmed, locale);
  const normGraphemes = splitGraphemes(normalized, locale);
  if (normGraphemes.length < 1 || normGraphemes.length > 3) {
    return {ok: false, error: 'Normalized symbol must be 1 to 3 grapheme clusters.'};
  }
  return {ok: true, symbol: normalized};
}

export function stripBidiAndControlChars(input: string): string {
  return input.replace(BIDI_AND_CONTROL_RE, '').trim().normalize('NFC');
}

export function validateName(
  raw: string,
  minGraphemes = 1,
  maxGraphemes = 24,
): {ok: true; name: string} | {ok: false; error: string} {
  const cleaned = stripBidiAndControlChars(raw);
  const graphemes = splitGraphemes(cleaned);
  if (graphemes.length < minGraphemes) {
    return {ok: false, error: `Name must be at least ${minGraphemes} character.`};
  }
  if (graphemes.length > maxGraphemes) {
    return {ok: false, error: `Name must be at most ${maxGraphemes} characters.`};
  }
  return {ok: true, name: cleaned};
}

export function bulkSplitSymbols(
  input: string,
  locale: string,
  existingSymbols: string[] = [],
): string[] {
  const existing = new Set(existingSymbols.map((s) => normalizeSymbol(s, locale)));
  const added: string[] = [];
  const nfc = input.normalize('NFC');
  const graphemes = splitGraphemes(nfc, locale);
  for (const g of graphemes) {
    const res = validateSymbol(g, locale);
    if (!res.ok) continue;
    if (!existing.has(res.symbol)) {
      existing.add(res.symbol);
      added.push(res.symbol);
    }
  }
  return added;
}
