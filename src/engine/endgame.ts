import type {PlayerId, PlayerInfo, PlayerRanking, TileSet} from './types.ts';
import {normalizeSymbol} from './text.ts';
import {buildSymbolMap} from './tileset.ts';

export function validateLeftoverSymbols(
  symbols: string[],
  tileSet: TileSet,
): {ok: true; normalized: string[]} | {ok: false; message: string} {
  const symbolMap = buildSymbolMap(tileSet);
  const normalized: string[] = [];

  for (const raw of symbols) {
    const trimmed = raw.trim().normalize('NFC');
    if (trimmed === '?') {
      normalized.push('?');
      continue;
    }
    const norm = normalizeSymbol(trimmed, tileSet.locale);
    if (!norm || !symbolMap.has(norm)) {
      return {ok: false, message: `Leftover symbol "${raw}" is not in the active tile set.`};
    }
    normalized.push(norm);
  }
  return {ok: true, normalized};
}

export function sumLeftoverPoints(symbols: string[], tileSet: TileSet): number {
  const symbolMap = buildSymbolMap(tileSet);
  let total = 0;
  for (const s of symbols) {
    if (s === '?') continue;
    const def = symbolMap.get(normalizeSymbol(s, tileSet.locale));
    if (def) {
      total += def.points;
    }
  }
  return total;
}

export function computeEndgameRanking(
  baseScores: Record<PlayerId, number>,
  players: PlayerInfo[],
  tileSet: TileSet,
  leftovers: Record<PlayerId, string[]>,
  finisherId?: PlayerId,
  forfeitedPlayerIds: PlayerId[] = [],
): {finalScores: Record<PlayerId, number>; ranking: PlayerRanking[]} {
  const leftoverPointsByPlayer: Record<PlayerId, number> = {};
  let totalOtherLeftovers = 0;

  for (const p of players) {
    const syms = leftovers[p.id] ?? [];
    const pts = sumLeftoverPoints(syms, tileSet);
    leftoverPointsByPlayer[p.id] = pts;
    if (finisherId && p.id !== finisherId) {
      totalOtherLeftovers += pts;
    }
  }

  const finalScores: Record<PlayerId, number> = {};
  const entries: PlayerRanking[] = players.map((p) => {
    const base = baseScores[p.id] ?? 0;
    const ownLeftovers = leftoverPointsByPlayer[p.id] ?? 0;
    const isFinisher = Boolean(finisherId && p.id === finisherId);
    const finisherBonus = isFinisher ? totalOtherLeftovers : 0;
    const finalScore = isFinisher ? base + finisherBonus : base - ownLeftovers;
    finalScores[p.id] = finalScore;
    return {
      playerId: p.id,
      forfeited: forfeitedPlayerIds.includes(p.id),
      score: finalScore,
      rank: 1,
      leftoverPoints: ownLeftovers,
      finisherBonus,
    };
  });

  entries.sort(
    (a, b) => Number(Boolean(a.forfeited)) - Number(Boolean(b.forfeited)) ||
    b.score - a.score,
  );

  for (let i = 0; i < entries.length; i++) {
    if (
      i > 0 &&
      entries[i].forfeited === entries[i - 1].forfeited &&
      entries[i].score === entries[i - 1].score
    ) {
      entries[i].rank = entries[i - 1].rank;
    } else {
      entries[i].rank = i + 1;
    }
  }

  return {finalScores, ranking: entries};
}
