import {describe, expect, it} from 'vitest';
import {
  BUILTIN_WESPA_DICTIONARY_ID,
  BUILTIN_WESPA_DICTIONARY_META,
  DEFAULT_CHALLENGE_SETTINGS,
} from '../../src/engine/dictionary.ts';
import * as R from '../../src/engine/lobbyRules.ts';
import {BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {DictionaryMeta, LobbySettings} from '../../src/engine/types.ts';

const EN = BUILTIN_WESPA_DICTIONARY_META;
const DE: DictionaryMeta = {
  id: 'user-de',
  name: 'German',
  locale: 'de',
  wordCount: 100,
  builtIn: false,
};
const DICTS = [EN, DE];

function lobby(overrides: Partial<LobbySettings> = {}): LobbySettings {
  return {
    tileSet: BUILTIN_ENGLISH_SET,
    timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
    overtimeWarning: 'none',
    scorelessTurnLimit: 0,
    turnOrder: [],
    distributionMode: 'off',
    challenge: DEFAULT_CHALLENGE_SETTINGS,
    ...overrides,
  };
}

function withPreset(
  p: R.LobbyPresetDef,
  dicts: readonly DictionaryMeta[] = DICTS,
  locale = 'en',
): LobbySettings {
  const base = lobby();
  const patch = R.applyPreset(p, dicts, locale, base.challenge);
  return {
    ...base,
    timer: patch.timer,
    overtimeWarning: patch.overtimeWarning,
    scorelessTurnLimit: patch.scorelessTurnLimit,
    challenge: patch.challenge,
  };
}

describe('parseDraftNumber', () => {
  it('falls back on empty or non-numeric input', () => {
    expect(R.parseDraftNumber('', {min: 1, max: 10}, 5)).toBe(5);
    expect(R.parseDraftNumber('abc', {min: 1, max: 10}, 5)).toBe(5);
  });

  it('clamps to the range', () => {
    expect(R.parseDraftNumber('99', {min: 1, max: 10}, 5)).toBe(10);
    expect(R.parseDraftNumber('-4', {min: 0, max: 10}, 5)).toBe(0);
  });

  it('rounds by default and truncates when asked', () => {
    expect(R.parseDraftNumber('3.9', {min: -99, max: 99}, 0)).toBe(4);
    expect(R.parseDraftNumber('3.9', {min: -99, max: 99}, 0, 'trunc')).toBe(3);
  });
});

describe('timer', () => {
  it('resets seconds to the mode default when the mode changes', () => {
    const t = R.setTimerMode(
      {mode: 'none', seconds: 0, penaltyPerMinute: 2, maxOvertimeSeconds: 300},
      'chess',
    );
    expect(t).toEqual({mode: 'chess', seconds: 900, penaltyPerMinute: 2, maxOvertimeSeconds: 300});
  });

  it('keeps seconds when the mode does not change', () => {
    const t = R.setTimerMode(
      {mode: 'fixed', seconds: 45, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      'fixed',
    );
    expect(t.seconds).toBe(45);
  });

  it('clamps maxOvertimeSeconds cleanly', () => {
    const t = R.setMaxOvertimeSeconds(
      {mode: 'chess', seconds: 900, penaltyPerMinute: 2, maxOvertimeSeconds: 300},
      '120',
    );
    expect(t.maxOvertimeSeconds).toBe(120);
  });
});

describe('dictionary reconciliation', () => {
  it('matches on base locale', () => {
    expect(R.dictionariesForLocale([EN], 'en-GB')).toEqual([EN]);
  });

  it('switches the judge to manual when the new language has no dictionary', () => {
    const c = R.reconcileDictionary(DEFAULT_CHALLENGE_SETTINGS, DICTS, 'ja');
    expect(c.judgeMode).toBe('manual');
    expect(c.dictionaryId).toBeUndefined();
  });

  it('clears reject-on-submit along with the dictionary', () => {
    const strict = R.setRulesMode(DEFAULT_CHALLENGE_SETTINGS, 'valid_only');
    const c = R.reconcileDictionary(strict, DICTS, 'ja');
    expect(c.strictReject).toBeFalsy();
    expect(R.rulesModeOf(c)).toBe('free');
  });

  it('keeps the current dictionary when it still matches', () => {
    const c = R.reconcileDictionary(DEFAULT_CHALLENGE_SETTINGS, DICTS, 'en-US');
    expect(c.dictionaryId).toBe(BUILTIN_WESPA_DICTIONARY_ID);
  });

  it('picks a matching dictionary when the current one does not match', () => {
    const c = R.reconcileDictionary(DEFAULT_CHALLENGE_SETTINGS, DICTS, 'de');
    expect(c.dictionaryId).toBe('user-de');
  });

  it('keeps the judge manual when a dictionary judge is requested with no match', () => {
    const c = R.setJudgeMode(DEFAULT_CHALLENGE_SETTINGS, 'dictionary', [EN], 'de');
    expect(c.judgeMode).toBe('manual');
  });
});

describe('rules mode', () => {
  it.each(['free', 'valid_only', 'challenge'] as const)('round-trips %s', (mode) => {
    expect(R.rulesModeOf(R.setRulesMode(DEFAULT_CHALLENGE_SETTINGS, mode))).toBe(mode);
  });

  it('valid only turns challenges off', () => {
    expect(R.setRulesMode(DEFAULT_CHALLENGE_SETTINGS, 'valid_only').enabled).toBe(false);
  });

  it('valid only falls back to free without a dictionary judge', () => {
    const manual = {...DEFAULT_CHALLENGE_SETTINGS, judgeMode: 'manual' as const};
    expect(R.rulesModeOf(R.setRulesMode(manual, 'valid_only'))).toBe('free');
  });

  it('allows valid only whenever a dictionary matches locale regardless of judgeMode', () => {
    const manualNoDict = {
      ...DEFAULT_CHALLENGE_SETTINGS,
      judgeMode: 'manual' as const,
      dictionaryId: undefined,
      dictionaryMeta: undefined,
    };
    expect(R.canRejectInvalid(manualNoDict, DICTS, 'en')).toBe(true);
    expect(R.canRejectInvalid(manualNoDict, DICTS, 'ja')).toBe(false);
  });

  it('selecting valid only from manual with no dictionary picks first match, sets dictionary judge, and enables strictReject', () => {
    const manualNoDict = {
      ...DEFAULT_CHALLENGE_SETTINGS,
      judgeMode: 'manual' as const,
      dictionaryId: undefined,
      dictionaryMeta: undefined,
    };
    const next = R.setRulesMode(manualNoDict, 'valid_only', DICTS, 'de');
    expect(next.judgeMode).toBe('dictionary');
    expect(next.dictionaryId).toBe('user-de');
    expect(next.strictReject).toBe(true);
    expect(next.enabled).toBe(false);
  });

  it('preserves manual judging when selecting challenge mode', () => {
    const manual = {
      ...DEFAULT_CHALLENGE_SETTINGS,
      judgeMode: 'manual' as const,
      dictionaryId: undefined,
      dictionaryMeta: undefined,
    };
    const next = R.setRulesMode(manual, 'challenge', DICTS, 'en');
    expect(next.judgeMode).toBe('manual');
    expect(next.enabled).toBe(true);
    expect(next.strictReject).toBeFalsy();
  });

  it('selectDictionary sets dictionary metadata and forces dictionary judge mode', () => {
    const manual = {
      ...DEFAULT_CHALLENGE_SETTINGS,
      judgeMode: 'manual' as const,
      dictionaryId: undefined,
      dictionaryMeta: undefined,
    };
    const next = R.selectDictionary(manual, DE);
    expect(next.judgeMode).toBe('dictionary');
    expect(next.dictionaryId).toBe('user-de');
  });
});

describe('presets', () => {
  it('detects a fresh lobby as custom', () => {
    expect(R.detectLobbyPreset(lobby())).toBe('custom');
  });

  it('detects official after it is applied with a matching dictionary', () => {
    expect(R.detectLobbyPreset(withPreset(R.OFFICIAL_PRESET, DICTS, 'en'))).toBe('official');
  });

  it('detects casual after it is applied', () => {
    expect(R.detectLobbyPreset(withPreset(R.CASUAL_PRESET))).toBe('casual');
  });

  it('becomes custom when one preset-governed field is edited', () => {
    const s = withPreset(R.OFFICIAL_PRESET);
    expect(R.detectLobbyPreset({...s, scorelessTurnLimit: 5})).toBe('custom');
  });

  it('ignores distributionMode, tileSet, and matching dictionaryId in detection and application', () => {
    const customTileSet = {...BUILTIN_ENGLISH_SET, id: 'custom-en', locale: 'de'};
    const base = withPreset(R.OFFICIAL_PRESET, DICTS, 'de');
    const modified: LobbySettings = {
      ...base,
      tileSet: customTileSet,
      distributionMode: 'auto',
      challenge: R.withDictionary(base.challenge!, DE),
    };
    expect(R.detectLobbyPreset(modified)).toBe('official');

    const patch = R.applyPreset(R.OFFICIAL_PRESET, DICTS, 'de', modified.challenge);
    expect('tileSetId' in patch).toBe(false);
    expect('distributionMode' in patch).toBe(false);
    expect(patch.challenge.dictionaryId).toBe('user-de');
    expect(patch.challenge.judgeMode).toBe('dictionary');
  });

  it('falls back to manual judge and cancels official preset when no dictionary matches locale', () => {
    const patch = R.applyPreset(R.OFFICIAL_PRESET, DICTS, 'ja');
    expect(patch.challenge.judgeMode).toBe('manual');
    expect(patch.challenge.dictionaryId).toBeUndefined();
    const resulting = lobby({
      tileSet: {...BUILTIN_ENGLISH_SET, locale: 'ja'},
      timer: patch.timer,
      scorelessTurnLimit: patch.scorelessTurnLimit,
      challenge: patch.challenge,
    });
    expect(R.detectLobbyPreset(resulting)).toBe('custom');
  });

  it('toggles per-word flags on ChallengeRules and sets preset to custom when changed', () => {
    const official = R.applyPreset(R.OFFICIAL_PRESET, DICTS, 'en');
    const toggled = R.toggleRulePerWord(official.challenge, 'invalidChallengedPerWord');
    expect(toggled.rules.invalidChallengedPerWord).toBe(true);
    expect(toggled.preset).toBe('custom');
  });

  it('switches to custom when overtimeWarning, maxOvertimeSeconds, or any per-word rule diverges and restores on applyPreset', () => {
    const official = withPreset(R.OFFICIAL_PRESET, DICTS, 'en');
    expect(R.detectLobbyPreset(official)).toBe('official');

    expect(R.detectLobbyPreset({...official, overtimeWarning: 'everyone'})).toBe('custom');
    expect(
      R.detectLobbyPreset({
        ...official,
        timer: {...official.timer, maxOvertimeSeconds: 120},
      }),
    ).toBe('custom');

    for (const flag of [
      'validChallengerPerWord',
      'validChallengedPerWord',
      'invalidChallengerPerWord',
      'invalidChallengedPerWord',
    ] as const) {
      const diverged: LobbySettings = {
        ...official,
        challenge: {
          ...official.challenge!,
          rules: {...official.challenge!.rules, [flag]: true},
        },
      };
      expect(R.detectLobbyPreset(diverged)).toBe('custom');
    }

    const restored = R.applyPreset(R.CASUAL_PRESET, DICTS, 'en', {
      ...official.challenge!,
      rules: {...official.challenge!.rules, validChallengerPerWord: true},
    });
    expect(restored.overtimeWarning).toBe('none');
    expect(restored.challenge.rules.validChallengerPerWord).toBe(false);
  });
});
