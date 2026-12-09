import {io, type Socket} from 'socket.io-client';
import type {AckResponse} from '../../protocol/errors.ts';
import type {ClientIntent} from '../../protocol/intents.ts';
import type {RackOrderUpdate, RoomStateSnapshot} from '../../protocol/state.ts';
import {loadRoomSession} from '../ownerKey.ts';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

class SocketClient {
  private socket: Socket | null = null;
  private suppressHandshakeAuth = false;
  private onStateCb: ((snap: RoomStateSnapshot) => void) | null = null;
  private onRackOrderCb: ((update: RackOrderUpdate) => void) | null = null;
  private onStatusCb: ((status: ConnectionStatus) => void) | null = null;
  private onKickedCb: ((reason: string) => void) | null = null;
  private onRoomClosedCb: ((reason: string) => void) | null = null;

  setSuppressHandshakeAuth(suppress: boolean): void {
    this.suppressHandshakeAuth = suppress;
  }

  ensureConnected(): Socket {
    if (this.socket) return this.socket;

    this.onStatusCb?.('connecting');

    const socket = io({
      transports: ['websocket', 'polling'],
      auth: (cb) => {
        if (this.suppressHandshakeAuth) {
          cb({});
          return;
        }
        const stored = loadRoomSession();
        cb(stored ? {roomCode: stored.roomCode, sessionToken: stored.sessionToken} : {});
      },
    });

    socket.on('connect', () => {
      this.onStatusCb?.('connected');
    });

    socket.on('disconnect', () => {
      this.onStatusCb?.('reconnecting');
    });

    socket.io.on('reconnect_attempt', () => {
      this.onStatusCb?.('reconnecting');
    });

    socket.on('state', (snap: RoomStateSnapshot) => {
      this.onStateCb?.(snap);
    });

    socket.on('rack_order', (update: RackOrderUpdate) => {
      this.onRackOrderCb?.(update);
    });

    socket.on('kicked', (payload: {reason?: string}) => {
      this.onKickedCb?.(payload?.reason ?? 'You were removed from the room.');
    });

    socket.on('room_closed', (payload: {reason?: string}) => {
      this.onRoomClosedCb?.(payload?.reason ?? 'This room has closed.');
    });

    this.socket = socket;
    return socket;
  }

  subscribe(handlers: {
    onState: (snap: RoomStateSnapshot) => void;
    onRackOrder?: (update: RackOrderUpdate) => void;
    onStatus: (status: ConnectionStatus) => void;
    onKicked: (reason: string) => void;
    onRoomClosed?: (reason: string) => void;
  }): void {
    this.onStateCb = handlers.onState;
    this.onRackOrderCb = handlers.onRackOrder ?? null;
    this.onStatusCb = handlers.onStatus;
    this.onKickedCb = handlers.onKicked;
    this.onRoomClosedCb = handlers.onRoomClosed ?? null;
  }

  emitIntent<T = Record<string, unknown>>(intent: ClientIntent): Promise<AckResponse<T>> {
    const socket = this.ensureConnected();
    const withId = {
      ...intent,
      clientIntentId:
        intent.clientIntentId ??
        (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`),
    };

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve({
          ok: false,
          code: 'RATE_LIMITED',
          message: 'Request timed out. Check your connection.',
        });
      }, 8000);

      socket.emit('intent', withId, (res: AckResponse<T>) => {
        clearTimeout(timeout);
        resolve(res);
      });
    });
  }

  isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.onStatusCb?.('disconnected');
    }
  }
}

export const socketClient = new SocketClient();
