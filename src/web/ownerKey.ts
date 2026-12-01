import type {GameEvent, GameSettings, LobbySettings, PlayerInfo} from '../engine/types.ts';

const OWNER_KEY_STORAGE = 'scrabble.ownerKey.v1';
const ROOM_SESSION_STORAGE = 'scrabble.session.v1';
const LOCAL_GAME_STORAGE = 'scrabble.localGame.v1';
const LOCAL_LOBBY_STORAGE = 'scrabble.localLobby.v1';

export interface StoredRoomSession {
  roomCode: string;
  sessionToken: string;
  memberId?: string;
}

export interface StoredLocalGame {
  settings: GameSettings;
  players: PlayerInfo[];
  events: GameEvent[];
}

export interface StoredLocalLobby {
  lobbySettings: LobbySettings;
}

export function getOrCreateOwnerKey(): string {
  try {
    const existing = window.localStorage.getItem(OWNER_KEY_STORAGE);
    if (existing && existing.length >= 16) return existing;
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(OWNER_KEY_STORAGE, hex);
    return hex;
  } catch {
    return 'fallback-ephemeral-owner-key';
  }
}

export function loadRoomSession(): StoredRoomSession | null {
  try {
    const raw = window.localStorage.getItem(ROOM_SESSION_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRoomSession;
    if (parsed && typeof parsed.roomCode === 'string' && typeof parsed.sessionToken === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveRoomSession(session: StoredRoomSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(ROOM_SESSION_STORAGE);
    } else {
      window.localStorage.setItem(ROOM_SESSION_STORAGE, JSON.stringify(session));
    }
  } catch {
    // ignore storage failures
  }
}

export function loadLocalGame(): StoredLocalGame | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_GAME_STORAGE);
    if (!raw) return null;
    return JSON.parse(raw) as StoredLocalGame;
  } catch {
    return null;
  }
}

export function saveLocalGame(data: StoredLocalGame | null): void {
  try {
    if (!data) {
      window.localStorage.removeItem(LOCAL_GAME_STORAGE);
    } else {
      window.localStorage.setItem(LOCAL_GAME_STORAGE, JSON.stringify(data));
    }
  } catch {
    // ignore storage failures
  }
}

export function loadLocalLobby(): StoredLocalLobby | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_LOBBY_STORAGE);
    if (!raw) return null;
    return JSON.parse(raw) as StoredLocalLobby;
  } catch {
    return null;
  }
}

export function saveLocalLobby(data: StoredLocalLobby | null): void {
  try {
    if (!data) {
      window.localStorage.removeItem(LOCAL_LOBBY_STORAGE);
    } else {
      window.localStorage.setItem(LOCAL_LOBBY_STORAGE, JSON.stringify(data));
    }
  } catch {
    // ignore storage failures
  }
}
