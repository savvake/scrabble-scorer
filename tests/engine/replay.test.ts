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

  it('Patch v1.8: reconstructs unredacted racks across steps, computes static timeLog, and enriches challenge/endgame banners & breakdown', () => {
    const players4: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      {id: 'p3', memberId: 'm3', name: 'Cara', color: '#B45309'},
      {id: 'p4', memberId: 'm4', name: 'Dan', color: '#6D28D9'},
    ];
    const autoTimedSettings: GameSettings = {
      ...SETTINGS,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 60},
      distributionMode: 'auto',
      trackTiles: true,
    };
    const deck = [
      'H', 'E', 'L', 'L', 'O', 'A', 'A',
      'Q', 'Z', 'A', 'B', 'C', 'D', 'E',
      'I', 'O', 'U', 'R', 'S', 'T', 'N',
      'K', 'J', 'X', 'M', 'P', 'F', 'G',
      'V', 'W', 'Y',
    ];
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(autoTimedSettings, players4, 0, t0, deck)];
    let state = foldEvents(events)!;

    // p1 plays HELLO at t0 + 12_000 (12s turn -> 288s remaining bank)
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
        t0 + 12_000,
      ),
    );
    events.push(m1.event);
    state = foldEvents(events)!;

    // p2 plays invalid word at (8,7) Q in 5s
    const m2 = unwrap(
      playMoveCommand(
        state,
        'p2',
        [{r: 8, c: 7, symbol: 'Q', blank: false}],
        'm2',
        t0 + 17_000,
      ),
    );
    events.push(m2.event);
    state = foldEvents(events)!;

    // Dictionary challenge directly on state (wordIndices [0])
    const chRes = unwrap(
      raiseChallengeCommand(state, 'p3', 'm3', t0 + 20_000, {
        dictionaryWords: new Set(['HELLO']),
        wordIndices: [0],
        rng: () => 0,
      }),
    );
    events.push(chRes.event);
    state = foldEvents(events)!;

    // p4 forfeits on overtime at t0 + 400_000
    const forfeitEv = unwrap(abandonCommand(state, ['p4'], 'm1', t0 + 400_000, true));
    events.push(forfeitEv.event);
    state = foldEvents(events)!;

    // p1 declares out of tiles at t0 + 405_000, then finalize at t0 + 406_000
    const endEv = unwrap(beginEndingCommand(state, 'p1', 'm1', t0 + 405_000));
    events.push(endEv.event);
    state = foldEvents(events)!;

    const finEv = unwrap(finalizeCommand(state, 'm1', t0 + 406_000));
    events.push(...finEv.events);
    const finished = foldEvents(events)!;

    // Exported finished game preserves bagOrder & replays all intermediate racks cleanly
    const parsed = parseExportedGameJson(JSON.stringify(finished));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect((parsed.game.events[0] as {bagOrder?: string[]}).bagOrder).toEqual(deck);

    const timeline = buildReplayTimeline(parsed.game);
    // Step 0: START racks dealt for all 4 players
    expect(timeline.steps[0]!.racksSnapshot).toEqual({
      p1: ['H', 'E', 'L', 'L', 'O', 'A', 'A'],
      p2: ['Q', 'Z', 'A', 'B', 'C', 'D', 'E'],
      p3: ['I', 'O', 'U', 'R', 'S', 'T', 'N'],
      p4: ['K', 'J', 'X', 'M', 'P', 'F', 'G'],
    });
    expect(timeline.steps[0]!.timeLog).toMatchObject({
      matchElapsedSeconds: 0,
      activePlayerId: 'p1',
      activeRemainingSeconds: 300,
    });

    // Step 1: MOVE HELLO drew 3 remaining tiles ['V', 'W', 'Y'] and shows frozen 12s turn + 288s bank
    expect(timeline.steps[1]!.racksSnapshot?.p1).toEqual(['A', 'A', 'V', 'W', 'Y']);
    expect(timeline.steps[1]!.timeLog).toMatchObject({
      matchElapsedSeconds: 12,
      turnElapsedSeconds: 12,
      activePlayerId: 'p1',
      activeRemainingSeconds: 288,
      activeOvertimeSeconds: 0,
    });

    // Step 3: CHALLENGE_RESOLVED banner clarifies Who, What, and How
    const chStep = timeline.steps[3]!;
    expect(chStep.banner.actorName).toBe('Cara');
    expect(chStep.banner.secondaryActorName).toBe('Bob');
    expect(chStep.banner.howSummary).toMatch(/Auto-judged by dictionary/i);
    expect(chStep.banner.howSummary).toMatch(/voided/i);

    // Step 4: ABANDON forfeit banner distinguishes overtime forfeit
    const abStep = timeline.steps[4]!;
    expect(abStep.banner.badge).toBe('Forfeited');
    expect(abStep.banner.howSummary).toMatch(/max overtime/i);

    // Step 6 & 7: ENDGAME_ADJUSTMENTS and FINALIZE have full 4-player finalizationBreakdown
    const adjStep = timeline.steps[timeline.steps.length - 2]!;
    const finStep = timeline.steps[timeline.steps.length - 1]!;
    expect(adjStep.finalizationBreakdown).toHaveLength(4);
    expect(finStep.finalizationBreakdown).toHaveLength(4);
    expect(finStep.finalizationBreakdown![0]).toMatchObject({
      playerId: 'p1',
      rank: 1,
      isFinisher: true,
      leftoverDeduction: 0,
    });
    expect(finStep.finalizationBreakdown![0]!.finisherBonus).toBeGreaterThan(0);
    const p4Row = finStep.finalizationBreakdown!.find((r) => r.playerId === 'p4')!;
    expect(p4Row.isForfeited).toBe(true);
    expect(p4Row.rank).toBe(4);
    expect(p4Row.leftoverTiles).toEqual(['K', 'J', 'X', 'M', 'P', 'F', 'G']);
    expect(timeline.matchStats.bagRemaining).toBe(0);
    expect(timeline.matchStats.bingoMoves).toEqual([]);
  });

  it('Patch v1.8: omits mid-game racksSnapshot in off mode and reconstructs finalizationBreakdown on legacy pre-adjustments FINALIZE', () => {
    const startEv = createStartEvent(SETTINGS, PLAYERS, 0, 1000);
    const legacyEvents: GameEvent[] = [
      startEv,
      {
        seq: 2,
        atMs: 2000,
        type: 'MOVE',
        playerId: 'p1',
        tiles: [
          {r: 7, c: 7, symbol: 'C', blank: false},
          {r: 7, c: 8, symbol: 'A', blank: false},
          {r: 7, c: 9, symbol: 'T', blank: false},
        ],
        words: [{text: 'CAT', cells: [{r: 7, c: 7}, {r: 7, c: 8}, {r: 7, c: 9}], score: 10}],
        score: 10,
        bingo: false,
        elapsedSeconds: 1,
        byMemberId: 'm1',
      },
      {seq: 3, atMs: 3000, type: 'BEGIN_ENDING', declaredBy: 'p1', byMemberId: 'm1'},
      {seq: 4, atMs: 4000, type: 'SET_LEFTOVERS', playerId: 'p2', symbols: ['Q'], byMemberId: 'm2'},
      {seq: 5, atMs: 5000, type: 'FINALIZE', timerPenalties: {p2: 10}, byMemberId: 'm1'},
    ];
    const timeline = buildReplayTimeline(legacyEvents);
    expect(timeline.steps[0]!.racksSnapshot).toBeUndefined();
    expect(timeline.steps[1]!.racksSnapshot).toBeUndefined();
    // Ending step has leftovers populated
    expect(timeline.steps[3]!.racksSnapshot).toEqual({p1: [], p2: ['Q']});
    expect(timeline.steps[3]!.banner.howSummary).toMatch(/-10 pts from Bob/i);

    const finStep = timeline.steps[4]!;
    expect(finStep.finalizationBreakdown).toEqual([
      expect.objectContaining({
        playerId: 'p1',
        rank: 1,
        baseScore: 10,
        leftoverDeduction: 0,
        finisherBonus: 10,
        overtimePenalty: 0,
        finalScore: 20,
        isFinisher: true,
      }),
      expect.objectContaining({
        playerId: 'p2',
        rank: 2,
        baseScore: 0,
        leftoverDeduction: 10,
        finisherBonus: 0,
        overtimePenalty: 10,
        finalScore: -20,
        isFinisher: false,
      }),
    ]);
    // English 100-tile set minus 3 board tiles (CAT) minus 1 leftover (Q)
    expect(timeline.matchStats.bagRemaining).toBe(96);
  });

  it('computes matchStats highlights, allWords, per-player stats, and audit counts while excluding undone and retracted moves', () => {
    const startEv = createStartEvent(SETTINGS, PLAYERS, 0, 1000);
    const events: GameEvent[] = [
      startEv,
      // Move 2: Alice plays HI (10 pts)
      {
        seq: 2,
        atMs: 6000,
        type: 'MOVE',
        playerId: 'p1',
        tiles: [
          {r: 7, c: 7, symbol: 'H', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        words: [{text: 'HI', cells: [{r: 7, c: 7}, {r: 7, c: 8}], score: 10}],
        score: 10,
        bingo: false,
        elapsedSeconds: 5,
        byMemberId: 'm1',
      },
      // Move 3: Bob plays BADWORD (99 pts) -> later retracted by challenge
      {
        seq: 3,
        atMs: 12000,
        type: 'MOVE',
        playerId: 'p2',
        tiles: [{r: 8, c: 7, symbol: 'Z', blank: false}],
        words: [{text: 'BADWORD', cells: [{r: 8, c: 7}], score: 99}],
        score: 99,
        bingo: false,
        elapsedSeconds: 6,
        byMemberId: 'm2',
      },
      {
        seq: 4,
        atMs: 15000,
        type: 'CHALLENGE_RESOLVED',
        targetSeq: 3,
        challengerId: 'p1',
        challengedPlayerId: 'p2',
        mode: 'dictionary',
        succeeded: true,
        challengerDelta: 10,
        challengedDelta: -99,
        challengerTurnBurned: false,
        byMemberId: 'm1',
      },
      // Move 5: Bob plays QUARTZ (70 pts bingo) in 20s
      {
        seq: 5,
        atMs: 35000,
        type: 'MOVE',
        playerId: 'p2',
        tiles: [
          {r: 6, c: 7, symbol: 'Q', blank: false},
          {r: 5, c: 7, symbol: 'U', blank: false},
          {r: 4, c: 7, symbol: 'A', blank: false},
          {r: 3, c: 7, symbol: 'R', blank: false},
          {r: 2, c: 7, symbol: 'T', blank: false},
          {r: 1, c: 7, symbol: 'Z', blank: false},
          {r: 0, c: 7, symbol: 'S', blank: false},
        ],
        words: [{text: 'QUARTZ', cells: [{r: 6, c: 7}], score: 70}],
        score: 70,
        bingo: true,
        elapsedSeconds: 20,
        byMemberId: 'm2',
      },
      // Pass + Undo (audit count) + Pause
      {seq: 6, atMs: 40000, type: 'PASS', playerId: 'p1', elapsedSeconds: 5, byMemberId: 'm1'},
      {seq: 7, atMs: 41000, type: 'UNDO', targetSeq: 6, byMemberId: 'm1'},
      {seq: 8, atMs: 42000, type: 'PAUSE', byMemberId: 'm1'},
      {seq: 9, atMs: 43000, type: 'RESUME', byMemberId: 'm1'},
      {seq: 10, atMs: 44000, type: 'ADJUST', playerId: 'p1', delta: 5, reason: 'Bonus', byMemberId: 'm1'},
    ];

    const timeline = buildReplayTimeline(events);
    const {matchStats} = timeline;

    expect(matchStats.effectiveMoves).toBe(2);
    expect(matchStats.totalBingos).toBe(1);
    expect(matchStats.totalPasses).toBe(0); // seq 6 was undone
    expect(matchStats.totalChallenges).toBe(1);
    expect(matchStats.challengesWon).toBe(1);
    expect(matchStats.challengesLost).toBe(0);
    expect(matchStats.bestMove).toMatchObject({
      seq: 5,
      playerId: 'p2',
      score: 70,
      words: ['QUARTZ'],
      bingo: true,
      elapsedSeconds: 20,
    });
    expect(matchStats.bingoMoves).toEqual([
      expect.objectContaining({
        seq: 5,
        playerId: 'p2',
        score: 70,
        words: ['QUARTZ'],
        bingo: true,
        elapsedSeconds: 20,
      }),
    ]);
    expect(matchStats.highestWord).toMatchObject({text: 'QUARTZ', score: 70, playerId: 'p2'});
    expect(matchStats.longestWord).toMatchObject({text: 'QUARTZ', length: 6, playerId: 'p2'});
    expect(matchStats.allWords.map((w) => w.text)).toEqual(['HI', 'QUARTZ']);
    expect(matchStats.playerStats.p1).toMatchObject({
      movesPlayed: 1,
      challengesRaised: 1,
      challengesWon: 1,
      challengeNetPoints: 10,
    });
    expect(matchStats.playerStats.p2).toMatchObject({
      movesPlayed: 1,
      bingos: 1,
      challengeNetPoints: -99,
      avgMoveScore: 70,
    });
    expect(matchStats.audit).toMatchObject({
      scoreAdjustments: 1,
      undos: 1,
      pauses: 1,
    });
  });
});
