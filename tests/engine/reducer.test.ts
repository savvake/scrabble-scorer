import {describe, expect, it} from 'vitest';
import {
  abandonCommand,
  adjustMoveCommand,
  adjustScoreCommand,
  adjustTimeCommand,
  beginEndingCommand,
  cancelEndingCommand,
  createStartEvent,
  finalizeCommand,
  passCommand,
  pauseCommand,
  playMoveCommand,
  previewAdjustMove,
  resumeCommand,
  setLeftoversCommand,
  setRackCommand,
  undoCommand,
} from '../../src/engine/events.ts';
import {getEligibleChallengerIds} from '../../src/engine/dictionary.ts';
import {foldEvents, isUndoableEvent} from '../../src/engine/reducer.ts';
import {getAllowedSeconds, getElapsedSeconds} from '../../src/engine/timer.ts';
import {BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {GameEvent, GameSettings, PlayerInfo} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
];

const SETTINGS: GameSettings = {
  tileSet: BUILTIN_ENGLISH_SET,
  timer: {mode: 'chess', seconds: 100, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
  scorelessTurnLimit: 6,
};

describe('SPEC 5.8-5.10 Reducer, Turn Rotation, Pause, and Undo Carry-Over', () => {
  it('handles pause/resume, scoreless counter, and undo clock carry-over accurately', () => {
    const t0 = 1_000_000;
    const events: GameEvent[] = [createStartEvent(SETTINGS, PLAYERS, 0, t0)];

    let state = foldEvents(events)!;
    expect(state.turnIndex).toBe(0);

    // Pause at +30s, resume at +80s
    const p1 = pauseCommand(state, 'm1', t0 + 30_000);
    expect(p1.ok).toBe(true);
    if (p1.ok) events.push(p1.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('paused');
    expect(getElapsedSeconds(state.clock, t0 + 70_000)).toBe(30);

    const r1 = resumeCommand(state, 'm1', t0 + 80_000);
    expect(r1.ok).toBe(true);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('in_progress');

    // P1 plays HELLO at +190s (total active elapsed = 30 + (190-80) = 140s -> 40s cumulative overtime; penalty deferred until FINALIZE)
    const m1 = playMoveCommand(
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
      t0 + 190_000,
    );
    expect(m1.ok).toBe(true);
    if (m1.ok) events.push(m1.event);
    state = foldEvents(events)!;
    expect(state.scores.p1).toBe(24);
    expect(state.clock.cumulativeOvertime?.p1).toBe(40);
    expect(state.clock.banks.p1).toBe(0);
    expect(state.turnIndex).toBe(1);

    // P2 passes at +200s
    const pass1 = passCommand(state, 'p2', 'm2', t0 + 200_000);
    expect(pass1.ok).toBe(true);
    if (pass1.ok) events.push(pass1.event);
    state = foldEvents(events)!;
    expect(state.consecutiveScoreless).toBe(1);
    expect(state.turnIndex).toBe(0);

    // Host adjusts P1 +5
    const adj1 = adjustScoreCommand(state, 'p1', 5, 'Bonus', 'm1', t0 + 205_000);
    expect(adj1.ok).toBe(true);
    if (adj1.ok) events.push(adj1.event);
    state = foldEvents(events)!;
    expect(state.scores.p1).toBe(29);

    // Undo chain: 1st undo removes ADJUST
    const u1 = undoCommand(state, 'm1', t0 + 210_000);
    expect(u1.ok).toBe(true);
    if (u1.ok) events.push(u1.event);
    state = foldEvents(events)!;
    expect(state.scores.p1).toBe(24);

    // 2nd undo removes P2's PASS -> back to P2 with carrySeconds = 10
    const u2 = undoCommand(state, 'm1', t0 + 220_000);
    expect(u2.ok).toBe(true);
    if (u2.ok) events.push(u2.event);
    state = foldEvents(events)!;
    expect(state.turnIndex).toBe(1);
    expect(state.consecutiveScoreless).toBe(0);
    expect(state.clock.carrySeconds).toBe(10);
    expect(state.clock.turnStartedAtMs).toBe(t0 + 220_000);

    // 3rd undo removes P1's MOVE -> board empty, score 0, penalty removed, carrySeconds = 140
    const u3 = undoCommand(state, 'm1', t0 + 230_000);
    expect(u3.ok).toBe(true);
    if (u3.ok) events.push(u3.event);
    state = foldEvents(events)!;
    expect(state.turnIndex).toBe(0);
    expect(state.scores.p1).toBe(0);
    expect(state.board[7][7]).toBeNull();
    expect(state.clock.banks.p1).toBe(100);
    expect(state.clock.carrySeconds).toBe(140);
    expect(state.clock.turnStartedAtMs).toBe(t0 + 230_000);
    // Elapsed is 140 + 10s later = 150s -> 50s overtime
    expect(getElapsedSeconds(state.clock, t0 + 240_000)).toBe(150);
  });

  it('handles begin ending, cancel ending clock resume, leftovers, and finalize', () => {
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    const b1 = beginEndingCommand(state, 'p1', 'm1', t0 + 15_000);
    expect(b1.ok).toBe(true);
    if (b1.ok) events.push(b1.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('ending');
    expect(state.clock.turnStartedAtMs).toBeNull();
    expect(state.clock.carrySeconds).toBe(15);

    const c1 = cancelEndingCommand(state, 'm1', t0 + 50_000);
    expect(c1.ok).toBe(true);
    if (c1.ok) events.push(c1.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('in_progress');
    expect(state.clock.turnStartedAtMs).toBe(t0 + 50_000);
    expect(state.clock.carrySeconds).toBe(15);

    const b2 = beginEndingCommand(state, 'p1', 'm1', t0 + 60_000);
    if (b2.ok) events.push(b2.event);
    state = foldEvents(events)!;
    const l1 = setLeftoversCommand(state, 'p2', ['Q', 'Z'], 'm2', t0 + 65_000);
    expect(l1.ok).toBe(true);
    if (l1.ok) events.push(l1.event);
    state = foldEvents(events)!;

    const f1 = finalizeCommand(state, 'm1', t0 + 70_000);
    expect(f1.ok).toBe(true);
    if (f1.ok) events.push(...f1.events);
    state = foldEvents(events)!;
    expect(state.status).toBe('finished');
    expect(state.scores.p1).toBe(20);
    expect(state.scores.p2).toBe(-20);
  });
});

describe('ADJ-1: ADJUST_TIME and ADJUST_MOVE', () => {
  it('ADJUST_TIME updates chess bank and active running clock, supports fixed single-turn override, rejects none/invalid, and is not undoable', () => {
    const t0 = 1_000_000;

    // 1. Rejected in 'none' mode
    const noneStart = createStartEvent(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
      },
      PLAYERS,
      0,
      t0,
    );
    const noneState = foldEvents([noneStart])!;
    expect(adjustTimeCommand(noneState, 'p1', 120, 'm1', t0 + 5000)).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });

    // 2. Chess mode: active player p1 has elapsed 25s, host sets remaining to 180s -> resets carrySeconds & restarts turnStartedAtMs
    const chessEvents: GameEvent[] = [createStartEvent(SETTINGS, PLAYERS, 0, t0)];
    let chessState = foldEvents(chessEvents)!;
    const adj1 = adjustTimeCommand(chessState, 'p1', 180, 'm1', t0 + 25_000);
    expect(adj1.ok).toBe(true);
    if (!adj1.ok) return;
    expect(isUndoableEvent(adj1.event)).toBe(false);
    expect(adj1.event.type === 'ADJUST_TIME' && adj1.event.previousRemainingSeconds).toBe(75);
    chessEvents.push(adj1.event);
    chessState = foldEvents(chessEvents)!;
    expect(chessState.clock.banks.p1).toBe(180);
    expect(chessState.clock.carrySeconds).toBe(0);
    expect(chessState.clock.turnStartedAtMs).toBe(t0 + 25_000);

    // Host can also adjust waiting player p2 without disturbing p1's running clock
    const adj2 = adjustTimeCommand(chessState, 'p2', 240, 'm1', t0 + 35_000);
    expect(adj2.ok).toBe(true);
    if (!adj2.ok) return;
    chessEvents.push(adj2.event);
    chessState = foldEvents(chessEvents)!;
    expect(chessState.clock.banks.p2).toBe(240);
    expect(chessState.clock.turnStartedAtMs).toBe(t0 + 25_000);

    // Rejected out of range or finished
    expect(adjustTimeCommand(chessState, 'p1', 7201, 'm1', t0 + 40_000)).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });
    expect(adjustTimeCommand(chessState, 'p1', -1, 'm1', t0 + 40_000)).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });
    expect(undoCommand(chessState, 'm1', t0 + 45_000)).toMatchObject({
      ok: false,
      code: 'NOTHING_TO_UNDO',
    });

    // 3. Fixed mode: one-turn override for active player resets carrySeconds & expires after p1's turn
    const fixedSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'fixed', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
    };
    const fixedEvents: GameEvent[] = [createStartEvent(fixedSettings, PLAYERS, 0, t0)];
    let fixedState = foldEvents(fixedEvents)!;
    const adjF = adjustTimeCommand(fixedState, 'p1', 90, 'm1', t0 + 15_000);
    expect(adjF.ok).toBe(true);
    if (!adjF.ok) return;
    fixedEvents.push(adjF.event);
    fixedState = foldEvents(fixedEvents)!;
    expect(getAllowedSeconds(fixedState.clock, 'p1', fixedSettings.timer)).toBe(90);
    expect(fixedState.clock.carrySeconds).toBe(0);
    expect(fixedState.clock.turnStartedAtMs).toBe(t0 + 15_000);

    const pPass = passCommand(fixedState, 'p1', 'm1', t0 + 85_000); // 70s elapsed (<= 90s override -> 0 overtime)
    expect(pPass.ok).toBe(true);
    if (!pPass.ok) return;
    fixedEvents.push(pPass.event);
    fixedState = foldEvents(fixedEvents)!;
    expect(fixedState.clock.cumulativeOvertime?.p1 ?? 0).toBe(0);
    expect(getAllowedSeconds(fixedState.clock, 'p1', fixedSettings.timer)).toBe(60);
  });

  it('ADJUST_MOVE supports off-mode edits (blank toggle, non-blank symbol swap, position shift, clear to 0 tiles), re-scores downstream moves, enforces strict counting, and rejects auto mode', () => {
    const t0 = 500_000;
    const offEvents: GameEvent[] = [
      createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: 'off',
        },
        PLAYERS,
        0,
        t0,
      ),
    ];

    // Move #2 (Alice): AT at (7,6)-(7,7) -> A=1, T=1 -> 2 * 2(DW) = 4
    const m2 = playMoveCommand(
      foldEvents(offEvents)!,
      'p1',
      [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'm1',
      t0 + 1000,
    );
    if (!m2.ok) throw new Error(m2.message);
    offEvents.push(m2.event);

    // Move #3 (Bob): E at (7,8) forming ATE -> 3 pts
    const m3 = playMoveCommand(
      foldEvents(offEvents)!,
      'p2',
      [{r: 7, c: 8, symbol: 'E', blank: false}],
      'm2',
      t0 + 2000,
    );
    if (!m3.ok) throw new Error(m3.message);
    offEvents.push(m3.event);

    // 1. Toggle A -> non-blank Z (10) & make T blank (0) => ZT: (10+0)*2 = 20, downstream Bob plays E -> ZTE (10+0+1 = 11)
    const edit1 = adjustMoveCommand(
      offEvents,
      2,
      [
        {r: 7, c: 6, symbol: 'Z', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: true},
      ],
      'm1',
      t0 + 3000,
    );
    expect(edit1.ok).toBe(true);
    if (!edit1.ok) return;
    expect(edit1.nextState.scores.p1).toBe(20);
    expect(edit1.nextState.scores.p2).toBe(11);
    expect(isUndoableEvent(edit1.auditEvent)).toBe(false);
    expect(edit1.auditEvent.type === 'ADJUST_MOVE' && edit1.auditEvent.previousWords).toEqual([
      'AT',
    ]);
    expect(edit1.auditEvent.type === 'ADJUST_MOVE' && edit1.auditEvent.newWords).toEqual(['ZT']);

    const committedEvents = [...edit1.updatedEvents, edit1.auditEvent];

    // 2. Strict TileSet counting even in 'off' mode: only 1 Z exists, so using a second non-blank Z fails!
    const overCount = adjustMoveCommand(
      committedEvents,
      3,
      [{r: 7, c: 8, symbol: 'Z', blank: false}],
      'm1',
      t0 + 4000,
    );
    expect(overCount).toMatchObject({ok: false, code: 'INVALID_MOVE'});

    // Making that second Z a blank ('?' representing Z) succeeds (blanks count 1 <= 2)
    const blankAllowed = previewAdjustMove(committedEvents, 3, [
      {r: 7, c: 8, symbol: 'Z', blank: true},
    ]);
    expect(blankAllowed.ok).toBe(true);

    // 3. Repositioning move #2 to (7,7)-(7,8) collides with #3 (7,8) -> rejects atomically naming Move #3 (Bob)
    const collideDownstream = adjustMoveCommand(
      committedEvents,
      2,
      [
        {r: 7, c: 7, symbol: 'Z', blank: false},
        {r: 7, c: 8, symbol: 'T', blank: true},
      ],
      'm1',
      t0 + 5000,
    );
    expect(collideDownstream).toMatchObject({ok: false, code: 'INVALID_MOVE', failingSeq: 3});
    if (!collideDownstream.ok) {
      expect(collideDownstream.message).toMatch(/#3.*Bob/);
    }

    // 4. Clearing move #3 (Bob) to nothing (0 tiles) succeeds and removes E from the board & resets Bob's score to 0
    const clearedEdit = adjustMoveCommand(committedEvents, 3, [], 'm1', t0 + 6000);
    expect(clearedEdit.ok).toBe(true);
    if (!clearedEdit.ok) return;
    expect(clearedEdit.nextState.scores.p2).toBe(0);
    expect(clearedEdit.nextState.board[7][8]).toBeNull();
    expect(clearedEdit.auditEvent.type === 'ADJUST_MOVE' && clearedEdit.auditEvent.cleared).toBe(
      true,
    );

    // 5. Rejected in 'auto' mode
    const autoEvents: GameEvent[] = [
      {
        seq: 1,
        atMs: t0,
        type: 'START',
        settings: {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: 'auto',
        },
        players: PLAYERS,
        firstPlayerIndex: 0,
        bagOrder: ['A', 'T', 'E', 'S', 'R', 'O', 'I', 'N', 'D', 'L', 'B', 'C', 'M', 'P'],
      },
    ];
    expect(adjustMoveCommand(autoEvents, 1, [], 'm1', t0 + 100)).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });
  });

  it('ADJUST_MOVE enforces manual rack & pool conservation atomically across downstream turns', () => {
    const t0 = 700_000;
    const events: GameEvent[] = [
      createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: 'manual',
        },
        PLAYERS,
        0,
        t0,
      ),
    ];

    const r1 = setRackCommand(
      foldEvents(events)!,
      'p1',
      ['H', 'E', 'L', 'L', 'O', '?'],
      'm1',
      t0 + 100,
    );
    if (!r1.ok) throw new Error(r1.message);
    events.push(r1.event);

    const r2 = setRackCommand(foldEvents(events)!, 'p2', ['A', 'T'], 'm2', t0 + 200);
    if (!r2.ok) throw new Error(r2.message);
    events.push(r2.event);

    // seq 4 (Alice): plays HELLO with real L's -> leaves '?' in p1 rack
    const m4 = playMoveCommand(
      foldEvents(events)!,
      'p1',
      [
        {r: 7, c: 5, symbol: 'H', blank: false},
        {r: 7, c: 6, symbol: 'E', blank: false},
        {r: 7, c: 7, symbol: 'L', blank: false},
        {r: 7, c: 8, symbol: 'L', blank: false},
        {r: 7, c: 9, symbol: 'O', blank: false},
      ],
      'm1',
      t0 + 300,
    );
    if (!m4.ok) throw new Error(m4.message);
    events.push(m4.event);

    // seq 5 (Bob): plays AT below E
    const m5 = playMoveCommand(
      foldEvents(events)!,
      'p2',
      [
        {r: 8, c: 6, symbol: 'A', blank: false},
        {r: 9, c: 6, symbol: 'T', blank: false},
      ],
      'm2',
      t0 + 400,
    );
    if (!m5.ok) throw new Error(m5.message);
    events.push(m5.event);

    // Editing #4 to clear Alice's move to nothing removes center tiles -> #5 loses connectivity cleanly!
    const clearFail = adjustMoveCommand(events, 4, [], 'm1', t0 + 500);
    expect(clearFail).toMatchObject({ok: false, code: 'INVALID_MOVE', failingSeq: 5});

    // Editing #4 to use blank '?' for the second L succeeds cleanly in manual mode
    const editOk = adjustMoveCommand(
      events,
      4,
      [
        {r: 7, c: 5, symbol: 'H', blank: false},
        {r: 7, c: 6, symbol: 'E', blank: false},
        {r: 7, c: 7, symbol: 'L', blank: false},
        {r: 7, c: 8, symbol: 'L', blank: true},
        {r: 7, c: 9, symbol: 'O', blank: false},
      ],
      'm1',
      t0 + 600,
    );
    expect(editOk.ok).toBe(true);
    if (!editOk.ok) return;
    expect(editOk.nextState.racks?.p1).toEqual(['L']);
  });

  it('ABANDON marks player seats abandoned, advances active turn immediately, auto-skips on subsequent rounds, and excludes from challenges', () => {
    const t0 = 900_000;
    const threePlayers = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      {id: 'p3', memberId: 'm3', name: 'Carol', color: '#B45309'},
    ];
    const events: GameEvent[] = [
      createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: 'off',
          challenge: {
            enabled: true,
            challengerScope: 'any_opponent',
            windowMode: 'action',
            windowSeconds: 30,
            judgeMode: 'manual',
            preset: 'double',
            rules: {
              validChallengerPts: 0,
              validChallengerBurn: true,
              validChallengedPts: 0,
              invalidChallengerPts: 0,
              invalidChallengedPts: 0,
            },
          },
        },
        threePlayers,
        0,
        t0,
      ),
    ];

    // 1. Alice (p1) plays AT -> turn advances to Bob (p2)
    const m2 = playMoveCommand(
      foldEvents(events)!,
      'p1',
      [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'm1',
      t0 + 1000,
    );
    if (!m2.ok) throw new Error(m2.message);
    events.push(m2.event);
    let state = foldEvents(events)!;
    expect(state.players[state.turnIndex]?.id).toBe('p2');

    // 2. Bob (p2) abandons while it is his turn -> advances immediately to Carol (p3), consecutiveScoreless stays 0
    const ab = abandonCommand(state, ['p2'], 'm2', t0 + 2000);
    expect(ab.ok).toBe(true);
    if (!ab.ok) return;
    events.push(ab.event);
    expect(isUndoableEvent(ab.event)).toBe(false);

    state = foldEvents(events)!;
    expect(state.abandonedPlayerIds).toEqual(['p2']);
    expect(state.players[state.turnIndex]?.id).toBe('p3');
    expect(state.consecutiveScoreless).toBe(0);
    // Challenge eligibility excludes abandoned Bob (p2), leaving only Carol (p3)
    expect(getEligibleChallengerIds(state, t0 + 2500)).toEqual(['p3']);

    // 3. Carol (p3) passes -> advances past abandoned p2 directly to p1 (scoreless increments by 1, not 2)
    const p3Pass = passCommand(state, 'p3', 'm3', t0 + 3000);
    if (!p3Pass.ok) throw new Error(p3Pass.message);
    events.push(p3Pass.event);
    state = foldEvents(events)!;
    expect(state.players[state.turnIndex]?.id).toBe('p1');
    expect(state.consecutiveScoreless).toBe(1);

    // 4. Alice (p1) plays E -> advances past abandoned p2 directly to Carol (p3)
    const m5 = playMoveCommand(
      state,
      'p1',
      [{r: 7, c: 8, symbol: 'E', blank: false}],
      'm1',
      t0 + 4000,
    );
    if (!m5.ok) throw new Error(m5.message);
    events.push(m5.event);
    state = foldEvents(events)!;
    expect(state.players[state.turnIndex]?.id).toBe('p3');
    expect(state.consecutiveScoreless).toBe(0);

    // 5. Undoing Carol's earlier pass or Alice's move never leaves turnIndex stuck on abandoned Bob
    const undoRes = undoCommand(state, 'm1', t0 + 5000);
    if (!undoRes.ok) throw new Error(undoRes.message);
    events.push(undoRes.event);
    state = foldEvents(events)!;
    expect(state.players[state.turnIndex]?.id).toBe('p1');
  });
});

