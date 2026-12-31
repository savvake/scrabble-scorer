import {describe, expect, it} from 'vitest';
import {
  BUILTIN_ENGLISH_SET,
  abandonCommand,
  adjustScoreCommand,
  beginEndingCommand,
  buildReplayTimeline,
  createStartEvent,
  finalizeCommand,
  foldEvents,
  parseExportedGameJson,
  passCommand,
  playMoveCommand,
  raiseChallengeCommand,
  startGameCommand,
  stripBagSecretsFromGame,
  undoCommand,
} from '../../src/engine/index.ts';
import type {GameEvent, GameSettings, PlayerInfo} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#047857'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1d4ed8'},
];

const SETTINGS: GameSettings = {
  tileSet: BUILTIN_ENGLISH_SET,
  timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
  scorelessTurnLimit: 6,
  distributionMode: 'off',
  challenge: {
    enabled: true,
    challengerScope: 'any_opponent',
    windowMode: 'action',
    windowSeconds: 30,
    judgeMode: 'dictionary',
    preset: 'double',
    rules: {
      validChallengerPts: 0,
      validChallengerBurn: true,
      validChallengedPts: 0,
      invalidChallengerPts: 0,
      invalidChallengedPts: 0,
    },
  },
};

function unwrap<T extends {ok: boolean}>(res: T): Extract<T, {ok: true}> {
  if (!res.ok) {
    throw new Error(`Expected ok:true, got ${JSON.stringify(res)}`);
  }
  return res as Extract<T, {ok: true}>;
}

describe('Engine replay timeline & parser', () => {
  it('parses exported stripped JSON and rejects invalid files safely', () => {
    const startRes = unwrap(startGameCommand(SETTINGS, PLAYERS, 0, 1000));
    const events: GameEvent[] = [startRes.event];
    let state = foldEvents(events)!;

    const moveRes = unwrap(
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 3, symbol: 'H', blank: false},
          {r: 7, c: 4, symbol: 'E', blank: false},
          {r: 7, c: 5, symbol: 'L', blank: false},
          {r: 7, c: 6, symbol: 'L', blank: false},
          {r: 7, c: 7, symbol: 'O', blank: false},
        ],
        'm1',
        2000,
      ),
    );
    events.push(moveRes.event);
    state = foldEvents(events)!;

    const exported = JSON.stringify(stripBagSecretsFromGame(state));
    const parsed = parseExportedGameJson(exported);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.game.events).toHaveLength(2);
      expect(parsed.game.scores.p1).toBe(24);
    }
    expect(parseExportedGameJson('not json')).toMatchObject({ok: false});
    expect(parseExportedGameJson(JSON.stringify({events: []}))).toMatchObject({ok: false});
    expect(parseExportedGameJson(JSON.stringify({events: [{seq: 1, atMs: 1, type: 'MOVE'}]}))).toMatchObject({
      ok: false,
    });
  });

  it('builds chronological replay steps across moves, undos, challenges, adjustments, abandonments, and finalize', () => {
    const startRes = unwrap(startGameCommand(SETTINGS, PLAYERS, 0, 1000));
    const events: GameEvent[] = [startRes.event];
    let state = foldEvents(events)!;

    // Step 1: Alice plays HELLO (+24)
    const m1 = unwrap(
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 3, symbol: 'H', blank: false},
          {r: 7, c: 4, symbol: 'E', blank: false},
          {r: 7, c: 5, symbol: 'L', blank: false},
          {r: 7, c: 6, symbol: 'L', blank: false},
          {r: 7, c: 7, symbol: 'O', blank: false},
        ],
        'm1',
        2000,
      ),
    );
    events.push(m1.event);
    state = foldEvents(events)!;

    // Step 2: Bob plays invalid word OZ (retracted by challenge)
    const m2 = unwrap(
      playMoveCommand(
        state,
        'p2',
        [{r: 8, c: 7, symbol: 'Z', blank: false}],
        'm2',
        3000,
      ),
    );
    events.push(m2.event);
    state = foldEvents(events)!;

    // Step 3: Alice challenges Bob's OZ -> invalid in tiny dictionary {'HELLO'}
    const ch = unwrap(
      raiseChallengeCommand(state, 'p1', 'm1', 4000, {dictionaryWords: new Set(['HELLO'])}),
    );
    events.push(ch.event);
    state = foldEvents(events)!;

    // Step 4: Alice passes
    const p1Pass = unwrap(passCommand(state, 'p1', 'm1', 5000));
    events.push(p1Pass.event);
    state = foldEvents(events)!;

    // Step 5: Host undoes Alice's pass
    const undoEv = unwrap(undoCommand(state, 'm1', 6000));
    events.push(undoEv.event);
    state = foldEvents(events)!;

    // Step 6: Host adjusts Alice score +5
    const adj = unwrap(adjustScoreCommand(state, 'p1', 5, 'Table bonus', 'm1', 7000));
    events.push(adj.event);
    state = foldEvents(events)!;

    // Step 7: Bob leaves / abandons
    const ab = unwrap(abandonCommand(state, ['p2'], 'm2', 8000));
    events.push(ab.event);
    state = foldEvents(events)!;

    // Step 8 & 9: Begin ending and Finalize
    const end = unwrap(beginEndingCommand(state, undefined, 'm1', 9000));
    events.push(end.event);
    state = foldEvents(events)!;

    const fin = unwrap(finalizeCommand(state, 'm1', 10000));
    events.push(...fin.events);
    state = foldEvents(events)!;

    const timeline = buildReplayTimeline(state);
    expect(timeline.steps).toHaveLength(events.length);

    // Step 0: START
    expect(timeline.steps[0]!.event.type).toBe('START');
    expect(timeline.steps[0]!.banner.category).toBe('start');
    expect(timeline.steps[0]!.game.scores).toEqual({p1: 0, p2: 0});

    // Step 1: MOVE HELLO
    const helloStep = timeline.steps[1]!;
    expect(helloStep.event.type).toBe('MOVE');
    expect(helloStep.scoreDeltas.p1).toBe(24);
    expect(helloStep.banner.category).toBe('move');
    expect(helloStep.banner.words?.map((w) => w.text)).toContain('HELLO');
    expect(helloStep.highlightedCells).toHaveLength(5);

    // Step 2: Retracted MOVE OZ later marked retracted
    const retractedMoveStep = timeline.steps[2]!;
    expect(retractedMoveStep.banner.isRetractedLater).toBe(true);
    expect(retractedMoveStep.scoreDeltas.p2).toBe(11);

    // Step 3: CHALLENGE_RESOLVED retracting Bob's score
    const challengeStep = timeline.steps[3]!;
    expect(challengeStep.event.type).toBe('CHALLENGE_RESOLVED');
    expect(challengeStep.banner.category).toBe('challenge_resolved');
    expect(challengeStep.banner.severity).toBe('warning');
    expect(challengeStep.scoreDeltas.p2).toBe(-11);
    expect(challengeStep.game.board[8][7]).toBeNull();

    // Step 4 & 5: PASS flagged undone later, UNDO reverts pass
    expect(timeline.steps[4]!.banner.isUndoneLater).toBe(true);
    expect(timeline.steps[5]!.banner.category).toBe('undo');

    // Step 6: ADJUST +5
    expect(timeline.steps[6]!.banner.category).toBe('adjust');
    expect(timeline.steps[6]!.scoreDeltas.p1).toBe(5);

    // Step 7: ABANDON
    expect(timeline.steps[7]!.banner.category).toBe('abandon');
    expect(timeline.steps[7]!.game.abandonedPlayerIds).toContain('p2');

    // Endgame adjustments + Finalize
    const adjustmentStep = timeline.steps[timeline.steps.length - 2]!;
    expect(adjustmentStep.event.type).toBe('ENDGAME_ADJUSTMENTS');
    expect(adjustmentStep.game.status).toBe('ending');
    expect(adjustmentStep.game.scores).toEqual(state.scores);

    const lastStep = timeline.steps[timeline.steps.length - 1]!;
    expect(lastStep.event.type).toBe('FINALIZE');
    expect(lastStep.banner.category).toBe('finalize');
    expect(lastStep.game.status).toBe('finished');
    expect(lastStep.game.result?.ranking[0]).toMatchObject({playerId: 'p1', score: 29, rank: 1});
  });

  it('preserves final leftovers and ranking when replaying a bag-stripped auto-mode JSON export', () => {
    const autoSettings: GameSettings = {
      ...SETTINGS,
      distributionMode: 'auto',
      trackTiles: true,
    };
    const deck = [
      'H', 'E', 'L', 'L', 'O', 'A', 'A',
      'Q', 'Z', 'A', 'A', 'A', 'A', 'A',
    ];
    const deterministicStart = createStartEvent(autoSettings, PLAYERS, 0, 1000, deck);
    const events: GameEvent[] = [deterministicStart];
    let state = foldEvents(events)!;

    const m1 = unwrap(
      playMoveCommand(
        state,
        'p1',
        [
          {r: 7, c: 3, symbol: 'H', blank: false},
          {r: 7, c: 4, symbol: 'E', blank: false},
          {r: 7, c: 5, symbol: 'L', blank: false},
          {r: 7, c: 6, symbol: 'L', blank: false},
          {r: 7, c: 7, symbol: 'O', blank: false},
        ],
        'm1',
        2000,
      ),
    );
    events.push(m1.event);
    state = foldEvents(events)!;

    const end = unwrap(beginEndingCommand(state, undefined, 'm1', 3000));
    events.push(end.event);
    state = foldEvents(events)!;

    const fin = unwrap(finalizeCommand(state, 'm1', 4000));
    events.push(...fin.events);
    state = foldEvents(events)!;

    // Export strips bagOrder & secret bag
    const strippedJson = JSON.stringify(stripBagSecretsFromGame(state));
    const parsed = parseExportedGameJson(strippedJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const timeline = buildReplayTimeline(parsed.game);
    const finalStep = timeline.steps[timeline.steps.length - 1]!;
    expect(finalStep.game.scores).toEqual(state.scores);
    expect(finalStep.game.result?.ranking).toEqual(state.result?.ranking);
    expect(finalStep.game.ending?.leftovers).toEqual(state.ending?.leftovers);
  });
});
