import type {Server as HttpServer} from 'http';
import {Server as SocketIOServer, type Socket} from 'socket.io';
import {IntentSchema} from '../protocol/intents.ts';
import type {AckResponse} from '../protocol/errors.ts';
import type {RackOrderUpdate} from '../protocol/state.ts';
import {SlidingWindowLimiter} from './rateLimit.ts';
import {RoomManager, type SocketSession} from './rooms.ts';

export interface SocketServerHandle {
  io: SocketIOServer;
  emitRoomClosed: (roomCode: string, reason?: string) => void;
  close?: () => void;
}

export function attachSocketServer(
  httpServer: HttpServer,
  roomManager: RoomManager,
  options: {skipRateLimit?: boolean} = {},
): SocketServerHandle {
  const io = new SocketIOServer(httpServer, {
    cors: undefined,
    maxHttpBufferSize: 64 * 1024,
  });

  const intentLimiter = new SlidingWindowLimiter();
  const socketToSession = new Map<string, SocketSession>();

  const broadcastRoomState = (roomCode: string) => {
    const nowMs = Date.now();
    for (const [socketId, sess] of socketToSession.entries()) {
      if (sess.roomCode !== roomCode || !sess.memberId) continue;
      const snapshot = roomManager.getSnapshotForMember(roomCode, sess.memberId, nowMs);
      if (snapshot) {
        io.to(socketId).emit('state', snapshot);
      }
    }
  };

  const broadcastRackOrder = (update: {
    roomCode: string;
    playerId: string;
    ownerMemberId: string;
    symbols: string[];
  }) => {
    const payload: RackOrderUpdate = {
      playerId: update.playerId,
      symbols: update.symbols,
    };
    for (const [socketId, sess] of socketToSession.entries()) {
      if (sess.roomCode !== update.roomCode || !sess.memberId) continue;
      const isOwner = sess.memberId === update.ownerMemberId;
      const isSpectator = roomManager.getMemberRole(update.roomCode, sess.memberId) === 'spectator';
      if (isOwner || isSpectator) {
        io.to(socketId).emit('rack_order', payload);
      }
    }
  };

  const kickMemberSockets = (roomCode: string, memberId: string) => {
    for (const [socketId, sess] of socketToSession.entries()) {
      if (sess.roomCode === roomCode && sess.memberId === memberId) {
        io.to(socketId).emit('kicked', {reason: 'You were removed from the room by the host.'});
        sess.roomCode = null;
        sess.memberId = null;
      }
    }
  };

  const emitRoomClosed = (roomCode: string, reason = 'Room expired due to inactivity.') => {
    for (const [socketId, sess] of socketToSession.entries()) {
      if (sess.roomCode === roomCode) {
        io.to(socketId).emit('room_closed', {roomCode, reason});
        sess.roomCode = null;
        sess.memberId = null;
      }
    }
  };

  io.on('connection', (socket: Socket) => {
    const ip = socket.handshake.address || 'unknown';
    const session: SocketSession = {roomCode: null, memberId: null, ip};
    socketToSession.set(socket.id, session);

    // Automatic resume from handshake auth
    const auth = socket.handshake.auth as {roomCode?: string; sessionToken?: string} | undefined;
    if (auth?.roomCode && auth?.sessionToken) {
      const res = roomManager.handleIntent(session, {
        type: 'RESUME_SESSION',
        code: auth.roomCode,
        sessionToken: auth.sessionToken,
      });
      if (res.ack.ok && res.sessionUpdate) {
        session.roomCode = res.sessionUpdate.roomCode;
        session.memberId = res.sessionUpdate.memberId;
        broadcastRoomState(session.roomCode);
      }
    }

    socket.on('intent', (rawPayload: unknown, ackCb?: (res: AckResponse) => void) => {
      const reply = (res: AckResponse) => {
        if (typeof ackCb === 'function') ackCb(res);
      };

      if (!options.skipRateLimit) {
        if (!intentLimiter.check(`socket:${socket.id}`, 10, 1000)) {
          reply({
            ok: false,
            code: 'RATE_LIMITED',
            message: 'Too many actions sent too quickly. Slow down slightly.',
          });
          return;
        }
      }

      const parsed = IntentSchema.safeParse(rawPayload);
      if (!parsed.success) {
        reply({
          ok: false,
          code: 'BAD_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid request payload.',
        });
        return;
      }

      const result = roomManager.handleIntent(session, parsed.data, Date.now());
      if (result.sessionUpdate) {
        session.roomCode = result.sessionUpdate.roomCode;
        session.memberId = result.sessionUpdate.memberId;
      }

      reply(result.ack);

      if (result.kickedMember) {
        kickMemberSockets(result.kickedMember.roomCode, result.kickedMember.memberId);
      }
      if (result.leftMember) {
        for (const sess of socketToSession.values()) {
          if (
            sess.roomCode === result.leftMember.roomCode &&
            sess.memberId === result.leftMember.memberId
          ) {
            sess.roomCode = null;
            sess.memberId = null;
          }
        }
      }
      if (result.broadcastRoomCode) {
        broadcastRoomState(result.broadcastRoomCode);
      }
      if (result.rackOrderUpdate) {
        broadcastRackOrder(result.rackOrderUpdate);
      }
    });

    socket.on('disconnect', () => {
      const sess = socketToSession.get(socket.id);
      socketToSession.delete(socket.id);
      if (sess?.roomCode && sess.memberId) {
        // Check if this member has another open socket before marking disconnected
        let stillConnected = false;
        for (const other of socketToSession.values()) {
          if (other.roomCode === sess.roomCode && other.memberId === sess.memberId) {
            stillConnected = true;
            break;
          }
        }
        if (!stillConnected) {
          if (roomManager.markDisconnected(sess.roomCode, sess.memberId)) {
            broadcastRoomState(sess.roomCode);
          }
        }
      }
    });
  });

  const forfeitInterval = setInterval(() => {
    const updatedCodes = roomManager.checkOvertimeForfeits();
    for (const code of updatedCodes) {
      broadcastRoomState(code);
    }
  }, 1000);
  forfeitInterval.unref();

  return {
    io,
    emitRoomClosed,
    close: () => {
      clearInterval(forfeitInterval);
    },
  };
}
