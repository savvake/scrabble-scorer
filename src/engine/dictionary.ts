import {isValidLocale, stripBidiAndControlChars} from './text.ts';
import type {
  ChallengePreset,
  ChallengeRules,
  ChallengeSettings,
  ChallengeWordResult,
  DictionaryMeta,
  GameState,
  PlayerId,
  TileSet,
} from './types.ts';

export const BUILTIN_WESPA_DICTIONARY_ID = 'builtin-en-wespa';
export const BUILTIN_WESPA_DICTIONARY_NAME = 'WESPA (CSW21)';
export const BUILTIN_WESPA_LOCALE = 'en';
export const BUILTIN_WESPA_WORD_COUNT = 279076;

export const BUILTIN_WESPA_DICTIONARY_META: DictionaryMeta = {
  id: BUILTIN_WESPA_DICTIONARY_ID,
  name: BUILTIN_WESPA_DICTIONARY_NAME,
  locale: BUILTIN_WESPA_LOCALE,
  wordCount: BUILTIN_WESPA_WORD_COUNT,
  builtIn: true,
};

export const MAX_DICTIONARY_WORDS = 500_000;
export const MAX_DICTIONARY_BYTES = 10 * 1024 * 1024;
export const MIN_CHALLENGE_WINDOW_SECONDS = 15;
export const MAX_CHALLENGE_WINDOW_SECONDS = 120;
export const DEFAULT_CHALLENGE_WINDOW_SECONDS = 30;

export const CHALLENGE_PRESET_RULES: Record<Exclude<ChallengePreset, 'custom'>, ChallengeRules> = {
  double: {
    validChallengerPts: 0,
    validChallengerBurn: true,
    validChallengedPts: 0,
    invalidChallengerPts: 0,
    invalidChallengedPts: 0,
    validChallengerPerWord: false,
    validChallengedPerWord: false,
    invalidChallengerPerWord: false,
    invalidChallengedPerWord: false,
  },
  single: {
    validChallengerPts: 0,
    validChallengerBurn: false,
    validChallengedPts: 0,
    invalidChallengerPts: 0,
    invalidChallengedPts: 0,
    validChallengerPerWord: false,
    validChallengedPerWord: false,
    invalidChallengerPerWord: false,
    invalidChallengedPerWord: false,
  },
  penalty_5: {
    validChallengerPts: 0,
    validChallengerBurn: false,
    validChallengedPts: 5,
    invalidChallengerPts: 0,
    invalidChallengedPts: 0,
    validChallengerPerWord: false,
    validChallengedPerWord: false,
    invalidChallengerPerWord: false,
    invalidChallengedPerWord: false,
  },
};

export const DEFAULT_CHALLENGE_SETTINGS: ChallengeSettings = {
  enabled: false,
  challengerScope: 'next_player',
  windowMode: 'action',
  windowSeconds: DEFAULT_CHALLENGE_WINDOW_SECONDS,
  judgeMode: 'dictionary',
  dictionaryId: BUILTIN_WESPA_DICTIONARY_ID,
  dictionaryMeta: BUILTIN_WESPA_DICTIONARY_META,
  preset: 'double',
  rules: {...CHALLENGE_PRESET_RULES.double},
};

export const OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS: ChallengeSettings = {
  enabled: true,
  challengerScope: 'any_opponent',
  windowMode: 'action',
  windowSeconds: DEFAULT_CHALLENGE_WINDOW_SECONDS,
  judgeMode: 'dictionary',
  dictionaryId: BUILTIN_WESPA_DICTIONARY_ID,
  dictionaryMeta: BUILTIN_WESPA_DICTIONARY_META,
  strictReject: false,
  preset: 'double',
  rules: {
    validChallengerPts: 0,
    validChallengerBurn: true,
    validChallengedPts: 0,
    invalidChallengerPts: 0,
    invalidChallengedPts: 0,
    validChallengerPerWord: false,
    validChallengedPerWord: false,
    invalidChallengerPerWord: false,
    invalidChallengedPerWord: false,
  },
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  return Math.max(min, Math.min(max, n));
}

export function rulesMatchPreset(a: ChallengeRules, b: ChallengeRules): boolean {
  return (
    a.validChallengerPts === b.validChallengerPts &&
    a.validChallengerBurn === b.validChallengerBurn &&
    a.validChallengedPts === b.validChallengedPts &&
    a.invalidChallengerPts === b.invalidChallengerPts &&
    a.invalidChallengedPts === b.invalidChallengedPts &&
    Boolean(a.validChallengerPerWord) === Boolean(b.validChallengerPerWord) &&
    Boolean(a.validChallengedPerWord) === Boolean(b.validChallengedPerWord) &&
    Boolean(a.invalidChallengerPerWord) === Boolean(b.invalidChallengerPerWord) &&
    Boolean(a.invalidChallengedPerWord) === Boolean(b.invalidChallengedPerWord)
  );
}

export function detectMatchingChallengePreset(rules: ChallengeRules): ChallengePreset {
  if (rulesMatchPreset(rules, CHALLENGE_PRESET_RULES.double)) return 'double';
  if (rulesMatchPreset(rules, CHALLENGE_PRESET_RULES.single)) return 'single';
  if (rulesMatchPreset(rules, CHALLENGE_PRESET_RULES.penalty_5)) return 'penalty_5';
  return 'custom';
}

export function normalizeChallengeRules(raw?: Partial<ChallengeRules>): ChallengeRules {
  return {
    validChallengerPts: clampInt(raw?.validChallengerPts, -99, 99, 0),
    validChallengerBurn: Boolean(raw?.validChallengerBurn),
    validChallengedPts: clampInt(raw?.validChallengedPts, -99, 99, 0),
    invalidChallengerPts: clampInt(raw?.invalidChallengerPts, -99, 99, 0),
    invalidChallengedPts: clampInt(raw?.invalidChallengedPts, -99, 99, 0),
    validChallengerPerWord: Boolean(raw?.validChallengerPerWord),
    validChallengedPerWord: Boolean(raw?.validChallengedPerWord),
    invalidChallengerPerWord: Boolean(raw?.invalidChallengerPerWord),
    invalidChallengedPerWord: Boolean(raw?.invalidChallengedPerWord),
  };
}

export function normalizeChallengeSettings(raw?: Partial<ChallengeSettings>): ChallengeSettings {
  if (!raw) {
    return {
      ...DEFAULT_CHALLENGE_SETTINGS,
      rules: {...DEFAULT_CHALLENGE_SETTINGS.rules},
    };
  }
  const rules = normalizeChallengeRules(raw.rules);
  const preset = detectMatchingChallengePreset(rules);
  const judgeMode = raw.judgeMode === 'manual' ? 'manual' : 'dictionary';
  const windowMode = raw.windowMode === 'countdown' ? 'countdown' : 'action';
  const challengerScope = raw.challengerScope === 'any_opponent' ? 'any_opponent' : 'next_player';
  const windowSeconds = clampInt(
    raw.windowSeconds,
    MIN_CHALLENGE_WINDOW_SECONDS,
    MAX_CHALLENGE_WINDOW_SECONDS,
    DEFAULT_CHALLENGE_WINDOW_SECONDS,
  );
  const strictReject = Boolean(raw.strictReject);
  return {
    enabled: strictReject ? false : Boolean(raw.enabled),
    challengerScope,
    windowMode,
    windowSeconds,
    judgeMode,
    ...(raw.dictionaryId ? {dictionaryId: raw.dictionaryId} : {}),
    ...(raw.dictionaryMeta ? {dictionaryMeta: {...raw.dictionaryMeta}} : {}),
    ...(strictReject ? {strictReject: true} : {}),
    preset,
    rules,
  };
}

export function normalizeDictionaryWord(word: string, locale: string): string {
  const cleaned = stripBidiAndControlChars(word);
  if (!cleaned) return '';
  try {
    return isValidLocale(locale) ? cleaned.toLocaleUpperCase(locale) : cleaned.toUpperCase();
  } catch {
    return cleaned.toUpperCase();
  }
}

const VALID_WORD_TOKEN_REGEX = /^[\p{L}\p{M}\p{N}]+$/u;

export interface ParsedWordListResult {
  words: string[];
  totalLines: number;
  duplicatesRemoved: number;
  ignoredLines: number;
  unknownCharExamples: string[];
}

export function parseWordListText(
  rawText: string,
  locale: string,
  tileSet?: Pick<TileSet, 'tiles' | 'locale'>,
): ParsedWordListResult {
  const seen = new Set<string>();
  const lines = rawText.split(/\r?\n/);
  let duplicatesRemoved = 0;
  let ignoredLines = 0;
  const unknownSet = new Set<string>();

  let allowedChars: Set<string> | null = null;
  if (tileSet && tileSet.tiles.length > 0) {
    allowedChars = new Set<string>();
    for (const t of tileSet.tiles) {
      const sym = normalizeDictionaryWord(t.symbol, tileSet.locale);
      for (const ch of sym) {
        allowedChars.add(ch);
      }
    }
  }

  for (const rawLine of lines) {
    const trimmed = stripBidiAndControlChars(rawLine);
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      if (trimmed.length > 0) ignoredLines += 1;
      continue;
    }
    const firstToken = trimmed.split(/\s+/)[0] ?? '';
    const normalized = normalizeDictionaryWord(firstToken, locale);
    if (!normalized || normalized.length < 2 || !VALID_WORD_TOKEN_REGEX.test(normalized)) {
      ignoredLines += 1;
      continue;
    }
    if (seen.has(normalized)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(normalized);
    if (seen.size > MAX_DICTIONARY_WORDS) {
      break;
    }
    if (allowedChars && unknownSet.size < 8) {
      for (const ch of normalized) {
        if (!allowedChars.has(ch)) {
          unknownSet.add(ch);
          break;
        }
      }
    }
  }

  return {
    words: Array.from(seen),
    totalLines: lines.length,
    duplicatesRemoved,
    ignoredLines,
    unknownCharExamples: Array.from(unknownSet),
  };
}

export function evaluateWordsAgainstSet(
  words: {text: string}[],
  dictionaryWords: ReadonlySet<string>,
  locale: string,
): {wordResults: ChallengeWordResult[]; allValid: boolean; succeeded: boolean} {
  const wordResults: ChallengeWordResult[] = words.map((w) => {
    const normalized = normalizeDictionaryWord(w.text, locale);
    return {
      text: w.text,
      valid: normalized.length > 0 && dictionaryWords.has(normalized),
    };
  });
  const allValid = wordResults.length > 0 && wordResults.every((r) => r.valid);
  return {
    wordResults,
    allValid,
    succeeded: !allValid,
  };
}

export function formatChallengeRulesSummary(settings: ChallengeSettings | undefined): string {
  if (!settings || !settings.enabled) {
    return 'Challenges Off (honor system + Host Undo).';
  }
  const presetName =
    settings.preset === 'double'
      ? 'Double Challenge'
      : settings.preset === 'single'
        ? 'Single Challenge'
        : settings.preset === 'penalty_5'
          ? '5-Point Penalty'
          : 'Custom Rules';
  const scopeText =
    settings.challengerScope === 'any_opponent' ? 'Any opponent' : 'Next player only';
  const windowText =
    settings.windowMode === 'countdown'
      ? `${settings.windowSeconds}s countdown or next submit`
      : 'Until next turn action';
  const judgeText =
    settings.judgeMode === 'dictionary'
      ? `Auto-judged (${settings.dictionaryMeta?.name ?? settings.dictionaryId ?? 'Dictionary'})`
      : 'Manual Host ruling (pauses game)';
  return `${presetName} • ${scopeText} • ${windowText} • ${judgeText}.`;
}

export function getNextTurnPlayerId(
  state: Pick<GameState, 'players' | 'turnIndex' | 'queuedTurnBurns'>,
): PlayerId | undefined {
  if (state.players.length === 0) return undefined;
  return state.players[state.turnIndex]?.id;
}

export function getEligibleChallengerIds(state: GameState, nowMs?: number): PlayerId[] {
  const challenge = state.settings.challenge;
  if (!challenge?.enabled) return [];
  if (state.status !== 'in_progress' && state.status !== 'ending') return [];
  if (state.pendingChallenge) return [];
  const win = state.challengeWindow;
  if (!win) return [];
  if (
    challenge.windowMode === 'countdown' &&
    win.expiresAtMs !== null &&
    nowMs !== undefined &&
    nowMs > win.expiresAtMs
  ) {
    return [];
  }

  const moverId = win.playerId;
  const abandoned = new Set(state.abandonedPlayerIds ?? []);
  if (challenge.challengerScope === 'next_player') {
    const activeId = state.players[state.turnIndex]?.id;
    if (!activeId || activeId === moverId || abandoned.has(activeId)) return [];
    return [activeId];
  }
  return state.players.filter((p) => p.id !== moverId && !abandoned.has(p.id)).map((p) => p.id);
}
