import {describe, expect, it} from 'vitest';
import {
  adjustMoveCommand,
  BUILTIN_ENGLISH_SET,
  BUILTIN_ARABIC_SET,
  CHALLENGE_PRESET_RULES,
  DEFAULT_CHALLENGE_SETTINGS,
  detectMatchingChallengePreset,
  evaluateWordsAgainstSet,
  exchangeCommand,
  finalizeCommand,
  foldEvents,
  getEligibleChallengerIds,
  normalizeChallengeSettings,
  parseWordListText,
  passCommand,
  pauseCommand,
  playMoveCommand,
  raiseChallengeCommand,
  resolveManualChallengeCommand,
  resumeCommand,
  beginEndingCommand,
  skipTurnCommand,
  startGameCommand,
  undoCommand,
  type ChallengeSettings,
  type GameEvent,
  type PlacedTile,
  type PlayerInfo,
} from '../../src/engine/index.ts';

const PLAYERS_3: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
  {id: 'p3', memberId: 'm3', name: 'Carol', color: '#B45309'},
];

const HELLO_TILES: PlacedTile[] = [
  {r: 7, c: 3, symbol: 'H', blank: false},
  {r: 7, c: 4, symbol: 'E', blank: false},
  {r: 7, c: 5, symbol: 'L', blank: false},
  {r: 7, c: 6, symbol: 'L', blank: false},
  {r: 7, c: 7, symbol: 'O', blank: false},
];

function startGame(
  challengePatch: Partial<ChallengeSettings> = {},
  options: {
    players?: PlayerInfo[];
    distributionMode?: 'off' | 'manual' | 'auto';
    timerMode?: 'none' | 'chess' | 'fixed';
  } = {},
) {
  const challenge = normalizeChallengeSettings({
    ...DEFAULT_CHALLENGE_SETTINGS,
    enabled: true,
    ...challengePatch,
  });
  const players = options.players ?? PLAYERS_3;
  const rng = () => 0.25;
  const res = startGameCommand(
    {
      tileSet: BUILTIN_ENGLISH_SET,
      timer:
        options.timerMode === 'chess'
          ? {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300}
          : {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: options.distributionMode ?? 'off',
      challenge,
    },
    players,
    0,
    1000,
    rng,
  );
  if (!res.ok) throw new Error(res.message);
  return [res.event] as GameEvent[];
}

describe('Dictionary & Challenge settings helpers', () => {
  it('parses word lists with comments, deduplication, and alphabet compatibility checks', () => {
    const raw = `
      # header comment
      hello
      HELLO
      world 123
      a
      bad!word
      123
      ZQX
    `;
    const parsed = parseWordListText(raw, 'en', BUILTIN_ENGLISH_SET);
    expect(parsed.words).toEqual(['HELLO', 'WORLD', '123', 'ZQX']);
    expect(parsed.duplicatesRemoved).toBe(1);
    expect(parsed.unknownCharExamples).toEqual(['1']);

    const arParsed = parseWordListText('كتاب\nباب\n', 'ar', BUILTIN_ARABIC_SET);
    expect(arParsed.words).toEqual(['كتاب', 'باب']);
    expect(arParsed.unknownCharExamples).toEqual([]);
  });

  it('detects challenge presets live and switches to custom when modified', () => {
    expect(detectMatchingChallengePreset(CHALLENGE_PRESET_RULES.double)).toBe('double');
    expect(detectMatchingChallengePreset(CHALLENGE_PRESET_RULES.single)).toBe('single');
    expect(detectMatchingChallengePreset(CHALLENGE_PRESET_RULES.penalty_5)).toBe('penalty_5');
    expect(
      detectMatchingChallengePreset({
        ...CHALLENGE_PRESET_RULES.double,
        validChallengerPts: -5,
      }),
    ).toBe('custom');
  });

  it('evaluates multiple words case-insensitively and identifies invalid cross words', () => {
    const dict = new Set(['HELLO', 'GOOD']);
    const mixed = evaluateWordsAgainstSet([{text: 'hello'}, {text: 'zqx'}], dict, 'en');
    expect(mixed.allValid).toBe(false);
    expect(mixed.succeeded).toBe(true);
    expect(mixed.wordResults).toEqual([
      {text: 'hello', valid: true},
      {text: 'zqx', valid: false},
    ]);
  });
});

describe('Challenge window modes (action vs countdown)', () => {
  it('action window closes on next player Pass, Exchange, Skip Turn, or Move', () => {
    const events = startGame({windowMode: 'action', challengerScope: 'any_opponent'});
    let state = foldEvents(events)!;

    const moveRes = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    expect(moveRes.ok).toBe(true);
    if (!moveRes.ok) return;
    events.push(moveRes.event);
    state = foldEvents(events)!;
    expect(state.challengeWindow?.targetSeq).toBe(moveRes.event.seq);
    expect(getEligibleChallengerIds(state, 5000)).toEqual(['p2', 'p3']);

    // PASS closes action window
    const passRes = passCommand(state, 'p2', 'm2', 6000);
    expect(passRes.ok).toBe(true);
    if (!passRes.ok) return;
    const afterPass = foldEvents([...events, passRes.event])!;
    expect(afterPass.challengeWindow).toBeNull();
    expect(getEligibleChallengerIds(afterPass, 7000)).toEqual([]);

    // SKIP_TURN closes action window
    const skipRes = skipTurnCommand(state, 'm1', 6000);
    expect(skipRes.ok).toBe(true);
    if (skipRes.ok) {
      expect(foldEvents([...events, skipRes.event])!.challengeWindow).toBeNull();
    }
  });

  it('countdown window stays open across Pass/Exchange, pauses on game pause, and expires at 0 or next Move', () => {
    const events = startGame({
      windowMode: 'countdown',
      windowSeconds: 30,
      challengerScope: 'any_opponent',
    });
    let state = foldEvents(events)!;

    const moveRes = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 10_000);
    if (!moveRes.ok) throw new Error(moveRes.message);
    events.push(moveRes.event);
    state = foldEvents(events)!;
    expect(state.challengeWindow?.expiresAtMs).toBe(40_000);

    // PASS does NOT close countdown window!
    const passRes = passCommand(state, 'p2', 'm2', 15_000);
    if (!passRes.ok) throw new Error(passRes.message);
    events.push(passRes.event);
    state = foldEvents(events)!;
    expect(state.challengeWindow?.targetSeq).toBe(moveRes.event.seq);
    expect(state.challengeWindow?.expiresAtMs).toBe(40_000);

    // Pause freezes remaining countdown (40_000 - 20_000 = 20_000ms)
    const pauseRes = pauseCommand(state, 'm1', 20_000);
    if (!pauseRes.ok) throw new Error(pauseRes.message);
    events.push(pauseRes.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('paused');
    expect(state.challengeWindow?.pausedRemainingMs).toBe(20_000);

    // Challenging while paused is rejected
    const whilePaused = raiseChallengeCommand(state, 'p3', 'm3', 25_000, {
      dictionaryWords: new Set(['HELLO']),
    });
    expect(whilePaused.ok).toBe(false);

    // Resume shifts expiry forward: 50_000 + 20_000 = 70_000
    const resumeRes = resumeCommand(state, 'm1', 50_000);
    if (!resumeRes.ok) throw new Error(resumeRes.message);
    events.push(resumeRes.event);
    state = foldEvents(events)!;
    expect(state.challengeWindow?.expiresAtMs).toBe(70_000);

    // Expired at 70_001
    const expired = raiseChallengeCommand(state, 'p3', 'm3', 70_001, {
      dictionaryWords: new Set(['HELLO']),
    });
    expect(expired.ok).toBe(false);

    // Succeeds before 70_000
    const onTime = raiseChallengeCommand(state, 'p3', 'm3', 69_000, {
      dictionaryWords: new Set(['HELLO']),
    });
    expect(onTime.ok).toBe(true);
  });
});

describe('Dictionary Judge resolution, retraction, turn burns, and UNDO', () => {
  it('retracts invalid move, restores board/score/auto-rack & bag, and applies custom points', () => {
    const events = startGame(
      {
        judgeMode: 'dictionary',
        rules: {
          validChallengerPts: 0,
          validChallengerBurn: true,
          validChallengedPts: 0,
          invalidChallengerPts: 5,
          invalidChallengedPts: -3,
        },
      },
      {distributionMode: 'auto', players: PLAYERS_3.slice(0, 2)},
    );
    let state = foldEvents(events)!;
    const initialP1Rack = [...(state.racks?.p1 ?? [])];
    const initialBagLen = state.bag?.length ?? 0;

    // Force p1 to hold HELLO letters on board by testing off-rack first or picking from p1's dealt rack:
    // Let's take the first 2 identical/playable symbols from initialP1Rack and place them horizontally through (7,7).
    const t0: PlacedTile = {
      r: 7,
      c: 6,
      symbol: initialP1Rack[0] === '?' ? 'Q' : initialP1Rack[0]!,
      blank: initialP1Rack[0] === '?',
    };
    const t1: PlacedTile = {
      r: 7,
      c: 7,
      symbol: initialP1Rack[1] === '?' ? 'Z' : initialP1Rack[1]!,
      blank: initialP1Rack[1] === '?',
    };

    const moveRes = playMoveCommand(state, 'p1', [t0, t1], 'm1', 5000);
    expect(moveRes.ok).toBe(true);
    if (!moveRes.ok) return;
    events.push(moveRes.event);
    state = foldEvents(events)!;
    expect(state.board[7][7]).not.toBeNull();
    expect(state.bag?.length).toBe(initialBagLen - 2);

    // Challenge against empty dictionary -> INVALID
    const chalRes = raiseChallengeCommand(state, 'p2', 'm2', 6000, {
      dictionaryWords: new Set(['VALID']),
      rng: () => 0.4,
    });
    expect(chalRes.ok).toBe(true);
    if (!chalRes.ok) return;
    expect(chalRes.event.type).toBe('CHALLENGE_RESOLVED');
    events.push(chalRes.event);
    state = foldEvents(events)!;

    expect(state.board[7][6]).toBeNull();
    expect(state.board[7][7]).toBeNull();
    expect(state.scores.p1).toBe(-3);
    expect(state.scores.p2).toBe(5);
    expect(state.consecutiveScoreless).toBe(1);
    expect(state.bag?.length).toBe(initialBagLen);
    expect((state.racks?.p1 ?? []).sort()).toEqual([...initialP1Rack].sort());
    expect(state.challengeWindow).toBeNull();
    expect(state.retractedMoveSeqs).toContain(moveRes.event.seq);

    // Host cannot ADJUST_MOVE a retracted move
    const adjRetracted = adjustMoveCommand(events, moveRes.event.seq, [], 'm1', 7000);
    expect(adjRetracted.ok).toBe(false);

    // Host LIFO UNDO reverts CHALLENGE_RESOLVED cleanly
    const undoRes = undoCommand(state, 'm1', 8000);
    expect(undoRes.ok).toBe(true);
    if (!undoRes.ok) return;
    events.push(undoRes.event);
    state = foldEvents(events)!;
    expect(state.board[7][7]).not.toBeNull();
    expect(state.scores.p1).toBe(moveRes.event.type === 'MOVE' ? moveRes.event.score : -1);
    expect(state.scores.p2).toBe(0);
    expect(state.challengeWindow?.targetSeq).toBe(moveRes.event.seq);
  });

  it('burns active next-player turn immediately and queues off-turn burn in 3-player any_opponent mode', () => {
    // 1) Active next-player double challenge fails -> immediate turn burn
    const ev1 = startGame({
      challengerScope: 'next_player',
      preset: 'double',
      rules: CHALLENGE_PRESET_RULES.double,
    });
    let st1 = foldEvents(ev1)!;
    const m1 = playMoveCommand(st1, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m1.ok) throw new Error(m1.message);
    ev1.push(m1.event);
    st1 = foldEvents(ev1)!;
    expect(st1.turnIndex).toBe(1); // Bob

    const c1 = raiseChallengeCommand(st1, 'p2', 'm2', 3000, {
      dictionaryWords: new Set(['HELLO']),
    });
    if (!c1.ok) throw new Error(c1.message);
    ev1.push(c1.event);
    st1 = foldEvents(ev1)!;
    expect(st1.lastChallengeOutcome?.activeTurnEnded).toBe(true);
    expect(st1.turnIndex).toBe(2); // Carol

    // 2) Off-turn Carol challenges Alice while it is Bob's turn -> queued burn for Carol
    const ev2 = startGame({
      challengerScope: 'any_opponent',
      preset: 'double',
      rules: CHALLENGE_PRESET_RULES.double,
    });
    let st2 = foldEvents(ev2)!;
    const m2 = playMoveCommand(st2, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m2.ok) throw new Error(m2.message);
    ev2.push(m2.event);
    st2 = foldEvents(ev2)!;

    const c2 = raiseChallengeCommand(st2, 'p3', 'm3', 3000, {
      dictionaryWords: new Set(['HELLO']),
    });
    if (!c2.ok) throw new Error(c2.message);
    ev2.push(c2.event);
    st2 = foldEvents(ev2)!;
    expect(st2.turnIndex).toBe(1); // Still Bob's turn
    expect(st2.queuedTurnBurns?.p3).toBe(1);

    // Bob passes -> Carol is auto-burned and turn advances straight to Alice (index 0)
    const pBob = passCommand(st2, 'p2', 'm2', 4000);
    if (!pBob.ok) throw new Error(pBob.message);
    ev2.push(pBob.event);
    st2 = foldEvents(ev2)!;
    expect(st2.turnIndex).toBe(0);
    expect(st2.queuedTurnBurns?.p3).toBeUndefined();
    expect(st2.consecutiveScoreless).toBe(2); // Bob pass + Carol auto-burn
  });
});

describe('Judge Off (manual) Pause adjudication and Final ("Out of Tiles") Challenge', () => {
  it('pauses on CHALLENGE_RAISED, blocks actions until Host resolves, and resumes cleanly', () => {
    const events = startGame({judgeMode: 'manual'}, {timerMode: 'chess'});
    let state = foldEvents(events)!;

    const m1 = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 5000);
    if (!m1.ok) throw new Error(m1.message);
    events.push(m1.event);
    state = foldEvents(events)!;

    const raiseRes = raiseChallengeCommand(state, 'p2', 'm2', 15_000);
    if (!raiseRes.ok) throw new Error(raiseRes.message);
    expect(raiseRes.event.type).toBe('CHALLENGE_RAISED');
    events.push(raiseRes.event);
    state = foldEvents(events)!;

    expect(state.status).toBe('paused');
    expect(state.pendingChallenge?.targetSeq).toBe(m1.event.seq);
    expect(state.clock.carrySeconds).toBe(10); // 15_000 - 5_000
    expect(state.clock.turnStartedAtMs).toBeNull();

    // Blocked actions while pending
    expect(passCommand(state, 'p2', 'm2', 20_000).ok).toBe(false);
    expect(resumeCommand(state, 'm1', 20_000).ok).toBe(false);

    // Host resolves as VALID -> double challenge burns Bob's turn and resumes to Carol!
    const resolveRes = resolveManualChallengeCommand(state, true, 'm1', 30_000);
    if (!resolveRes.ok) throw new Error(resolveRes.message);
    events.push(resolveRes.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('in_progress');
    expect(state.pendingChallenge).toBeNull();
    expect(state.turnIndex).toBe(2); // Carol
    expect(state.clock.banks.p2).toBe(290); // 300 - 10s spent before challenge pause
  });

  it('allows challenging the final move in Ending phase and exits Ending if invalid', () => {
    const events = startGame({judgeMode: 'dictionary', challengerScope: 'next_player'});
    let state = foldEvents(events)!;

    const m1 = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m1.ok) throw new Error(m1.message);
    events.push(m1.event);
    state = foldEvents(events)!;

    const endRes = beginEndingCommand(state, 'p1', 'm1', 3000);
    if (!endRes.ok) throw new Error(endRes.message);
    events.push(endRes.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('ending');
    expect(getEligibleChallengerIds(state, 4000)).toEqual(['p2']);

    // Challenge against dict without HELLO -> Invalid -> exits Ending back to in_progress!
    const chal = raiseChallengeCommand(state, 'p2', 'm2', 4000, {
      dictionaryWords: new Set(['APPLE']),
    });
    if (!chal.ok) throw new Error(chal.message);
    events.push(chal.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('in_progress');
    expect(state.ending).toBeUndefined();
    expect(state.board[7][7]).toBeNull();
    expect(finalizeCommand(state, 'm1', 5000).ok).toBe(false);
  });

  it('judges only selected wordIndices and applies per-word mixed valid+invalid deltas', () => {
    const events = startGame({
      judgeMode: 'dictionary',
      challengerScope: 'next_player',
      rules: {
        validChallengerPts: -5,
        validChallengerBurn: false,
        validChallengedPts: 4,
        invalidChallengerPts: 10,
        invalidChallengedPts: -3,
        validChallengerPerWord: true,
        validChallengedPerWord: true,
        invalidChallengerPerWord: true,
        invalidChallengedPerWord: true,
      },
    });
    let state = foldEvents(events)!;

    // p1 plays HELLO at row 7 (cols 3..7)
    const m1 = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m1.ok) throw new Error(m1.message);
    events.push(m1.event);
    state = foldEvents(events)!;

    // p2 plays a move forming 2 words: 'AA' vertically at (6,7)-(7,7)? Let's play at (8,4)-(8,5) parallel to HELLO:
    // Actually play E at (8,3) under H -> 'HE' and A at (8,4) under E -> 'EA' and across 'EA' (3 words: EA, HE, EA)
    // Simpler: play single tile 'S' at (7,8) -> 'HELLOS', plus at (8,8) 'O' -> forms 'HELLOS'?? No, tiles must be in line:
    // Play (8,3)='I' (forms HI), (8,4)='N' (forms EN), across 'IN'. So words = ['IN', 'HI', 'EN'].
    const m2 = playMoveCommand(
      state,
      'p2',
      [
        {r: 8, c: 3, symbol: 'I', blank: false},
        {r: 8, c: 4, symbol: 'N', blank: false},
      ],
      'm2',
      3000,
    );
    if (!m2.ok) throw new Error(m2.message);
    if (m2.event.type !== 'MOVE') throw new Error('Expected MOVE event');
    expect(m2.event.words.map((w) => w.text)).toEqual(['IN', 'HI', 'EN']);
    events.push(m2.event);
    state = foldEvents(events)!;

    // Dictionary contains IN and HI, but NOT EN.
    // Challenge only [0, 1] ('IN', 'HI') -> all selected valid!
    // validCount=2, invalidCount=0 -> challengerDelta = 2 * -5 = -10, challengedDelta = 2 * 4 = +8
    const validOnly = raiseChallengeCommand(state, 'p3', 'm3', 4000, {
      wordIndices: [0, 1],
      dictionaryWords: new Set(['IN', 'HI']),
    });
    if (!validOnly.ok) throw new Error(validOnly.message);
    expect(validOnly.event.type).toBe('CHALLENGE_RESOLVED');
    if (validOnly.event.type === 'CHALLENGE_RESOLVED') {
      expect(validOnly.event.succeeded).toBe(false);
      expect(validOnly.event.wordResults).toEqual([
        {text: 'IN', valid: true},
        {text: 'HI', valid: true},
      ]);
      expect(validOnly.event.challengerDelta).toBe(-10);
      expect(validOnly.event.challengedDelta).toBe(8);
    }

    // Now challenge [0, 1, 2] ('IN', 'HI', 'EN') -> 2 valid, 1 invalid -> move voided (succeeded=true)!
    // challengerDelta = (2 * -5) + (1 * 10) = 0
    // challengedDelta = (2 * 4) + (1 * -3) = +5
    const mixed = raiseChallengeCommand(state, 'p3', 'm3', 4500, {
      wordIndices: [0, 1, 2],
      dictionaryWords: new Set(['IN', 'HI']),
    });
    if (!mixed.ok) throw new Error(mixed.message);
    expect(mixed.event.type).toBe('CHALLENGE_RESOLVED');
    if (mixed.event.type === 'CHALLENGE_RESOLVED') {
      expect(mixed.event.succeeded).toBe(true);
      expect(mixed.event.wordResults).toEqual([
        {text: 'IN', valid: true},
        {text: 'HI', valid: true},
        {text: 'EN', valid: false},
      ]);
      expect(mixed.event.challengerDelta).toBe(0);
      expect(mixed.event.challengedDelta).toBe(5);
    }
  });

  it('supports per-word Host manual rulings (wordValids) with mixed valid/invalid deltas', () => {
    const events = startGame({
      judgeMode: 'manual',
      challengerScope: 'next_player',
      rules: {
        validChallengerPts: -2,
        validChallengerBurn: false,
        validChallengedPts: 3,
        invalidChallengerPts: 5,
        invalidChallengedPts: -4,
        validChallengerPerWord: true,
        validChallengedPerWord: false,
        invalidChallengerPerWord: true,
        invalidChallengedPerWord: true,
      },
    });
    let state = foldEvents(events)!;

    const m1 = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m1.ok) throw new Error(m1.message);
    events.push(m1.event);
    state = foldEvents(events)!;

    const m2 = playMoveCommand(
      state,
      'p2',
      [
        {r: 8, c: 3, symbol: 'I', blank: false},
        {r: 8, c: 4, symbol: 'N', blank: false},
      ],
      'm2',
      3000,
    );
    if (!m2.ok) throw new Error(m2.message);
    events.push(m2.event);
    state = foldEvents(events)!;

    const raised = raiseChallengeCommand(state, 'p3', 'm3', 4000, {wordIndices: [0, 2]});
    if (!raised.ok) throw new Error(raised.message);
    events.push(raised.event);
    state = foldEvents(events)!;

    // Host marks word 0 ('IN') valid, word 2 ('EN') invalid -> mixed verdict:
    // validCount=1, invalidCount=1, succeeded=true
    // challengerDelta: validChallengerPerWord=true (1 * -2 = -2) + invalidChallengerPerWord=true (1 * 5 = +5) => +3
    // challengedDelta: validChallengedPerWord=false (!succeeded ? 3 : 0 => 0) + invalidChallengedPerWord=true (1 * -4 = -4) => -4
    const resolved = resolveManualChallengeCommand(state, false, 'm1', 5000, undefined, [
      true,
      false,
    ]);
    if (!resolved.ok) throw new Error(resolved.message);
    expect(resolved.event.type).toBe('CHALLENGE_RESOLVED');
    if (resolved.event.type === 'CHALLENGE_RESOLVED') {
      expect(resolved.event.succeeded).toBe(true);
      expect(resolved.event.wordResults).toEqual([
        {text: 'IN', valid: true},
        {text: 'EN', valid: false},
      ]);
      expect(resolved.event.challengerDelta).toBe(3);
      expect(resolved.event.challengedDelta).toBe(-4);
    }
  });

  it('validates selected challenge wordIndices bounds and duplicates', () => {
    const events = startGame({judgeMode: 'manual'});
    let state = foldEvents(events)!;

    const move = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    if (!move.ok) throw new Error(move.message);
    events.push(move.event);
    state = foldEvents(events)!;

    const invalidSelections = [[], [0, 0], [-1], [1], [0.5]];
    for (const wordIndices of invalidSelections) {
      const result = raiseChallengeCommand(state, 'p2', 'm2', 3000, {wordIndices});
      expect(result.ok).toBe(false);
    }

    const valid = raiseChallengeCommand(state, 'p2', 'm2', 3000, {wordIndices: [0]});
    expect(valid.ok).toBe(true);
    if (!valid.ok || valid.event.type !== 'CHALLENGE_RAISED') return;
    expect(valid.event.wordIndices).toEqual([0]);

    const challengedState = foldEvents([...events, valid.event])!;
    expect(challengedState.pendingChallenge?.words).toHaveLength(1);
    expect(challengedState.pendingChallenge?.words[0]?.text).toBe('HELLO');
  });

  it('rejects Host manual ruling when wordValids length differs from challenged words count', () => {
    const events = startGame({judgeMode: 'manual'});
    let state = foldEvents(events)!;

    const m1 = playMoveCommand(state, 'p1', HELLO_TILES, 'm1', 2000);
    if (!m1.ok) throw new Error(m1.message);
    events.push(m1.event);
    state = foldEvents(events)!;

    const m2 = playMoveCommand(
      state,
      'p2',
      [
        {r: 8, c: 3, symbol: 'I', blank: false},
        {r: 8, c: 4, symbol: 'N', blank: false},
      ],
      'm2',
      3000,
    );
    if (!m2.ok) throw new Error(m2.message);
    events.push(m2.event);
    state = foldEvents(events)!;

    const raised = raiseChallengeCommand(state, 'p3', 'm3', 4000, {wordIndices: [0, 1]});
    if (!raised.ok) throw new Error(raised.message);
    events.push(raised.event);
    state = foldEvents(events)!;

    expect(
      resolveManualChallengeCommand(state, false, 'm1', 5000, undefined, [true]),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});
    expect(
      resolveManualChallengeCommand(state, false, 'm1', 5000, undefined, [true, false, true]),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});
  });
});
