import {create} from 'zustand';
import {
  adjustScoreCommand,
  beginEndingCommand,
  cancelEndingCommand,
  exchangeCommand,
  finalizeCommand,
  foldEvents,
  passCommand,
  pauseCommand,
  playMoveCommand,
  resumeCommand,
  setLeftoversCommand,
  setRackCommand,
  hostSetRackCommand,
  skipTurnCommand,
  startGameCommand,
  swapRackSlots,
  undoCommand,
  validateRackReorder,
  withLocalStrictRackMetrics,
} from '../../engine/index.ts';
import type {
  GameEvent,
  GameSettings,
  GameState,
  PlacedTile,
  PlayerId,
  PlayerInfo,
} from '../../engine/types.ts';
import type {AckResponse} from '../../protocol/errors.ts';
import type {ClientIntent} from '../../protocol/intents.ts';
import type {CreateRoomAckData, JoinRoomAckData, RoomStateSnapshot} from '../../protocol/state.ts';
import {
  applyTypedInputString,
  backspaceDraftTile,
  type EntryCursor,
  handleBoardCellTap,
  placeSymbolAtCursor,
} from '../entry/moveEntry.ts';
import {type ConnectionStatus, socketClient} from '../net/socketClient.ts';
import {loadLocalGame, loadRoomSession, saveLocalGame, saveRoomSession} from '../ownerKey.ts';
import {cacheTileSet} from '../tileSetCache.ts';

export type ViewMode = 'board' | 'play';

interface AppStoreState {
  // Networked room
  room: RoomStateSnapshot | null;
  connectionStatus: ConnectionStatus;
  clockOffsetMs: number;
  kickedReason: string | null;
  actionError: string | null;
  viewModeOverride: ViewMode | null;

  // Local offline quick play
  localEvents: GameEvent[];
  localGame: GameState | null;
  localRackOrders: Record<PlayerId, string[]>;

  // Shared draft move entry
  draftTiles: PlacedTile[];
  draftSlotIndices: number[];
  cursor: EntryCursor | null;
  blankPending: boolean;
  pendingBlankSlotIndex: number | null;
  bouncingRackIndex: number | null;
  entryError: string | null;

  // Preferences
  soundEnabled: boolean;

  // Init & network
  initNetwork: () => void;
  createRoom: (name: string, playing: boolean) => Promise<AckResponse<CreateRoomAckData>>;
  joinRoom: (
    code: string,
    name: string,
    role: 'player' | 'spectator',
  ) => Promise<AckResponse<JoinRoomAckData>>;
  resumeStoredSession: (expectedCode?: string) => Promise<boolean>;
  leaveRoom: () => void;
  sendIntent: (intent: ClientIntent) => Promise<AckResponse>;
  clearActionError: () => void;
  clearKickedReason: () => void;
  setViewModeOverride: (mode: ViewMode | null) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setBouncingRackIndex: (index: number | null) => void;
  clearCursor: () => void;

  // Draft entry actions
  tapCell: (game: GameState, r: number, c: number) => void;
  setCursorDirection: (dir: 'along' | 'down') => void;
  moveCursorStep: (dr: number, dc: number, boardSize?: number) => void;
  placeFromPalette: (game: GameState, symbol: string) => void;
  placeFromRackSlot: (game: GameState, symbol: string, slotIndex: number) => void;
  typeText: (game: GameState, text: string) => void;
  backspaceDraft: () => void;
  toggleBlankPending: () => void;
  clearDraft: () => void;
  clearEntryError: () => void;

  // Local game actions
  startLocalGame: (settings: GameSettings, players: PlayerInfo[]) => void;
  localPlayMove: (tiles: PlacedTile[]) => {ok: boolean; message?: string};
  localPass: () => {ok: boolean; message?: string};
  localExchange: (tileCount?: number, symbols?: string[]) => {ok: boolean; message?: string};
  localPause: () => void;
  localResume: () => void;
  localUndo: () => void;
  localSkipTurn: () => void;
  localAdjustScore: (
    playerId: PlayerId,
    delta: number,
    reason: string,
  ) => {ok: boolean; message?: string};
  localBeginEnding: (declaredBy?: PlayerId) => void;
  localCancelEnding: () => void;
  localSetLeftovers: (playerId: PlayerId, symbols: string[]) => {ok: boolean; message?: string};
  localFinalize: () => void;
  localSetRack: (playerId: PlayerId, symbols: string[]) => {ok: boolean; message?: string};
  localHostSetRack: (playerId: PlayerId, symbols: string[]) => {ok: boolean; message?: string};
  localReorderRack: (playerId: PlayerId, symbols: string[]) => {ok: boolean; message?: string};
  localRematch: () => void;
  clearLocalGame: () => void;
}

function createCryptoRng(): (maxExclusive: number) => number {
  return (maxExclusive: number) => {
    if (maxExclusive <= 1) return 0;
    const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
    const buf = new Uint32Array(1);
    let value: number;
    do {
      globalThis.crypto.getRandomValues(buf);
      value = buf[0] ?? 0;
    } while (value >= limit);
    return value % maxExclusive;
  };
}

function foldLocalGame(
  events: GameEvent[],
  orders: Record<PlayerId, string[]> = {},
): GameState | null {
  const base = withLocalStrictRackMetrics(foldEvents(events));
  if (!base?.racks) return base;
  const orderEntries = Object.entries(orders);
  if (orderEntries.length === 0) return base;
  const nextRacks: Record<PlayerId, string[]> = {...base.racks};
  let changed = false;
  for (const [pid, ordered] of orderEntries) {
    const canonical = nextRacks[pid];
    if (!canonical) continue;
    const check = validateRackReorder(canonical, ordered, base.settings.tileSet);
    if (check.ok) {
      nextRacks[pid] = check.normalized;
      changed = true;
    }
  }
  return changed ? {...base, racks: nextRacks} : base;
}

const initialLocal = loadLocalGame();
const initialLocalEvents = initialLocal?.events ?? [];
const initialLocalGame = foldLocalGame(initialLocalEvents);

let networkInitialized = false;

export const useAppStore = create<AppStoreState>((set, get) => ({
  room: null,
  connectionStatus: 'disconnected',
  clockOffsetMs: 0,
  kickedReason: null,
  actionError: null,
  viewModeOverride: null,

  localEvents: initialLocalEvents,
  localGame: initialLocalGame,
  localRackOrders: {},

  draftTiles: [],
  draftSlotIndices: [],
  cursor: null,
  blankPending: false,
  pendingBlankSlotIndex: null,
  bouncingRackIndex: null,
  entryError: null,

  soundEnabled: false,

  initNetwork: () => {
    if (networkInitialized) return;
    networkInitialized = true;

    socketClient.subscribe({
      onState: (snap) => {
        if (snap.lobbySettings?.tileSet && !snap.lobbySettings.tileSet.builtIn) {
          cacheTileSet(snap.lobbySettings.tileSet);
        }
        if (snap.game?.settings.tileSet && !snap.game.settings.tileSet.builtIn) {
          cacheTileSet(snap.game.settings.tileSet);
        }
        const prevTurnSeq = get().room?.game?.events.length ?? 0;
        const nextTurnSeq = snap.game?.events.length ?? 0;
        const offset = snap.serverNowMs - Date.now();
        set((state) => ({
          room: snap,
          clockOffsetMs: offset,
          kickedReason: null,
          // Clear draft if turn/game changed externally
          ...(prevTurnSeq !== nextTurnSeq
            ? {
                draftTiles: [],
                draftSlotIndices: [],
                blankPending: false,
                pendingBlankSlotIndex: null,
                entryError: null,
              }
            : {}),
          viewModeOverride: state.room?.roomCode !== snap.roomCode ? null : state.viewModeOverride,
        }));
      },
      onRackOrder: (update) => {
        set((state) => {
          if (!state.room?.game) return {};
          const g = state.room.game;
          const myPlayer = g.players.find((p) => p.memberId === state.room?.me.memberId);
          const nextGame: GameState = {
            ...g,
            ...(myPlayer?.id === update.playerId ? {myRack: [...update.symbols]} : {}),
            ...(g.allRacks
              ? {allRacks: {...g.allRacks, [update.playerId]: [...update.symbols]}}
              : {}),
          };
          return {room: {...state.room, game: nextGame}};
        });
      },
      onStatus: (status) => set({connectionStatus: status}),
      onKicked: (reason) => {
        saveRoomSession(null);
        set({
          room: null,
          kickedReason: reason,
          draftTiles: [],
          draftSlotIndices: [],
          pendingBlankSlotIndex: null,
          cursor: null,
        });
      },
      onRoomClosed: (reason) => {
        saveRoomSession(null);
        set({
          room: null,
          actionError: reason,
          draftTiles: [],
          draftSlotIndices: [],
          pendingBlankSlotIndex: null,
          cursor: null,
        });
      },
    });
  },

  createRoom: async (name, playing) => {
    get().initNetwork();
    socketClient.setSuppressHandshakeAuth(true);
    try {
      const res = await socketClient.emitIntent<CreateRoomAckData>({
        type: 'CREATE_ROOM',
        name,
        playing,
      });
      if (res.ok && res.data) {
        saveRoomSession({
          roomCode: res.data.roomCode,
          sessionToken: res.data.sessionToken,
          memberId: res.data.memberId,
        });
        set({actionError: null, viewModeOverride: null});
      } else if (!res.ok) {
        set({actionError: res.message});
      }
      return res;
    } finally {
      socketClient.setSuppressHandshakeAuth(false);
    }
  },

  joinRoom: async (code, name, role) => {
    get().initNetwork();
    socketClient.setSuppressHandshakeAuth(true);
    try {
      const res = await socketClient.emitIntent<JoinRoomAckData>({
        type: 'JOIN_ROOM',
        code: code.trim().toUpperCase(),
        name,
        role,
      });
      if (res.ok && res.data) {
        saveRoomSession({
          roomCode: res.data.roomCode,
          sessionToken: res.data.sessionToken,
          memberId: res.data.memberId,
        });
        set({actionError: null, viewModeOverride: null});
      } else if (!res.ok) {
        set({actionError: res.message});
      }
      return res;
    } finally {
      socketClient.setSuppressHandshakeAuth(false);
    }
  },

  resumeStoredSession: async (expectedCode) => {
    get().initNetwork();
    const stored = loadRoomSession();
    if (!stored) return false;
    if (expectedCode && stored.roomCode.toUpperCase() !== expectedCode.toUpperCase()) {
      return false;
    }
    const res = await socketClient.emitIntent({
      type: 'RESUME_SESSION',
      code: stored.roomCode,
      sessionToken: stored.sessionToken,
    });
    if (!res.ok && (res.code === 'ROOM_NOT_FOUND' || res.code === 'FORBIDDEN')) {
      saveRoomSession(null);
    }
    return res.ok;
  },

  leaveRoom: () => {
    saveRoomSession(null);
    socketClient.disconnect();
    networkInitialized = false;
    set({
      room: null,
      connectionStatus: 'disconnected',
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      viewModeOverride: null,
    });
  },

  sendIntent: async (intent) => {
    let prevMyRack: string[] | undefined;
    if (intent.type === 'REORDER_RACK') {
      const curRoom = get().room;
      if (curRoom?.game?.myRack) {
        prevMyRack = [...curRoom.game.myRack];
        set({
          room: {
            ...curRoom,
            game: {...curRoom.game, myRack: [...intent.symbols]},
          },
        });
      }
    }
    const res = await socketClient.emitIntent(intent);
    if (!res.ok) {
      if (intent.type === 'REORDER_RACK' && prevMyRack) {
        const curRoom = get().room;
        if (curRoom?.game) {
          set({
            actionError: res.message,
            room: {...curRoom, game: {...curRoom.game, myRack: prevMyRack}},
          });
          return res;
        }
      }
      set({actionError: res.message});
    } else {
      set({actionError: null});
      if (intent.type === 'PLAY_MOVE') {
        set({
          draftTiles: [],
          draftSlotIndices: [],
          cursor: null,
          blankPending: false,
          pendingBlankSlotIndex: null,
          entryError: null,
        });
      }
    }
    return res;
  },

  clearActionError: () => set({actionError: null}),
  clearKickedReason: () => set({kickedReason: null}),
  setViewModeOverride: (mode) => set({viewModeOverride: mode}),
  setSoundEnabled: (enabled) => set({soundEnabled: enabled}),
  setBouncingRackIndex: (index) => set({bouncingRackIndex: index}),
  clearCursor: () => set({cursor: null, entryError: null}),

  tapCell: (game, r, c) => {
    const {draftTiles, draftSlotIndices, cursor, bouncingRackIndex} = get();
    if (bouncingRackIndex !== null) {
      const activePlayer = game.players[game.turnIndex];
      const myRack = activePlayer
        ? (game.myRack ?? game.racks?.[activePlayer.id] ?? game.allRacks?.[activePlayer.id] ?? [])
        : [];
      const sym = myRack[bouncingRackIndex];
      if (sym !== undefined) {
        if (!cursor) {
          set({cursor: {r, c, dir: 'along'}});
        }
        get().placeFromRackSlot(game, sym, bouncingRackIndex);
        set({bouncingRackIndex: null, entryError: null});
        return;
      }
    }
    const removedIdx = draftTiles.findIndex((t) => t.r === r && t.c === c);
    const res = handleBoardCellTap(game.board, draftTiles, cursor, r, c);
    const nextSlots =
      removedIdx !== -1 ? draftSlotIndices.filter((_, i) => i !== removedIdx) : draftSlotIndices;
    set({
      cursor: res.nextCursor,
      draftTiles: res.nextDraft,
      draftSlotIndices: nextSlots,
      bouncingRackIndex: null,
      entryError: null,
    });
  },

  setCursorDirection: (dir) => set((s) => (s.cursor ? {cursor: {...s.cursor, dir}} : s)),

  moveCursorStep: (dr, dc, boardSize = 15) =>
    set((s) => {
      const cur = s.cursor ?? {r: 7, c: 7, dir: 'along'};
      const nr = Math.max(0, Math.min(boardSize - 1, cur.r + dr));
      const nc = Math.max(0, Math.min(boardSize - 1, cur.c + dc));
      return {cursor: {...cur, r: nr, c: nc}, entryError: null};
    }),

  placeFromPalette: (game, symbol) => {
    const {draftTiles, draftSlotIndices, cursor, blankPending, pendingBlankSlotIndex} = get();
    const res = placeSymbolAtCursor(
      game.board,
      draftTiles,
      game.settings.tileSet,
      cursor,
      symbol,
      blankPending,
    );
    const usedSlot = blankPending && pendingBlankSlotIndex !== null ? pendingBlankSlotIndex : -1;
    set({
      draftTiles: res.nextDraft,
      draftSlotIndices: res.ok ? [...draftSlotIndices, usedSlot] : draftSlotIndices,
      cursor: res.nextCursor,
      blankPending: res.ok ? false : blankPending,
      pendingBlankSlotIndex: res.ok ? null : pendingBlankSlotIndex,
      entryError: res.error ?? null,
    });
  },

  placeFromRackSlot: (game, symbol, slotIndex) => {
    if (symbol === '?') {
      set((s) => {
        if (s.blankPending && s.pendingBlankSlotIndex === slotIndex) {
          return {blankPending: false, pendingBlankSlotIndex: null, entryError: null};
        }
        return {blankPending: true, pendingBlankSlotIndex: slotIndex, entryError: null};
      });
      return;
    }
    const {draftTiles, draftSlotIndices, cursor, blankPending, pendingBlankSlotIndex} = get();
    const res = placeSymbolAtCursor(
      game.board,
      draftTiles,
      game.settings.tileSet,
      cursor,
      symbol,
      blankPending,
    );
    const usedSlot =
      blankPending && pendingBlankSlotIndex !== null ? pendingBlankSlotIndex : slotIndex;
    set({
      draftTiles: res.nextDraft,
      draftSlotIndices: res.ok ? [...draftSlotIndices, usedSlot] : draftSlotIndices,
      cursor: res.nextCursor,
      blankPending: res.ok ? false : blankPending,
      pendingBlankSlotIndex: res.ok ? null : pendingBlankSlotIndex,
      bouncingRackIndex: null,
      entryError: res.error ?? null,
    });
  },

  typeText: (game, text) => {
    const {draftTiles, draftSlotIndices, cursor, blankPending, pendingBlankSlotIndex} = get();
    const res = applyTypedInputString(
      game.board,
      draftTiles,
      game.settings.tileSet,
      cursor,
      text,
      blankPending,
    );
    const addedCount = res.nextDraft.length - draftTiles.length;
    const addedSlots =
      addedCount > 0
        ? Array.from({length: addedCount}, (_, idx) =>
            idx === 0 && res.consumedBlank && pendingBlankSlotIndex !== null
              ? pendingBlankSlotIndex
              : -1,
          )
        : [];
    set({
      draftTiles: res.nextDraft,
      draftSlotIndices: [...draftSlotIndices, ...addedSlots],
      cursor: res.nextCursor,
      blankPending: res.consumedBlank ? false : blankPending,
      pendingBlankSlotIndex: res.consumedBlank ? null : pendingBlankSlotIndex,
      bouncingRackIndex: null,
      entryError: res.error ?? null,
    });
  },

  backspaceDraft: () => {
    const {draftTiles, draftSlotIndices, cursor} = get();
    const res = backspaceDraftTile(draftTiles, cursor);
    set({
      draftTiles: res.nextDraft,
      draftSlotIndices: draftTiles.length > 0 ? draftSlotIndices.slice(0, -1) : draftSlotIndices,
      cursor: res.nextCursor,
      bouncingRackIndex: null,
      entryError: null,
    });
  },

  toggleBlankPending: () =>
    set((s) => ({
      blankPending: !s.blankPending,
      pendingBlankSlotIndex: !s.blankPending ? s.pendingBlankSlotIndex : null,
      entryError: null,
    })),

  clearDraft: () =>
    set({
      draftTiles: [],
      draftSlotIndices: [],
      blankPending: false,
      pendingBlankSlotIndex: null,
      bouncingRackIndex: null,
      entryError: null,
    }),
  clearEntryError: () => set({entryError: null}),

  startLocalGame: (settings, players) => {
    const outcome = startGameCommand(settings, players, 0, Date.now(), createCryptoRng());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const events = [outcome.event];
    const game = foldLocalGame(events);
    saveLocalGame({settings, players, events});
    set({
      localEvents: events,
      localGame: game,
      localRackOrders: {},
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      entryError: null,
      actionError: null,
    });
  },

  localPlayMove: (tiles) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const active = localGame.players[localGame.turnIndex];
    const outcome = playMoveCommand(localGame, active.id, tiles, active.memberId, Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    delete nextOrders[active.id];
    const nextEvents = [...localEvents, outcome.event];
    const nextGame = foldLocalGame(nextEvents, nextOrders);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      localRackOrders: nextOrders,
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      entryError: null,
      actionError: null,
    });
    return {ok: true};
  },

  localPass: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const active = localGame.players[localGame.turnIndex];
    const outcome = passCommand(localGame, active.id, active.memberId, Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextEvents = [...localEvents, outcome.event];
    const nextGame = foldLocalGame(nextEvents, localRackOrders);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      actionError: null,
    });
    return {ok: true};
  },

  localExchange: (tileCount, symbols) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const active = localGame.players[localGame.turnIndex];
    const outcome = exchangeCommand(
      localGame,
      active.id,
      tileCount,
      active.memberId,
      Date.now(),
      symbols,
      createCryptoRng(),
    );
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    delete nextOrders[active.id];
    const nextEvents = [...localEvents, outcome.event];
    const nextGame = foldLocalGame(nextEvents, nextOrders);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      localRackOrders: nextOrders,
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      actionError: null,
    });
    return {ok: true};
  },

  localPause: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = pauseCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
  },

  localResume: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = resumeCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
  },

  localUndo: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = undoCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    const nextCanonical = foldEvents(nextEvents);
    const prevCanonical = foldEvents(localEvents);
    const nextOrders = {...localRackOrders};
    if (!nextCanonical?.racks) {
      for (const k of Object.keys(nextOrders)) delete nextOrders[k];
    } else {
      for (const pid of Object.keys(nextOrders)) {
        const before = prevCanonical?.racks?.[pid] ?? [];
        const after = nextCanonical.racks[pid] ?? [];
        if (before.length !== after.length || before.some((s, i) => s !== after[i])) {
          delete nextOrders[pid];
        }
      }
    }
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      draftTiles: [],
      draftSlotIndices: [],
      pendingBlankSlotIndex: null,
      cursor: null,
      actionError: null,
    });
  },

  localSkipTurn: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = skipTurnCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      draftTiles: [],
      draftSlotIndices: [],
      pendingBlankSlotIndex: null,
      cursor: null,
      actionError: null,
    });
  },

  localAdjustScore: (playerId, delta, reason) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = adjustScoreCommand(localGame, playerId, delta, reason, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
    return {ok: true};
  },

  localBeginEnding: (declaredBy) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = beginEndingCommand(localGame, declaredBy, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
  },

  localCancelEnding: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = cancelEndingCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
  },

  localSetLeftovers: (playerId, symbols) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = setLeftoversCommand(localGame, playerId, symbols, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    delete nextOrders[playerId];
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      actionError: null,
    });
    return {ok: true};
  },

  localFinalize: () => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) return;
    const outcome = finalizeCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, localRackOrders),
      actionError: null,
    });
  },

  localSetRack: (playerId, symbols) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = setRackCommand(localGame, playerId, symbols, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    delete nextOrders[playerId];
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      actionError: null,
    });
    return {ok: true};
  },

  localHostSetRack: (playerId, symbols) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = hostSetRackCommand(localGame, playerId, symbols, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    delete nextOrders[playerId];
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      actionError: null,
    });
    return {ok: true};
  },

  localReorderRack: (playerId, symbols) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame?.racks) {
      return {ok: false, message: 'No active local rack.'};
    }
    const currentRack = localGame.racks[playerId] ?? [];
    const check = validateRackReorder(currentRack, symbols, localGame.settings.tileSet);
    if (!check.ok) {
      set({actionError: check.message});
      return {ok: false, message: check.message};
    }
    const nextOrders = {...localRackOrders, [playerId]: check.normalized};
    set({
      localRackOrders: nextOrders,
      localGame: foldLocalGame(localEvents, nextOrders),
      actionError: null,
    });
    return {ok: true};
  },

  localRematch: () => {
    const {localGame} = get();
    if (!localGame) return;
    const outcome = startGameCommand(
      localGame.settings,
      localGame.players,
      0,
      Date.now(),
      createCryptoRng(),
    );
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents),
      localRackOrders: {},
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      actionError: null,
    });
  },

  clearLocalGame: () => {
    saveLocalGame(null);
    set({
      localEvents: [],
      localGame: null,
      localRackOrders: {},
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
    });
  },
}));
