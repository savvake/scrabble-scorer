export type ProtocolErrorCode =
  | 'BAD_REQUEST'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NAME_TAKEN'
  | 'FORBIDDEN'
  | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN'
  | 'INVALID_MOVE'
  | 'RATE_LIMITED'
  | 'NOT_ENOUGH_PLAYERS'
  | 'NOTHING_TO_UNDO';

export interface AckSuccess<T = unknown> {
  ok: true;
  data?: T;
}

export interface AckError {
  ok: false;
  code: ProtocolErrorCode;
  message: string;
  details?: string;
}

export type AckResponse<T = unknown> = AckSuccess<T> | AckError;
