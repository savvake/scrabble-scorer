// engine/lobbyRules.ts
// Pure lobby rules. No React, no network. The lobby UI reads these values and
// asks these functions for every change, so the rules live in one place and can be tested.

import {
    BUILTIN_WESPA_DICTIONARY_ID,
    BUILTIN_WESPA_DICTIONARY_META,
    CHALLENGE_PRESET_RULES,
    DEFAULT_CHALLENGE_SETTINGS,
    MAX_CHALLENGE_WINDOW_SECONDS,
    MIN_CHALLENGE_WINDOW_SECONDS,
    OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS,
    normalizeChallengeSettings,
} from './dictionary.ts';
import {BUILTIN_ENGLISH_SET} from './tileset.ts';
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
    return {...t, mode, seconds: DEFAULT_SECONDS_BY_MODE[mode]};
}

export function setTimerSeconds(t: TimerSettings, draft: string): TimerSettings {
    return {...t, seconds: parseDraftNumber(draft, LIMITS.seconds, t.seconds)};
}

export function setPenalty(t: TimerSettings, draft: string): TimerSettings {
    return {...t, penaltyPerMinute: parseDraftNumber(draft, LIMITS.penaltyPerMinute, t.penaltyPerMinute)};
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

export function patchChallenge(c: Challenge, partial: Partial<Challenge>): Challenge {
    return coherent({...c, ...partial});
}

export function withDictionary(c: Challenge, d: DictionaryMeta): Challenge {
    return coherent({...c, dictionaryId: d.id, dictionaryMeta: toDictionaryMeta(d)});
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

export type ChallengePointKey = Exclude<keyof ChallengeRules, 'validChallengerBurn'>;

export function setRulePoints(c: Challenge, key: ChallengePointKey, draft: string): Challenge {
    return setRule(c, key, parseDraftNumber(draft, LIMITS.challengePoints, c.rules[key], 'trunc'));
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
    scorelessTurnLimit: number;
    distributionMode: DistributionMode;
    challenge: Challenge;
}

export interface LobbyPresetDef {
    id: 'official' | 'casual';
    label: string;
    description: string;
    rules: LobbyRules;
    // Optional: if set, applying the preset also sets these. Otherwise the host's choice is kept.
    pins?: {tileSetId?: string; dictionaryId?: string};
}

export type LobbyPresetId = LobbyPresetDef['id'] | 'custom';

// ===== EDIT PRESET VALUES HERE. A new preset is one more object in LOBBY_PRESETS. =====

export const OFFICIAL_PRESET: LobbyPresetDef = {
    id: 'official',
    label: 'Official',
    description: 'Tournament rules: chess clock, dictionary judging, WESPA.',
    rules: {
        timer: {mode: 'chess', seconds: 900, penaltyPerMinute: 0},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        challenge: normalizeChallengeSettings(OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS),
    },
    pins: {tileSetId: BUILTIN_ENGLISH_SET.id, dictionaryId: BUILTIN_WESPA_DICTIONARY_ID},
};

export const CASUAL_PRESET: LobbyPresetDef = {
    id: 'casual',
    label: 'Casual',
    description: 'Relaxed: no clock, host rules on challenges.',
    rules: {
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
        scorelessTurnLimit: 0,
        distributionMode: 'off',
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
        scorelessTurnLimit: s.scorelessTurnLimit,
        distributionMode: s.distributionMode ?? 'off',
        challenge: normalizeChallengeSettings(s.challenge),
    };
}

// Only fields that define the rules are compared. The dictionary name, word count,
// and the derived `preset` field are left out.
function canonical(r: LobbyRules): string {
    const c = r.challenge;
    return JSON.stringify({
        timer:
        r.timer.mode === 'none'
    ? {mode: 'none'}
    : {mode: r.timer.mode, seconds: r.timer.seconds, penaltyPerMinute: r.timer.penaltyPerMinute},
    scorelessTurnLimit: r.scorelessTurnLimit,
    distributionMode: r.distributionMode,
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
                          },
    },
    });
}

export function matchesPreset(p: LobbyPresetDef, s: LobbySettings): boolean {
    const current = rulesOf(s);
    if (canonical(current) !== canonical(p.rules)) return false;
    if (p.pins?.tileSetId && s.tileSet.id !== p.pins.tileSetId) return false;
    if (p.pins?.dictionaryId && current.challenge.dictionaryId !== p.pins.dictionaryId) return false;
    return true;
}

export function detectLobbyPreset(
    s: LobbySettings,
    presets: readonly LobbyPresetDef[] = LOBBY_PRESETS,
): LobbyPresetId {
    return presets.find((p) => matchesPreset(p, s))?.id ?? 'custom';
}

export interface RulesPatch {
    tileSetId?: string;
    timer: TimerSettings;
    scorelessTurnLimit: number;
    distributionMode: DistributionMode;
    challenge: Challenge;
}

function findDictionary(id: string, dicts: readonly DictionaryMeta[]): DictionaryMeta | undefined {
    const found = dicts.find((d) => d.id === id);
    if (found) return toDictionaryMeta(found);
    return id === BUILTIN_WESPA_DICTIONARY_ID ? BUILTIN_WESPA_DICTIONARY_META : undefined;
}

export function applyPreset(p: LobbyPresetDef, dicts: readonly DictionaryMeta[]): RulesPatch {
    const pinned = p.pins?.dictionaryId ? findDictionary(p.pins.dictionaryId, dicts) : undefined;
    return {
        ...(p.pins?.tileSetId ? {tileSetId: p.pins.tileSetId} : {}),
        timer: p.rules.timer,
        scorelessTurnLimit: p.rules.scorelessTurnLimit,
        distributionMode: p.rules.distributionMode,
        challenge: pinned ? withDictionary(p.rules.challenge, pinned) : coherent(p.rules.challenge),
    };
}
