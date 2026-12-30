import {describe, expect, it} from 'vitest';
import {computeEndgameRanking, validateLeftoverSymbols} from '../../src/engine/endgame.ts';
import {BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {PlayerInfo} from '../../src/engine/types.ts';

const PLAYERS: PlayerInfo[] = [
  {id: 'a', memberId: 'm1', name: 'A', color: '#111'},
  {id: 'b', memberId: 'm2', name: 'B', color: '#222'},
  {id: 'c', memberId: 'm3', name: 'C', color: '#333'},
];

describe('SPEC 5.10 Endgame Scoring', () => {
  it('computes worked example: A 300, B 280 (Q,I,?=11), C 250 (E=1) -> 312 / 269 / 249', () => {
    const {finalScores, ranking} = computeEndgameRanking(
      {a: 300, b: 280, c: 250},
      PLAYERS,
      BUILTIN_ENGLISH_SET,
      {a: [], b: ['Q', 'I', '?'], c: ['E']},
      'a',
    );
    expect(finalScores).toEqual({a: 312, b: 269, c: 249});
    expect(ranking.map((r) => ({id: r.playerId, score: r.score, rank: r.rank}))).toEqual([
      {id: 'a', score: 312, rank: 1},
      {id: 'b', score: 269, rank: 2},
      {id: 'c', score: 249, rank: 3},
    ]);
  });

  it('handles manual end with no finisher and tied scores', () => {
    const {finalScores, ranking} = computeEndgameRanking(
      {a: 200, b: 205, c: 150},
      PLAYERS,
      BUILTIN_ENGLISH_SET,
      {a: [], b: ['D', 'L', 'L', 'A'], c: ['E']},
      undefined,
    );
    // D=2, L=1, L=1, A=1 => 5 pts subtracted from B -> 200 (tied with A!)
    expect(finalScores).toEqual({a: 200, b: 200, c: 149});
    expect(ranking[0].rank).toBe(1);
    expect(ranking[1].rank).toBe(1);
    expect(ranking[2].rank).toBe(3);
  });

  it('validates leftover symbols against tile set plus ?', () => {
    expect(validateLeftoverSymbols(['q', '?'], BUILTIN_ENGLISH_SET)).toEqual({
      ok: true,
      normalized: ['Q', '?'],
    });
    expect(validateLeftoverSymbols(['$'], BUILTIN_ENGLISH_SET).ok).toBe(false);
  });

  it('ranks non-forfeited players above forfeited players regardless of raw score, preserving ties within tiers', () => {
    const players4: PlayerInfo[] = [
      ...PLAYERS,
      {id: 'd', memberId: 'm4', name: 'D', color: '#444'},
    ];
    const {ranking} = computeEndgameRanking(
      {a: 400, b: 200, c: 200, d: 350},
      players4,
      BUILTIN_ENGLISH_SET,
      {a: [], b: [], c: [], d: []},
      undefined,
      ['a', 'd'],
    );
    expect(ranking.map((r) => ({id: r.playerId, score: r.score, rank: r.rank, forfeited: r.forfeited}))).toEqual([
      {id: 'b', score: 200, rank: 1, forfeited: false},
      {id: 'c', score: 200, rank: 1, forfeited: false},
      {id: 'a', score: 400, rank: 3, forfeited: true},
      {id: 'd', score: 350, rank: 4, forfeited: true},
    ]);
  });
});
