// engine/lobbyRules.ts
// Pure lobby rules. No React, no network. The lobby UI reads these values and
// asks these functions for every change, so the rules live in one place and can be tested.

import {
  BUILTIN_WESPA_DICTIONARY_ID,
  CHALLENGE_PRESET_RULES,
  DEFAULT_CHALLENGE_SETTINGS,
  MAX_CHALLENGE_WINDOW_SECONDS,
  MIN_CHALLENGE_WINDOW_SECONDS,
  OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS,
  normalizeChallengeSettings,
} from './dictionary.ts';
import type {
  ChallengeJudgeMode,
  ChallengeRules,
  ChallengeSettings,
  DictionaryMeta,
  DistributionMode,
  LobbySettings,
  TimerMode,
  TimerSettings,
} from './types.ts';

type Challenge = ChallengeSettings;

// ---------- Limits (the server should read these same values) ----------

export const LIMITS = {
  seconds: {min: 1, max: 7200},
  penaltyPerMinute: {min: 0, max: 100},
  maxOvertimeSeconds: {min: 0, max: 7200},
  scorelessTurnLimit: {min: 0, max: 50},
  challengePoints: {min: -99, max: 99},
  windowSeconds: {min: MIN_CHALLENGE_WINDOW_SECONDS, max: MAX_CHALLENGE_WINDOW_SECONDS},
  maxPlayers: 4,
} as const;

// ---------- Draft parsing: typed text -> clamped number ----------

export function parseDraftNumber(
  draft: string,
  range: {min: number; max: number},
  fallback: number,
  rounding: 'round' | 'trunc' = 'round',
): number {
  if (draft.trim() === '') return fallback;
  const n = Number(draft);
  if (!Number.isFinite(n)) return fallback;
  const whole = rounding === 'round' ? Math.round(n) : Math.trunc(n);
  return Math.max(range.min, Math.min(range.max, whole));
}

// ---------- Timer ----------

const DEFAULT_SECONDS_BY_MODE: Record<TimerMode, number> = {none: 0, chess: 900, fixed: 120};

export function setTimerMode(t: TimerSettings, mode: TimerMode): TimerSettings {
  if (mode === t.mode) return t;
  return {
    ...t,
    mode,
    seconds: DEFAULT_SECONDS_BY_MODE[mode],
    maxOvertimeSeconds: t.maxOvertimeSeconds ?? 300,
  };
}

export function setTimerSeconds(t: TimerSettings, draft: string): TimerSettings {
  return {...t, seconds: parseDraftNumber(draft, LIMITS.seconds, t.seconds)};
}

export function setPenalty(t: TimerSettings, draft: string): TimerSettings {
  return {
    ...t,
    penaltyPerMinute: parseDraftNumber(draft, LIMITS.penaltyPerMinute, t.penaltyPerMinute),
  };
}

export function setMaxOvertimeSeconds(t: TimerSettings, draft: string): TimerSettings {
  return {
    ...t,
    maxOvertimeSeconds: parseDraftNumber(
      draft,
      LIMITS.maxOvertimeSeconds,
      t.maxOvertimeSeconds ?? 300,
    ),
  };
}

export function setScoreless(current: number, draft: string): number {
  return parseDraftNumber(draft, LIMITS.scorelessTurnLimit, current);
}

// ---------- Distribution ----------

export const DISTRIBUTION_MODES: readonly DistributionMode[] = ['off', 'manual', 'auto'];

// ---------- Dictionary matching ----------

export function localeBase(locale: string): string {
  return locale.trim().toLowerCase().split('-')[0] ?? '';
}

export function dictionariesForLocale(
  dicts: readonly DictionaryMeta[],
  locale: string,
): DictionaryMeta[] {
  const exact = locale.trim().toLowerCase();
  const base = localeBase(locale);
  return dicts.filter((d) => {
    const dl = d.locale.trim().toLowerCase();
    return dl === exact || localeBase(dl) === base;
  });
}

export function toDictionaryMeta(d: DictionaryMeta): DictionaryMeta {
  return {id: d.id, name: d.name, locale: d.locale, wordCount: d.wordCount, builtIn: d.builtIn};
}

// ---------- Challenge settings ----------

// Keeps the settings consistent. Reject-on-submit needs a dictionary judge, and it
// turns post-play challenges off. Every challenge change goes through here.
function coherent(c: Challenge): Challenge {
  const canJudge = c.judgeMode === 'dictionary' && Boolean(c.dictionaryId);
  const strictReject = canJudge && Boolean(c.strictReject);
  return normalizeChallengeSettings({
    ...c,
    strictReject,
    enabled: strictReject ? false : Boolean(c.enabled),
  });
}

export function toggleChallengeTurnBurn(c: Challenge): Challenge {
  return patchChallenge(c, {
    rules: {
      ...c.rules,
      validChallengerBurn: !c.rules.validChallengerBurn,
    },
  });
}

export function patchChallenge(c: Challenge, partial: Partial<Challenge>): Challenge {
  return coherent({...c, ...partial});
}

export function withDictionary(c: Challenge, d: DictionaryMeta): Challenge {
  return coherent({...c, dictionaryId: d.id, dictionaryMeta: toDictionaryMeta(d)});
}

export function selectDictionary(c: Challenge, d: DictionaryMeta): Challenge {
  return coherent({
    ...c,
    judgeMode: 'dictionary',
    dictionaryId: d.id,
    dictionaryMeta: toDictionaryMeta(d),
  });
}

function withoutDictionary(c: Challenge): Challenge {
  return coherent({...c, judgeMode: 'manual', dictionaryId: undefined, dictionaryMeta: undefined});
}

// Call when the tile set (and so the language) changes.
export function reconcileDictionary(
  c: Challenge,
  dicts: readonly DictionaryMeta[],
  locale: string,
): Challenge {
  const matches = dictionariesForLocale(dicts, locale);
  if (matches.length === 0) {
    return c.judgeMode === 'dictionary' ? withoutDictionary(c) : coherent(c);
  }
  if (c.dictionaryId && matches.some((d) => d.id === c.dictionaryId)) return coherent(c);
  return withDictionary(c, matches[0]!);
}

export function setJudgeMode(
  c: Challenge,
  mode: ChallengeJudgeMode,
  dicts: readonly DictionaryMeta[],
  locale: string,
): Challenge {
  if (mode === 'manual') return coherent({...c, judgeMode: 'manual'});
  const matches = dictionariesForLocale(dicts, locale);
  // A dictionary judge needs a dictionary, so without one the judge stays manual.
  if (matches.length === 0) return coherent({...c, judgeMode: 'manual'});
  const pick = matches.find((d) => d.id === c.dictionaryId) ?? matches[0]!;
  return withDictionary({...c, judgeMode: 'dictionary'}, pick);
}

export function canRejectInvalid(
  _c: Challenge,
  dicts: readonly DictionaryMeta[],
  locale: string,
): boolean {
  return dictionariesForLocale(dicts, locale).length > 0;
}

export function setRule<K extends keyof ChallengeRules>(
  c: Challenge,
  key: K,
  value: ChallengeRules[K],
): Challenge {
  return coherent({...c, rules: {...c.rules, [key]: value} as ChallengeRules});
}

export type ChallengePointKey =
  | 'validChallengerPts'
  | 'validChallengedPts'
  | 'invalidChallengerPts'
  | 'invalidChallengedPts';

export type ChallengePerWordKey =
  | 'validChallengerPerWord'
  | 'validChallengedPerWord'
  | 'invalidChallengerPerWord'
  | 'invalidChallengedPerWord';

export function setRulePoints(c: Challenge, key: ChallengePointKey, draft: string): Challenge {
  return setRule(c, key, parseDraftNumber(draft, LIMITS.challengePoints, c.rules[key], 'trunc'));
}

export function toggleRulePerWord(c: Challenge, key: ChallengePerWordKey): Challenge {
  return setRule(c, key, !c.rules[key]);
}

export function setWindowSeconds(c: Challenge, draft: string): Challenge {
  return patchChallenge(c, {
    windowSeconds: parseDraftNumber(draft, LIMITS.windowSeconds, c.windowSeconds),
  });
}

// ---------- Rules mode: the single Free / Valid only / Challenge control ----------

export type RulesMode = 'free' | 'valid_only' | 'challenge';

export function rulesModeOf(c: Challenge): RulesMode {
  if (c.strictReject) return 'valid_only';
  return c.enabled ? 'challenge' : 'free';
}

export function setRulesMode(
  c: Challenge,
  mode: RulesMode,
  dicts?: readonly DictionaryMeta[],
  locale?: string,
): Challenge {
  if (mode === 'valid_only' && dicts && locale !== undefined) {
    const matches = dictionariesForLocale(dicts, locale);
    if (matches.length === 0) {
      return coherent({...c, strictReject: false, enabled: false});
    }
    const pick = (c.dictionaryId && matches.find((d) => d.id === c.dictionaryId)) || matches[0]!;
    return coherent({
      ...c,
      judgeMode: 'dictionary',
      dictionaryId: pick.id,
      dictionaryMeta: toDictionaryMeta(pick),
      strictReject: true,
      enabled: false,
    });
  }
  return coherent({
    ...c,
    strictReject: mode === 'valid_only',
    enabled: mode === 'challenge',
  });
}

// ---------- Lobby presets ----------
// Presets are data. A preset is a named set of rules. The lobby never stores which
// preset is active; it is detected from the current rules.

export interface LobbyRules {
  timer: TimerSettings;
  overtimeWarning: 'none' | 'anyone' | 'everyone';
  scorelessTurnLimit: number;
  challenge: Challenge;
}

export interface LobbyPresetDef {
  id: 'official' | 'casual';
  label: string;
  description: string;
  rules: LobbyRules;
}

export type LobbyPresetId = LobbyPresetDef['id'] | 'custom';

// ===== EDIT PRESET VALUES HERE. A new preset is one more object in LOBBY_PRESETS. =====

export const OFFICIAL_PRESET: LobbyPresetDef = {
  id: 'official',
  label: 'Official',
  description: 'Tournament rules: chess clock, auto-judge, action challenges.',
  rules: {
    timer: {mode: 'chess', seconds: 900, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
    overtimeWarning: 'none',
    scorelessTurnLimit: 6,
    challenge: normalizeChallengeSettings(OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS),
  },
};

export const CASUAL_PRESET: LobbyPresetDef = {
  id: 'casual',
  label: 'Casual',
  description: 'Relaxed: no clock, host rules on challenges.',
  rules: {
    timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
    overtimeWarning: 'none',
    scorelessTurnLimit: 0,
    challenge: normalizeChallengeSettings({
      ...DEFAULT_CHALLENGE_SETTINGS,
      enabled: true,
      challengerScope: 'next_player',
      windowMode: 'action',
      judgeMode: 'manual',
      strictReject: false,
      dictionaryId: undefined,
      dictionaryMeta: undefined,
      rules: {...CHALLENGE_PRESET_RULES.single},
    }),
  },
};

export const LOBBY_PRESETS: readonly LobbyPresetDef[] = [OFFICIAL_PRESET, CASUAL_PRESET];

export function rulesOf(s: LobbySettings): LobbyRules {
  return {
    timer: s.timer,
    overtimeWarning: s.overtimeWarning ?? 'none',
    scorelessTurnLimit: s.scorelessTurnLimit,
    challenge: normalizeChallengeSettings(s.challenge),
  };
}

// Only the preset-governed rule fields are compared; distributionMode, tileSet,
// dictionary selection, players, and turn order stay completely independent.
function canonical(r: LobbyRules): string {
  const c = r.challenge;
  return JSON.stringify({
    timer:
      r.timer.mode === 'none'
        ? {mode: 'none'}
        : {
            mode: r.timer.mode,
            seconds: r.timer.seconds,
            penaltyPerMinute: r.timer.penaltyPerMinute,
            maxOvertimeSeconds: r.timer.maxOvertimeSeconds ?? 300,
          },
    overtimeWarning: r.overtimeWarning ?? 'none',
    scorelessTurnLimit: r.scorelessTurnLimit,
    challenge: {
      enabled: c.enabled,
      strictReject: Boolean(c.strictReject),
      challengerScope: c.challengerScope,
      windowMode: c.windowMode,
      windowSeconds: c.windowMode === 'countdown' ? c.windowSeconds : 0,
      judgeMode: c.judgeMode,
      rules: {
        validChallengerPts: c.rules.validChallengerPts,
        validChallengerBurn: c.rules.validChallengerBurn,
        validChallengedPts: c.rules.validChallengedPts,
        invalidChallengerPts: c.rules.invalidChallengerPts,
        invalidChallengedPts: c.rules.invalidChallengedPts,
        validChallengerPerWord: Boolean(c.rules.validChallengerPerWord),
        validChallengedPerWord: Boolean(c.rules.validChallengedPerWord),
        invalidChallengerPerWord: Boolean(c.rules.invalidChallengerPerWord),
        invalidChallengedPerWord: Boolean(c.rules.invalidChallengedPerWord),
      },
    },
  });
}

export function matchesPreset(p: LobbyPresetDef, s: LobbySettings): boolean {
  const current = rulesOf(s);
  return canonical(current) === canonical(p.rules);
}

export function detectLobbyPreset(
  s: LobbySettings,
  presets: readonly LobbyPresetDef[] = LOBBY_PRESETS,
): LobbyPresetId {
  return presets.find((p) => matchesPreset(p, s))?.id ?? 'custom';
}

export interface RulesPatch {
  timer: TimerSettings;
  overtimeWarning: 'none' | 'anyone' | 'everyone';
  scorelessTurnLimit: number;
  challenge: Challenge;
}

export function applyPreset(
  p: LobbyPresetDef,
  dicts: readonly DictionaryMeta[],
  locale = 'en',
  currentChallenge?: Challenge,
): RulesPatch {
  const matches = dictionariesForLocale(dicts, locale);
  if (p.rules.challenge.judgeMode === 'dictionary') {
    if (matches.length === 0) {
      return {
        timer: p.rules.timer,
        overtimeWarning: p.rules.overtimeWarning,
        scorelessTurnLimit: p.rules.scorelessTurnLimit,
        challenge: withoutDictionary(p.rules.challenge),
      };
    }
    const preferred =
      (currentChallenge?.dictionaryId
        ? matches.find((d) => d.id === currentChallenge.dictionaryId)
        : undefined) ??
      matches.find((d) => d.id === BUILTIN_WESPA_DICTIONARY_ID) ??
      matches[0]!;
    return {
      timer: p.rules.timer,
      overtimeWarning: p.rules.overtimeWarning,
      scorelessTurnLimit: p.rules.scorelessTurnLimit,
      challenge: selectDictionary(p.rules.challenge, preferred),
    };
  }
  const keptDict = currentChallenge?.dictionaryId
    ? matches.find((d) => d.id === currentChallenge.dictionaryId)
    : undefined;
  return {
    timer: p.rules.timer,
    overtimeWarning: p.rules.overtimeWarning,
    scorelessTurnLimit: p.rules.scorelessTurnLimit,
    challenge: coherent({
      ...p.rules.challenge,
      ...(keptDict ? {dictionaryId: keptDict.id, dictionaryMeta: toDictionaryMeta(keptDict)} : {}),
    }),
  };
}
