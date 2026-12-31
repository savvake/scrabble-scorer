import {describe, expect, it} from 'vitest';
import {
  adjustScoreCommand,
  createStartEvent,
  exchangeCommand,
  hostSetRackCommand,
  passCommand,
  pauseCommand,
  playMoveCommand,
  resumeCommand,
  setRackCommand,
  undoCommand,
} from '../../src/engine/events.ts';
import {foldEvents} from '../../src/engine/reducer.ts';
import {getElapsedSeconds} from '../../src/engine/timer.ts';
import {BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {
  GameEvent,
  GameSettings,
  GameState,
  PlayerInfo,
  TileSet,
} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
];

const SMALL_SET: TileSet = {
  ...BUILTIN_ENGLISH_SET,
  id: 'bug-repro-set',
  rackSize: 7,
  blanks: 0,
  tiles: [
    {symbol: 'H', count: 2, points: 4},
    {symbol: 'E', count: 4, points: 1},
    {symbol: 'L', count: 4, points: 1},
    {symbol: 'O', count: 2, points: 1},
    {symbol: 'S', count: 4, points: 1},
    {symbol: 'A', count: 4, points: 1},
    {symbol: 'T', count: 4, points: 1},
    {symbol: 'R', count: 4, points: 1},
  ],
};

function makeDeterministicBag(): string[] {
  return [
    'H',
    'E',
    'L',
    'L',
    'O',
    'S',
    'A',
    'T',
    'R',
    'A',
    'S',
    'H',
    'E',
    'L',
    'E',
    'L',
    'S',
    'T',
    'R',
    'A',
    'E',
    'L',
    'S',
    'T',
    'R',
    'A',
    'O',
    'H',
  ];
}

function assertClockAndTurnConsistent(
  state: GameState,
  expectedTurnIndex: number,
  expectedStatus: 'in_progress' | 'paused',
  nowMs: number,
) {
  expect(state.status).toBe(expectedStatus);
  expect(state.turnIndex).toBe(expectedTurnIndex);
  const activePlayer = state.players[state.turnIndex];
  expect(activePlayer).toBeDefined();
  if (expectedStatus === 'in_progress' && state.settings.timer.mode !== 'none') {
    expect(state.clock.turnStartedAtMs).not.toBeNull();
    expect(state.clock.banks[activePlayer.id]).toBeDefined();
    expect(getElapsedSeconds(state.clock, nowMs)).toBeGreaterThanOrEqual(0);
  } else if (expectedStatus === 'paused') {
    expect(state.clock.turnStartedAtMs).toBeNull();
  }
}

describe('Bug Hunt: Auto/Manual UNDO + MOVE turn & clock state', () => {
  it('Sequence 1: auto mode MOVE, UNDO, MOVE (chess timer) + state dump', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const events: GameEvent[] = [
      createStartEvent(settings, PLAYERS, 0, t0, makeDeterministicBag()),
    ];
    let state = foldEvents(events)!;
    console.log(
      'AFTER START:',
      JSON.stringify({
        turnIndex: state.turnIndex,
        turnNumber: state.turnNumber,
        status: state.status,
        clock: state.clock,
      }),
    );
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0);

    // P1 MOVE at +10s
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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    console.log(
      'AFTER MOVE 1:',
      JSON.stringify({
        turnIndex: state.turnIndex,
        turnNumber: state.turnNumber,
        status: state.status,
        clock: state.clock,
      }),
    );
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    // Host UNDO at +15s
    const u1 = undoCommand(state, 'm1', t0 + 15_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    console.log(
      'AFTER UNDO 1:',
      JSON.stringify({
        turnIndex: state.turnIndex,
        turnNumber: state.turnNumber,
        status: state.status,
        clock: state.clock,
      }),
    );
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 15_000);

    // P1 MOVE again at +25s
    const m2 = playMoveCommand(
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
      t0 + 25_000,
    );
    expect(m2.ok).toBe(true);
    if (!m2.ok) return;
    events.push(m2.event);
    state = foldEvents(events)!;
    console.log(
      'AFTER MOVE 2:',
      JSON.stringify({
        turnIndex: state.turnIndex,
        turnNumber: state.turnNumber,
        status: state.status,
        clock: state.clock,
      }),
    );
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 25_000);
    expect(state.clock.banks.p1).toBe(280);
    expect(state.clock.banks.p2).toBe(300);
  });

  it('Sequence 2: auto mode MOVE, UNDO, PASS (chess timer)', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const events: GameEvent[] = [
      createStartEvent(settings, PLAYERS, 0, t0, makeDeterministicBag()),
    ];
    let state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0);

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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    const u1 = undoCommand(state, 'm1', t0 + 15_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 15_000);

    const p1 = passCommand(state, 'p1', 'm1', t0 + 20_000);
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    events.push(p1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 20_000);
  });

  it('Sequence 3: auto mode MOVE, UNDO, EXCHANGE (chess timer)', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const events: GameEvent[] = [
      createStartEvent(settings, PLAYERS, 0, t0, makeDeterministicBag()),
    ];
    let state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0);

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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    const u1 = undoCommand(state, 'm1', t0 + 15_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 15_000);

    const ex1 = exchangeCommand(state, 'p1', 2, 'm1', t0 + 20_000, ['H', 'E'], () => 0);
    expect(ex1.ok).toBe(true);
    if (!ex1.ok) return;
    events.push(ex1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 20_000);
  });

  it('Sequence 4: auto mode MOVE, MOVE, UNDO, MOVE (chess timer)', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const events: GameEvent[] = [
      createStartEvent(settings, PLAYERS, 0, t0, makeDeterministicBag()),
    ];
    let state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0);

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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    const m2 = playMoveCommand(
      state,
      'p2',
      [{r: 7, c: 8, symbol: 'S', blank: false}],
      'm2',
      t0 + 22_000,
    );
    expect(m2.ok).toBe(true);
    if (!m2.ok) return;
    events.push(m2.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 22_000);

    const u1 = undoCommand(state, 'm1', t0 + 30_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 30_000);

    const m3 = playMoveCommand(
      state,
      'p2',
      [{r: 7, c: 8, symbol: 'S', blank: false}],
      'm2',
      t0 + 40_000,
    );
    expect(m3.ok).toBe(true);
    if (!m3.ok) return;
    events.push(m3.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 40_000);
  });

  it('Sequence 5: manual mode SET_RACK / HOST_SET_RACK before and after UNDO (chess timer)', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const events: GameEvent[] = [createStartEvent(settings, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0);

    const sr1 = setRackCommand(state, 'p1', ['H', 'E', 'L', 'L', 'O'], 'm1', t0 + 2_000);
    expect(sr1.ok).toBe(true);
    if (!sr1.ok) return;
    events.push(sr1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 2_000);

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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    const hsr = hostSetRackCommand(state, 'p2', ['S', 'A', 'T'], 'm1', t0 + 12_000);
    expect(hsr.ok).toBe(true);
    if (!hsr.ok) return;
    events.push(hsr.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 12_000);

    const u1 = undoCommand(state, 'm1', t0 + 15_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 15_000);

    const u2 = undoCommand(state, 'm1', t0 + 20_000);
    expect(u2.ok).toBe(true);
    if (!u2.ok) return;
    events.push(u2.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 20_000);
  });

  it('Sequence 6: auto mode PAUSE -> UNDO -> RESUME -> MOVE -> ADJUST -> UNDO -> MOVE', () => {
    const t0 = 1_000_000;
    const settings: GameSettings = {
      tileSet: SMALL_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const events: GameEvent[] = [
      createStartEvent(settings, PLAYERS, 0, t0, makeDeterministicBag()),
    ];
    let state = foldEvents(events)!;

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
      t0 + 10_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 10_000);

    const p = pauseCommand(state, 'm1', t0 + 14_000);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    events.push(p.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'paused', t0 + 14_000);

    const u1 = undoCommand(state, 'm1', t0 + 18_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'paused', t0 + 18_000);

    const r1 = resumeCommand(state, 'm1', t0 + 25_000);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    events.push(r1.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 25_000);

    const adj = adjustScoreCommand(state, 'p1', 5, 'test', 'm1', t0 + 26_000);
    expect(adj.ok).toBe(true);
    if (!adj.ok) return;
    events.push(adj.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 26_000);

    const u2 = undoCommand(state, 'm1', t0 + 28_000);
    expect(u2.ok).toBe(true);
    if (!u2.ok) return;
    events.push(u2.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 0, 'in_progress', t0 + 28_000);

    const m2 = playMoveCommand(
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
      t0 + 35_000,
    );
    expect(m2.ok).toBe(true);
    if (!m2.ok) return;
    events.push(m2.event);
    state = foldEvents(events)!;
    assertClockAndTurnConsistent(state, 1, 'in_progress', t0 + 35_000);
  });
});
