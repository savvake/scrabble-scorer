import {create} from 'zustand';
import {
  adjustScoreCommand,
  beginEndingCommand,
  cancelEndingCommand,
  createStartEvent,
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
  undoCommand,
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

  // Shared draft move entry
  draftTiles: PlacedTile[];
  cursor: EntryCursor | null;
  blankPending: boolean;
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

  // Draft entry actions
  tapCell: (game: GameState, r: number, c: number) => void;
  setCursorDirection: (dir: 'along' | 'down') => void;
  moveCursorStep: (dr: number, dc: number, boardSize?: number) => void;
  placeFromPalette: (game: GameState, symbol: string) => void;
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
  localRematch: () => void;
  clearLocalGame: () => void;
}

const initialLocal = loadLocalGame();
const initialLocalEvents = initialLocal?.events ?? [];
const initialLocalGame = foldEvents(initialLocalEvents);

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

  draftTiles: [],
  cursor: null,
  blankPending: false,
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
            ? {draftTiles: [], blankPending: false, entryError: null}
            : {}),
          viewModeOverride: state.room?.roomCode !== snap.roomCode ? null : state.viewModeOverride,
        }));
      },
      onStatus: (status) => set({connectionStatus: status}),
      onKicked: (reason) => {
        saveRoomSession(null);
        set({room: null, kickedReason: reason, draftTiles: [], cursor: null});
      },
      onRoomClosed: (reason) => {
        saveRoomSession(null);
        set({room: null, actionError: reason, draftTiles: [], cursor: null});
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
      cursor: null,
      blankPending: false,
      viewModeOverride: null,
    });
  },

  sendIntent: async (intent) => {
    const res = await socketClient.emitIntent(intent);
    if (!res.ok) {
      set({actionError: res.message});
    } else {
      set({actionError: null});
      if (intent.type === 'PLAY_MOVE') {
        set({draftTiles: [], cursor: null, blankPending: false, entryError: null});
      }
    }
    return res;
  },

  clearActionError: () => set({actionError: null}),
  clearKickedReason: () => set({kickedReason: null}),
  setViewModeOverride: (mode) => set({viewModeOverride: mode}),
  setSoundEnabled: (enabled) => set({soundEnabled: enabled}),

  tapCell: (game, r, c) => {
    const {draftTiles, cursor} = get();
    const res = handleBoardCellTap(game.board, draftTiles, cursor, r, c);
    set({cursor: res.nextCursor, draftTiles: res.nextDraft, entryError: null});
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
    const {draftTiles, cursor, blankPending} = get();
    const res = placeSymbolAtCursor(
      game.board,
      draftTiles,
      game.settings.tileSet,
      cursor,
      symbol,
      blankPending,
    );
    set({
      draftTiles: res.nextDraft,
      cursor: res.nextCursor,
      blankPending: res.ok ? false : blankPending,
      entryError: res.error ?? null,
    });
  },

  typeText: (game, text) => {
    const {draftTiles, cursor, blankPending} = get();
    const res = applyTypedInputString(
      game.board,
      draftTiles,
      game.settings.tileSet,
      cursor,
      text,
      blankPending,
    );
    set({
      draftTiles: res.nextDraft,
      cursor: res.nextCursor,
      blankPending: res.consumedBlank ? false : blankPending,
      entryError: res.error ?? null,
    });
  },

  backspaceDraft: () => {
    const {draftTiles, cursor} = get();
    const res = backspaceDraftTile(draftTiles, cursor);
    set({draftTiles: res.nextDraft, cursor: res.nextCursor, entryError: null});
  },

  toggleBlankPending: () => set((s) => ({blankPending: !s.blankPending, entryError: null})),
  clearDraft: () => set({draftTiles: [], blankPending: false, entryError: null}),
  clearEntryError: () => set({entryError: null}),

  startLocalGame: (settings, players) => {
    const startEv = createStartEvent(settings, players, 0, Date.now());
    const events = [startEv];
    const game = foldEvents(events);
    saveLocalGame({settings, players, events});
    set({
      localEvents: events,
      localGame: game,
      draftTiles: [],
      cursor: null,
      blankPending: false,
      entryError: null,
    });
  },

  localPlayMove: (tiles) => {
    const {localGame, localEvents} = get();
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
    const nextEvents = [...localEvents, outcome.event];
    const nextGame = foldEvents(nextEvents);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      draftTiles: [],
      cursor: null,
      blankPending: false,
      entryError: null,
      actionError: null,
    });
    return {ok: true};
  },

  localPass: () => {
    const {localGame, localEvents} = get();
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
    const nextGame = foldEvents(nextEvents);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      draftTiles: [],
      cursor: null,
      blankPending: false,
      actionError: null,
    });
    return {ok: true};
  },

  localExchange: (tileCount, symbols) => {
    const {localGame, localEvents} = get();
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
    );
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextEvents = [...localEvents, outcome.event];
    const nextGame = foldEvents(nextEvents);
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
      draftTiles: [],
      cursor: null,
      blankPending: false,
      actionError: null,
    });
    return {ok: true};
  },

  localPause: () => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = pauseCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
  },

  localResume: () => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = resumeCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
  },

  localUndo: () => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = undoCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldEvents(nextEvents),
      draftTiles: [],
      cursor: null,
      actionError: null,
    });
  },

  localSkipTurn: () => {
    const {localGame, localEvents} = get();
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
      localGame: foldEvents(nextEvents),
      draftTiles: [],
      cursor: null,
      actionError: null,
    });
  },

  localAdjustScore: (playerId, delta, reason) => {
    const {localGame, localEvents} = get();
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
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
    return {ok: true};
  },

  localBeginEnding: (declaredBy) => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = beginEndingCommand(localGame, declaredBy, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
  },

  localCancelEnding: () => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = cancelEndingCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
  },

  localSetLeftovers: (playerId, symbols) => {
    const {localGame, localEvents} = get();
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
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
    return {ok: true};
  },

  localFinalize: () => {
    const {localGame, localEvents} = get();
    if (!localGame) return;
    const outcome = finalizeCommand(localGame, 'host', Date.now());
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return;
    }
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
  },

  localSetRack: (playerId, symbols) => {
    const {localGame, localEvents} = get();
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
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
    return {ok: true};
  },

  localHostSetRack: (playerId, symbols) => {
    const {localGame, localEvents} = get();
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
    const nextEvents = [...localEvents, outcome.event];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({localEvents: nextEvents, localGame: foldEvents(nextEvents), actionError: null});
    return {ok: true};
  },

  localRematch: () => {
    const {localGame} = get();
    if (!localGame) return;
    const startEv = createStartEvent(localGame.settings, localGame.players, 0, Date.now());
    const nextEvents = [startEv];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldEvents(nextEvents),
      draftTiles: [],
      cursor: null,
      blankPending: false,
    });
  },

  clearLocalGame: () => {
    saveLocalGame(null);
    set({localEvents: [], localGame: null, draftTiles: [], cursor: null, blankPending: false});
  },
}));
