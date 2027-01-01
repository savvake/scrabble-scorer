import type {
  Board,
  DistributionMode,
  GameEvent,
  GameSettings,
  GameState,
  PlacedTile,
  PlayerId,
  TileSet,
} from './types.ts';
import {normalizeSymbol} from './text.ts';
import {buildSymbolMap} from './tileset.ts';

export type RngFn = (maxExclusive: number) => number;

export function getDistributionMode(
  settings: Pick<GameSettings, 'distributionMode'>,
): DistributionMode {
  return settings.distributionMode ?? 'off';
}

export function isManualRackMode(mode?: DistributionMode): boolean {
  return mode === 'manual';
}

export function isAutoBagMode(mode?: DistributionMode): boolean {
  return mode === 'auto';
}

export function isStrictRackMode(mode?: DistributionMode): boolean {
  return mode === 'manual' || mode === 'auto';
}

export function shuffleWithRng(items: string[], rng: RngFn): string[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const rawIdx = Math.floor(rng(i + 1));
    const j = Math.max(0, Math.min(i, rawIdx));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function effectiveTrackTiles(
  settings: Pick<GameSettings, 'distributionMode' | 'trackTiles'>,
): boolean {
  const mode = getDistributionMode(settings);
  if (mode === 'auto') return true;
  if (mode === 'manual') return true; // legacy: manual = off + trackTiles
  return settings.trackTiles === true;
}

export function buildShuffledBag(tileSet: TileSet, rng: RngFn): string[] {
  const bag: string[] = [];
  for (const t of tileSet.tiles) {
    const sym = normalizeSymbol(t.symbol, tileSet.locale);
    for (let i = 0; i < t.count; i++) {
      bag.push(sym);
    }
  }
  for (let i = 0; i < tileSet.blanks; i++) {
    bag.push('?');
  }
  return shuffleWithRng(bag, rng);
}

export function buildTotalPoolCounts(tileSet: TileSet): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of tileSet.tiles) {
    const sym = normalizeSymbol(t.symbol, tileSet.locale);
    counts[sym] = (counts[sym] ?? 0) + t.count;
  }
  counts['?'] = tileSet.blanks;
  return counts;
}

export function computeBoardUsedCounts(board: Board, locale: string): Record<string, number> {
  const used: Record<string, number> = {};
  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      const key = cell.blank ? '?' : normalizeSymbol(cell.symbol, locale);
      used[key] = (used[key] ?? 0) + 1;
    }
  }
  return used;
}

export function computeBagCounts(
  tileSet: TileSet,
  board: Board,
  racks: Record<PlayerId, string[]>,
): Record<string, number> {
  const totals = buildTotalPoolCounts(tileSet);
  const boardUsed = computeBoardUsedCounts(board, tileSet.locale);

  const rackUsed: Record<string, number> = {};
  for (const rack of Object.values(racks)) {
    for (const rawSym of rack) {
      const key = rawSym === '?' ? '?' : normalizeSymbol(rawSym, tileSet.locale);
      rackUsed[key] = (rackUsed[key] ?? 0) + 1;
    }
  }

  const remaining: Record<string, number> = {};
  for (const [sym, total] of Object.entries(totals)) {
    const used = (boardUsed[sym] ?? 0) + (rackUsed[sym] ?? 0);
    remaining[sym] = Math.max(0, total - used);
  }
  return remaining;
}

export function computeUnseenCounts(
  tileSet: TileSet,
  board: Board,
  myRack: string[],
): Record<string, number> {
  return computeBagCounts(tileSet, board, {self: myRack});
}

export function getBagTotal(counts: Record<string, number>): number {
  let total = 0;
  for (const n of Object.values(counts)) {
    total += n;
  }
  return total;
}

export function normalizeRackSymbols(
  symbols: string[],
  tileSet: TileSet,
): {ok: true; normalized: string[]} | {ok: false; message: string} {
  const symbolMap = buildSymbolMap(tileSet);
  const normalized: string[] = [];

  for (const raw of symbols) {
    const trimmed = raw.trim().normalize('NFC');
    if (trimmed === '?') {
      if (tileSet.blanks <= 0) {
        return {ok: false, message: 'The active tile set has no blank ("?") tiles.'};
      }
      normalized.push('?');
      continue;
    }
    const norm = normalizeSymbol(trimmed, tileSet.locale);
    if (!norm || !symbolMap.has(norm)) {
      return {ok: false, message: `Tile "${raw}" is not in the active tile set.`};
    }
    normalized.push(norm);
  }
  return {ok: true, normalized};
}

export function validateRackSymbols(
  symbols: string[],
  tileSet: TileSet,
  board: Board,
  allRacks: Record<PlayerId, string[]>,
  targetPlayerId: PlayerId,
): {ok: true; normalized: string[]} | {ok: false; message: string} {
  if (symbols.length > tileSet.rackSize) {
    return {
      ok: false,
      message: `Rack cannot hold more than ${tileSet.rackSize} tiles.`,
    };
  }

  const normCheck = normalizeRackSymbols(symbols, tileSet);
  if (!normCheck.ok) return normCheck;

  const otherRacks: Record<PlayerId, string[]> = {};
  for (const [pid, rack] of Object.entries(allRacks)) {
    if (pid !== targetPlayerId) {
      otherRacks[pid] = rack;
    }
  }
  const available = computeBagCounts(tileSet, board, otherRacks);

  const proposedCounts = new Map<string, number>();
  for (const sym of normCheck.normalized) {
    proposedCounts.set(sym, (proposedCounts.get(sym) ?? 0) + 1);
  }

  for (const [sym, count] of proposedCounts.entries()) {
    const avail = available[sym] ?? 0;
    if (count > avail) {
      return {
        ok: false,
        message: `Cannot place ${count} "${sym}" tile(s) on rack: only ${avail} left in the pool.`,
      };
    }
  }

  return {ok: true, normalized: normCheck.normalized};
}

export function validateRackReorder(
  currentRack: string[],
  proposedSymbols: string[],
  tileSet: TileSet,
): {ok: true; normalized: string[]} | {ok: false; message: string} {
  if (currentRack.length !== proposedSymbols.length) {
    return {
      ok: false,
      message: 'Reordered rack must contain the exact same tiles as your current rack.',
    };
  }

  const normProposed = normalizeRackSymbols(proposedSymbols, tileSet);
  if (!normProposed.ok) return normProposed;

  const counts = new Map<string, number>();
  for (const raw of currentRack) {
    const sym = raw === '?' ? '?' : normalizeSymbol(raw, tileSet.locale);
    counts.set(sym, (counts.get(sym) ?? 0) + 1);
  }
  for (const sym of normProposed.normalized) {
    const remaining = counts.get(sym) ?? 0;
    if (remaining <= 0) {
      return {
        ok: false,
        message: 'Reordered rack must contain the exact same tiles as your current rack.',
      };
    }
    counts.set(sym, remaining - 1);
  }

  return {ok: true, normalized: normProposed.normalized};
}

export function consumeRackForMove(
  rack: string[],
  placedTiles: PlacedTile[],
  locale: string,
): {ok: true; nextRack: string[]} | {ok: false; missing: string} {
  const remaining = rack.map((s) => (s === '?' ? '?' : normalizeSymbol(s, locale)));
  for (const t of placedTiles) {
    const needed = t.blank ? '?' : normalizeSymbol(t.symbol, locale);
    const idx = remaining.indexOf(needed);
    if (idx === -1) {
      return {ok: false, missing: needed};
    }
    remaining.splice(idx, 1);
  }
  return {ok: true, nextRack: remaining};
}

export function consumeRackForExchange(
  rack: string[],
  exchangeSymbols: string[],
  locale: string,
): {ok: true; nextRack: string[]} | {ok: false; missing: string} {
  const remaining = rack.map((s) => (s === '?' ? '?' : normalizeSymbol(s, locale)));
  for (const raw of exchangeSymbols) {
    const needed = raw === '?' ? '?' : normalizeSymbol(raw, locale);
    const idx = remaining.indexOf(needed);
    if (idx === -1) {
      return {ok: false, missing: needed};
    }
    remaining.splice(idx, 1);
  }
  return {ok: true, nextRack: remaining};
}

function normalizeViewerIds(viewerPlayerIds?: PlayerId | PlayerId[]): PlayerId[] {
  if (!viewerPlayerIds) return [];
  return Array.isArray(viewerPlayerIds) ? viewerPlayerIds : [viewerPlayerIds];
}

function redactEventsForViewer(
  events: GameEvent[],
  viewerRole: 'player' | 'spectator',
  viewerPlayerIds?: PlayerId | PlayerId[],
): GameEvent[] {
  const ownedIds = new Set(normalizeViewerIds(viewerPlayerIds));
  const restrictOthers = viewerRole === 'player' || ownedIds.size > 0;

  return events.map((ev) => {
    if (ev.type === 'START') {
      if ('bagOrder' in ev && ev.bagOrder !== undefined) {
        const {bagOrder: _hiddenBagOrder, ...rest} = ev;
        return rest;
      }
      return ev;
    }
    if (ev.type === 'MOVE') {
      if (restrictOthers && !ownedIds.has(ev.playerId) && ev.drawn !== undefined) {
        const {drawn: _hiddenDrawn, ...rest} = ev;
        return rest;
      }
      return ev;
    }
    if (ev.type === 'SET_RACK' || ev.type === 'HOST_SET_RACK') {
      if (restrictOthers && !ownedIds.has(ev.playerId)) {
        return {
          ...ev,
          symbols: [],
          tileCount: ev.tileCount ?? ev.symbols.length,
        };
      }
      return ev;
    }
    if (ev.type === 'EXCHANGE') {
      const isHiddenFromPlayer = restrictOthers && !ownedIds.has(ev.playerId);
      if (ev.nextBagOrder !== undefined || (isHiddenFromPlayer && (ev.symbols || ev.drawn))) {
        const {nextBagOrder: _hiddenNextBag, symbols, drawn, ...rest} = ev;
        if (isHiddenFromPlayer) {
          return {
            ...rest,
            tileCount: ev.tileCount ?? symbols?.length ?? drawn?.length,
          };
        }
        return {
          ...rest,
          ...(symbols !== undefined ? {symbols} : {}),
          ...(drawn !== undefined ? {drawn} : {}),
        };
      }
      return ev;
    }
    if (ev.type === 'CHALLENGE_RESOLVED' && ev.nextBagOrder !== undefined) {
      const {nextBagOrder: _hiddenNextBag, ...rest} = ev;
      return rest;
    }
    return ev;
  });
}

export function stripBagSecretsFromGame(game: GameState): GameState {
  const {bag: _secretBag, ...rest} = game;
  return {
    ...rest,
    events: redactEventsForViewer(game.events, 'spectator'),
  };
}

export function projectGameStateForViewer(
  game: GameState,
  viewerRole: 'player' | 'spectator',
  viewerPlayerIds?: PlayerId | PlayerId[],
): GameState {
  if (!isStrictRackMode(game.settings.distributionMode)) {
    return game;
  }

  const {racks: canonicalRacks, bag: _secretBag, ...base} = game;
  const racks = canonicalRacks ?? {};
  const rackCounts: Record<PlayerId, number> = {};
  for (const p of game.players) {
    rackCounts[p.id] = (racks[p.id] ?? []).length;
  }
  const bagCounts = computeBagCounts(game.settings.tileSet, game.board, racks);
  const bagTotal = getBagTotal(bagCounts);
  const ownedList = normalizeViewerIds(viewerPlayerIds);

  if (game.status === 'finished') {
    const allRacks: Record<PlayerId, string[]> = {};
    for (const p of game.players) {
      allRacks[p.id] = [...(racks[p.id] ?? [])];
    }
    const ownedSet = new Set(ownedList);
    const myRacks: Record<PlayerId, string[]> = {};
    for (const p of game.players) {
      if (ownedSet.has(p.id)) {
        myRacks[p.id] = [...(racks[p.id] ?? [])];
      }
    }
    const activePlayer = game.players[game.turnIndex];
    const primaryId =
      activePlayer && ownedSet.has(activePlayer.id) ? activePlayer.id : ownedList[0];
    const myRack = primaryId ? [...(racks[primaryId] ?? [])] : undefined;

    return {
      ...base,
      events: game.events,
      allRacks,
      rackCounts,
      bagCounts,
      bagTotal,
      ...(ownedList.length > 0 ? {myRack, myRacks} : {}),
    };
  }

  const projectedEvents = redactEventsForViewer(game.events, viewerRole, ownedList);

  if (viewerRole === 'spectator' && ownedList.length === 0) {
    const allRacks: Record<PlayerId, string[]> = {};
    for (const p of game.players) {
      allRacks[p.id] = [...(racks[p.id] ?? [])];
    }
    return {
      ...base,
      events: projectedEvents,
      allRacks,
      rackCounts,
      bagCounts,
      bagTotal,
    };
  }

  const myRacks: Record<PlayerId, string[]> = {};
  const ownedSet = new Set(ownedList);
  for (const p of game.players) {
    if (ownedSet.has(p.id)) {
      myRacks[p.id] = [...(racks[p.id] ?? [])];
    }
  }
  const activePlayer = game.players[game.turnIndex];
  const primaryId = activePlayer && ownedSet.has(activePlayer.id) ? activePlayer.id : ownedList[0];
  const myRack = primaryId ? [...(racks[primaryId] ?? [])] : [];
  const unseenCounts = computeUnseenCounts(game.settings.tileSet, game.board, myRack);

  return {
    ...base,
    events: projectedEvents,
    myRack,
    myRacks,
    rackCounts,
    unseenCounts,
    bagTotal,
  };
}

export function withLocalStrictRackMetrics(game: GameState | null): GameState | null {
  if (!game || !isStrictRackMode(game.settings.distributionMode)) {
    return game;
  }

  const racks = game.racks ?? {};
  const rackCounts: Record<PlayerId, number> = {};
  for (const p of game.players) {
    rackCounts[p.id] = (racks[p.id] ?? []).length;
  }

  const bagTotal =
    game.settings.distributionMode === 'auto'
      ? (game.bag?.length ?? 0)
      : getBagTotal(computeBagCounts(game.settings.tileSet, game.board, racks));

  const activePlayer = game.players[game.turnIndex];
  const activeRack = activePlayer ? (racks[activePlayer.id] ?? []) : [];
  const unseenCounts = computeUnseenCounts(game.settings.tileSet, game.board, activeRack);

  return {
    ...game,
    rackCounts,
    unseenCounts,
    bagTotal,
  };
}

export function swapRackSlots(order: string[], a: number, b: number): string[] {
  const next = [...order];
  if (a < 0 || a >= next.length || b < 0 || b >= next.length) return next;
  const tmp = next[a]!;
  next[a] = next[b]!;
  next[b] = tmp;
  return next;
}
