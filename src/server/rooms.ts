import crypto from 'crypto';
import type Database from 'better-sqlite3';
import {
  abandonCommand,
  adjustMoveCommand,
  adjustScoreCommand,
  adjustTimeCommand,
  beginEndingCommand,
  BUILTIN_WESPA_DICTIONARY_ID,
  BUILTIN_WESPA_DICTIONARY_META,
  cancelEndingCommand,
  DEFAULT_CHALLENGE_SETTINGS,
  exchangeCommand,
  finalizeCommand,
  foldEvents,
  hasHitOvertimeDeadline,
  hostSetRackCommand,
  isStrictRackMode,
  normalizeChallengeSettings,
  passCommand,
  pauseCommand,
  playMoveCommand,
  projectGameStateForViewer,
  raiseChallengeCommand,
  resolveManualChallengeCommand,
  resumeCommand,
  setLeftoversCommand,
  setRackCommand,
  skipTurnCommand,
  startGameCommand,
  undoCommand,
  validateRackReorder,
} from '../engine/index.ts';
import {BUILTIN_ENGLISH_SET} from '../engine/tileset.ts';
import {validateName} from '../engine/text.ts';
import type {
  GameEvent,
  GameSettings,
  GameState,
  LobbySettings,
  Member,
  MemberId,
  PlayerId,
  PlayerInfo,
} from '../engine/types.ts';
import type {AckResponse, ProtocolErrorCode} from '../protocol/errors.ts';
import type {ClientIntent} from '../protocol/intents.ts';
import type {
  CreateRoomAckData,
  JoinRoomAckData,
  RoomPublicInfo,
  RoomStateSnapshot,
} from '../protocol/state.ts';
import {DictionaryService} from './dictionaries.ts';
import {SlidingWindowLimiter} from './rateLimit.ts';
import {hashSecret, TileSetService} from './tilesets.ts';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PLAYER_COLORS = ['#0F5132', '#1D4ED8', '#B45309', '#7C3AED'];
const MAX_PLAYERS_PER_ROOM = 4;
const MAX_SPECTATORS_PER_ROOM = 20;

interface InternalMember extends Member {
  tokenHash: string;
}

interface EarlyEndingVoteRecord {
  proposedByMemberId: MemberId;
  proposedByName: string;
  confirmedMemberIds: MemberId[];
}

interface RoomRecord {
  code: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  lobbySettings: LobbySettings;
  members: InternalMember[];
  events: GameEvent[];
  game: GameState | null;
  rackOrders: Map<PlayerId, string[]>;
  recentIntents: Map<string, AckResponse>;
  earlyEndingVote?: EarlyEndingVoteRecord;
}

export interface SocketSession {
  roomCode: string | null;
  memberId: MemberId | null;
  ip: string;
}

export interface IntentDispatchResult {
  ack: AckResponse;
  broadcastRoomCode?: string;
  kickedMember?: {roomCode: string; memberId: MemberId};
  leftMember?: {roomCode: string; memberId: MemberId};
  sessionUpdate?: {roomCode: string; memberId: MemberId};
  rackOrderUpdate?: {
    roomCode: string;
    playerId: PlayerId;
    ownerMemberId: MemberId;
    symbols: string[];
  };
}

export interface RoomManagerOptions {
  maxRooms?: number;
  roomTtlHours?: number;
  skipRateLimit?: boolean;
  dictionaryService?: DictionaryService;
}

function generateRoomCode(): string {
  const bytes = crypto.randomBytes(5);
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

function generateSessionToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function err(code: ProtocolErrorCode, message: string, details?: string): AckResponse {
  return details ? {ok: false, code, message, details} : {ok: false, code, message};
}

function ok<T = Record<string, unknown>>(data?: T): AckResponse<T> {
  return data !== undefined ? {ok: true, data} : {ok: true};
}

export class RoomManager {
  private db: Database.Database;
  private tileSetService: TileSetService;
  private dictionaryService: DictionaryService;
  private rooms = new Map<string, RoomRecord>();
  private maxRooms: number;
  private roomTtlMs: number;
  private skipRateLimit: boolean;
  private createLimiter = new SlidingWindowLimiter();
  private reorderLimiter = new SlidingWindowLimiter();
  private recentGlobalIntents = new Map<string, IntentDispatchResult>();

  constructor(
    db: Database.Database,
    tileSetService: TileSetService,
    options: RoomManagerOptions = {},
  ) {
    this.db = db;
    this.tileSetService = tileSetService;
    this.dictionaryService = options.dictionaryService ?? new DictionaryService(db);
    this.maxRooms = options.maxRooms ?? 200;
    this.roomTtlMs = (options.roomTtlHours ?? 24) * 3600_000;
    this.skipRateLimit = Boolean(options.skipRateLimit);
  }

  pruneExpiredRooms(nowMs = Date.now()): string[] {
    const cutoff = nowMs - this.roomTtlMs;
    const rows = this.db
      .prepare('SELECT code, updated_at FROM rooms WHERE updated_at < ?')
      .all(cutoff) as {code: string; updated_at: number}[];

    const removed: string[] = [];
    for (const r of rows) {
      const cached = this.rooms.get(r.code);
      if (cached && cached.members.some((m) => m.connected)) {
        continue;
      }
      this.db.prepare('DELETE FROM rooms WHERE code = ?').run(r.code);
      this.rooms.delete(r.code);
      removed.push(r.code);
    }
    return removed;
  }

  checkOvertimeForfeits(nowMs = Date.now()): string[] {
    const changedRoomCodes: string[] = [];
    for (const room of this.rooms.values()) {
      if (!room.game || room.game.status !== 'in_progress') continue;
      const timer = room.game.settings.timer;
      if (timer.mode === 'none' || (timer.maxOvertimeSeconds ?? 0) <= 0) continue;
      const activePlayer = room.game.players[room.game.turnIndex];
      if (!activePlayer || room.game.abandonedPlayerIds?.includes(activePlayer.id)) continue;

      if (hasHitOvertimeDeadline(room.game.clock, activePlayer.id, timer, nowMs)) {
        const host = room.members.find((m) => m.isHost);
        const byMemberId = host?.id ?? activePlayer.memberId;
        const abandonRes = abandonCommand(room.game, [activePlayer.id], byMemberId, nowMs, true);
        if (abandonRes.ok) {
          this.appendEvent(room, abandonRes.event, nowMs);
          changedRoomCodes.push(room.code);

          if (room.game) {
            const remainingActive = room.game.players.filter(
              (p) => !room.game!.abandonedPlayerIds?.includes(p.id),
            );
            if (remainingActive.length <= 1) {
              const beg = beginEndingCommand(room.game, undefined, byMemberId, nowMs);
              if (beg.ok) {
                this.appendEvent(room, beg.event, nowMs);
              }
              const fin = finalizeCommand(room.game, byMemberId, nowMs);
              if (fin.ok) {
                for (const ev of fin.events) {
                  this.appendEvent(room, ev, nowMs);
                }
              }
            }
          }
        }
      }
    }
    return changedRoomCodes;
  }

  private getRoom(codeRaw: string): RoomRecord | null {
    const code = codeRaw.trim().toUpperCase();
    if (!code) return null;
    const cached = this.rooms.get(code);
    if (cached) return cached;

    // Lazy load from SQLite
    const roomRow = this.db
      .prepare(
        'SELECT code, created_at, updated_at, settings_json, version FROM rooms WHERE code = ?',
      )
      .get(code) as
      | {
          code: string;
          created_at: number;
          updated_at: number;
          settings_json: string;
          version: number;
        }
      | undefined;

    if (!roomRow) return null;

    const memberRows = this.db
      .prepare('SELECT member_id, token_hash, name, role, is_host FROM members WHERE room_code = ?')
      .all(code) as {
      member_id: string;
      token_hash: string;
      name: string;
      role: 'player' | 'spectator';
      is_host: number;
    }[];

    const eventRows = this.db
      .prepare('SELECT json FROM events WHERE room_code = ? ORDER BY seq ASC')
      .all(code) as {json: string}[];

    const events = eventRows.map((r) => JSON.parse(r.json) as GameEvent);
    const game = foldEvents(events);
    const lobbySettings = JSON.parse(roomRow.settings_json) as LobbySettings;

    const room: RoomRecord = {
      code: roomRow.code,
      createdAt: roomRow.created_at,
      updatedAt: roomRow.updated_at,
      version: roomRow.version,
      lobbySettings,
      members: memberRows.map((m) => ({
        id: m.member_id,
        tokenHash: m.token_hash,
        name: m.name,
        role: m.role,
        isHost: Boolean(m.is_host),
        connected: false,
      })),
      events,
      game,
      rackOrders: new Map(),
      recentIntents: new Map(),
    };

    this.rooms.set(code, room);
    return room;
  }

  private defaultLobbySettings(): LobbySettings {
    const builtIn =
      this.tileSetService.getRawTileSet(BUILTIN_ENGLISH_SET.id) ?? BUILTIN_ENGLISH_SET;
    const builtInDict =
      this.dictionaryService.getMeta(BUILTIN_WESPA_DICTIONARY_ID) ?? BUILTIN_WESPA_DICTIONARY_META;
    return {
      tileSet: builtIn,
      timer: {mode: 'none', seconds: 1500, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      overtimeWarning: 'none',
      turnOrder: [],
      distributionMode: 'off',
      localPlayers: [],
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        dictionaryId: builtInDict.id,
        dictionaryMeta: builtInDict,
        rules: {...DEFAULT_CHALLENGE_SETTINGS.rules},
      },
    };
  }

  private countLiveRooms(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM rooms').get() as {cnt: number};
    return row.cnt;
  }

  private persistRoomMeta(
    room: RoomRecord,
    nextVersion: number,
    nextUpdatedAt: number,
    nextSettings: LobbySettings,
  ): void {
    this.db
      .prepare('UPDATE rooms SET updated_at = ?, version = ?, settings_json = ? WHERE code = ?')
      .run(nextUpdatedAt, nextVersion, JSON.stringify(nextSettings), room.code);
  }

  private touchRoom(room: RoomRecord, nowMs: number, nextSettings = room.lobbySettings): void {
    const nextVersion = room.version + 1;
    this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
    room.lobbySettings = nextSettings;
    room.version = nextVersion;
    room.updatedAt = nowMs;
  }

  private appendEvent(room: RoomRecord, event: GameEvent, nowMs: number): void {
    const prevRacks = room.game?.racks;
    const nextEvents = [...room.events, event];
    const nextGame = foldEvents(nextEvents);
    const nextVersion = room.version + 1;
    const tx = this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO events (room_code, seq, json) VALUES (?, ?, ?)')
        .run(room.code, event.seq, JSON.stringify(event));
      this.persistRoomMeta(room, nextVersion, nowMs, room.lobbySettings);
    });
    tx();
    if (!nextGame?.racks) {
      room.rackOrders.clear();
    } else {
      for (const pid of [...room.rackOrders.keys()]) {
        const before = prevRacks?.[pid] ?? [];
        const after = nextGame.racks[pid] ?? [];
        if (before.length !== after.length || before.some((s, i) => s !== after[i])) {
          room.rackOrders.delete(pid);
        }
      }
      if (
        event.type === 'MOVE' ||
        event.type === 'EXCHANGE' ||
        event.type === 'SET_RACK' ||
        event.type === 'HOST_SET_RACK' ||
        event.type === 'SET_LEFTOVERS'
      ) {
        room.rackOrders.delete(event.playerId);
      }
    }
    room.events = nextEvents;
    room.game = nextGame;
    room.earlyEndingVote = undefined;
    room.version = nextVersion;
    room.updatedAt = nowMs;
  }

  private controlsAnyPlayer(game: GameState, member: InternalMember): boolean {
    const abandoned = new Set(game.abandonedPlayerIds ?? []);
    return game.players.some(
      (p) =>
        !abandoned.has(p.id) &&
        p.memberId === member.id &&
        (member.role === 'player' || Boolean(p.isLocal)),
    );
  }

  private getEligibleVoteMemberIds(room: RoomRecord): MemberId[] {
    const game = room.game;
    if (!game) return [];
    return room.members
      .filter((m) => m.connected && this.controlsAnyPlayer(game, m))
      .map((m) => m.id);
  }

  private resolveEarlyEndingConsensus(room: RoomRecord, actorId: MemberId, nowMs: number): boolean {
    if (!room.game || !room.earlyEndingVote) return false;
    const eligible = this.getEligibleVoteMemberIds(room);
    const confirmed = new Set(room.earlyEndingVote.confirmedMemberIds);
    if (eligible.length > 0 && eligible.every((id) => confirmed.has(id))) {
      const outcome = beginEndingCommand(room.game, undefined, actorId, nowMs);
      if (outcome.ok) {
        this.appendEvent(room, outcome.event, nowMs);
        return true;
      }
    } else if (eligible.length === 0) {
      room.earlyEndingVote = undefined;
    }
    return false;
  }

  getMemberRole(roomCode: string, memberId: MemberId): 'player' | 'spectator' | null {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    return room.members.find((m) => m.id === memberId)?.role ?? null;
  }

  getSnapshotForMember(
    roomCode: string,
    memberId: MemberId,
    nowMs = Date.now(),
  ): RoomStateSnapshot | null {
    const room = this.getRoom(roomCode);
    if (!room) return null;
    const me = room.members.find((m) => m.id === memberId);
    if (!me) return null;

    const ownedPlayerIds =
      room.game?.players
        .filter((p) => p.memberId === me.id && (me.role === 'player' || Boolean(p.isLocal)))
        .map((p) => p.id) ?? [];
    const viewerPlayerIds =
      ownedPlayerIds.length > 0 ? ownedPlayerIds : me.role === 'player' ? [me.id] : undefined;
    let gameForProjection = room.game;
    if (gameForProjection?.racks && room.rackOrders.size > 0) {
      const mergedRacks: Record<PlayerId, string[]> = {...gameForProjection.racks};
      for (const [pid, ordered] of room.rackOrders.entries()) {
        if (mergedRacks[pid]) {
          mergedRacks[pid] = [...ordered];
        }
      }
      gameForProjection = {...gameForProjection, racks: mergedRacks};
    }
    const projectedGame = gameForProjection
      ? projectGameStateForViewer(gameForProjection, me.role, viewerPlayerIds)
      : null;

    const eligibleVoteIds =
      room.earlyEndingVote &&
      room.game &&
      (room.game.status === 'in_progress' || room.game.status === 'paused')
        ? this.getEligibleVoteMemberIds(room)
        : [];
    const earlyEndingVote =
      room.earlyEndingVote &&
      room.game &&
      (room.game.status === 'in_progress' || room.game.status === 'paused')
        ? {
            proposedByMemberId: room.earlyEndingVote.proposedByMemberId,
            proposedByName: room.earlyEndingVote.proposedByName,
            eligibleMemberIds: eligibleVoteIds,
            confirmedMemberIds: room.earlyEndingVote.confirmedMemberIds.filter((id) =>
              eligibleVoteIds.includes(id),
            ),
          }
        : undefined;

    return {
      version: room.version,
      serverNowMs: nowMs,
      roomCode: room.code,
      me: {
        memberId: me.id,
        role: me.role,
        isHost: me.isHost,
      },
      members: room.members.map(({tokenHash: _th, ...rest}) => rest),
      game: projectedGame,
      lobbySettings: room.lobbySettings,
      ...(earlyEndingVote ? {earlyEndingVote} : {}),
    };
  }

  getRoomPublicInfo(codeRaw: string): RoomPublicInfo | null {
    const code = codeRaw.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return null;
    const room = this.getRoom(code);
    if (!room) return null;
    const localPlayers = room.lobbySettings.localPlayers ?? [];
    const playerCount =
      room.members.filter((m) => m.role === 'player').length + localPlayers.length;
    const spectatorCount = room.members.filter((m) => m.role === 'spectator').length;
    const phase: RoomPublicInfo['phase'] = room.game === null ? 'lobby' : room.game.status;
    return {
      code: room.code,
      phase,
      playerCount,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      spectatorCount,
      maxSpectators: MAX_SPECTATORS_PER_ROOM,
      canJoinAsPlayer: phase === 'lobby' && playerCount < MAX_PLAYERS_PER_ROOM,
      canJoinAsSpectator: spectatorCount < MAX_SPECTATORS_PER_ROOM,
    };
  }

  getConnectedMemberIds(roomCode: string): MemberId[] {
    const room = this.getRoom(roomCode);
    if (!room) return [];
    return room.members.filter((m) => m.connected).map((m) => m.id);
  }

  markDisconnected(roomCode: string, memberId: MemberId, nowMs = Date.now()): boolean {
    const room = this.getRoom(roomCode);
    if (!room) return false;
    const member = room.members.find((m) => m.id === memberId);
    if (!member) return false;
    member.connected = false;
    if (
      room.earlyEndingVote &&
      room.game &&
      (room.game.status === 'in_progress' || room.game.status === 'paused')
    ) {
      if (this.resolveEarlyEndingConsensus(room, room.earlyEndingVote.proposedByMemberId, nowMs)) {
        return true;
      }
    }
    this.touchRoom(room, nowMs);
    return true;
  }

  private cacheGlobalIntent(
    clientIntentId: string | undefined,
    result: IntentDispatchResult,
  ): void {
    if (!clientIntentId || !result.ack.ok) return;
    this.recentGlobalIntents.set(clientIntentId, result);
    if (this.recentGlobalIntents.size > 500) {
      const firstKey = this.recentGlobalIntents.keys().next().value;
      if (firstKey) this.recentGlobalIntents.delete(firstKey);
    }
  }

  handleIntent(
    session: SocketSession,
    intent: ClientIntent,
    nowMs = Date.now(),
  ): IntentDispatchResult {
    // Session-establishing intents first (with clientIntentId deduplication for CREATE_ROOM / JOIN_ROOM)
    if (intent.type === 'CREATE_ROOM') {
      if (intent.clientIntentId) {
        const cached = this.recentGlobalIntents.get(intent.clientIntentId);
        if (cached) return cached;
      }
      const res = this.handleCreateRoom(session, intent, nowMs);
      this.cacheGlobalIntent(intent.clientIntentId, res);
      return res;
    }
    if (intent.type === 'JOIN_ROOM') {
      if (intent.clientIntentId) {
        const cached = this.recentGlobalIntents.get(intent.clientIntentId);
        if (cached) return cached;
      }
      const res = this.handleJoinRoom(intent, nowMs);
      this.cacheGlobalIntent(intent.clientIntentId, res);
      return res;
    }
    if (intent.type === 'RESUME_SESSION') {
      return this.handleResumeSession(session, intent, nowMs);
    }

    if (!session.roomCode || !session.memberId) {
      return {ack: err('FORBIDDEN', 'You must join a room first.')};
    }

    const room = this.getRoom(session.roomCode);
    if (!room) {
      return {ack: err('ROOM_NOT_FOUND', 'Room no longer exists.')};
    }

    const actor = room.members.find((m) => m.id === session.memberId);
    if (!actor) {
      return {ack: err('FORBIDDEN', 'You are not a member of this room.')};
    }

    // Resend-safe intent deduplication
    if (intent.clientIntentId) {
      const cached = room.recentIntents.get(intent.clientIntentId);
      if (cached) {
        return {ack: cached};
      }
    }

    const result = this.dispatchRoomIntent(room, actor, intent, nowMs);

    if (intent.clientIntentId && result.ack.ok) {
      room.recentIntents.set(intent.clientIntentId, result.ack);
      if (room.recentIntents.size > 100) {
        const firstKey = room.recentIntents.keys().next().value;
        if (firstKey) room.recentIntents.delete(firstKey);
      }
    }

    return result;
  }

  private handleCreateRoom(
    session: SocketSession,
    intent: Extract<ClientIntent, {type: 'CREATE_ROOM'}>,
    nowMs: number,
  ): IntentDispatchResult {
    if (!this.skipRateLimit) {
      if (!this.createLimiter.check(`create:${session.ip}`, 5, 60_000, nowMs)) {
        return {ack: err('RATE_LIMITED', 'Too many rooms created. Please wait a minute.')};
      }
    }

    const nameCheck = validateName(intent.name, 1, 24);
    if (!nameCheck.ok) {
      return {ack: err('BAD_REQUEST', nameCheck.error)};
    }

    this.pruneExpiredRooms(nowMs);
    if (this.countLiveRooms() >= this.maxRooms) {
      return {ack: err('ROOM_FULL', 'Maximum number of live rooms reached.')};
    }

    let code = generateRoomCode();
    let attempts = 0;
    while (this.getRoom(code) !== null && attempts < 20) {
      code = generateRoomCode();
      attempts++;
    }

    const memberId = crypto.randomUUID();
    const sessionToken = generateSessionToken();
    const tokenHash = hashSecret(sessionToken);
    const role: 'player' | 'spectator' = intent.playing ? 'player' : 'spectator';

    const lobbySettings = this.defaultLobbySettings();
    if (role === 'player') {
      lobbySettings.turnOrder = [memberId];
    }

    const member: InternalMember = {
      id: memberId,
      tokenHash,
      name: nameCheck.name,
      role,
      isHost: true,
      connected: true,
    };

    const room: RoomRecord = {
      code,
      createdAt: nowMs,
      updatedAt: nowMs,
      version: 1,
      lobbySettings,
      members: [member],
      events: [],
      game: null,
      rackOrders: new Map(),
      recentIntents: new Map(),
    };

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO rooms (code, created_at, updated_at, settings_json, version) VALUES (?, ?, ?, ?, 1)',
        )
        .run(code, nowMs, nowMs, JSON.stringify(lobbySettings));
      this.db
        .prepare(
          'INSERT INTO members (room_code, member_id, token_hash, name, role, is_host) VALUES (?, ?, ?, ?, ?, 1)',
        )
        .run(code, memberId, tokenHash, member.name, member.role);
    });
    tx();

    this.rooms.set(code, room);

    const data: CreateRoomAckData = {roomCode: code, sessionToken, memberId};
    return {
      ack: ok(data),
      broadcastRoomCode: code,
      sessionUpdate: {roomCode: code, memberId},
    };
  }

  private handleJoinRoom(
    intent: Extract<ClientIntent, {type: 'JOIN_ROOM'}>,
    nowMs: number,
  ): IntentDispatchResult {
    const room = this.getRoom(intent.code);
    if (!room) {
      return {ack: err('ROOM_NOT_FOUND', 'Room code not found.')};
    }

    const nameCheck = validateName(intent.name, 1, 24);
    if (!nameCheck.ok) {
      return {ack: err('BAD_REQUEST', nameCheck.error)};
    }

    const lower = nameCheck.name.toLowerCase();
    const localPlayers = room.lobbySettings.localPlayers ?? [];
    if (
      room.members.some((m) => m.name.toLowerCase() === lower) ||
      localPlayers.some((lp) => lp.name.toLowerCase() === lower)
    ) {
      return {
        ack: err('NAME_TAKEN', `The name "${nameCheck.name}" is already taken in this room.`),
      };
    }

    // Late joiners during a game join as spectators
    const role: 'player' | 'spectator' = room.game !== null ? 'spectator' : intent.role;
    if (room.game !== null && intent.role === 'player') {
      return {
        ack: err('WRONG_PHASE', 'Game already in progress. Join as a spectator instead.'),
      };
    }

    if (role === 'player') {
      const playerCount =
        room.members.filter((m) => m.role === 'player').length + localPlayers.length;
      if (playerCount >= MAX_PLAYERS_PER_ROOM) {
        return {ack: err('ROOM_FULL', 'Room already has 4 players.')};
      }
    } else {
      const specCount = room.members.filter((m) => m.role === 'spectator').length;
      if (specCount >= MAX_SPECTATORS_PER_ROOM) {
        return {ack: err('ROOM_FULL', 'Room spectator limit reached (20).')};
      }
    }

    const memberId = crypto.randomUUID();
    const sessionToken = generateSessionToken();
    const tokenHash = hashSecret(sessionToken);

    const member: InternalMember = {
      id: memberId,
      tokenHash,
      name: nameCheck.name,
      role,
      isHost: false,
      connected: true,
    };

    const nextTurnOrder =
      role === 'player'
        ? [...room.lobbySettings.turnOrder, memberId]
        : room.lobbySettings.turnOrder;
    const nextSettings: LobbySettings = {
      ...room.lobbySettings,
      turnOrder: nextTurnOrder,
    };
    const nextVersion = room.version + 1;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO members (room_code, member_id, token_hash, name, role, is_host) VALUES (?, ?, ?, ?, ?, 0)',
        )
        .run(room.code, memberId, tokenHash, member.name, member.role);
      this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
    });
    tx();

    room.members.push(member);
    room.lobbySettings = nextSettings;
    room.version = nextVersion;
    room.updatedAt = nowMs;

    const data: JoinRoomAckData = {roomCode: room.code, sessionToken, memberId};
    return {
      ack: ok(data),
      broadcastRoomCode: room.code,
      sessionUpdate: {roomCode: room.code, memberId},
    };
  }

  private handleResumeSession(
    session: SocketSession,
    intent: Extract<ClientIntent, {type: 'RESUME_SESSION'}>,
    nowMs: number,
  ): IntentDispatchResult {
    const room = this.getRoom(intent.code);
    if (!room) {
      return {ack: err('ROOM_NOT_FOUND', 'Room no longer exists.')};
    }
    const tokenHash = hashSecret(intent.sessionToken);
    const member = room.members.find((m) => m.tokenHash === tokenHash);
    if (!member) {
      return {ack: err('FORBIDDEN', 'Invalid or expired session token.')};
    }

    // Idempotent if this exact socket already holds the active session
    if (session.roomCode === room.code && session.memberId === member.id && member.connected) {
      return {
        ack: ok({roomCode: room.code, memberId: member.id}),
        sessionUpdate: {roomCode: room.code, memberId: member.id},
      };
    }

    this.touchRoom(room, nowMs);
    member.connected = true;

    return {
      ack: ok({roomCode: room.code, memberId: member.id}),
      broadcastRoomCode: room.code,
      sessionUpdate: {roomCode: room.code, memberId: member.id},
    };
  }

  private dispatchRoomIntent(
    room: RoomRecord,
    actor: InternalMember,
    intent: ClientIntent,
    nowMs: number,
  ): IntentDispatchResult {
    switch (intent.type) {
      case 'UPDATE_SETTINGS': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can change settings.')};
        if (room.game !== null)
          return {ack: err('WRONG_PHASE', 'Cannot change settings after game starts.')};
        if (
          (intent.timer.mode === 'chess' || intent.timer.mode === 'fixed') &&
          intent.timer.seconds < 1
        ) {
          return {ack: err('BAD_REQUEST', 'Timer seconds must be at least 1 for timed modes.')};
        }
        const ts = this.tileSetService.getRawTileSet(intent.tileSetId);
        if (!ts) return {ack: err('BAD_REQUEST', 'Selected tile set not found in library.')};
        const nextDistributionModeRaw =
          intent.distributionMode ?? room.lobbySettings.distributionMode ?? 'off';
        const nextDistributionMode =
          nextDistributionModeRaw === 'off' && intent.trackTiles === true
            ? 'manual'
            : nextDistributionModeRaw;
        let nextChallenge = room.lobbySettings.challenge;
        if (intent.challenge !== undefined) {
          const normalizedChallenge = normalizeChallengeSettings(intent.challenge);
          const requiresDict =
            (normalizedChallenge.enabled || Boolean(normalizedChallenge.strictReject)) &&
            normalizedChallenge.judgeMode === 'dictionary';
          if (normalizedChallenge.dictionaryId) {
            const dictMeta = this.dictionaryService.getMeta(normalizedChallenge.dictionaryId);
            if (!dictMeta) {
              if (requiresDict) {
                return {ack: err('BAD_REQUEST', 'Selected dictionary not found in library.')};
              }
            } else {
              normalizedChallenge.dictionaryMeta = dictMeta;
            }
          } else if (requiresDict) {
            return {
              ack: err('BAD_REQUEST', 'Select a dictionary before enabling Dictionary Judge.'),
            };
          }
          nextChallenge = normalizedChallenge;
        }
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          tileSet: ts,
          timer: intent.timer,
          scorelessTurnLimit: intent.scorelessTurnLimit,
          overtimeWarning: intent.overtimeWarning ?? room.lobbySettings.overtimeWarning ?? 'none',
          distributionMode: nextDistributionMode,
          ...(nextChallenge ? {challenge: nextChallenge} : {}),
        };
        this.touchRoom(room, nowMs, nextSettings);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'SET_MEMBER_ROLE': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can change member roles.')};
        if (room.game !== null)
          return {ack: err('WRONG_PHASE', 'Roles can only change in the lobby.')};
        const target = room.members.find((m) => m.id === intent.memberId);
        if (!target) return {ack: err('BAD_REQUEST', 'Member not found.')};
        if (target.role === intent.role) return {ack: ok(), broadcastRoomCode: room.code};

        if (intent.role === 'player') {
          const localCount = room.lobbySettings.localPlayers?.length ?? 0;
          const count = room.members.filter((m) => m.role === 'player').length + localCount;
          if (count >= MAX_PLAYERS_PER_ROOM) {
            return {ack: err('ROOM_FULL', 'Maximum 4 players allowed.')};
          }
        } else {
          const count = room.members.filter((m) => m.role === 'spectator').length;
          if (count >= MAX_SPECTATORS_PER_ROOM) {
            return {ack: err('ROOM_FULL', 'Maximum 20 spectators allowed.')};
          }
        }

        const nextTurnOrder =
          intent.role === 'player'
            ? room.lobbySettings.turnOrder.includes(target.id)
              ? room.lobbySettings.turnOrder
              : [...room.lobbySettings.turnOrder, target.id]
            : room.lobbySettings.turnOrder.filter((id) => id !== target.id);
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          turnOrder: nextTurnOrder,
        };
        const nextVersion = room.version + 1;

        const tx = this.db.transaction(() => {
          this.db
            .prepare('UPDATE members SET role = ? WHERE room_code = ? AND member_id = ?')
            .run(intent.role, room.code, target.id);
          this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
        });
        tx();

        target.role = intent.role;
        room.lobbySettings = nextSettings;
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'SET_TURN_ORDER': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can reorder turns.')};
        if (room.game !== null)
          return {ack: err('WRONG_PHASE', 'Turn order can only change in the lobby.')};
        const currentPlayers = [
          ...room.members.filter((m) => m.role === 'player').map((m) => m.id),
          ...(room.lobbySettings.localPlayers ?? []).map((lp) => lp.id),
        ];
        if (
          intent.playerIds.length !== currentPlayers.length ||
          new Set(intent.playerIds).size !== currentPlayers.length ||
          !intent.playerIds.every((id) => currentPlayers.includes(id))
        ) {
          return {ack: err('BAD_REQUEST', 'Turn order must include every player exactly once.')};
        }
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          turnOrder: [...intent.playerIds],
        };
        this.touchRoom(room, nowMs, nextSettings);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'ADD_LOCAL_PLAYER': {
        if (!actor.isHost) {
          return {ack: err('FORBIDDEN', 'Only the room creator can add local players.')};
        }
        if (room.game !== null) {
          return {ack: err('WRONG_PHASE', 'Local players can only be added in the lobby.')};
        }
        const nameCheck = validateName(intent.name, 1, 24);
        if (!nameCheck.ok) {
          return {ack: err('BAD_REQUEST', nameCheck.error)};
        }
        const existingLocal = room.lobbySettings.localPlayers ?? [];
        const lower = nameCheck.name.toLowerCase();
        if (
          room.members.some((m) => m.name.toLowerCase() === lower) ||
          existingLocal.some((lp) => lp.name.toLowerCase() === lower)
        ) {
          return {
            ack: err('NAME_TAKEN', `The name "${nameCheck.name}" is already taken in this room.`),
          };
        }
        const totalPlayers =
          room.members.filter((m) => m.role === 'player').length + existingLocal.length;
        if (totalPlayers >= MAX_PLAYERS_PER_ROOM) {
          return {ack: err('ROOM_FULL', 'Room already has 4 players.')};
        }
        const localPlayerId = `local-${crypto.randomUUID()}`;
        const nextLocalPlayers = [
          ...existingLocal,
          {id: localPlayerId, name: nameCheck.name, controllerMemberId: actor.id},
        ];
        const nextTurnOrder = [...room.lobbySettings.turnOrder, localPlayerId];
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          localPlayers: nextLocalPlayers,
          turnOrder: nextTurnOrder,
        };
        this.touchRoom(room, nowMs, nextSettings);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'REMOVE_LOCAL_PLAYER': {
        if (!actor.isHost) {
          return {ack: err('FORBIDDEN', 'Only the room creator can remove local players.')};
        }
        if (room.game !== null) {
          return {ack: err('WRONG_PHASE', 'Local players can only be removed in the lobby.')};
        }
        const existingLocal = room.lobbySettings.localPlayers ?? [];
        if (!existingLocal.some((lp) => lp.id === intent.playerId)) {
          return {ack: err('BAD_REQUEST', 'Local player not found.')};
        }
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          localPlayers: existingLocal.filter((lp) => lp.id !== intent.playerId),
          turnOrder: room.lobbySettings.turnOrder.filter((id) => id !== intent.playerId),
        };
        this.touchRoom(room, nowMs, nextSettings);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'START_GAME': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can start the game.')};
        if (room.game !== null) return {ack: err('WRONG_PHASE', 'Game has already started.')};
        const playersMembers = room.members.filter((m) => m.role === 'player');
        const localPlayers = room.lobbySettings.localPlayers ?? [];
        const totalSeats = playersMembers.length + localPlayers.length;

        if (totalSeats < 2) {
          return {ack: err('NOT_ENOUGH_PLAYERS', 'At least 2 players are required to start.')};
        }
        if (totalSeats > 4) {
          return {ack: err('ROOM_FULL', 'Maximum 4 players allowed.')};
        }

        const seatEntries: Array<{
          id: PlayerId;
          memberId: MemberId;
          name: string;
          isLocal: boolean;
        }> = [
          ...playersMembers.map((m) => ({
            id: m.id,
            memberId: m.id,
            name: m.name,
            isLocal: false,
          })),
          ...localPlayers.map((lp) => ({
            id: lp.id,
            memberId: lp.controllerMemberId,
            name: lp.name,
            isLocal: true,
          })),
        ];

        const orderedIds = room.lobbySettings.turnOrder.filter((id) =>
          seatEntries.some((s) => s.id === id),
        );
        for (const s of seatEntries) {
          if (!orderedIds.includes(s.id)) orderedIds.push(s.id);
        }

        const players: PlayerInfo[] = orderedIds.map((id, idx) => {
          const s = seatEntries.find((seat) => seat.id === id)!;
          return {
            id: s.id,
            memberId: s.memberId,
            name: s.name,
            color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
            ...(s.isLocal ? {isLocal: true} : {}),
          };
        });

        const distributionMode = room.lobbySettings.distributionMode ?? 'off';
        const challenge = room.lobbySettings.challenge
          ? normalizeChallengeSettings(room.lobbySettings.challenge)
          : undefined;
        if (
          (challenge?.enabled || Boolean(challenge?.strictReject)) &&
          challenge?.judgeMode === 'dictionary'
        ) {
          const dictWords = challenge.dictionaryId
            ? this.dictionaryService.getWordsSet(challenge.dictionaryId)
            : null;
          if (!dictWords) {
            return {
              ack: err(
                'BAD_REQUEST',
                'Selected dictionary is unavailable on the server. Choose another dictionary or switch Judge Off.',
              ),
            };
          }
          const dictMeta = this.dictionaryService.getMeta(challenge.dictionaryId!);
          if (dictMeta) {
            challenge.dictionaryMeta = dictMeta;
          }
        }
        const settings: GameSettings = {
          tileSet: room.lobbySettings.tileSet,
          timer: room.lobbySettings.timer,
          scorelessTurnLimit: room.lobbySettings.scorelessTurnLimit,
          overtimeWarning: room.lobbySettings.overtimeWarning ?? 'none',
          distributionMode,
          ...(challenge ? {challenge} : {}),
        };

        const startOutcome = startGameCommand(
          settings,
          players,
          intent.firstPlayerIndex ?? 0,
          nowMs,
          (max) => crypto.randomInt(0, max),
        );
        if (!startOutcome.ok) {
          return {ack: err(startOutcome.code, startOutcome.message)};
        }
        this.appendEvent(room, startOutcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'PLAY_MOVE': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress') {
          return {
            ack: err('WRONG_PHASE', 'Moves can only be submitted while game is in progress.'),
          };
        }
        const activePlayer = room.game.players[room.game.turnIndex];
        const canAct =
          actor.id === activePlayer.memberId &&
          (actor.role === 'player' || Boolean(activePlayer.isLocal));
        if (!canAct) {
          if (actor.role === 'player' || actor.isHost) {
            return {ack: err('NOT_YOUR_TURN', `It is ${activePlayer.name}'s turn.`)};
          }
          return {ack: err('FORBIDDEN', 'Spectators cannot submit moves.')};
        }
        const activeChallenge = room.game.settings.challenge
          ? normalizeChallengeSettings(room.game.settings.challenge)
          : null;
        let dictionaryWords: ReadonlySet<string> | undefined;
        if (activeChallenge?.judgeMode === 'dictionary' && activeChallenge.strictReject) {
          dictionaryWords = activeChallenge.dictionaryId
            ? (this.dictionaryService.getWordsSet(activeChallenge.dictionaryId) ?? undefined)
            : undefined;
          if (!dictionaryWords) {
            return {
              ack: err(
                'BAD_REQUEST',
                'Selected dictionary is unavailable on the server for strict move validation.',
              ),
            };
          }
        }
        const outcome = playMoveCommand(
          room.game,
          activePlayer.id,
          intent.tiles,
          actor.id,
          nowMs,
          dictionaryWords ? {dictionaryWords} : undefined,
        );
        if (!outcome.ok) {
          return {ack: err(outcome.code, outcome.message, outcome.details)};
        }
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'PASS': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress') {
          return {ack: err('WRONG_PHASE', 'Cannot pass in this phase.')};
        }
        const activePlayer = room.game.players[room.game.turnIndex];
        const canAct =
          actor.id === activePlayer.memberId &&
          (actor.role === 'player' || Boolean(activePlayer.isLocal));
        if (!canAct) {
          if (actor.role === 'player' || actor.isHost) {
            return {ack: err('NOT_YOUR_TURN', `It is ${activePlayer.name}'s turn.`)};
          }
          return {ack: err('FORBIDDEN', 'Spectators cannot pass.')};
        }
        const outcome = passCommand(room.game, activePlayer.id, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message, outcome.details)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'EXCHANGE': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress') {
          return {ack: err('WRONG_PHASE', 'Cannot exchange in this phase.')};
        }
        const activePlayer = room.game.players[room.game.turnIndex];
        const canAct =
          actor.id === activePlayer.memberId &&
          (actor.role === 'player' || Boolean(activePlayer.isLocal));
        if (!canAct) {
          if (actor.role === 'player' || actor.isHost) {
            return {ack: err('NOT_YOUR_TURN', `It is ${activePlayer.name}'s turn.`)};
          }
          return {ack: err('FORBIDDEN', 'Spectators cannot exchange.')};
        }
        const outcome = exchangeCommand(
          room.game,
          activePlayer.id,
          intent.tileCount,
          actor.id,
          nowMs,
          intent.symbols,
          (max) => crypto.randomInt(0, max),
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message, outcome.details)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'SET_RACK': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const isOwned = (p: PlayerInfo) =>
          p.memberId === actor.id && (actor.role === 'player' || Boolean(p.isLocal));
        let player: PlayerInfo | undefined;
        if (intent.playerId) {
          player = room.game.players.find((p) => p.id === intent.playerId);
          if (!player) {
            return {ack: err('BAD_REQUEST', 'Unknown player.')};
          }
          if (!isOwned(player)) {
            return {ack: err('FORBIDDEN', 'You can only update racks for your own seats.')};
          }
        } else {
          const active = room.game.players[room.game.turnIndex];
          player = active && isOwned(active) ? active : room.game.players.find((p) => isOwned(p));
          if (!player) {
            return {
              ack: err(
                'FORBIDDEN',
                actor.role !== 'player'
                  ? 'Only players have a personal rack.'
                  : 'You are not an active player in this game.',
              ),
            };
          }
        }
        const outcome = setRackCommand(room.game, player.id, intent.symbols, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'HOST_SET_RACK': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can edit player racks.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.settings.distributionMode === 'auto') {
          return {
            ack: err('BAD_REQUEST', 'Host rack editing is only enabled in Manual Rack mode.'),
          };
        }
        const targetPlayer = room.game.players.find((p) => p.id === intent.playerId);
        if (!targetPlayer) {
          return {ack: err('BAD_REQUEST', 'Player not found.')};
        }
        const outcome = hostSetRackCommand(
          room.game,
          intent.playerId,
          intent.symbols,
          actor.id,
          nowMs,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'REORDER_RACK': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress' && room.game.status !== 'paused') {
          return {ack: err('WRONG_PHASE', 'Racks can only be reordered during play.')};
        }
        if (!isStrictRackMode(room.game.settings.distributionMode)) {
          return {
            ack: err('BAD_REQUEST', 'Rack reordering requires Manual or Auto tile distribution.'),
          };
        }
        const isOwned = (p: PlayerInfo) =>
          p.memberId === actor.id && (actor.role === 'player' || Boolean(p.isLocal));
        let player: PlayerInfo | undefined;
        if (intent.playerId) {
          player = room.game.players.find((p) => p.id === intent.playerId);
          if (!player) {
            return {ack: err('BAD_REQUEST', 'Unknown player.')};
          }
          if (!isOwned(player)) {
            return {ack: err('FORBIDDEN', 'You can only reorder racks for your own seats.')};
          }
        } else {
          const active = room.game.players[room.game.turnIndex];
          player = active && isOwned(active) ? active : room.game.players.find((p) => isOwned(p));
          if (!player) {
            return {
              ack: err(
                'FORBIDDEN',
                actor.role !== 'player'
                  ? 'Only players have a personal rack.'
                  : 'You are not an active player in this game.',
              ),
            };
          }
        }
        if (!this.skipRateLimit) {
          if (!this.reorderLimiter.check(`reorder:${room.code}:${player.id}`, 5, 1000, nowMs)) {
            return {
              ack: err('RATE_LIMITED', 'Too many rack reorders. Limit is 5 per second.'),
            };
          }
        }
        const currentRack = room.game.racks?.[player.id] ?? [];
        const check = validateRackReorder(currentRack, intent.symbols, room.game.settings.tileSet);
        if (!check.ok) {
          return {ack: err('BAD_REQUEST', check.message)};
        }
        room.rackOrders.set(player.id, check.normalized);
        return {
          ack: ok(),
          rackOrderUpdate: {
            roomCode: room.code,
            playerId: player.id,
            ownerMemberId: actor.id,
            symbols: check.normalized,
          },
        };
      }

      case 'PAUSE': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can pause the game.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = pauseCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'RESUME': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can resume the game.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = resumeCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'UNDO': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can undo.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = undoCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'SKIP_TURN': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can skip a turn.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = skipTurnCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'ADJUST_SCORE': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can adjust scores.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = adjustScoreCommand(
          room.game,
          intent.playerId,
          intent.delta,
          intent.reason,
          actor.id,
          nowMs,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'ADJUST_TIME': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can adjust player time.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = adjustTimeCommand(
          room.game,
          intent.playerId,
          intent.remainingSeconds,
          actor.id,
          nowMs,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'ADJUST_MOVE': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can adjust moves.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = adjustMoveCommand(
          room.events,
          intent.targetSeq,
          intent.tiles,
          actor.id,
          nowMs,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message, outcome.details)};
        const nextEvents = [...outcome.updatedEvents, outcome.auditEvent];
        const nextVersion = room.version + 1;
        const tx = this.db.transaction(() => {
          const updateStmt = this.db.prepare(
            'UPDATE events SET json = ? WHERE room_code = ? AND seq = ?',
          );
          for (const mv of outcome.modifiedMoves) {
            updateStmt.run(JSON.stringify(mv), room.code, mv.seq);
          }
          this.db
            .prepare('INSERT INTO events (room_code, seq, json) VALUES (?, ?, ?)')
            .run(room.code, outcome.auditEvent.seq, JSON.stringify(outcome.auditEvent));
          this.persistRoomMeta(room, nextVersion, nowMs, room.lobbySettings);
        });
        tx();
        room.events = nextEvents;
        room.game = outcome.nextState;
        room.earlyEndingVote = undefined;
        room.rackOrders.clear();
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'RAISE_CHALLENGE': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const isControlled = (p: PlayerInfo) =>
          actor.id === p.memberId && (actor.role === 'player' || Boolean(p.isLocal));

        let challengerId: PlayerId | undefined;
        if (intent.challengerId) {
          const targetPlayer = room.game.players.find((p) => p.id === intent.challengerId);
          if (!targetPlayer) {
            return {ack: err('BAD_REQUEST', 'Unknown challenger.')};
          }
          if (!isControlled(targetPlayer)) {
            return {
              ack: err('FORBIDDEN', 'You can only raise a challenge from your own seat.'),
            };
          }
          challengerId = targetPlayer.id;
        } else {
          const active = room.game.players[room.game.turnIndex];
          const moverId = room.game.challengeWindow?.playerId;
          if (active && isControlled(active) && active.id !== moverId) {
            challengerId = active.id;
          } else {
            const firstOwned = room.game.players.find((p) => isControlled(p) && p.id !== moverId);
            if (firstOwned) {
              challengerId = firstOwned.id;
            } else {
              const controlsAny = room.game.players.some((p) => isControlled(p));
              if (!controlsAny) {
                return {ack: err('FORBIDDEN', 'Spectators cannot challenge moves.')};
              }
            }
          }
        }

        const challengeCfg = room.game.settings.challenge
          ? normalizeChallengeSettings(room.game.settings.challenge)
          : null;
        let dictionaryWords: Set<string> | undefined;
        if (challengeCfg?.enabled && challengeCfg.judgeMode === 'dictionary') {
          const loaded = challengeCfg.dictionaryId
            ? this.dictionaryService.getWordsSet(challengeCfg.dictionaryId)
            : null;
          if (!loaded) {
            return {
              ack: err('BAD_REQUEST', 'Active dictionary is not loaded on the server.'),
            };
          }
          dictionaryWords = loaded;
        }

        const outcome = raiseChallengeCommand(room.game, challengerId, actor.id, nowMs, {
          targetSeq: intent.targetSeq,
          wordIndices: intent.wordIndices,
          dictionaryWords,
          rng: (max) => crypto.randomInt(0, max),
        });
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message, outcome.details)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'RESOLVE_MANUAL_CHALLENGE': {
        if (!actor.isHost) {
          return {ack: err('FORBIDDEN', 'Only the host can rule on manual challenges.')};
        }
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const valid =
          intent.valid ?? (intent.wordValids ? intent.wordValids.every(Boolean) : true);
        const outcome = resolveManualChallengeCommand(
          room.game,
          valid,
          actor.id,
          nowMs,
          (max) => crypto.randomInt(0, max),
          intent.wordValids,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message, outcome.details)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'BEGIN_ENDING': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (intent.declaredBy) {
          const declaredPlayer = room.game.players.find((p) => p.id === intent.declaredBy);
          if (!declaredPlayer) {
            return {ack: err('BAD_REQUEST', 'Unknown finisher player.')};
          }
          const canDeclare =
            actor.id === declaredPlayer.memberId &&
            (actor.role === 'player' || Boolean(declaredPlayer.isLocal));
          if (!canDeclare) {
            return {ack: err('FORBIDDEN', 'You can only declare out of tiles for yourself.')};
          }
        } else if (!actor.isHost) {
          return {ack: err('FORBIDDEN', 'Only the host can end the game.')};
        }
        const outcome = beginEndingCommand(room.game, intent.declaredBy, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'PROPOSE_EARLY_ENDING': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress' && room.game.status !== 'paused') {
          return {ack: err('WRONG_PHASE', 'Early Ending can only be proposed during play.')};
        }
        const controlsPlayer = this.controlsAnyPlayer(room.game, actor);
        if (!controlsPlayer && !actor.isHost) {
          return {ack: err('FORBIDDEN', 'Spectators cannot propose Early Ending.')};
        }
        if (room.earlyEndingVote) {
          if (controlsPlayer && !room.earlyEndingVote.confirmedMemberIds.includes(actor.id)) {
            room.earlyEndingVote.confirmedMemberIds.push(actor.id);
          }
          if (!this.resolveEarlyEndingConsensus(room, actor.id, nowMs)) {
            this.touchRoom(room, nowMs);
          }
          return {ack: ok(), broadcastRoomCode: room.code};
        }
        const initialConfirmed = controlsPlayer ? [actor.id] : [];
        room.earlyEndingVote = {
          proposedByMemberId: actor.id,
          proposedByName: actor.name,
          confirmedMemberIds: initialConfirmed,
        };
        if (!this.resolveEarlyEndingConsensus(room, actor.id, nowMs)) {
          this.touchRoom(room, nowMs);
        }
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'VOTE_EARLY_ENDING': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        if (room.game.status !== 'in_progress' && room.game.status !== 'paused') {
          return {ack: err('WRONG_PHASE', 'Early Ending votes are only valid during play.')};
        }
        if (!room.earlyEndingVote) {
          return {ack: err('WRONG_PHASE', 'No Early Ending vote is currently active.')};
        }
        const controlsPlayer = this.controlsAnyPlayer(room.game, actor);
        const isProposer = actor.id === room.earlyEndingVote.proposedByMemberId;
        if (!controlsPlayer && !isProposer) {
          return {ack: err('FORBIDDEN', 'Spectators cannot vote on Early Ending.')};
        }
        if (!intent.accept) {
          room.earlyEndingVote = undefined;
          this.touchRoom(room, nowMs);
          return {ack: ok(), broadcastRoomCode: room.code};
        }
        if (controlsPlayer && !room.earlyEndingVote.confirmedMemberIds.includes(actor.id)) {
          room.earlyEndingVote.confirmedMemberIds.push(actor.id);
        }
        if (!this.resolveEarlyEndingConsensus(room, actor.id, nowMs)) {
          this.touchRoom(room, nowMs);
        }
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'CANCEL_ENDING': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can cancel ending.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = cancelEndingCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'SET_LEFTOVERS': {
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const targetPlayer = room.game.players.find((p) => p.id === intent.playerId);
        if (!targetPlayer) return {ack: err('BAD_REQUEST', 'Unknown player.')};
        const canSet =
          actor.id === targetPlayer.memberId &&
          (actor.role === 'player' || Boolean(targetPlayer.isLocal));
        if (!canSet) {
          return {ack: err('FORBIDDEN', 'You can only set your own leftover tiles.')};
        }
        const outcome = setLeftoversCommand(
          room.game,
          intent.playerId,
          intent.symbols,
          actor.id,
          nowMs,
        );
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        this.appendEvent(room, outcome.event, nowMs);
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'FINALIZE': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can finalize scores.')};
        if (!room.game) return {ack: err('WRONG_PHASE', 'Game has not started.')};
        const outcome = finalizeCommand(room.game, actor.id, nowMs);
        if (!outcome.ok) return {ack: err(outcome.code, outcome.message)};
        for (const event of outcome.events) {
          this.appendEvent(room, event, nowMs);
        }
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'KICK': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can kick members.')};
        if (intent.memberId === actor.id)
          return {ack: err('BAD_REQUEST', 'Host cannot kick themselves.')};
        const target = room.members.find((m) => m.id === intent.memberId);
        if (!target) return {ack: err('BAD_REQUEST', 'Member not found.')};
        if (room.game !== null && room.game.status !== 'finished' && target.role === 'player') {
          return {ack: err('WRONG_PHASE', 'Cannot kick an active player during a game.')};
        }
        const nextTurnOrder = room.lobbySettings.turnOrder.filter((id) => id !== intent.memberId);
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          turnOrder: nextTurnOrder,
        };
        const nextVersion = room.version + 1;

        const tx = this.db.transaction(() => {
          this.db
            .prepare('DELETE FROM members WHERE room_code = ? AND member_id = ?')
            .run(room.code, intent.memberId);
          this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
        });
        tx();

        room.members = room.members.filter((m) => m.id !== intent.memberId);
        room.lobbySettings = nextSettings;
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {
          ack: ok(),
          broadcastRoomCode: room.code,
          kickedMember: {roomCode: room.code, memberId: intent.memberId},
        };
      }

      case 'TRANSFER_HOST': {
        if (!actor.isHost)
          return {ack: err('FORBIDDEN', 'Only the host can transfer host rights.')};
        if (intent.memberId === actor.id)
          return {ack: err('BAD_REQUEST', 'You are already the host.')};
        const target = room.members.find((m) => m.id === intent.memberId);
        if (!target) return {ack: err('BAD_REQUEST', 'Member not found.')};
        const existingLocal = room.lobbySettings.localPlayers ?? [];
        const nextSettings: LobbySettings =
          existingLocal.length > 0
            ? {
                ...room.lobbySettings,
                localPlayers: existingLocal.map((lp) => ({
                  ...lp,
                  controllerMemberId: target.id,
                })),
              }
            : room.lobbySettings;
        const nextVersion = room.version + 1;
        const tx = this.db.transaction(() => {
          this.db
            .prepare('UPDATE members SET is_host = 0 WHERE room_code = ? AND member_id = ?')
            .run(room.code, actor.id);
          this.db
            .prepare('UPDATE members SET is_host = 1 WHERE room_code = ? AND member_id = ?')
            .run(room.code, target.id);
          this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
        });
        tx();
        actor.isHost = false;
        target.isHost = true;
        room.lobbySettings = nextSettings;
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'REMATCH': {
        if (!actor.isHost) return {ack: err('FORBIDDEN', 'Only the host can start a rematch.')};
        if (!room.game || room.game.status !== 'finished') {
          return {ack: err('WRONG_PHASE', 'Rematch is only available after a game finishes.')};
        }
        const currentHostId = room.members.find((m) => m.isHost)?.id ?? actor.id;
        const prevSettings = room.game.settings;
        const prevPlayers = room.game.players.map((p) =>
          p.isLocal ? {...p, memberId: currentHostId} : p,
        );
        const startOutcome = startGameCommand(prevSettings, prevPlayers, 0, nowMs, (max) =>
          crypto.randomInt(0, max),
        );
        if (!startOutcome.ok) {
          return {ack: err(startOutcome.code, startOutcome.message)};
        }
        const startEv = startOutcome.event;
        const nextEvents = [startEv];
        const nextGame = foldEvents(nextEvents);
        const nextVersion = room.version + 1;
        const tx = this.db.transaction(() => {
          this.db.prepare('DELETE FROM events WHERE room_code = ?').run(room.code);
          this.db
            .prepare('INSERT INTO events (room_code, seq, json) VALUES (?, ?, ?)')
            .run(room.code, startEv.seq, JSON.stringify(startEv));
          this.persistRoomMeta(room, nextVersion, nowMs, room.lobbySettings);
        });
        tx();
        room.events = nextEvents;
        room.game = nextGame;
        room.earlyEndingVote = undefined;
        room.rackOrders.clear();
        room.recentIntents.clear();
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'BACK_TO_LOBBY': {
        if (!actor.isHost) {
          return {ack: err('FORBIDDEN', 'Only the host can return to the lobby.')};
        }
        if (!room.game) {
          return {
            ack: err('WRONG_PHASE', 'No active or finished game to exit from.'),
          };
        }
        const nextVersion = room.version + 1;
        const tx = this.db.transaction(() => {
          this.db.prepare('DELETE FROM events WHERE room_code = ?').run(room.code);
          this.persistRoomMeta(room, nextVersion, nowMs, room.lobbySettings);
        });
        tx();
        room.events = [];
        room.game = null;
        room.earlyEndingVote = undefined;
        room.rackOrders.clear();
        room.recentIntents.clear();
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {ack: ok(), broadcastRoomCode: room.code};
      }

      case 'LEAVE_ROOM': {
        const remainingMembers = room.members.filter((m) => m.id !== actor.id);
        if (remainingMembers.length === 0) {
          const tx = this.db.transaction(() => {
            this.db.prepare('DELETE FROM events WHERE room_code = ?').run(room.code);
            this.db.prepare('DELETE FROM members WHERE room_code = ?').run(room.code);
            this.db.prepare('DELETE FROM rooms WHERE code = ?').run(room.code);
          });
          tx();
          this.rooms.delete(room.code);
          return {
            ack: ok(),
            leftMember: {roomCode: room.code, memberId: actor.id},
          };
        }

        const nextHost = actor.isHost
          ? (remainingMembers.find((m) => m.connected && m.role === 'player') ??
            remainingMembers.find((m) => m.connected) ??
            remainingMembers.find((m) => m.role === 'player') ??
            remainingMembers[0])
          : undefined;

        const existingLocal = room.lobbySettings.localPlayers ?? [];
        const nextTurnOrder = room.lobbySettings.turnOrder.filter((id) => id !== actor.id);
        const nextSettings: LobbySettings = {
          ...room.lobbySettings,
          turnOrder: nextTurnOrder,
          ...(nextHost && existingLocal.length > 0
            ? {
                localPlayers: existingLocal.map((lp) => ({
                  ...lp,
                  controllerMemberId:
                    lp.controllerMemberId === actor.id ? nextHost.id : lp.controllerMemberId,
                })),
              }
            : {}),
        };

        const alreadyAbandoned = new Set(room.game?.abandonedPlayerIds ?? []);
        const ownedSeatIds =
          room.game && room.game.status !== 'finished'
            ? room.game.players
                .filter((p) => p.memberId === actor.id && !alreadyAbandoned.has(p.id))
                .map((p) => p.id)
            : [];

        let abandonEvent: GameEvent | null = null;
        let nextEvents = room.events;
        let nextGame = room.game;
        if (room.game && ownedSeatIds.length > 0) {
          const outcome = abandonCommand(room.game, ownedSeatIds, actor.id, nowMs);
          if (!outcome.ok) {
            return {ack: err(outcome.code, outcome.message)};
          }
          abandonEvent = outcome.event;
          nextEvents = [...room.events, abandonEvent];
          nextGame = foldEvents(nextEvents);
        }

        const nextVersion = room.version + 1;
        const tx = this.db.transaction(() => {
          this.db
            .prepare('DELETE FROM members WHERE room_code = ? AND member_id = ?')
            .run(room.code, actor.id);
          if (nextHost) {
            this.db
              .prepare('UPDATE members SET is_host = 1 WHERE room_code = ? AND member_id = ?')
              .run(room.code, nextHost.id);
          }
          if (abandonEvent) {
            this.db
              .prepare('INSERT INTO events (room_code, seq, json) VALUES (?, ?, ?)')
              .run(room.code, abandonEvent.seq, JSON.stringify(abandonEvent));
          }
          this.persistRoomMeta(room, nextVersion, nowMs, nextSettings);
        });
        tx();

        actor.isHost = false;
        if (nextHost) {
          nextHost.isHost = true;
        }
        room.members = remainingMembers;
        room.lobbySettings = nextSettings;
        if (abandonEvent) {
          for (const pid of ownedSeatIds) {
            room.rackOrders.delete(pid);
          }
          if (!nextGame?.racks) {
            room.rackOrders.clear();
          }
          room.events = nextEvents;
          room.game = nextGame;
          room.earlyEndingVote = undefined;
        } else if (
          room.earlyEndingVote &&
          room.game &&
          (room.game.status === 'in_progress' || room.game.status === 'paused')
        ) {
          room.earlyEndingVote = {
            ...room.earlyEndingVote,
            confirmedMemberIds: room.earlyEndingVote.confirmedMemberIds.filter(
              (id) => id !== actor.id,
            ),
          };
          this.resolveEarlyEndingConsensus(
            room,
            room.earlyEndingVote.proposedByMemberId === actor.id
              ? (nextHost?.id ?? remainingMembers[0]!.id)
              : room.earlyEndingVote.proposedByMemberId,
            nowMs,
          );
        }
        room.version = nextVersion;
        room.updatedAt = nowMs;
        return {
          ack: ok(),
          broadcastRoomCode: room.code,
          leftMember: {roomCode: room.code, memberId: actor.id},
        };
      }

      default:
        return {ack: err('BAD_REQUEST', 'Unsupported intent.')};
    }
  }
}
