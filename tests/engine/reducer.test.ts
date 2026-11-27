import {describe, expect, it} from 'vitest';
import {
  adjustScoreCommand,
  beginEndingCommand,
  cancelEndingCommand,
  createStartEvent,
  finalizeCommand,
  passCommand,
  pauseCommand,
  playMoveCommand,
  resumeCommand,
  setLeftoversCommand,
  undoCommand,
} from '../../src/engine/events.ts';
import {foldEvents} from '../../src/engine/reducer.ts';
import {getElapsedSeconds} from '../../src/engine/timer.ts';
import {BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {GameEvent, GameSettings, PlayerInfo} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
];

const SETTINGS: GameSettings = {
  tileSet: BUILTIN_ENGLISH_SET,
  timer: {mode: 'chess', seconds: 100, penaltyPerMinute: 10},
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

    // P1 plays HELLO at +190s (total active elapsed = 30 + (190-80) = 140s -> 40s overtime -> -10 penalty)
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
    expect(state.scores.p1).toBe(24 - 10);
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
    expect(state.scores.p1).toBe(19);

    // Undo chain: 1st undo removes ADJUST
    const u1 = undoCommand(state, 'm1', t0 + 210_000);
    expect(u1.ok).toBe(true);
    if (u1.ok) events.push(u1.event);
    state = foldEvents(events)!;
    expect(state.scores.p1).toBe(14);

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
    if (f1.ok) events.push(f1.event);
    state = foldEvents(events)!;
    expect(state.status).toBe('finished');
    expect(state.scores.p1).toBe(20);
    expect(state.scores.p2).toBe(-20);
  });
});
