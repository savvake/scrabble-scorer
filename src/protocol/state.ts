import type {GameState, LobbySettings, Member, MemberId, PlayerId} from '../engine/types.ts';

export interface RackOrderUpdate {
  playerId: PlayerId;
  symbols: string[];
}

export interface EarlyEndingVoteState {
  proposedByMemberId: MemberId;
  proposedByName: string;
  eligibleMemberIds: MemberId[];
  confirmedMemberIds: MemberId[];
}

export interface RoomStateSnapshot {
  version: number;
  serverNowMs: number;
  roomCode: string;
  me: {
    memberId: MemberId;
    role: 'player' | 'spectator';
    isHost: boolean;
  };
  members: Member[];
  game: GameState | null;
  lobbySettings: LobbySettings;
  earlyEndingVote?: EarlyEndingVoteState;
}

export interface CreateRoomAckData {
  roomCode: string;
  sessionToken: string;
  memberId: MemberId;
}

export interface JoinRoomAckData {
  roomCode: string;
  sessionToken: string;
  memberId: MemberId;
}

export interface RoomPublicInfo {
  code: string;
  phase: 'lobby' | 'in_progress' | 'paused' | 'ending' | 'finished';
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
  maxSpectators: number;
  canJoinAsPlayer: boolean;
  canJoinAsSpectator: boolean;
}

