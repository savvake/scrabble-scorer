import {describe, expect, it} from 'vitest';
import {
  BUILTIN_ENGLISH_SET,
  CHALLENGE_PRESET_RULES,
  DEFAULT_CHALLENGE_SETTINGS,
  createStartEvent,
  foldEvents,
  passCommand,
  pauseCommand,
  playMoveCommand,
  raiseChallengeCommand,
  resolveManualChallengeCommand,
  resolveNotice,
  setRackCommand,
  skipTurnCommand,
  undoCommand,
  exchangeCommand,
  adjustScoreCommand,
  type CommandOutcome,
} from '../../src/engine/index.ts';
import type {GameState, PlayerInfo} from '../../src/engine/types.ts';

function applyOutcome(state: GameState, outcome: CommandOutcome): GameState {
  if (!outcome.ok) {
    throw new Error(outcome.message);
  }
  const next = foldEvents([...state.events, outcome.event]);
  if (!next) throw new Error('Failed to fold events');
  return next;
}

function makeBaseState(options?: {
  scorelessTurnLimit?: number;
  distributionMode?: 'off' | 'manual' | 'auto';
  challengeEnabled?: boolean;
  judgeMode?: 'dictionary' | 'manual';
  windowMode?: 'action' | 'countdown';
}): GameState {
  const players: PlayerInfo[] = [
    {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
    {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    {id: 'p3', memberId: 'm2', name: 'Cara', color: '#7C3AED', isLocal: true},
  ];
  const startEv = createStartEvent(
    {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: options?.scorelessTurnLimit ?? 6,
      distributionMode: options?.distributionMode ?? 'off',
      challenge: options?.challengeEnabled
        ? {
            ...DEFAULT_CHALLENGE_SETTINGS,
            enabled: true,
            judgeMode: options.judgeMode ?? 'dictionary',
            windowMode: options.windowMode ?? 'action',
            windowSeconds: 30,
            challengerScope: 'any_opponent',
            rules: {...CHALLENGE_PRESET_RULES.double},
          }
        : undefined,
    },
    players,
    0,
    1_000_000,
  );
  return foldEvents([startEv])!;
}

describe('resolveNotice (SPEC §10.2a)', () => {
  it('evaluates strict priority waterfall from connection down to idle', () => {
    const startMs = 1_000_000;
    let state = makeBaseState({
      scorelessTurnLimit: 2,
      challengeEnabled: true,
      judgeMode: 'manual',
    });

    // Tier 8: Idle on Turn 1
    const idleCanPlace = resolveNotice({
      game: state,
      nowMs: startMs + 500,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: true,
      controlledPlayerIds: ['p1'],
      canRaiseChallenge: false,
      canPlaceIdle: true,
    });
    expect(idleCanPlace).toMatchObject({tier: 8, kind: 'idle', canPlace: true});

    const idleWaiting = resolveNotice({
      game: state,
      nowMs: startMs + 500,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: false,
      controlledPlayerIds: ['p2'],
      canRaiseChallenge: false,
      canPlaceIdle: false,
    });
    expect(idleWaiting).toMatchObject({
      tier: 8,
      kind: 'idle',
      canPlace: false,
      activePlayer: {id: 'p1', name: 'Alice', isYou: false},
    });

    // Play a move (opens challenge window -> Tier 5)
    state = applyOutcome(
      state,
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 1000,
      ),
    );
    const tier5 = resolveNotice({
      game: state,
      nowMs: startMs + 1500,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: false,
      controlledPlayerIds: ['p2'],
      canRaiseChallenge: true,
      canPlaceIdle: false,
    });
    expect(tier5).toMatchObject({
      tier: 5,
      kind: 'challenge_window',
      score: 22,
      action: 'challenge',
      mover: {id: 'p1', isYou: false},
    });

    // Pause while challenge window open -> Tier 4 (Paused) outranks Tier 5
    const pausedDuringWindow = applyOutcome(state, pauseCommand(state, 'm1', startMs + 2000));
    expect(
      resolveNotice({
        game: pausedDuringWindow,
        nowMs: startMs + 2500,
        localMode: false,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: true,
        canPlaceIdle: false,
      }),
    ).toEqual({tier: 4, kind: 'paused', severity: 'warning', action: 'resume'});

    // Action error -> Tier 3 outranks Tier 4
    expect(
      resolveNotice({
        game: pausedDuringWindow,
        nowMs: startMs + 2500,
        localMode: false,
        connectionStatus: 'connected',
        actionError: 'Invalid rack entry',
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: true,
        canPlaceIdle: false,
      }),
    ).toEqual({
      tier: 3,
      kind: 'action_error',
      severity: 'danger',
      message: 'Invalid rack entry',
      action: 'dismiss',
    });

    // Raise manual challenge -> Tier 2 (Pending challenge) outranks Tier 3 & Tier 4
    const pendingState = applyOutcome(
      state,
      raiseChallengeCommand(state, 'p2', 'm2', startMs + 2000),
    );
    expect(
      resolveNotice({
        game: pendingState,
        nowMs: startMs + 2500,
        localMode: false,
        connectionStatus: 'connected',
        actionError: 'Some error',
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({
      tier: 2,
      kind: 'pending_challenge',
      challenger: {id: 'p2', name: 'Bob', isYou: false},
      challenged: {id: 'p1', name: 'Alice', isYou: true},
    });

    // Connection lost in Multi-Device -> Tier 1 outranks everything
    expect(
      resolveNotice({
        game: pendingState,
        nowMs: startMs + 2500,
        localMode: false,
        connectionStatus: 'reconnecting',
        actionError: 'Some error',
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toEqual({
      tier: 1,
      kind: 'connection',
      severity: 'warning',
      state: 'reconnecting',
      action: null,
    });

    // Single-Device ignores connectionStatus (always local)
    expect(
      resolveNotice({
        game: pendingState,
        nowMs: startMs + 2500,
        localMode: true,
        connectionStatus: 'disconnected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }).tier,
    ).toBe(2);
  });

  it('enforces the "You" rule strictly for Multi-Device single-player control only', () => {
    const startMs = 1_000_000;
    let state = makeBaseState({challengeEnabled: true, judgeMode: 'manual'});
    state = applyOutcome(
      state,
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 1000,
      ),
    );
    state = applyOutcome(state, raiseChallengeCommand(state, 'p2', 'm2', startMs + 2000));

    // m1 controls only p1 -> p1 is "You", p2 is "Bob"
    const p1View = resolveNotice({
      game: state,
      nowMs: startMs + 2100,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: true,
      controlledPlayerIds: ['p1'],
      canRaiseChallenge: false,
      canPlaceIdle: false,
    });
    expect(p1View).toMatchObject({
      kind: 'pending_challenge',
      challenger: {id: 'p2', isYou: false},
      challenged: {id: 'p1', isYou: true},
    });

    // m2 controls both p2 and p3 (shared device) -> always uses names
    const sharedView = resolveNotice({
      game: state,
      nowMs: startMs + 2100,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: false,
      controlledPlayerIds: ['p2', 'p3'],
      canRaiseChallenge: false,
      canPlaceIdle: false,
    });
    expect(sharedView).toMatchObject({
      kind: 'pending_challenge',
      challenger: {id: 'p2', isYou: false},
      challenged: {id: 'p1', isYou: false},
    });

    // localMode -> always uses names
    const localView = resolveNotice({
      game: state,
      nowMs: startMs + 2100,
      localMode: true,
      connectionStatus: 'connected',
      actionError: null,
      isHost: true,
      controlledPlayerIds: ['p1'],
      canRaiseChallenge: false,
      canPlaceIdle: false,
    });
    expect(localView).toMatchObject({
      kind: 'pending_challenge',
      challenger: {id: 'p2', isYou: false},
      challenged: {id: 'p1', isYou: false},
    });
  });

  it('announces Tier 7 events, respects Scoreless Tier 6, skips un-announced events, and handles Undo', () => {
    const startMs = 1_000_000;
    let state = makeBaseState({
      scorelessTurnLimit: 2,
      distributionMode: 'manual',
      challengeEnabled: true,
      judgeMode: 'manual',
    });

    // Set initial rack (un-announced) -> still Idle
    state = applyOutcome(state, setRackCommand(state, 'p1', ['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'm1', startMs + 500));
    expect(
      resolveNotice({
        game: state,
        nowMs: startMs + 600,
        localMode: true,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: [],
        canRaiseChallenge: false,
        canPlaceIdle: true,
      }).tier,
    ).toBe(8);

    // Exchange 2 tiles -> Tier 7 event_exchange
    state = applyOutcome(state, exchangeCommand(state, 'p1', 2, 'm1', startMs + 1000, ['A', 'B']));
    expect(
      resolveNotice({
        game: state,
        nowMs: startMs + 1100,
        localMode: false,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({
      tier: 7,
      kind: 'event_exchange',
      actor: {id: 'p1', isYou: true},
      tileCount: 2,
    });

    // Adjust score (un-announced) -> Tier 7 still keeps exchange event!
    state = applyOutcome(state, adjustScoreCommand(state, 'p1', 5, 'Correction', 'm1', startMs + 1500));
    expect(
      resolveNotice({
        game: state,
        nowMs: startMs + 1600,
        localMode: false,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }).kind,
    ).toBe('event_exchange');

    // Undo the score adjustment (un-announced target) -> still keeps exchange event
    state = applyOutcome(state, undoCommand(state, 'm1', startMs + 1800));
    expect(
      resolveNotice({
        game: state,
        nowMs: startMs + 1900,
        localMode: false,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }).kind,
    ).toBe('event_exchange');

    // Pass -> hits scorelessTurnLimit = 2 -> Tier 6 outranks Tier 7 Pass!
    state = applyOutcome(state, passCommand(state, 'p2', 'm2', startMs + 2000));
    expect(
      resolveNotice({
        game: state,
        nowMs: startMs + 2100,
        localMode: true,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: [],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toEqual({
      tier: 6,
      kind: 'scoreless_limit',
      severity: 'warning',
      consecutiveScoreless: 2,
      limit: 2,
      action: 'end_game',
    });

    // Skip turn + undo skip -> Host undid skip
    const fresh = makeBaseState({
      scorelessTurnLimit: 10,
      distributionMode: 'off',
      challengeEnabled: true,
      judgeMode: 'manual',
    });
    const skipped = applyOutcome(fresh, skipTurnCommand(fresh, 'm1', startMs + 3000));
    expect(
      resolveNotice({
        game: skipped,
        nowMs: startMs + 3100,
        localMode: true,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: [],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({tier: 7, kind: 'event_skip', actor: {id: 'p1', name: 'Alice'}});

    const undoneSkip = applyOutcome(skipped, undoCommand(skipped, 'm1', startMs + 3500));
    expect(
      resolveNotice({
        game: undoneSkip,
        nowMs: startMs + 3600,
        localMode: true,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: [],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({tier: 7, kind: 'event_undo', targetType: 'skip'});

    // Play move + resolve challenge (valid -> Challenge failed, invalid -> Challenge succeeded)
    const played = applyOutcome(
      undoneSkip,
      playMoveCommand(
        undoneSkip,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 4000,
      ),
    );
    const challenged = applyOutcome(played, raiseChallengeCommand(played, 'p2', 'm2', startMs + 4500));
    const resolvedValid = applyOutcome(
      challenged,
      resolveManualChallengeCommand(challenged, true, 'm1', startMs + 5000),
    );
    expect(
      resolveNotice({
        game: resolvedValid,
        nowMs: startMs + 5100,
        localMode: true,
        connectionStatus: 'connected',
        actionError: null,
        isHost: true,
        controlledPlayerIds: [],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({
      tier: 7,
      kind: 'event_challenge_result',
      succeeded: false,
    });

    const resolvedInvalid = applyOutcome(
      challenged,
      resolveManualChallengeCommand(challenged, false, 'm1', startMs + 5000),
    );
    expect(
      resolveNotice({
        game: resolvedInvalid,
        nowMs: startMs + 5100,
        localMode: false,
        connectionStatus: 'connected',
        actionError: null,
        isHost: false,
        controlledPlayerIds: ['p1'],
        canRaiseChallenge: false,
        canPlaceIdle: false,
      }),
    ).toMatchObject({
      tier: 7,
      kind: 'event_challenge_result',
      succeeded: true,
      challenged: {id: 'p1', isYou: true},
    });
  });

  it('expires countdown challenge window back to Tier 7 MOVE event', () => {
    const startMs = 1_000_000;
    let state = makeBaseState({
      challengeEnabled: true,
      judgeMode: 'dictionary',
      windowMode: 'countdown',
    });
    state = applyOutcome(
      state,
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 1000,
      ),
    );

    // Before expiry: Tier 5 with remainingSeconds
    const openNotice = resolveNotice({
      game: state,
      nowMs: startMs + 16_000,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: false,
      controlledPlayerIds: ['p2'],
      canRaiseChallenge: true,
      canPlaceIdle: false,
    });
    expect(openNotice).toMatchObject({
      tier: 5,
      kind: 'challenge_window',
      remainingSeconds: 15,
      action: 'challenge',
    });

    // After expiry: falls through to Tier 7 event_move!
    const expiredNotice = resolveNotice({
      game: state,
      nowMs: startMs + 31_000,
      localMode: false,
      connectionStatus: 'connected',
      actionError: null,
      isHost: false,
      controlledPlayerIds: ['p2'],
      canRaiseChallenge: true,
      canPlaceIdle: false,
    });
    expect(expiredNotice).toMatchObject({
      tier: 7,
      kind: 'event_move',
      actor: {id: 'p1', name: 'Alice', isYou: false},
      score: 22,
    });
  });
});
