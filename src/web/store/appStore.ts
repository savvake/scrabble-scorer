import {create} from 'zustand';
import {
  abandonCommand,
  adjustMoveCommand,
  adjustScoreCommand,
  adjustTimeCommand,
  beginEndingCommand,
  BUILTIN_WESPA_DICTIONARY_ID,
  BUILTIN_WESPA_DICTIONARY_META,
  cancelEndingCommand,
  computeUnseenCounts,
  DEFAULT_CHALLENGE_SETTINGS,
  exchangeCommand,
  finalizeCommand,
  foldEvents,
  hasHitOvertimeDeadline,
  hostSetRackCommand,
  normalizeChallengeSettings,
  normalizeRackSymbols,
  passCommand,
  pauseCommand,
  playMoveCommand,
  raiseChallengeCommand,
  resolveManualChallengeCommand,
  resumeCommand,
  setLeftoversCommand,
  setRackCommand,
  skipTurnCommand,
  startGameCommand,
  swapRackSlots,
  undoCommand,
  validateRackReorder,
  withLocalStrictRackMetrics,
} from '../../engine/index.ts';
import {BUILTIN_ENGLISH_SET} from '../../engine/tileset.ts';
import {validateName} from '../../engine/text.ts';
import type {
  ChallengeSettings,
  DistributionMode,
  GameEvent,
  GameSettings,
  GameState,
  LobbySettings,
  PlacedTile,
  PlayerId,
  PlayerInfo,
  TileSet,
  TimerSettings,
} from '../../engine/types.ts';
import {getCachedDictionaryWords, loadDictionaryWordsForLocalJudge} from '../dictionaryStore.ts';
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
import {
  loadLocalGame,
  loadLocalLobby,
  loadRoomSession,
  saveLocalGame,
  saveLocalLobby,
  saveRoomSession,
  type StoredLocalLobby,
} from '../ownerKey.ts';
import {archiveFinishedGame} from '../gameHistoryCache.ts';
import {cacheTileSet} from '../tileSetCache.ts';

export type ViewMode = 'board' | 'play';

export interface WorkspaceSidePanelInfo {
  turnPhaseLabel: string;
  isMyTurn: boolean;
  gameStatus: GameState['status'];
  gameModeLabel: string;
  viewerName: string;
  roleLabel: 'Host' | 'Player' | 'Spectator';
  canUsePlayView: boolean;
  activeView: ViewMode;
  tileSetName: string;
  tileSetDetails: string;
  timerSummaryText: string;
  overtimeWarningSummaryText: string;
  scorelessSummaryText: string;
  rulesSummaryText: string;
  showEarlyEndingButton: boolean;
  showOutOfTilesButton: boolean;
}

export interface WorkspaceSidePanelActions {
  onTriggerEarlyEnding?: () => void;
  onTriggerOutOfTiles?: () => void;
}

interface AppStoreState {
  // Networked room
  room: RoomStateSnapshot | null;
  connectionStatus: ConnectionStatus;
  clockOffsetMs: number;
  kickedReason: string | null;
  actionError: string | null;
  viewModeOverride: ViewMode | null;

  //SidePanel
  sidePanelOpen: boolean;
  setSidePanelOpen: (value: boolean) => void;
  workspaceSidePanel: WorkspaceSidePanelInfo | null;
  workspaceSidePanelActions: WorkspaceSidePanelActions | null;
  setWorkspaceSidePanel: (
    info: WorkspaceSidePanelInfo | null,
    actions?: WorkspaceSidePanelActions | null,
  ) => void;

  // Single-Device lobby & game
  localLobby: StoredLocalLobby;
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
  leaveRoom: () => Promise<void>;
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

  // Local lobby & game actions
  updateLocalLobbySettings: (patch: {
    tileSet?: TileSet;
    timer?: TimerSettings;
    scorelessTurnLimit?: number;
    distributionMode?: DistributionMode;
    overtimeWarning?: 'none' | 'anyone' | 'everyone';
    trackTiles?: boolean;
    challenge?: ChallengeSettings;
  }) => void;
  addLocalLobbyPlayer: (name: string) => {ok: boolean; message?: string};
  removeLocalLobbyPlayer: (playerId: PlayerId) => void;
  renameLocalLobbyPlayer: (playerId: PlayerId, name: string) => {ok: boolean; message?: string};
  setLocalLobbyTurnOrder: (playerIds: PlayerId[]) => void;
  startLocalGameFromLobby: () => void;
  resetLocalLobby: () => void;
  startLocalGame: (settings: GameSettings, players: PlayerInfo[]) => void;
  localPlayMove: (tiles: PlacedTile[]) => {ok: boolean; message?: string};
  localPass: () => {ok: boolean; message?: string};
  localExchange: (tileCount?: number, symbols?: string[]) => {ok: boolean; message?: string};
  localRaiseChallenge: (
    targetSeq?: number,
    challengerId?: PlayerId,
    wordIndices?: number[],
  ) => Promise<{ok: boolean; message?: string}>;
  localResolveManualChallenge: (
    valid: boolean,
    wordValids?: boolean[],
  ) => {ok: boolean; message?: string};
  checkLocalOvertimeForfeit: (nowMs?: number) => void;
  localPause: () => void;
  localResume: () => void;
  localUndo: () => void;
  localSkipTurn: () => void;
  localAdjustScore: (
    playerId: PlayerId,
    delta: number,
    reason: string,
  ) => {ok: boolean; message?: string};
  localAdjustTime: (
    playerId: PlayerId,
    remainingSeconds: number,
  ) => {ok: boolean; message?: string};
  localAdjustMove: (targetSeq: number, tiles: PlacedTile[]) => {ok: boolean; message?: string};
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

const LOCAL_PLAYER_COLORS = ['#0F5132', '#1D4ED8', '#B45309', '#7C3AED'];

export function createDefaultLocalLobby(): StoredLocalLobby {
  return {
    lobbySettings: {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 1500, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      overtimeWarning: 'none',
      turnOrder: ['local-1', 'local-2'],
      distributionMode: 'off',
      localPlayers: [
        {id: 'local-1', name: 'Player 1', controllerMemberId: 'local'},
        {id: 'local-2', name: 'Player 2', controllerMemberId: 'local'},
      ],
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        dictionaryId: BUILTIN_WESPA_DICTIONARY_ID,
        dictionaryMeta: BUILTIN_WESPA_DICTIONARY_META,
        rules: {...DEFAULT_CHALLENGE_SETTINGS.rules},
      },
    },
  };
}

const initialLocal = loadLocalGame();
const initialLocalEvents = initialLocal?.events ?? [];
const initialLocalGame = foldLocalGame(initialLocalEvents);
const initialLocalLobby = loadLocalLobby() ?? createDefaultLocalLobby();

let networkInitialized = false;
let inFlightSetRacks = 0;
let lastConfirmedRoomGame: GameState | null = null;
let setRackQueue: Promise<unknown> = Promise.resolve();

export const useAppStore = create<AppStoreState>((set, get) => ({
  room: null,
  connectionStatus: 'disconnected',
  clockOffsetMs: 0,
  kickedReason: null,
  actionError: null,
  viewModeOverride: null,

  localLobby: initialLocalLobby,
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
        if (snap.game?.status === 'finished') {
          archiveFinishedGame(snap.game);
        }
        lastConfirmedRoomGame = snap.game;
        const prevRoom = get().room;
        const prevTurnSeq = prevRoom?.game?.events.length ?? 0;
        const nextTurnSeq = snap.game?.events.length ?? 0;
        const offset = snap.serverNowMs - Date.now();
        let nextSnap = snap;
        if (
          inFlightSetRacks > 0 &&
          snap.game &&
          prevRoom?.roomCode === snap.roomCode &&
          prevRoom.game
        ) {
          // Preserve optimistic rack fields until the newest queued SET_RACK settles
          const opt = prevRoom.game;
          nextSnap = {
            ...snap,
            game: {
              ...snap.game,
              ...(opt.myRack !== undefined ? {myRack: opt.myRack} : {}),
              ...(opt.myRacks !== undefined ? {myRacks: opt.myRacks} : {}),
              ...(opt.rackCounts !== undefined ? {rackCounts: opt.rackCounts} : {}),
              ...(opt.unseenCounts !== undefined ? {unseenCounts: opt.unseenCounts} : {}),
              ...(opt.bagTotal !== undefined ? {bagTotal: opt.bagTotal} : {}),
              ...(opt.allRacks !== undefined ? {allRacks: opt.allRacks} : {}),
            },
          };
        }
        set((state) => ({
          room: nextSnap,
          clockOffsetMs: offset,
          kickedReason: null,
          // Clear draft if turn/game changed externally
          ...(prevTurnSeq !== nextTurnSeq
            ? {
                draftTiles: [],
                draftSlotIndices: [],
                blankPending: false,
                pendingBlankSlotIndex: null,
                bouncingRackIndex: null,
                entryError: null,
                ...(snap.game === null ? {cursor: null} : {}),
              }
            : {}),
          viewModeOverride:
            state.room?.roomCode !== snap.roomCode || snap.game === null
              ? null
              : state.viewModeOverride,
        }));
      },
      onRackOrder: (update) => {
        set((state) => {
          if (!state.room?.game) return {};
          const g = state.room.game;
          const myId = state.room.me.memberId;
          const myRole = state.room.me.role;
          const ownedPlayers = g.players.filter(
            (p) => p.memberId === myId && (myRole === 'player' || Boolean(p.isLocal)),
          );
          const activePlayer = g.players[g.turnIndex];
          const primaryPlayer =
            activePlayer && ownedPlayers.some((p) => p.id === activePlayer.id)
              ? activePlayer
              : ownedPlayers[0];
          const isOwnedTarget = ownedPlayers.some((p) => p.id === update.playerId);
          const nextMyRacks =
            g.myRacks || isOwnedTarget
              ? {...(g.myRacks ?? {}), [update.playerId]: [...update.symbols]}
              : undefined;
          const nextGame: GameState = {
            ...g,
            ...(primaryPlayer?.id === update.playerId ? {myRack: [...update.symbols]} : {}),
            ...(nextMyRacks ? {myRacks: nextMyRacks} : {}),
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

  leaveRoom: async () => {
    const canSend =
      Boolean(get().room) && (get().connectionStatus === 'connected' || socketClient.isConnected());
    if (canSend) {
      try {
        await Promise.race([
          get().sendIntent({type: 'LEAVE_ROOM'}),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      } catch {
        // Proceed with local session cleanup even if network fails
      }
    }
    saveRoomSession(null);
    socketClient.disconnect();
    networkInitialized = false;
    inFlightSetRacks = 0;
    lastConfirmedRoomGame = null;
    set({
      room: null,
      sidePanelOpen: false,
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
    let prevMyRacks: Record<PlayerId, string[]> | undefined;
    if (intent.type === 'REORDER_RACK') {
      const curRoom = get().room;
      if (curRoom?.game) {
        const g = curRoom.game;
        const myId = curRoom.me.memberId;
        const myRole = curRoom.me.role;
        const ownedPlayers = g.players.filter(
          (p) => p.memberId === myId && (myRole === 'player' || Boolean(p.isLocal)),
        );
        const activePlayer = g.players[g.turnIndex];
        const primaryPlayer =
          activePlayer && ownedPlayers.some((p) => p.id === activePlayer.id)
            ? activePlayer
            : ownedPlayers[0];
        const targetId = intent.playerId ?? primaryPlayer?.id;
        prevMyRack = g.myRack ? [...g.myRack] : undefined;
        prevMyRacks = g.myRacks ? {...g.myRacks} : undefined;
        const nextMyRacks =
          targetId && g.myRacks ? {...g.myRacks, [targetId]: [...intent.symbols]} : g.myRacks;
        const updatePrimary = Boolean(targetId && targetId === primaryPlayer?.id && g.myRack);
        if (updatePrimary || nextMyRacks !== g.myRacks) {
          set({
            room: {
              ...curRoom,
              game: {
                ...g,
                ...(updatePrimary ? {myRack: [...intent.symbols]} : {}),
                ...(nextMyRacks ? {myRacks: nextMyRacks} : {}),
              },
            },
          });
        }
      }
    }

    if (intent.type === 'SET_RACK') {
      const curRoom = get().room;
      if (curRoom?.game && curRoom.game.settings.distributionMode === 'manual') {
        const g = curRoom.game;
        if (inFlightSetRacks === 0 && !lastConfirmedRoomGame) {
          lastConfirmedRoomGame = g;
        }
        const myId = curRoom.me.memberId;
        const myRole = curRoom.me.role;
        const ownedPlayers = g.players.filter(
          (p) => p.memberId === myId && (myRole === 'player' || Boolean(p.isLocal)),
        );
        const activePlayer = g.players[g.turnIndex];
        const primaryPlayer =
          activePlayer && ownedPlayers.some((p) => p.id === activePlayer.id)
            ? activePlayer
            : ownedPlayers[0];
        const targetId = intent.playerId ?? primaryPlayer?.id;
        if (targetId && ownedPlayers.some((p) => p.id === targetId)) {
          const normRes = normalizeRackSymbols(intent.symbols, g.settings.tileSet);
          if (normRes.ok) {
            const nextSyms = normRes.normalized;
            const prevTargetRack =
              g.myRacks?.[targetId] ??
              (targetId === primaryPlayer?.id ? g.myRack : undefined) ??
              [];
            const deltaLen = nextSyms.length - prevTargetRack.length;
            const nextMyRacks = g.myRacks ? {...g.myRacks, [targetId]: nextSyms} : g.myRacks;
            const nextRackCounts = g.rackCounts
              ? {...g.rackCounts, [targetId]: nextSyms.length}
              : g.rackCounts;
            const nextBagTotal =
              typeof g.bagTotal === 'number' ? Math.max(0, g.bagTotal - deltaLen) : g.bagTotal;
            const isPrimary = targetId === primaryPlayer?.id;
            const nextUnseenCounts = isPrimary
              ? computeUnseenCounts(g.settings.tileSet, g.board, nextSyms)
              : g.unseenCounts;
            const nextAllRacks = g.allRacks ? {...g.allRacks, [targetId]: nextSyms} : g.allRacks;
            set({
              room: {
                ...curRoom,
                game: {
                  ...g,
                  ...(isPrimary && g.myRack !== undefined ? {myRack: nextSyms} : {}),
                  ...(nextMyRacks ? {myRacks: nextMyRacks} : {}),
                  ...(nextRackCounts ? {rackCounts: nextRackCounts} : {}),
                  ...(nextBagTotal !== undefined ? {bagTotal: nextBagTotal} : {}),
                  ...(nextUnseenCounts ? {unseenCounts: nextUnseenCounts} : {}),
                  ...(nextAllRacks ? {allRacks: nextAllRacks} : {}),
                },
              },
              draftTiles: [],
              draftSlotIndices: [],
              bouncingRackIndex: null,
              pendingBlankSlotIndex: null,
              blankPending: false,
              entryError: null,
            });
          }
        }
      }
      inFlightSetRacks += 1;
      const emitPromise = setRackQueue.then(() => socketClient.emitIntent(intent));
      setRackQueue = emitPromise.catch(() => undefined);
      let res: AckResponse;
      try {
        res = await emitPromise;
      } finally {
        inFlightSetRacks = Math.max(0, inFlightSetRacks - 1);
      }
      if (!res.ok) {
        const curRoom = get().room;
        if (inFlightSetRacks === 0 && curRoom?.game && lastConfirmedRoomGame) {
          set({
            actionError: res.message,
            room: {
              ...curRoom,
              game: lastConfirmedRoomGame,
            },
          });
        } else {
          set({actionError: res.message});
        }
      } else {
        set({actionError: null});
      }
      return res;
    }

    const res = await socketClient.emitIntent(intent);
    if (!res.ok) {
      if (intent.type === 'REORDER_RACK' && (prevMyRack || prevMyRacks)) {
        const curRoom = get().room;
        if (curRoom?.game) {
          set({
            actionError: res.message,
            room: {
              ...curRoom,
              game: {
                ...curRoom.game,
                ...(prevMyRack ? {myRack: prevMyRack} : {}),
                ...(prevMyRacks ? {myRacks: prevMyRacks} : {}),
              },
            },
          });
          return res;
        }
      }
      set({actionError: res.message});
    } else {
      set({actionError: null});
      if (intent.type === 'PLAY_MOVE' || intent.type === 'HOST_SET_RACK') {
        set({
          draftTiles: [],
          draftSlotIndices: [],
          ...(intent.type === 'PLAY_MOVE' ? {cursor: null} : {}),
          bouncingRackIndex: null,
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
  sidePanelOpen: false,
  setSidePanelOpen: (value) => set({sidePanelOpen: value}),
  workspaceSidePanel: null,
  workspaceSidePanelActions: null,
  setWorkspaceSidePanel: (info, actions = null) =>
    set({workspaceSidePanel: info, workspaceSidePanelActions: actions}),
  setSoundEnabled: (enabled) => set({soundEnabled: enabled}),
  setBouncingRackIndex: (index) => set({bouncingRackIndex: index}),
  clearCursor: () => set({cursor: null, entryError: null}),

  tapCell: (game, r, c) => {
    if (game.status !== 'in_progress') return;
    const {draftTiles, draftSlotIndices, cursor, bouncingRackIndex} = get();
    if (bouncingRackIndex !== null) {
      const activePlayer = game.players[game.turnIndex];
      const myRack = activePlayer
        ? (game.myRacks?.[activePlayer.id] ??
          game.myRack ??
          game.racks?.[activePlayer.id] ??
          game.allRacks?.[activePlayer.id] ??
          [])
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
    if (game.status !== 'in_progress') return;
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
    if (game.status !== 'in_progress') return;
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
    if (game.status !== 'in_progress') return;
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

  updateLocalLobbySettings: (patch) => {
    const prev = get().localLobby;
    const prevSettings = prev.lobbySettings;
    const nextDistRaw = patch.distributionMode ?? prevSettings.distributionMode ?? 'off';
    const nextDist: DistributionMode =
      nextDistRaw === 'off' && patch.trackTiles === true ? 'manual' : nextDistRaw;
    const nextChallenge =
      patch.challenge !== undefined
        ? normalizeChallengeSettings(patch.challenge)
        : prevSettings.challenge;
    const nextSettings: LobbySettings = {
      ...prevSettings,
      tileSet: patch.tileSet ?? prevSettings.tileSet,
      timer: patch.timer ?? prevSettings.timer,
      scorelessTurnLimit: patch.scorelessTurnLimit ?? prevSettings.scorelessTurnLimit,
      overtimeWarning: patch.overtimeWarning ?? prevSettings.overtimeWarning ?? 'none',
      distributionMode: nextDist,
      ...(nextChallenge ? {challenge: nextChallenge} : {}),
    };
    const nextLobby: StoredLocalLobby = {lobbySettings: nextSettings};
    saveLocalLobby(nextLobby);
    set({localLobby: nextLobby, actionError: null});
  },

  addLocalLobbyPlayer: (name) => {
    const nameCheck = validateName(name, 1, 24);
    if (!nameCheck.ok) {
      set({actionError: nameCheck.error});
      return {ok: false, message: nameCheck.error};
    }
    const prev = get().localLobby;
    const existing = prev.lobbySettings.localPlayers ?? [];
    if (existing.length >= 4) {
      const msg = 'Maximum 4 players allowed.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const lower = nameCheck.name.toLowerCase();
    if (existing.some((p) => p.name.toLowerCase() === lower)) {
      const msg = `The name "${nameCheck.name}" is already taken.`;
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const usedNums = new Set(
      existing
        .map((p) => {
          const m = /^local-(\d+)$/.exec(p.id);
          return m ? Number(m[1]) : 0;
        })
        .filter((n) => n > 0),
    );
    let nextNum = 1;
    while (usedNums.has(nextNum)) nextNum++;
    const newId = `local-${nextNum}`;
    const nextPlayers = [
      ...existing,
      {id: newId, name: nameCheck.name, controllerMemberId: 'local'},
    ];
    const nextTurnOrder = [...prev.lobbySettings.turnOrder, newId];
    const nextLobby: StoredLocalLobby = {
      lobbySettings: {
        ...prev.lobbySettings,
        localPlayers: nextPlayers,
        turnOrder: nextTurnOrder,
      },
    };
    saveLocalLobby(nextLobby);
    set({localLobby: nextLobby, actionError: null});
    return {ok: true};
  },

  removeLocalLobbyPlayer: (playerId) => {
    const prev = get().localLobby;
    const existing = prev.lobbySettings.localPlayers ?? [];
    const nextPlayers = existing.filter((p) => p.id !== playerId);
    const nextTurnOrder = prev.lobbySettings.turnOrder.filter((id) => id !== playerId);
    const nextLobby: StoredLocalLobby = {
      lobbySettings: {
        ...prev.lobbySettings,
        localPlayers: nextPlayers,
        turnOrder: nextTurnOrder,
      },
    };
    saveLocalLobby(nextLobby);
    set({localLobby: nextLobby, actionError: null});
  },

  renameLocalLobbyPlayer: (playerId, name) => {
    const nameCheck = validateName(name, 1, 24);
    if (!nameCheck.ok) {
      set({actionError: nameCheck.error});
      return {ok: false, message: nameCheck.error};
    }
    const prev = get().localLobby;
    const existing = prev.lobbySettings.localPlayers ?? [];
    const lower = nameCheck.name.toLowerCase();
    if (existing.some((p) => p.id !== playerId && p.name.toLowerCase() === lower)) {
      const msg = `The name "${nameCheck.name}" is already taken.`;
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const nextPlayers = existing.map((p) => (p.id === playerId ? {...p, name: nameCheck.name} : p));
    const nextLobby: StoredLocalLobby = {
      lobbySettings: {...prev.lobbySettings, localPlayers: nextPlayers},
    };
    saveLocalLobby(nextLobby);
    set({localLobby: nextLobby, actionError: null});
    return {ok: true};
  },

  setLocalLobbyTurnOrder: (playerIds) => {
    const prev = get().localLobby;
    const nextLobby: StoredLocalLobby = {
      lobbySettings: {...prev.lobbySettings, turnOrder: [...playerIds]},
    };
    saveLocalLobby(nextLobby);
    set({localLobby: nextLobby, actionError: null});
  },

  startLocalGameFromLobby: () => {
    const {lobbySettings} = get().localLobby;
    const existing = lobbySettings.localPlayers ?? [];
    if (existing.length < 2) {
      set({actionError: 'At least 2 players are required to start.'});
      return;
    }
    const orderedIds = lobbySettings.turnOrder.filter((id) => existing.some((p) => p.id === id));
    for (const p of existing) {
      if (!orderedIds.includes(p.id)) orderedIds.push(p.id);
    }
    const players: PlayerInfo[] = orderedIds.map((id, idx) => {
      const p = existing.find((lp) => lp.id === id)!;
      return {
        id: p.id,
        memberId: p.id,
        name: p.name,
        color: LOCAL_PLAYER_COLORS[idx % LOCAL_PLAYER_COLORS.length],
      };
    });
    const mode = lobbySettings.distributionMode ?? 'off';
    const settings: GameSettings = {
      tileSet: lobbySettings.tileSet,
      timer: lobbySettings.timer,
      scorelessTurnLimit: lobbySettings.scorelessTurnLimit,
      overtimeWarning: lobbySettings.overtimeWarning ?? 'none',
      distributionMode: mode,
      ...(mode === 'manual' ? {trackTiles: true} : {}),
      ...(lobbySettings.challenge
        ? {challenge: normalizeChallengeSettings(lobbySettings.challenge)}
        : {}),
    };
    get().startLocalGame(settings, players);
  },

  resetLocalLobby: () => {
    const def = createDefaultLocalLobby();
    saveLocalLobby(def);
    set({localLobby: def, actionError: null});
  },

  startLocalGame: (settings, players) => {
    const challengeCfg = settings.challenge ? normalizeChallengeSettings(settings.challenge) : null;
    if (challengeCfg?.judgeMode === 'dictionary') {
      const dictId = challengeCfg.dictionaryId ?? BUILTIN_WESPA_DICTIONARY_ID;
      void loadDictionaryWordsForLocalJudge(dictId).catch(() => {});
    }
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
    let dictionaryWords: Set<string> | undefined;
    const cfg = localGame.settings.challenge
      ? normalizeChallengeSettings(localGame.settings.challenge)
      : null;
    if (cfg?.judgeMode === 'dictionary' && cfg.strictReject) {
      const dictId = cfg.dictionaryId ?? BUILTIN_WESPA_DICTIONARY_ID;
      dictionaryWords = getCachedDictionaryWords(dictId);
      if (!dictionaryWords) {
        void loadDictionaryWordsForLocalJudge(dictId).catch(() => {});
      }
    }
    const outcome = playMoveCommand(localGame, active.id, tiles, active.memberId, Date.now(), {
      dictionaryWords,
    });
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

  localRaiseChallenge: async (targetSeq, challengerId, wordIndices) => {
    const initialGame = get().localGame;
    if (!initialGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const cfg = initialGame.settings.challenge
      ? normalizeChallengeSettings(initialGame.settings.challenge)
      : null;
    let dictionaryWords: ReadonlySet<string> | undefined;
    if (cfg?.enabled && cfg.judgeMode === 'dictionary') {
      const dictId = cfg.dictionaryId ?? BUILTIN_WESPA_DICTIONARY_ID;
      try {
        const loaded = await loadDictionaryWordsForLocalJudge(dictId);
        if (!loaded) {
          const msg = 'Selected dictionary is not cached on this device.';
          set({actionError: msg});
          return {ok: false, message: msg};
        }
        dictionaryWords = loaded;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load dictionary offline.';
        set({actionError: msg});
        return {ok: false, message: msg};
      }
    }

    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const active = localGame.players[localGame.turnIndex];
    const resolvedChallengerId = challengerId ?? active?.id;
    const resolvedMemberId =
      localGame.players.find((p) => p.id === resolvedChallengerId)?.memberId ?? 'local';
    const outcome = raiseChallengeCommand(
      localGame,
      resolvedChallengerId,
      resolvedMemberId,
      Date.now(),
      {
        ...(targetSeq !== undefined ? {targetSeq} : {}),
        ...(dictionaryWords ? {dictionaryWords} : {}),
        ...(wordIndices ? {wordIndices} : {}),
        rng: createCryptoRng(),
      },
    );
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    if (outcome.event.type === 'CHALLENGE_RESOLVED' && outcome.event.succeeded) {
      delete nextOrders[outcome.event.challengedPlayerId];
    }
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
      bouncingRackIndex: null,
      entryError: null,
      actionError: null,
    });
    return {ok: true};
  },

  localResolveManualChallenge: (valid, wordValids) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active local game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = resolveManualChallengeCommand(
      localGame,
      valid,
      'host',
      Date.now(),
      createCryptoRng(),
      wordValids,
    );
    if (!outcome.ok) {
      set({actionError: outcome.message});
      return {ok: false, message: outcome.message};
    }
    const nextOrders = {...localRackOrders};
    if (outcome.event.type === 'CHALLENGE_RESOLVED' && outcome.event.succeeded) {
      delete nextOrders[outcome.event.challengedPlayerId];
    }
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
      bouncingRackIndex: null,
      entryError: null,
      actionError: null,
    });
    return {ok: true};
  },

  checkLocalOvertimeForfeit: (nowMs = Date.now()) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame || localGame.status !== 'in_progress') return;
    const activePlayer = localGame.players[localGame.turnIndex];
    if (!activePlayer || localGame.abandonedPlayerIds?.includes(activePlayer.id)) return;
    if (hasHitOvertimeDeadline(localGame.clock, activePlayer.id, localGame.settings.timer, nowMs)) {
      const abandonRes = abandonCommand(localGame, [activePlayer.id], 'host', nowMs, true);
      if (abandonRes.ok) {
        let nextEvents = [...localEvents, abandonRes.event];
        let nextGame = foldLocalGame(nextEvents, localRackOrders);
        if (nextGame) {
          const remainingActive = nextGame.players.filter(
            (p) => !nextGame!.abandonedPlayerIds?.includes(p.id),
          );
          if (remainingActive.length <= 1) {
            if (nextGame.status !== 'ending') {
              const beg = beginEndingCommand(nextGame, undefined, 'host', nowMs);
              if (beg.ok) {
                nextEvents.push(beg.event);
                nextGame = foldLocalGame(nextEvents, localRackOrders);
              }
            }
            if (nextGame && nextGame.status === 'ending') {
              const fin = finalizeCommand(nextGame, 'host', nowMs);
              if (fin.ok) {
                nextEvents.push(...fin.events);
                nextGame = foldLocalGame(nextEvents, localRackOrders);
                if (nextGame?.status === 'finished') {
                  archiveFinishedGame(nextGame);
                }
              }
            }
          }
        }
        saveLocalGame({
          settings: localGame.settings,
          players: localGame.players,
          events: nextEvents,
        });
        set({
          localEvents: nextEvents,
          localGame: nextGame,
          draftTiles: [],
          draftSlotIndices: [],
          cursor: null,
          actionError: null,
        });
      }
    }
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

  localAdjustTime: (playerId, remainingSeconds) => {
    const {localGame, localEvents, localRackOrders} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = adjustTimeCommand(localGame, playerId, remainingSeconds, 'host', Date.now());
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

  localAdjustMove: (targetSeq, tiles) => {
    const {localGame, localEvents} = get();
    if (!localGame) {
      const msg = 'No active game.';
      set({actionError: msg});
      return {ok: false, message: msg};
    }
    const outcome = adjustMoveCommand(localEvents, targetSeq, tiles, 'host', Date.now());
    if (!outcome.ok) {
      return {ok: false, message: outcome.message};
    }
    const nextEvents = [...outcome.updatedEvents, outcome.auditEvent];
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, {}),
      localRackOrders: {},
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
    const nextEvents = [...localEvents, ...outcome.events];
    const nextGame = foldLocalGame(nextEvents, localRackOrders);
    if (nextGame?.status === 'finished') {
      archiveFinishedGame(nextGame);
    }
    saveLocalGame({settings: localGame.settings, players: localGame.players, events: nextEvents});
    set({
      localEvents: nextEvents,
      localGame: nextGame,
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
    const isActivePlayer = localGame.players[localGame.turnIndex]?.id === playerId;
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      ...(isActivePlayer
        ? {
            draftTiles: [],
            draftSlotIndices: [],
            bouncingRackIndex: null,
            pendingBlankSlotIndex: null,
            blankPending: false,
            entryError: null,
          }
        : {}),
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
    const isActivePlayer = localGame.players[localGame.turnIndex]?.id === playerId;
    set({
      localEvents: nextEvents,
      localGame: foldLocalGame(nextEvents, nextOrders),
      localRackOrders: nextOrders,
      ...(isActivePlayer
        ? {
            draftTiles: [],
            draftSlotIndices: [],
            bouncingRackIndex: null,
            pendingBlankSlotIndex: null,
            blankPending: false,
            entryError: null,
          }
        : {}),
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
