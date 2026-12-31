import {describe, expect, it} from 'vitest';
import {
  applyTurnEndClock,
  createInitialClock,
  getAllowedSeconds,
  getElapsedSeconds,
  getProjectedPenalty,
  hasHitOvertimeDeadline,
} from '../../src/engine/timer.ts';
import type {PlayerInfo, TimerSettings} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
  {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
];

describe('SPEC 6.1 Timer Math', () => {
  it('chess: 60s bank, penalty 10 -> 130s uses overtime 70 -> -20, bank 0, next 45s -> 0 incremental penalty (cumulative 115s)', () => {
    const timer: TimerSettings = {mode: 'chess', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300};
    const t0 = 1_000_000;
    const clock = createInitialClock(PLAYERS, timer, t0);

    const turn1End = t0 + 130_000;
    expect(getProjectedPenalty(clock, 'p1', timer, turn1End)).toBe(20);
    const res1 = applyTurnEndClock(clock, 'p1', timer, turn1End);
    expect(res1.penalty).toBe(20);
    expect(res1.nextClock.banks.p1).toBe(0);

    // Simulate p2 playing instantaneously at turn1End, back to p1
    const res2 = applyTurnEndClock(res1.nextClock, 'p2', timer, turn1End);
    // Now p1 plays for 45s with 0 bank left -> total cumulative overtime 70+45 = 115s -> ceil(115/60)=2 -> 20 total, incremental 0
    const turn3End = turn1End + 45_000;
    const res3 = applyTurnEndClock(res2.nextClock, 'p1', timer, turn3End);
    expect(res3.penalty).toBe(0);
    expect(res3.nextClock.banks.p1).toBe(0);
  });

  it('calculates overtime penalties cumulatively across turns', () => {
    const timer: TimerSettings = {mode: 'fixed', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300};
    const t0 = 1_000_000;
    const clock = createInitialClock(PLAYERS, timer, t0);

    // Turn 1 (p1): 70s elapsed (10s overtime -> ceil(10/60) = 1 min -> 10 pts)
    const res1 = applyTurnEndClock(clock, 'p1', timer, t0 + 70_000);
    expect(res1.penalty).toBe(10);

    // Turn 2 (p2): 60s elapsed (0 overtime)
    const res2 = applyTurnEndClock(res1.nextClock, 'p2', timer, t0 + 130_000);
    expect(res2.penalty).toBe(0);

    // Turn 3 (p1): 65s elapsed (5s overtime -> total cumulative overtime = 10s + 5s = 15s -> ceil(15/60) = 1 min -> total penalty 10 pts, incremental penalty = 0 pts)
    const res3 = applyTurnEndClock(res2.nextClock, 'p1', timer, t0 + 195_000);
    expect(res3.penalty).toBe(0);
  });

  it('fixed: 120s -> 120s=0, 121s=-10, 241s=-30', () => {
    const timer: TimerSettings = {mode: 'fixed', seconds: 120, penaltyPerMinute: 10, maxOvertimeSeconds: 300};
    const t0 = 1_000_000;
    const clock = createInitialClock(PLAYERS, timer, t0);

    expect(getProjectedPenalty(clock, 'p1', timer, t0 + 120_000)).toBe(0);
    expect(getProjectedPenalty(clock, 'p1', timer, t0 + 121_000)).toBe(10);
    expect(getProjectedPenalty(clock, 'p1', timer, t0 + 241_000)).toBe(30);
  });

  it('none mode produces zero elapsed and zero penalty', () => {
    const timer: TimerSettings = {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300};
    const clock = createInitialClock(PLAYERS, timer, 1000);
    expect(getElapsedSeconds(clock, 999999)).toBe(0);
    expect(getProjectedPenalty(clock, 'p1', timer, 999999)).toBe(0);
  });

  it('ADJ-1: fixedOverrides applies to a single turn and clears when that player completes their turn', () => {
    const timer: TimerSettings = {mode: 'fixed', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300};
    const t0 = 1_000_000;
    const clock = {
      ...createInitialClock(PLAYERS, timer, t0),
      fixedOverrides: {p1: 90, p2: 30},
    };

    expect(getAllowedSeconds(clock, 'p1', timer)).toBe(90);
    expect(getAllowedSeconds(clock, 'p2', timer)).toBe(30);

    // p1 takes 80s (within 90s override) -> 0 penalty, p1's override cleared, p2's override retained
    const res1 = applyTurnEndClock(clock, 'p1', timer, t0 + 80_000);
    expect(res1.penalty).toBe(0);
    expect(getAllowedSeconds(res1.nextClock, 'p1', timer)).toBe(60);
    expect(getAllowedSeconds(res1.nextClock, 'p2', timer)).toBe(30);

    // p2 takes 45s (15s overtime over 30s override -> -10 penalty), then p2's override clears
    const res2 = applyTurnEndClock(res1.nextClock, 'p2', timer, t0 + 125_000);
    expect(res2.penalty).toBe(10);
    expect(getAllowedSeconds(res2.nextClock, 'p2', timer)).toBe(60);
    expect(res2.nextClock.fixedOverrides).toBeUndefined();
  });

  it('hasHitOvertimeDeadline detects deadline in chess/fixed, respects disabled (0) and none mode', () => {
    const t0 = 1_000_000;
    const chessTimer: TimerSettings = {
      mode: 'chess',
      seconds: 60,
      penaltyPerMinute: 10,
      maxOvertimeSeconds: 300,
    };
    const chessClock = createInitialClock(PLAYERS, chessTimer, t0);
    // 60s bank + 299s overtime = 359s -> not hit
    expect(hasHitOvertimeDeadline(chessClock, 'p1', chessTimer, t0 + 359_000)).toBe(false);
    // 60s bank + 300s overtime = 360s -> hit
    expect(hasHitOvertimeDeadline(chessClock, 'p1', chessTimer, t0 + 360_000)).toBe(true);

    const disabledTimer: TimerSettings = {...chessTimer, maxOvertimeSeconds: 0};
    expect(hasHitOvertimeDeadline(chessClock, 'p1', disabledTimer, t0 + 1_000_000)).toBe(false);

    const noneTimer: TimerSettings = {
      mode: 'none',
      seconds: 0,
      penaltyPerMinute: 0,
      maxOvertimeSeconds: 300,
    };
    expect(hasHitOvertimeDeadline(chessClock, 'p1', noneTimer, t0 + 1_000_000)).toBe(false);

    const fixedTimer: TimerSettings = {
      mode: 'fixed',
      seconds: 30,
      penaltyPerMinute: 5,
      maxOvertimeSeconds: 60,
    };
    const fixedClock = createInitialClock(PLAYERS, fixedTimer, t0);
    expect(hasHitOvertimeDeadline(fixedClock, 'p1', fixedTimer, t0 + 89_000)).toBe(false);
    expect(hasHitOvertimeDeadline(fixedClock, 'p1', fixedTimer, t0 + 90_000)).toBe(true);
  });
});
