import {describe, expect, it} from 'vitest';
import {
  beginEndingCommand,
  createStartEvent,
  exchangeCommand,
  finalizeCommand,
  hostSetRackCommand,
  playMoveCommand,
  setLeftoversCommand,
  setRackCommand,
  startGameCommand,
  undoCommand,
} from '../../src/engine/events.ts';
import {foldEvents, isUndoableEvent} from '../../src/engine/reducer.ts';
import {
  computeBagCounts,
  computeUnseenCounts,
  getBagTotal,
  projectGameStateForViewer,
  swapRackSlots,
  validateRackReorder,
  withLocalStrictRackMetrics,
  effectiveTrackTiles,
} from '../../src/engine/rack.ts';
import {BUILTIN_ENGLISH_SET, getTileSetTotals, RTL_FIXTURE_SET} from '../../src/engine/tileset.ts';
import type {GameEvent, GameSettings, GameState, PlayerInfo} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'p1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'p2', name: 'Bob', color: '#1D4ED8'},
];

const MANUAL_SETTINGS: GameSettings = {
  tileSet: BUILTIN_ENGLISH_SET,
  timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
  scorelessTurnLimit: 6,
  distributionMode: 'manual',
};

const RTL_MANUAL_SETTINGS: GameSettings = {
  tileSet: RTL_FIXTURE_SET,
  timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
  scorelessTurnLimit: 6,
  distributionMode: 'manual',
};

describe('Milestone 1: Rack Ledger, Manual Pool Accounting & Privacy Projection', () => {
  it('initializes empty racks and full bag counts on START in manual mode', () => {
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, 1000)];
    const state = foldEvents(events)!;

    expect(state.racks).toEqual({p1: [], p2: []});
    const bag = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(getBagTotal(bag)).toBe(getTileSetTotals(BUILTIN_ENGLISH_SET).tileCount);
    expect(bag['?']).toBe(2);
    expect(bag.Q).toBe(1);
    expect(bag.E).toBe(12);
  });

  it('validates SET_RACK against rackSize, tileSet symbols, and remaining pool counts', () => {
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, 1000)];
    let state = foldEvents(events)!;

    // Valid normalized rack with lowercase and blank ?
    const r1 = setRackCommand(state, 'p1', ['h', 'e', 'l', 'l', 'o', '?', 'a'], 'p1', 2000);
    expect(r1.ok).toBe(true);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual(['H', 'E', 'L', 'L', 'O', '?', 'A']);

    // Over rackSize (> 7) rejected
    const tooMany = setRackCommand(
      state,
      'p2',
      ['A', 'E', 'I', 'O', 'U', 'R', 'S', 'T'],
      'p2',
      3000,
    );
    expect(tooMany.ok).toBe(false);

    // Invalid symbol rejected
    const badSym = setRackCommand(state, 'p2', ['$', 'A'], 'p2', 3000);
    expect(badSym.ok).toBe(false);

    // Attempting to take Q twice (pool only has 1 Q) rejected
    const dupQ = setRackCommand(state, 'p2', ['Q', 'Q'], 'p2', 3000);
    expect(dupQ.ok).toBe(false);

    // P1 already holds 1 blank '?'; P2 taking 2 blanks (total 3 > 2) rejected
    const overBlank = setRackCommand(state, 'p2', ['?', '?', 'E'], 'p2', 3000);
    expect(overBlank.ok).toBe(false);

    // P2 taking 1 blank and 1 Q succeeds
    const p2Valid = setRackCommand(state, 'p2', ['?', 'Q', 'Z'], 'p2', 3000);
    expect(p2Valid.ok).toBe(true);
    if (p2Valid.ok) events.push(p2Valid.event);
    state = foldEvents(events)!;

    const bag = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(bag['?']).toBe(0);
    expect(bag.Q).toBe(0);
    expect(bag.Z).toBe(0);
    expect(bag.H).toBe(1);
    expect(getBagTotal(bag)).toBe(90);
  });

  it('Step 4 (SPEC 14.5 & 15.6): enables auto mode on START with injected RNG and rejects SET_RACK, HOST_SET_RACK, and SET_LEFTOVERS in auto mode', () => {
    const offEvents: GameEvent[] = [
      createStartEvent({...MANUAL_SETTINGS, distributionMode: 'off'}, PLAYERS, 0, 1000),
    ];
    const offState = foldEvents(offEvents)!;
    expect(offState.racks).toBeUndefined();
    expect(setRackCommand(offState, 'p1', ['A'], 'p1', 2000).ok).toBe(false);
    expect(hostSetRackCommand(offState, 'p1', ['A'], 'host', 2000).ok).toBe(false);

    // Engine startGameCommand succeeds in 'auto' mode with injected RNG and emits bagOrder (SPEC 15.1)
    const deterministicRng = (max: number) => max - 1;
    const autoStart = (
      startGameCommand as unknown as (
        s: GameSettings,
        p: PlayerInfo[],
        f: number,
        t: number,
        rng?: (n: number) => number,
      ) => ReturnType<typeof startGameCommand>
    )({...MANUAL_SETTINGS, distributionMode: 'auto'}, PLAYERS, 0, 1000, deterministicRng);
    expect(autoStart.ok).toBe(true);
    if (!autoStart.ok) return;

    const autoState = foldEvents([autoStart.event])!;
    // SET_RACK and HOST_SET_RACK are rejected in 'auto' mode (SPEC 15.3 & 15.6)
    expect(setRackCommand(autoState, 'p1', ['A'], 'p1', 2000).ok).toBe(false);
    expect(hostSetRackCommand(autoState, 'p1', ['A', 'B'], 'host', 2000).ok).toBe(false);

    // SET_LEFTOVERS is also rejected in 'auto' mode during ending (SPEC 15.5)
    const endRes = beginEndingCommand(autoState, undefined, 'host', 2500);
    expect(endRes.ok).toBe(true);
    if (!endRes.ok) return;
    const endingAutoState = foldEvents([autoStart.event, endRes.event])!;
    const setLeftRes = setLeftoversCommand(endingAutoState, 'p1', ['A'], 'p1', 3000);
    expect(setLeftRes.ok).toBe(false);
    if (!setLeftRes.ok) {
      expect(setLeftRes.code).toBe('BAD_REQUEST');
    }
  });

  it('enforces held rack tiles (including ? blanks) on MOVE and restores rack + pool on UNDO', () => {
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    // P1 holds H, E, L, O, ?, A, B (only one L and one blank ?)
    const r1 = setRackCommand(state, 'p1', ['H', 'E', 'L', 'O', '?', 'A', 'B'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    // Missing non-blank L -> rejected
    const missingTile = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'p1',
      t0 + 200,
    );
    expect(missingTile.ok).toBe(false);

    // Using blank ? for the second L succeeds
    const withBlank = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: true},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'p1',
      t0 + 300,
    );
    expect(withBlank.ok).toBe(true);
    if (withBlank.ok) events.push(withBlank.event);
    state = foldEvents(events)!;

    expect(state.racks?.p1).toEqual(['A', 'B']);
    const bagAfterMove = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(bagAfterMove['?']).toBe(1); // 1 blank on board, 0 in racks
    expect(bagAfterMove.H).toBe(1); // 1 H on board
    expect(getBagTotal(bagAfterMove)).toBe(93); // 100 - 5 on board - 2 on P1 rack

    // UNDO restores P1 rack and clears board
    const undo = undoCommand(state, 'p1', t0 + 400);
    expect(undo.ok).toBe(true);
    if (undo.ok) events.push(undo.event);
    state = foldEvents(events)!;

    expect(state.racks?.p1).toEqual(['H', 'E', 'L', 'O', '?', 'A', 'B']);
    expect(state.board[7][7]).toBeNull();
    const bagAfterUndo = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(getBagTotal(bagAfterUndo)).toBe(93); // still 93 because tiles returned to P1 rack
    expect(bagAfterUndo['?']).toBe(1);
    expect(bagAfterUndo.H).toBe(1);
  });

  it('enforces EXCHANGE symbols against rack and bagTotal and restores on UNDO', () => {
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    const r1 = setRackCommand(state, 'p1', ['Q', 'Z', 'A', 'B', 'C', 'D', 'E'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    // Missing symbols array in manual mode rejected
    expect(exchangeCommand(state, 'p1', 2, 'p1', t0 + 200).ok).toBe(false);

    // Exchanging tile not on rack rejected
    expect(exchangeCommand(state, 'p1', undefined, 'p1', t0 + 200, ['X']).ok).toBe(false);

    // Valid exchange of Q and Z
    const ex = exchangeCommand(state, 'p1', undefined, 'p1', t0 + 300, ['q', 'z']);
    expect(ex.ok).toBe(true);
    if (ex.ok) events.push(ex.event);
    state = foldEvents(events)!;

    expect(state.racks?.p1).toEqual(['A', 'B', 'C', 'D', 'E']);
    const bagAfterEx = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(bagAfterEx.Q).toBe(1);
    expect(bagAfterEx.Z).toBe(1);
    expect(getBagTotal(bagAfterEx)).toBe(95);

    // UNDO restores Q and Z back to P1 rack
    const undo = undoCommand(state, 'p1', t0 + 400);
    if (undo.ok) events.push(undo.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual(['Q', 'Z', 'A', 'B', 'C', 'D', 'E']);
  });

  it('auto-populates endgame leftovers from tracked racks on BEGIN_ENDING', () => {
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    // P1 goes empty after playing HELLO (simulated by setting P1 empty, P2 holding Q, ?, E)
    const r1 = setRackCommand(state, 'p1', ['H', 'E', 'L', 'L', 'O'], 'p1', t0 + 100);
    const r2 = setRackCommand(state, 'p2', ['Q', '?', 'E'], 'p2', t0 + 150);
    if (r1.ok) events.push(r1.event);
    if (r2.ok) events.push(r2.event);
    state = foldEvents(events)!;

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
      'p1',
      t0 + 200,
    );
    if (m1.ok) events.push(m1.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual([]);

    const endEv = beginEndingCommand(state, 'p1', 'p1', t0 + 300);
    expect(endEv.ok).toBe(true);
    if (endEv.ok) events.push(endEv.event);
    state = foldEvents(events)!;

    expect(state.ending?.leftovers).toEqual({
      p1: [],
      p2: ['Q', '?', 'E'],
    });

    const finEv = finalizeCommand(state, 'p1', t0 + 400);
    if (finEv.ok) events.push(...finEv.events);
    state = foldEvents(events)!;

    // P1 gets 24 + 11 (Q=10, ?=0, E=1) = 35; P2 gets 0 - 11 = -11
    expect(state.scores.p1).toBe(35);
    expect(state.scores.p2).toBe(-11);
  });

  it('supports RTL Unicode sets cleanly in manual racks', () => {
    const events: GameEvent[] = [createStartEvent(RTL_MANUAL_SETTINGS, PLAYERS, 0, 1000)];
    let state = foldEvents(events)!;
    const r1 = setRackCommand(state, 'p1', ['ك', 'ت', 'ا', 'ب'], 'p1', 2000);
    expect(r1.ok).toBe(true);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    const move = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 4, symbol: 'ك', blank: false},
        {r: 7, c: 5, symbol: 'ت', blank: false},
        {r: 7, c: 6, symbol: 'ا', blank: false},
        {r: 7, c: 7, symbol: 'ب', blank: false},
      ],
      'p1',
      3000,
    );
    expect(move.ok).toBe(true);
    if (move.ok) events.push(move.event);
    state = foldEvents(events)!;
    expect(state.scores.p1).toBe(16);
    expect(state.racks?.p1).toEqual([]);
  });

  it('projects strict role-based snapshots hiding opponent tiles and exact bag from players', () => {
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, 1000)];
    let state = foldEvents(events)!;

    const r1 = setRackCommand(state, 'p1', ['Q', 'Z', 'A'], 'p1', 2000);
    const r2 = setRackCommand(state, 'p2', ['X', 'J', 'K', '?'], 'p2', 3000);
    if (r1.ok) events.push(r1.event);
    if (r2.ok) events.push(r2.event);
    state = foldEvents(events)!;

    // Spectator sees all open racks + exact bagCounts + bagTotal
    const specView = projectGameStateForViewer(state, 'spectator');
    expect(specView.racks).toBeUndefined();
    expect(specView.allRacks).toEqual({
      p1: ['Q', 'Z', 'A'],
      p2: ['X', 'J', 'K', '?'],
    });
    expect(specView.myRack).toBeUndefined();
    expect(specView.unseenCounts).toBeUndefined();
    expect(specView.bagCounts?.Q).toBe(0);
    expect(specView.bagCounts?.X).toBe(0);
    expect(specView.bagTotal).toBe(93);
    expect(specView.rackCounts).toEqual({p1: 3, p2: 4});

    // Player 1 sees ONLY own myRack, rackCounts, bagTotal, and combined unseenCounts (bag + P2)
    const p1View = projectGameStateForViewer(state, 'player', 'p1');
    expect(p1View.racks).toBeUndefined();
    expect(p1View.allRacks).toBeUndefined();
    expect(p1View.bagCounts).toBeUndefined();
    expect(p1View.myRack).toEqual(['Q', 'Z', 'A']);
    expect(p1View.rackCounts).toEqual({p1: 3, p2: 4});
    expect(p1View.bagTotal).toBe(93);

    // P1's unseenCounts still includes X=1, J=1, K=1, ?=2 because those could be in bag OR P2 rack!
    const expectedUnseen = computeUnseenCounts(BUILTIN_ENGLISH_SET, state.board, ['Q', 'Z', 'A']);
    expect(p1View.unseenCounts).toEqual(expectedUnseen);
    expect(p1View.unseenCounts?.X).toBe(1);
    expect(p1View.unseenCounts?.['?']).toBe(2);
    expect(p1View.unseenCounts?.Q).toBe(0);

    // P1 cannot inspect P2's SET_RACK / HOST_SET_RACK symbols via event log
    const p2RackEventInP1View = p1View.events.find(
      (e) => e.type === 'SET_RACK' && e.playerId === 'p2',
    );
    expect(p2RackEventInP1View).toBeDefined();
    if (p2RackEventInP1View && p2RackEventInP1View.type === 'SET_RACK') {
      expect(p2RackEventInP1View.symbols).toEqual([]);
      expect(p2RackEventInP1View.tileCount).toBe(4);
    }

    // P1 STILL sees their own SET_RACK event symbols
    const p1RackEventInP1View = p1View.events.find(
      (e) => e.type === 'SET_RACK' && e.playerId === 'p1',
    );
    if (p1RackEventInP1View && p1RackEventInP1View.type === 'SET_RACK') {
      expect(p1RackEventInP1View.symbols).toEqual(['Q', 'Z', 'A']);
    }
  });

  it('Step 1 (SPEC 14.6): strict LIFO room UNDO removes SET_RACK first and keeps move, then second UNDO removes move', () => {
    const t0 = 10_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    // P1 starts with 6 tiles
    const r1 = setRackCommand(state, 'p1', ['H', 'E', 'L', 'L', 'O', 'B'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    // P1 plays HELLO -> rack becomes ['B'], board has 5 tiles
    const move = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'p1',
      t0 + 200,
    );
    if (!move.ok) return;
    events.push(move.event);
    state = foldEvents(events)!;

    // Post-move SET_RACK: P1 draws 'A' (rack becomes ['B', 'A'])
    const r2 = setRackCommand(state, 'p1', ['B', 'A'], 'p1', t0 + 300);
    if (!r2.ok) return;
    events.push(r2.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual(['B', 'A']);

    // 1st room UNDO (strict LIFO): targets SET_RACK (r2) first -> rack returns to ['B'], board still has HELLO
    const undo1 = undoCommand(state, 'p1', t0 + 350);
    expect(undo1.ok).toBe(true);
    if (!undo1.ok) return;
    events.push(undo1.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual(['B']);
    expect(state.board[7][7]).not.toBeNull(); // HELLO still on board

    // 2nd room UNDO (strict LIFO): targets MOVE -> clears board and restores pre-move rack ['H', 'E', 'L', 'L', 'O', 'B']
    const undo2 = undoCommand(state, 'p1', t0 + 380);
    expect(undo2.ok).toBe(true);
    if (!undo2.ok) return;
    events.push(undo2.event);
    state = foldEvents(events)!;
    expect(state.board[7][7]).toBeNull();
    expect(state.racks?.p1).toEqual(['H', 'E', 'L', 'L', 'O', 'B']);
    expect(state.racks?.p1.length).toBeLessThanOrEqual(MANUAL_SETTINGS.tileSet.rackSize);
  });

  it('Step 3 (SPEC 14.6): proves strict LIFO undo prevents 12-tile rack overflow at every step', () => {
    const t0 = 15_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    // P1 holds 7 full tiles
    const r1 = setRackCommand(state, 'p1', ['A', 'B', 'C', 'D', 'E', 'F', 'G'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1.length).toBe(7);

    // P1 plays 5 tiles -> rack has 2 remaining ('F', 'G')
    const move = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 3, symbol: 'A', blank: false},
        {r: 7, c: 4, symbol: 'B', blank: false},
        {r: 7, c: 5, symbol: 'C', blank: false},
        {r: 7, c: 6, symbol: 'D', blank: false},
        {r: 7, c: 7, symbol: 'E', blank: false},
      ],
      'p1',
      t0 + 200,
    );
    if (!move.ok) return;
    events.push(move.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1.length).toBe(2);

    // P1 adds 5 replacement tiles via SET_RACK -> rack has 7 tiles ('F', 'G', 'H', 'I', 'J', 'K', 'L')
    const r2 = setRackCommand(state, 'p1', ['F', 'G', 'H', 'I', 'J', 'K', 'L'], 'p1', t0 + 300);
    if (!r2.ok) return;
    events.push(r2.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1.length).toBe(7);

    // 1st LIFO UNDO removes the SET_RACK -> rack returns to 2 tiles ('F', 'G')
    const u1 = undoCommand(state, 'p1', t0 + 350);
    if (!u1.ok) return;
    events.push(u1.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1.length).toBe(2);
    expect(state.racks?.p1.length).toBeLessThanOrEqual(7);

    // 2nd LIFO UNDO removes the MOVE -> board is cleared and pre-move rack ['A', 'B', 'C', 'D', 'E', 'F', 'G'] is restored (7 tiles)
    const u2 = undoCommand(state, 'p1', t0 + 400);
    if (!u2.ok) return;
    events.push(u2.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1.length).toBe(7);
    expect(state.racks?.p1).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(state.racks?.p1.length).toBeLessThanOrEqual(7);
  });

  it('Step 2 (SPEC 14.6): makes HOST_SET_RACK undoable and restores pre-move rack plus post-move HOST_SET_RACK edit when undoing MOVE', () => {
    const t0 = 20_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    const r1 = setRackCommand(state, 'p1', ['H', 'E', 'L', 'L', 'O', 'B'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    const move = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'p1',
      t0 + 200,
    );
    expect(move.ok).toBe(true);
    if (!move.ok) return;
    events.push(move.event);
    state = foldEvents(events)!;

    // Post-move HOST_SET_RACK: Host updates P1 rack to ['B', 'Q']
    const h2 = hostSetRackCommand(state, 'p1', ['B', 'Q'], 'host', t0 + 300);
    expect(h2.ok).toBe(true);
    if (!h2.ok) return;
    expect(isUndoableEvent(h2.event)).toBe(true);
    events.push(h2.event);
    state = foldEvents(events)!;

    const lifoUndo = undoCommand(state, 'host', t0 + 350);
    expect(lifoUndo.ok).toBe(true);
    if (lifoUndo.ok) {
      expect(lifoUndo.event.type === 'UNDO' ? lifoUndo.event.targetSeq : -1).toBe(h2.event.seq);
    }

    const undoMoveEvents: GameEvent[] = [
      ...events,
      {seq: 5, atMs: t0 + 400, type: 'UNDO', targetSeq: move.event.seq, byMemberId: 'host'},
    ];
    const afterUndoMove = foldEvents(undoMoveEvents)!;
    expect(afterUndoMove.board[7][7]).toBeNull();
    expect(afterUndoMove.racks?.p1).toEqual(['H', 'E', 'L', 'L', 'O', 'B', 'Q']);
    const bagAfter = computeBagCounts(
      afterUndoMove.settings.tileSet,
      afterUndoMove.board,
      afterUndoMove.racks!,
    );
    expect(getBagTotal(bagAfter)).toBe(93);
    expect(bagAfter.Q).toBe(0);
  });

  it('Step 4 (SPEC 14.6 & 14.5): restores pre-exchange rack plus post-exchange SET_RACK when undoing EXCHANGE, and redacts HOST_SET_RACK per role', () => {
    const t0 = 30_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    const r1 = setRackCommand(state, 'p1', ['Q', 'Z', 'A', 'B'], 'p1', t0 + 100);
    if (r1.ok) events.push(r1.event);
    state = foldEvents(events)!;

    const ex = exchangeCommand(state, 'p1', undefined, 'p1', t0 + 200, ['Q', 'Z']);
    expect(ex.ok).toBe(true);
    if (!ex.ok) return;
    events.push(ex.event);
    state = foldEvents(events)!;
    expect(state.racks?.p1).toEqual(['A', 'B']);

    // Post-exchange host rack edit adds 'X' while preserving rest
    const h1 = hostSetRackCommand(state, 'p1', ['A', 'B', 'X'], 'host', t0 + 300);
    expect(h1.ok).toBe(true);
    if (!h1.ok) return;
    events.push(h1.event);
    state = foldEvents(events)!;

    // Role projection for HOST_SET_RACK (SPEC 14.5 & 14.2)
    const specView = projectGameStateForViewer(state, 'spectator');
    const specHostEv = specView.events.find((e) => e.type === 'HOST_SET_RACK');
    expect(specHostEv && specHostEv.type === 'HOST_SET_RACK' ? specHostEv.symbols : null).toEqual([
      'A',
      'B',
      'X',
    ]);
    const p1View = projectGameStateForViewer(state, 'player', 'p1');
    const p1HostEv = p1View.events.find((e) => e.type === 'HOST_SET_RACK');
    expect(p1HostEv && p1HostEv.type === 'HOST_SET_RACK' ? p1HostEv.symbols : null).toEqual([
      'A',
      'B',
      'X',
    ]);
    const p2View = projectGameStateForViewer(state, 'player', 'p2');
    const p2HostEv = p2View.events.find((e) => e.type === 'HOST_SET_RACK');
    expect(p2HostEv && p2HostEv.type === 'HOST_SET_RACK' ? p2HostEv.symbols : null).toEqual([]);
    expect(p2HostEv && p2HostEv.type === 'HOST_SET_RACK' ? p2HostEv.tileCount : null).toBe(3);

    // Targeted UNDO of EXCHANGE restores Q, Z while preserving +X from HOST_SET_RACK
    const afterUndoEx = foldEvents([
      ...events,
      {seq: 5, atMs: t0 + 400, type: 'UNDO', targetSeq: ex.event.seq, byMemberId: 'host'},
    ])!;
    expect(afterUndoEx.racks?.p1).toEqual(['Q', 'Z', 'A', 'B', 'X']);
    const bagAfter = computeBagCounts(
      afterUndoEx.settings.tileSet,
      afterUndoEx.board,
      afterUndoEx.racks!,
    );
    expect(bagAfter.Q).toBe(0);
    expect(bagAfter.Z).toBe(0);
    expect(bagAfter.X).toBe(0);
  });

  it('Step 5 (SPEC 14.4): allows BEGIN_ENDING with non-empty finisher rack, validates SET_LEFTOVERS against pool, syncs racks, and applies v1.0 scoring', () => {
    const t0 = 40_000;
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, t0)];
    let state = foldEvents(events)!;

    const r1 = setRackCommand(state, 'p1', ['Q', 'A'], 'p1', t0 + 100);
    const r2 = setRackCommand(state, 'p2', ['Z', 'E'], 'p2', t0 + 150);
    if (r1.ok) events.push(r1.event);
    if (r2.ok) events.push(r2.event);
    state = foldEvents(events)!;

    // No empty-rack requirement: P1 declares ending while still holding ['Q', 'A']
    const endEv = beginEndingCommand(state, 'p1', 'p1', t0 + 200);
    expect(endEv.ok).toBe(true);
    if (!endEv.ok) return;
    events.push(endEv.event);
    state = foldEvents(events)!;

    expect(state.status).toBe('ending');
    expect(state.ending?.finisherId).toBe('p1');
    expect(state.ending?.leftovers).toEqual({
      p1: ['Q', 'A'],
      p2: ['Z', 'E'],
    });

    // Pool validation on SET_LEFTOVERS: reject symbol already held by P2 ('Z')
    const conflictZ = setLeftoversCommand(state, 'p1', ['Z'], 'p1', t0 + 250);
    expect(conflictZ.ok).toBe(false);
    if (!conflictZ.ok) {
      expect(conflictZ.code).toBe('BAD_REQUEST');
    }

    // Pool validation: reject exceeding total pool count ('Q', 'Q')
    const dupQ = setLeftoversCommand(state, 'p1', ['Q', 'Q'], 'p1', t0 + 260);
    expect(dupQ.ok).toBe(false);

    // Pool validation: reject exceeding rackSize (> 7)
    const overRack = setLeftoversCommand(
      state,
      'p1',
      ['A', 'A', 'A', 'E', 'E', 'I', 'O', 'U'],
      'p1',
      t0 + 270,
    );
    expect(overRack.ok).toBe(false);

    // Valid SET_LEFTOVERS updates both ending.leftovers[p1] and racks[p1]
    const setLeft = setLeftoversCommand(state, 'p1', ['a', '?'], 'p1', t0 + 300);
    expect(setLeft.ok).toBe(true);
    if (!setLeft.ok) return;
    events.push(setLeft.event);
    state = foldEvents(events)!;

    expect(state.ending?.leftovers.p1).toEqual(['A', '?']);
    expect(state.racks?.p1).toEqual(['A', '?']);
    const bag = computeBagCounts(state.settings.tileSet, state.board, state.racks!);
    expect(bag.Q).toBe(1); // Q returned to pool
    expect(bag['?']).toBe(1); // 1 blank now held in P1 rack/leftovers

    // FINALIZE applies v1.0 formula: finisher P1 gains +11 (Z=10, E=1), P2 loses 11 (P1's own leftovers not subtracted)
    const fin = finalizeCommand(state, 'p1', t0 + 400);
    expect(fin.ok).toBe(true);
    if (!fin.ok) return;
    events.push(...fin.events);
    state = foldEvents(events)!;

    expect(state.scores.p1).toBe(11);
    expect(state.scores.p2).toBe(-11);
    expect(state.result?.ranking).toEqual([
      {playerId: 'p1', score: 11, rank: 1, leftoverPoints: 1, finisherBonus: 11, forfeited: false},
      {playerId: 'p2', score: -11, rank: 2, leftoverPoints: 11, finisherBonus: 0, forfeited: false},
    ]);
  });

  it('Milestone 3 (SPEC 15.1–15.3): deals sequential racks from bagOrder, tops up MOVE from front of bag, and preserves MOVE.drawn == bag front invariant', () => {
    const autoSettings: GameSettings = {
      ...MANUAL_SETTINGS,
      distributionMode: 'auto',
    };
    const identityRng = (n: number) => n - 1;
    const startRes = (
      startGameCommand as unknown as (
        s: GameSettings,
        p: PlayerInfo[],
        f: number,
        t: number,
        rng?: (n: number) => number,
      ) => ReturnType<typeof startGameCommand>
    )(autoSettings, PLAYERS, 0, 1000, identityRng);
    expect(startRes.ok).toBe(true);
    if (!startRes.ok) return;

    const startEv = startRes.event as GameEvent & {bagOrder?: string[]};
    expect(Array.isArray(startEv.bagOrder)).toBe(true);
    expect(startEv.bagOrder?.length).toBe(100);

    const events: GameEvent[] = [startEv];
    let state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};

    // Sequential deal: p1 gets [0..6], p2 gets [7..13], bag gets [14..99]
    expect(state.racks?.p1).toEqual(startEv.bagOrder!.slice(0, 7));
    expect(state.racks?.p2).toEqual(startEv.bagOrder!.slice(7, 14));
    expect(state.bag).toEqual(startEv.bagOrder!.slice(14));

    // Use a deterministic bag where p1 starts with HELLO + XY and p2 starts with AAEEIOU
    const customBag = [
      'H',
      'E',
      'L',
      'L',
      'O',
      'X',
      'Y',
      'A',
      'A',
      'E',
      'E',
      'I',
      'O',
      'U',
      'R',
      'S',
      'T',
      'N',
      'D',
      'G',
      'B',
      'C',
      'M',
      'P',
    ];
    const smallStart: GameEvent = {
      ...startEv,
      bagOrder: customBag,
    } as GameEvent;
    const seqEvents: GameEvent[] = [smallStart];
    state = foldEvents(seqEvents)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.racks?.p1).toEqual(['H', 'E', 'L', 'L', 'O', 'X', 'Y']);
    expect(state.racks?.p2).toEqual(['A', 'A', 'E', 'E', 'I', 'O', 'U']);
    expect(state.bag).toEqual(['R', 'S', 'T', 'N', 'D', 'G', 'B', 'C', 'M', 'P']);

    // Move 1: p1 plays HELLO (5 tiles) -> draws ['R', 'S', 'T', 'N', 'D'] from front of bag
    const bagBeforeMove1 = [...(state.bag ?? [])];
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
      'p1',
      2000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    const m1Drawn = (m1.event as {drawn?: string[]}).drawn;
    expect(m1Drawn).toEqual(bagBeforeMove1.slice(0, 5));
    seqEvents.push(m1.event);
    state = foldEvents(seqEvents)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.racks?.p1).toEqual(['X', 'Y', 'R', 'S', 'T', 'N', 'D']);
    expect(state.bag).toEqual(['G', 'B', 'C', 'M', 'P']);

    // Move 2: p2 plays 'A' adjacent to O at (8,7)? Better: play AA at (8,7),(9,7) or A at (6,7) -> 'AO'? Wait: place O? Let's place 'E' at (6,4) above E? 'EE' (length 2).
    const bagBeforeMove2 = [...(state.bag ?? [])];
    const m2 = playMoveCommand(
      state,
      'p2',
      [
        {r: 6, c: 4, symbol: 'E', blank: false},
        {r: 8, c: 4, symbol: 'A', blank: false},
      ],
      'p2',
      3000,
    );
    expect(m2.ok).toBe(true);
    if (!m2.ok) return;
    const m2Drawn = (m2.event as {drawn?: string[]}).drawn;
    expect(m2Drawn).toEqual(bagBeforeMove2.slice(0, 2));
    seqEvents.push(m2.event);
    state = foldEvents(seqEvents)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.bag).toEqual(['C', 'M', 'P']);

    // Replay invariant: walking events sequentially, every MOVE's drawn equals front of bag before that move
    for (let i = 1; i < seqEvents.length; i++) {
      const ev = seqEvents[i] as GameEvent & {drawn?: string[]};
      if (ev.type === 'MOVE') {
        const pre = foldEvents(seqEvents.slice(0, i)) as typeof state | null;
        expect(ev.drawn).toEqual(pre?.bag?.slice(0, ev.drawn?.length ?? 0));
      }
    }
  });

  it('Milestone 3 (SPEC 15.4 & 15.6): enforces EXCHANGE >= rackSize bag rule, reshuffles into nextBagOrder, and restores racks + bag order on UNDO', () => {
    const autoSettings: GameSettings = {
      ...MANUAL_SETTINGS,
      distributionMode: 'auto',
    };
    const bagTiles = [
      'H',
      'E',
      'L',
      'L',
      'O',
      'X',
      'Y',
      'A',
      'A',
      'E',
      'E',
      'I',
      'O',
      'U',
      'R',
      'S',
      'T',
      'N',
      'D',
      'G',
      'B',
      'C',
      'M',
      'P',
    ];
    const startEv: GameEvent = {
      ...createStartEvent(autoSettings, PLAYERS, 0, 1000),
      bagOrder: bagTiles,
    } as GameEvent;
    const events: GameEvent[] = [startEv];
    let state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    const preMoveRacks = structuredClone(state.racks);
    const preMoveBag = [...(state.bag ?? [])];

    // p1 plays HELLO (5 tiles) -> bag goes from 10 tiles to 5 tiles (< rackSize 7)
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
      'p1',
      2000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.bag?.length).toBe(5);

    // Bag has 5 < rackSize(7): p2 EXCHANGE MUST be rejected with BAD_REQUEST (SPEC 15.4)
    const tooFewRes = (
      exchangeCommand as unknown as (
        s: GameState,
        pid: string,
        tc: number | undefined,
        by: string,
        t: number,
        syms?: string[],
        rng?: (n: number) => number,
      ) => ReturnType<typeof exchangeCommand>
    )(state, 'p2', undefined, 'p2', 2500, ['A'], () => 0);
    expect(tooFewRes.ok).toBe(false);
    if (!tooFewRes.ok) {
      expect(tooFewRes.code).toBe('BAD_REQUEST');
    }

    // Undo move1 -> restores exact preMoveRacks and preMoveBag (length 10 >= 7)
    const uMove1 = undoCommand(state, 'host', 2600);
    expect(uMove1.ok).toBe(true);
    if (!uMove1.ok) return;
    events.push(uMove1.event);
    state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.racks).toEqual(preMoveRacks);
    expect(state.bag).toEqual(preMoveBag);

    // Now bag has 10 >= 7: p1 exchanges ['X', 'Y'] with injected rng
    const preExRacks = structuredClone(state.racks);
    const preExBag = [...(state.bag ?? [])];
    const exRes = (
      exchangeCommand as unknown as (
        s: GameState,
        pid: string,
        tc: number | undefined,
        by: string,
        t: number,
        syms?: string[],
        rng?: (n: number) => number,
      ) => ReturnType<typeof exchangeCommand>
    )(state, 'p1', undefined, 'p1', 3000, ['X', 'Y'], () => 0);
    expect(exRes.ok).toBe(true);
    if (!exRes.ok) return;
    const exEv = exRes.event as GameEvent & {drawn?: string[]; nextBagOrder?: string[]};
    expect(exEv.drawn).toEqual(preExBag.slice(0, 2)); // ['R', 'S']
    expect(exEv.nextBagOrder?.length).toBe(10);
    events.push(exEv);
    state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.racks?.p1).toEqual(['H', 'E', 'L', 'L', 'O', 'R', 'S']);
    expect(state.bag).toEqual(exEv.nextBagOrder);
    // Returned tiles ['X', 'Y'] are back in the bag (not on rack)
    expect(state.bag).toContain('X');
    expect(state.bag).toContain('Y');

    // UNDO exchange -> restores exact preExRacks and preExBag order
    const uEx = undoCommand(state, 'host', 3500);
    expect(uEx.ok).toBe(true);
    if (!uEx.ok) return;
    events.push(uEx.event);
    state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.racks).toEqual(preExRacks);
    expect(state.bag).toEqual(preExBag);
  });

  it('Milestone 3 (SPEC 15.5 & 15.7): does not auto-end on empty bag + rack, auto-populates leftovers, and strips bagOrder/nextBagOrder + opponent draws', () => {
    const smallSet = {
      ...BUILTIN_ENGLISH_SET,
      id: 'small-auto',
      name: 'Small Auto Set',
      rackSize: 5,
      blanks: 0,
      tiles: [
        {symbol: 'H', count: 1, points: 4},
        {symbol: 'E', count: 2, points: 1},
        {symbol: 'L', count: 2, points: 1},
        {symbol: 'O', count: 1, points: 1},
        {symbol: 'A', count: 2, points: 1},
        {symbol: 'B', count: 1, points: 3},
        {symbol: 'C', count: 1, points: 3},
      ],
    };
    const autoSettings: GameSettings = {
      tileSet: smallSet,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const startEv: GameEvent = {
      ...createStartEvent(autoSettings, PLAYERS, 0, 1000),
      bagOrder: ['H', 'E', 'L', 'L', 'O', 'A', 'A', 'B', 'C', 'E'],
    } as GameEvent;
    const events: GameEvent[] = [startEv];
    let state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.bag).toEqual([]);

    // P1 plays all 5 tiles (HELLO); bag is empty -> does NOT auto-end (status remains 'in_progress')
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
      'p1',
      2000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    events.push(m1.event);
    state = foldEvents(events)! as ReturnType<typeof foldEvents> & {bag?: string[]};
    expect(state.status).toBe('in_progress');
    expect(state.racks?.p1).toEqual([]);
    expect(state.bag).toEqual([]);

    // Projection privacy (SPEC 15.7): BOTH player and spectator must never see bagOrder or nextBagOrder or .bag
    const specView = projectGameStateForViewer(state, 'spectator');
    const p2View = projectGameStateForViewer(state, 'player', 'p2');
    expect((specView as unknown as {bag?: unknown}).bag).toBeUndefined();
    expect((p2View as unknown as {bag?: unknown}).bag).toBeUndefined();
    expect(JSON.stringify(specView)).not.toMatch(/bagOrder|nextBagOrder/);
    expect(JSON.stringify(p2View)).not.toMatch(/bagOrder|nextBagOrder/);

    // BEGIN_ENDING populates leftovers from server racks, and FINALIZE scores properly
    const endRes = beginEndingCommand(state, 'p1', 'p1', 3000);
    expect(endRes.ok).toBe(true);
    if (!endRes.ok) return;
    events.push(endRes.event);
    state = foldEvents(events)!;
    expect(state.ending?.leftovers).toEqual({
      p1: [],
      p2: ['A', 'A', 'B', 'C', 'E'],
    });
  });

  it('Milestone 4 (SPEC 17): withLocalStrictRackMetrics computes bagTotal, rackCounts, and active-player unseenCounts while preserving canonical racks and leaving off-mode untouched', () => {
    const offSettings: GameSettings = {
      ...MANUAL_SETTINGS,
      distributionMode: 'off',
    };
    const offState = foldEvents([createStartEvent(offSettings, PLAYERS, 0, 1000)])!;
    const offWithMetrics = withLocalStrictRackMetrics(offState)!;
    expect(offWithMetrics.bagTotal).toBeUndefined();
    expect(offWithMetrics.rackCounts).toBeUndefined();
    expect(offWithMetrics.unseenCounts).toBeUndefined();

    // Manual mode metrics
    const manualEvents: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, PLAYERS, 0, 1000)];
    let manualState = foldEvents(manualEvents)!;
    const r1 = setRackCommand(manualState, 'p1', ['Q', 'A'], 'p1', 1100);
    const r2 = setRackCommand(manualState, 'p2', ['Z', 'E'], 'p2', 1200);
    if (r1.ok) manualEvents.push(r1.event);
    if (r2.ok) manualEvents.push(r2.event);
    manualState = foldEvents(manualEvents)!;

    const manualMetrics = withLocalStrictRackMetrics(manualState)!;
    expect(manualMetrics.racks).toEqual({p1: ['Q', 'A'], p2: ['Z', 'E']});
    expect(manualMetrics.rackCounts).toEqual({p1: 2, p2: 2});
    expect(manualMetrics.bagTotal).toBe(96);
    // Active player is p1 -> unseenCounts includes Z (held by p2) and excludes Q (held by p1)
    expect(manualMetrics.unseenCounts?.Q).toBe(0);
    expect(manualMetrics.unseenCounts?.Z).toBe(1);

    // Auto mode metrics
    const autoSettings: GameSettings = {
      ...MANUAL_SETTINGS,
      distributionMode: 'auto',
    };
    const autoStart = startGameCommand(autoSettings, PLAYERS, 0, 2000, () => 0);
    expect(autoStart.ok).toBe(true);
    if (!autoStart.ok) return;
    const autoState = foldEvents([autoStart.event])!;
    const autoMetrics = withLocalStrictRackMetrics(autoState)!;
    expect(autoMetrics.rackCounts).toEqual({p1: 7, p2: 7});
    expect(autoMetrics.bagTotal).toBe(86);
    expect(autoMetrics.bag?.length).toBe(86);
    expect(autoMetrics.racks?.p1.length).toBe(7);
    expect(getBagTotal(autoMetrics.unseenCounts ?? {})).toBe(93);
  });

  it('Milestone 5 (SPEC 18): validateRackReorder accepts exact multiset permutations and rejects any tile change or unknown symbol', () => {
    expect(validateRackReorder(['A', 'B', '?'], ['?', 'a', 'b'], BUILTIN_ENGLISH_SET)).toEqual({
      ok: true,
      normalized: ['?', 'A', 'B'],
    });
    expect(
      validateRackReorder(
        ['H', 'E', 'L', 'L', 'O'],
        ['O', 'L', 'E', 'L', 'H'],
        BUILTIN_ENGLISH_SET,
      ),
    ).toEqual({
      ok: true,
      normalized: ['O', 'L', 'E', 'L', 'H'],
    });
    expect(validateRackReorder(['A', 'B', 'C'], ['A', 'B', 'D'], BUILTIN_ENGLISH_SET).ok).toBe(
      false,
    );
    expect(validateRackReorder(['A', 'A', 'B'], ['A', 'B', 'B'], BUILTIN_ENGLISH_SET).ok).toBe(
      false,
    );
    expect(validateRackReorder(['A', 'B'], ['A'], BUILTIN_ENGLISH_SET).ok).toBe(false);
    expect(validateRackReorder(['A', 'B'], ['A', 'B', 'C'], BUILTIN_ENGLISH_SET).ok).toBe(false);
    expect(
      validateRackReorder(['ك', 'ت', 'ا', 'ب'], ['ب', 'ا', 'ت', 'ك'], RTL_FIXTURE_SET),
    ).toEqual({
      ok: true,
      normalized: ['ب', 'ا', 'ت', 'ك'],
    });
  });

  it('swapRackSlots correctly swaps two slots in a rack array', () => {
    const order = ['A', 'B', 'C', 'D'];
    expect(swapRackSlots(order, 0, 2)).toEqual(['C', 'B', 'A', 'D']);
    expect(swapRackSlots(order, 1, 1)).toEqual(['A', 'B', 'C', 'D']);
    expect(swapRackSlots(order, -1, 5)).toEqual(order);
  });

  it.each([
    [{}, false],
    [{distributionMode: 'off'}, false],
    [{distributionMode: 'off', trackTiles: false}, false],
    [{distributionMode: 'off', trackTiles: true}, true],
    [{distributionMode: 'auto'}, true],
    [{distributionMode: 'manual'}, true],
  ] as const)('%j → %s', (settings, expected) => {
    expect(effectiveTrackTiles(settings as never)).toBe(expected);
  });

  it('Milestone 2 (Hybrid Rooms): projectGameStateForViewer supports multiple owned seats via myRacks while redacting remote players', () => {
    const hybridPlayers: PlayerInfo[] = [
      {id: 'local-1', memberId: 'host', name: 'Guest 1', color: '#0F5132', isLocal: true},
      {id: 'm-bob', memberId: 'm-bob', name: 'Bob', color: '#1D4ED8'},
      {id: 'local-2', memberId: 'host', name: 'Guest 2', color: '#B45309', isLocal: true},
    ];
    const events: GameEvent[] = [createStartEvent(MANUAL_SETTINGS, hybridPlayers, 0, 1000)];
    let state = foldEvents(events)!;
    const r1 = setRackCommand(state, 'local-1', ['Q', 'A'], 'host', 1100);
    const r2 = setRackCommand(state, 'm-bob', ['Z', 'X'], 'm-bob', 1200);
    const r3 = setRackCommand(state, 'local-2', ['J', 'K'], 'host', 1300);
    if (r1.ok) events.push(r1.event);
    if (r2.ok) events.push(r2.event);
    if (r3.ok) events.push(r3.event);
    state = foldEvents(events)!;

    // Spectator-Creator controlling local-1 and local-2 must NEVER receive allRacks or Bob's rack
    const creatorView = projectGameStateForViewer(state, 'spectator', ['local-1', 'local-2']);
    expect(creatorView.allRacks).toBeUndefined();
    expect(creatorView.bagCounts).toBeUndefined();
    expect(creatorView.myRack).toEqual(['Q', 'A']);
    expect(creatorView.myRacks).toEqual({
      'local-1': ['Q', 'A'],
      'local-2': ['J', 'K'],
    });
    expect(creatorView.rackCounts).toEqual({'local-1': 2, 'm-bob': 2, 'local-2': 2});
    expect(creatorView.unseenCounts?.Q).toBe(0);
    expect(creatorView.unseenCounts?.Z).toBe(1);
    expect(creatorView.unseenCounts?.J).toBe(1);

    const bobRackEv = creatorView.events.find(
      (e) => e.type === 'SET_RACK' && e.playerId === 'm-bob',
    );
    expect(bobRackEv && bobRackEv.type === 'SET_RACK' ? bobRackEv.symbols : null).toEqual([]);
    const guest2RackEv = creatorView.events.find(
      (e) => e.type === 'SET_RACK' && e.playerId === 'local-2',
    );
    expect(guest2RackEv && guest2RackEv.type === 'SET_RACK' ? guest2RackEv.symbols : null).toEqual([
      'J',
      'K',
    ]);
  });

  it('Patch v1.8: reveals full event history (bagOrder, draws, rack edits) and allRacks once status === finished', () => {
    const autoSettings: GameSettings = {
      ...MANUAL_SETTINGS,
      distributionMode: 'auto',
    };
    const deck = [
      'H', 'E', 'L', 'L', 'O', 'X', 'Y',
      'A', 'A', 'E', 'E', 'I', 'O', 'U',
      'R', 'S', 'T', 'N', 'D',
    ];
    const startEv: GameEvent = {
      ...createStartEvent(autoSettings, PLAYERS, 0, 1000),
      bagOrder: deck,
    } as GameEvent;
    let state = foldEvents([startEv])!;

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
      'p1',
      2000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    state = foldEvents([...state.events, m1.event])!;

    // While active, p2 sees neither bagOrder nor p1 drawn tiles nor allRacks
    const activeP2 = projectGameStateForViewer(state, 'player', 'p2');
    expect(activeP2.allRacks).toBeUndefined();
    expect(JSON.stringify(activeP2.events)).not.toMatch(/bagOrder/);

    const endRes = beginEndingCommand(state, undefined, 'p1', 3000);
    expect(endRes.ok).toBe(true);
    if (!endRes.ok) return;
    state = foldEvents([...state.events, endRes.event])!;

    // Still redacted during ending phase before FINALIZE
    const endingP2 = projectGameStateForViewer(state, 'player', 'p2');
    expect(endingP2.allRacks).toBeUndefined();

    const finRes = finalizeCommand(state, 'p1', 4000);
    expect(finRes.ok).toBe(true);
    if (!finRes.ok) return;
    const finished = foldEvents([...state.events, ...finRes.events])!;

    // Once finished, both player and spectator receive unredacted events and allRacks
    const finishedP2 = projectGameStateForViewer(finished, 'player', 'p2');
    const finishedSpec = projectGameStateForViewer(finished, 'spectator');
    expect((finishedP2.events[0] as {bagOrder?: string[]}).bagOrder).toEqual(deck);
    expect(finishedP2.allRacks).toEqual({
      p1: ['X', 'Y', 'R', 'S', 'T', 'N', 'D'],
      p2: ['A', 'A', 'E', 'E', 'I', 'O', 'U'],
    });
    expect(finishedP2.myRack).toEqual(['A', 'A', 'E', 'E', 'I', 'O', 'U']);
    expect((finishedSpec.events[0] as {bagOrder?: string[]}).bagOrder).toEqual(deck);
    expect(finishedSpec.allRacks).toEqual(finishedP2.allRacks);
  });
});
