export type PlayerId = string;
export type MemberId = string;

export interface Coord {
  r: number;
  c: number;
}

export type Premium = 'DL' | 'TL' | 'DW' | 'TW';

export interface BoardLayout {
  size: number;
  center: Coord;
  premiums: Record<string, Premium>;
}

export interface BoardTile {
  symbol: string;
  blank: boolean;
  points: number;
  moveSeq: number;
  playerId: PlayerId;
}

export type Board = (BoardTile | null)[][];

export type Direction = 'ltr' | 'rtl';

export interface TileDefinition {
  symbol: string;
  count: number;
  points: number;
}

export interface TileSet {
  id: string;
  name: string;
  version: 1;
  builtIn?: boolean;
  locale: string;
  direction: Direction;
  tiles: TileDefinition[];
  blanks: number;
  rackSize: number;
  bingoBonus: number;
}

export interface TileSetSummary {
  id: string;
  name: string;
  locale: string;
  direction: Direction;
  tileCount: number;
  totalPoints: number;
  blanks: number;
  rackSize: number;
  bingoBonus: number;
  builtIn: boolean;
  revision: number;
  createdAt: number;
  updatedAt: number;
  canEdit: boolean;
}

export interface TileSetRecord extends TileSet {
  revision: number;
  createdAt: number;
  updatedAt: number;
  canEdit: boolean;
}

export type TimerMode = 'none' | 'chess' | 'fixed';

export interface TimerSettings {
  mode: TimerMode;
  seconds: number;
  penaltyPerMinute: number;
  maxOvertimeSeconds: number;
}

export interface ClockState {
  banks: Record<PlayerId, number>;
  turnStartedAtMs: number | null;
  carrySeconds: number;
  cumulativeOvertime: Record<PlayerId, number>;
  fixedOverrides?: Record<PlayerId, number>;
}

export interface PlayerInfo {
  id: PlayerId;
  memberId: MemberId;
  name: string;
  color: string;
  isLocal?: boolean;
}

export type DistributionMode = 'off' | 'manual' | 'auto';

export type ChallengerScope = 'next_player' | 'any_opponent';
export type ChallengeWindowMode = 'action' | 'countdown';
export type ChallengeJudgeMode = 'dictionary' | 'manual';
export type ChallengePreset = 'double' | 'single' | 'penalty_5' | 'custom';

export interface ChallengeRules {
  validChallengerPts: number;
  validChallengerBurn: boolean;
  validChallengedPts: number;
  invalidChallengerPts: number;
  invalidChallengedPts: number;
  validChallengerPerWord?: boolean;
  validChallengedPerWord?: boolean;
  invalidChallengerPerWord?: boolean;
  invalidChallengedPerWord?: boolean;
}

export interface DictionaryMeta {
  id: string;
  name: string;
  locale: string;
  wordCount: number;
  builtIn: boolean;
}

export interface DictionarySummary extends DictionaryMeta {
  createdAt: number;
  updatedAt: number;
  canDelete: boolean;
  cachedLocally?: boolean;
}

export interface ChallengeSettings {
  enabled: boolean;
  challengerScope: ChallengerScope;
  windowMode: ChallengeWindowMode;
  windowSeconds: number;
  judgeMode: ChallengeJudgeMode;
  strictReject?: boolean;
  dictionaryId?: string;
  dictionaryMeta?: DictionaryMeta;
  preset: ChallengePreset;
  rules: ChallengeRules;
}

export interface ChallengeWordResult {
  text: string;
  valid: boolean;
}

export interface ChallengeWindowState {
  targetSeq: number;
  playerId: PlayerId;
  words: ScoredWord[];
  score: number;
  openedAtMs: number;
  expiresAtMs: number | null;
  pausedRemainingMs: number | null;
}

export interface PendingChallengeState {
  targetSeq: number;
  challengerId: PlayerId;
  challengedPlayerId: PlayerId;
  words: ScoredWord[];
  raisedAtMs: number;
  preChallengeStatus: 'in_progress' | 'ending';
}

export interface ChallengeResolutionSummary {
  seq: number;
  targetSeq: number;
  challengerId: PlayerId;
  challengedPlayerId: PlayerId;
  mode: ChallengeJudgeMode;
  wordResults?: ChallengeWordResult[];
  succeeded: boolean;
  challengerDelta: number;
  challengedDelta: number;
  challengerTurnBurned: boolean;
  activeTurnEnded: boolean;
  queuedBurn: boolean;
  autoBurnedPlayerIds: PlayerId[];
  atMs: number;
}

export interface GameSettings {
  tileSet: TileSet;
  timer: TimerSettings;
  scorelessTurnLimit: number;
  overtimeWarning?: 'none' | 'anyone' | 'everyone';
  trackTiles?: boolean;
  distributionMode?: DistributionMode;
  challenge?: ChallengeSettings;
}

export type GameStatus = 'lobby' | 'in_progress' | 'paused' | 'ending' | 'finished';

export interface PlacedTile {
  r: number;
  c: number;
  symbol: string;
  blank: boolean;
}

export interface ScoredWord {
  text: string;
  cells: Coord[];
  score: number;
}

export type MoveErrorCode =
  | 'NO_TILES'
  | 'TOO_MANY_TILES'
  | 'OUT_OF_BOUNDS'
  | 'DUPLICATE_CELL'
  | 'OCCUPIED'
  | 'UNKNOWN_SYMBOL'
  | 'NOT_IN_LINE'
  | 'GAP'
  | 'SINGLE_TILE_FIRST_MOVE'
  | 'CENTER_REQUIRED'
  | 'NOT_CONNECTED'
  | 'NO_WORD_FORMED'
  | 'INVALID_WORD';

export type MoveWarningCode = 'SYMBOL_OVER_COUNT' | 'BLANK_OVER_COUNT';

export interface MoveWarning {
  code: MoveWarningCode;
  symbol?: string;
  message: string;
}

export interface ScoredMove {
  words: ScoredWord[];
  bingo: boolean;
  total: number;
  warnings: MoveWarning[];
}

export type GameEvent =
  | {
      seq: number;
      atMs: number;
      type: 'START';
      settings: GameSettings;
      players: PlayerInfo[];
      firstPlayerIndex: number;
      bagOrder?: string[];
    }
  | {
      seq: number;
      atMs: number;
      type: 'MOVE';
      playerId: PlayerId;
      tiles: PlacedTile[];
      words: ScoredWord[];
      score: number;
      bingo: boolean;
      drawn?: string[];
      elapsedSeconds: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'PASS';
      playerId: PlayerId;
      elapsedSeconds: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'EXCHANGE';
      playerId: PlayerId;
      tileCount?: number;
      symbols?: string[];
      drawn?: string[];
      nextBagOrder?: string[];
      elapsedSeconds: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'SKIP_TURN';
      playerId: PlayerId;
      elapsedSeconds: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'ADJUST';
      playerId: PlayerId;
      delta: number;
      reason: string;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'UNDO';
      targetSeq: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'PAUSE' | 'RESUME';
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'BEGIN_ENDING';
      declaredBy?: PlayerId;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'CANCEL_ENDING';
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'SET_LEFTOVERS';
      playerId: PlayerId;
      symbols: string[];
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'SET_RACK';
      playerId: PlayerId;
      symbols: string[];
      tileCount?: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'HOST_SET_RACK';
      playerId: PlayerId;
      symbols: string[];
      tileCount?: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'ADJUST_TIME';
      playerId: PlayerId;
      remainingSeconds: number;
      previousRemainingSeconds: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'ADJUST_MOVE';
      targetSeq: number;
      playerId: PlayerId;
      previousWords: string[];
      newWords: string[];
      previousScore: number;
      newScore: number;
      cleared?: boolean;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'CHALLENGE_RAISED';
      targetSeq: number;
      challengerId: PlayerId;
      challengedPlayerId: PlayerId;
      wordIndices?: number[];
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'CHALLENGE_RESOLVED';
      targetSeq: number;
      challengerId: PlayerId;
      challengedPlayerId: PlayerId;
      mode: ChallengeJudgeMode;
      wordResults?: ChallengeWordResult[];
      succeeded: boolean;
      challengerDelta: number;
      challengedDelta: number;
      challengerTurnBurned: boolean;
      nextBagOrder?: string[];
      elapsedSeconds?: number;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'ABANDON';
      playerIds: PlayerId[];
      forfeit?: boolean;
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'ENDGAME_ADJUSTMENTS';
      adjustments: {
        playerId: PlayerId;
        leftoverDeduction: number;
        finisherBonus: number;
        overtimePenalty: number;
        netAdjustment: number;
      }[];
      ranking: PlayerRanking[];
      byMemberId: MemberId;
    }
  | {
      seq: number;
      atMs: number;
      type: 'FINALIZE';
      timerPenalties?: Record<PlayerId, number>;
      byMemberId: MemberId;
    };

export interface PlayerRanking {
  playerId: PlayerId;
  score: number;
  rank: number;
  leftoverPoints: number;
  finisherBonus: number;
  forfeited?: boolean;
}

export interface GameState {
  status: GameStatus;
  settings: GameSettings;
  players: PlayerInfo[];
  board: Board;
  scores: Record<PlayerId, number>;
  turnIndex: number;
  turnNumber: number;
  consecutiveScoreless: number;
  clock: ClockState;
  events: GameEvent[];
  undoneSeqs: number[];
  lastMoveSeq: number | null;
  bag?: string[];
  racks?: Record<PlayerId, string[]>;
  myRack?: string[];
  myRacks?: Record<PlayerId, string[]>;
  rackCounts?: Record<PlayerId, number>;
  unseenCounts?: Record<string, number>;
  allRacks?: Record<PlayerId, string[]>;
  bagCounts?: Record<string, number>;
  bagTotal?: number;
  challengeWindow?: ChallengeWindowState | null;
  pendingChallenge?: PendingChallengeState | null;
  queuedTurnBurns?: Record<PlayerId, number>;
  retractedMoveSeqs?: number[];
  lastChallengeOutcome?: ChallengeResolutionSummary | null;
  abandonedPlayerIds?: PlayerId[];
  forfeitedPlayerIds?: PlayerId[];
  ending?: {
    finisherId?: PlayerId;
    leftovers: Record<PlayerId, string[]>;
  };
  result?: {
    ranking: PlayerRanking[];
  };
}

export interface Member {
  id: MemberId;
  name: string;
  role: 'player' | 'spectator';
  isHost: boolean;
  connected: boolean;
}

export interface LobbyLocalPlayer {
  id: PlayerId;
  name: string;
  controllerMemberId: MemberId;
}

export interface LobbySettings {
  tileSet: TileSet;
  timer: TimerSettings;
  scorelessTurnLimit: number;
  turnOrder: string[];
  distributionMode?: DistributionMode;
  overtimeWarning?: 'none' | 'anyone' | 'everyone';
  localPlayers?: LobbyLocalPlayer[];
  lobbyPreset?: 'tournament' | 'custom';
  challenge?: ChallengeSettings;
}
