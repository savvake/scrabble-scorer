import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, describe, expect, it} from 'vitest';
import {io as ioClient, type Socket} from 'socket.io-client';
import type {AckResponse} from '../../src/protocol/errors.ts';
import type {RoomStateSnapshot} from '../../src/protocol/state.ts';
import {createServerApp, type ServerAppInstance} from '../../src/server/app.ts';

function emitIntent<T = Record<string, unknown>>(
  socket: Socket,
  payload: unknown,
): Promise<AckResponse<T>> {
  return new Promise((resolve) => {
    socket.emit('intent', payload, (res: AckResponse<T>) => resolve(res));
  });
}

function waitForState(
  socket: Socket,
  predicate: (s: RoomStateSnapshot) => boolean,
): Promise<RoomStateSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('state', onState);
      reject(new Error('Timed out waiting for state'));
    }, 3000);
    const onState = (snap: RoomStateSnapshot) => {
      if (predicate(snap)) {
        clearTimeout(timer);
        socket.off('state', onState);
        resolve(snap);
      }
    };
    socket.on('state', onState);
  });
}

describe('SPEC 9.5 Server Restart Event-Log Recovery', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('recovers identical game state from SQLite event log after server restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-persist-'));
    const dbFile = path.join(tmpDir, 'persist.db');

    let server: ServerAppInstance = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    let port = (server.httpServer.address() as {port: number}).port;

    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const s1 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    const s2 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await Promise.all([
      new Promise<void>((r) => s1.on('connect', () => r())),
      new Promise<void>((r) => s2.on('connect', () => r())),
    ]);

    const cRes = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(s1, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(cRes.ok).toBe(true);
    const {
      roomCode,
      sessionToken: t1,
      memberId: m1,
    } = cRes.ok ? cRes.data! : {roomCode: '', sessionToken: '', memberId: ''};

    const jRes = await emitIntent<{sessionToken: string; memberId: string}>(s2, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(jRes.ok).toBe(true);
    const t2 = jRes.ok ? jRes.data!.sessionToken : '';

    await emitIntent(s1, {type: 'START_GAME'});
    await emitIntent(s1, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
    });

    s1.disconnect();
    s2.disconnect();
    await server.close();

    // Restart server on a new port with same SQLite DB
    server = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    port = (server.httpServer.address() as {port: number}).port;

    const r1 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      auth: {roomCode, sessionToken: t1},
    });
    const r2 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      auth: {roomCode, sessionToken: t2},
    });
    cleanups.push(async () => {
      r1.disconnect();
      r2.disconnect();
    });

    const [snap1, snap2] = await Promise.all([
      waitForState(r1, (s) => s.game !== null),
      waitForState(r2, (s) => s.game !== null),
    ]);

    expect(snap1.game?.scores[m1]).toBe(24);
    expect(snap1.game?.board[7][3]?.symbol).toBe('H');
    expect(snap1.game?.turnIndex).toBe(1);
    expect(snap1.game).toEqual(snap2.game);
  });

  it('persists live timer pause state and overtime math across server restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-timer-persist-'));
    const dbFile = path.join(tmpDir, 'timer.db');

    let server: ServerAppInstance = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    let port = (server.httpServer.address() as {port: number}).port;

    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const s1 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    const s2 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await Promise.all([
      new Promise<void>((r) => s1.on('connect', () => r())),
      new Promise<void>((r) => s2.on('connect', () => r())),
    ]);

    const cRes = await emitIntent<{roomCode: string; sessionToken: string}>(s1, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    const roomCode = cRes.ok ? cRes.data!.roomCode : '';
    const t1 = cRes.ok ? cRes.data!.sessionToken : '';

    await emitIntent(s2, {type: 'JOIN_ROOM', code: roomCode, name: 'Bob', role: 'player'});
    expect(
      (
        await emitIntent(s1, {
          type: 'UPDATE_SETTINGS',
          tileSetId: 'builtin-en-100',
          timer: {mode: 'fixed', seconds: 30, penaltyPerMinute: 10},
          scorelessTurnLimit: 6,
        })
      ).ok,
    ).toBe(true);

    await emitIntent(s1, {type: 'START_GAME'});
    await emitIntent(s1, {type: 'PAUSE'});

    s1.disconnect();
    s2.disconnect();
    await server.close();

    server = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    port = (server.httpServer.address() as {port: number}).port;

    const r1 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      auth: {roomCode, sessionToken: t1},
    });
    cleanups.push(async () => {
      r1.disconnect();
    });

    const pausedSnap = await waitForState(r1, (s) => s.game !== null);
    expect(pausedSnap.game?.status).toBe('paused');
    expect(pausedSnap.game?.clock.turnStartedAtMs).toBeNull();
    expect(pausedSnap.game?.settings.timer).toEqual({
      mode: 'fixed',
      seconds: 30,
      penaltyPerMinute: 10,
    });

    const resumedWait = waitForState(r1, (s) => s.game?.status === 'in_progress');
    expect((await emitIntent(r1, {type: 'RESUME'})).ok).toBe(true);
    const resumedSnap = await resumedWait;
    expect(resumedSnap.game?.clock.turnStartedAtMs).not.toBeNull();
  });

  it('persists Manual Rack mode racks and role-projected bag counts across server restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-rack-persist-'));
    const dbFile = path.join(tmpDir, 'rack.db');

    let server: ServerAppInstance = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    let port = (server.httpServer.address() as {port: number}).port;

    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const hostSock = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    const p1Sock = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    const p2Sock = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await Promise.all([
      new Promise<void>((r) => hostSock.on('connect', () => r())),
      new Promise<void>((r) => p1Sock.on('connect', () => r())),
      new Promise<void>((r) => p2Sock.on('connect', () => r())),
    ]);

    const cRes = await emitIntent<{roomCode: string; sessionToken: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'SpecHost',
      playing: false,
    });
    const roomCode = cRes.ok ? cRes.data!.roomCode : '';
    const specToken = cRes.ok ? cRes.data!.sessionToken : '';

    const j1 = await emitIntent<{sessionToken: string; memberId: string}>(p1Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Alice',
      role: 'player',
    });
    const j2 = await emitIntent<{sessionToken: string; memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    const p1Token = j1.ok ? j1.data!.sessionToken : '';
    const p1Id = j1.ok ? j1.data!.memberId : '';
    const p2Id = j2.ok ? j2.data!.memberId : '';

    expect(
      (
        await emitIntent(hostSock, {
          type: 'UPDATE_SETTINGS',
          tileSetId: 'builtin-en-100',
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
          scorelessTurnLimit: 6,
          distributionMode: 'manual',
        })
      ).ok,
    ).toBe(true);
    expect((await emitIntent(hostSock, {type: 'START_GAME'})).ok).toBe(true);
    expect((await emitIntent(p1Sock, {type: 'SET_RACK', symbols: ['H', 'I', 'Q']})).ok).toBe(true);
    expect((await emitIntent(p2Sock, {type: 'SET_RACK', symbols: ['Z', 'X']})).ok).toBe(true);
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 7, c: 6, symbol: 'H', blank: false},
            {r: 7, c: 7, symbol: 'I', blank: false},
          ],
        })
      ).ok,
    ).toBe(true);

    hostSock.disconnect();
    p1Sock.disconnect();
    p2Sock.disconnect();
    await server.close();

    server = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    port = (server.httpServer.address() as {port: number}).port;

    const rSpec = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      auth: {roomCode, sessionToken: specToken},
    });
    const rP1 = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      auth: {roomCode, sessionToken: p1Token},
    });
    cleanups.push(async () => {
      rSpec.disconnect();
      rP1.disconnect();
    });

    const [specSnap, p1Snap] = await Promise.all([
      waitForState(rSpec, (s) => s.game !== null),
      waitForState(rP1, (s) => s.game !== null),
    ]);

    expect(specSnap.game?.allRacks).toEqual({
      [p1Id]: ['Q'],
      [p2Id]: ['Z', 'X'],
    });
    expect(specSnap.game?.bagTotal).toBe(95);
    expect(p1Snap.game?.myRack).toEqual(['Q']);
    expect(p1Snap.game?.allRacks).toBeUndefined();
    expect(p1Snap.game?.bagCounts).toBeUndefined();
  });

  it('restores proxy players and their turn order after server restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-proxy-persist-'));
    const dbFile = path.join(tmpDir, 'proxy.db');

    let server: ServerAppInstance = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    let port = (server.httpServer.address() as {port: number}).port;

    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const host = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((r) => host.on('connect', () => r()));

    const created = await emitIntent<{roomCode: string; memberId: string; sessionToken: string}>(host, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(created.ok).toBe(true);
    const roomCode = created.ok ? created.data!.roomCode : '';

    expect((await emitIntent(host, {type: 'ADD_PROXY', name: 'Proxy1'})).ok).toBe(true);
    expect((await emitIntent(host, {type: 'ADD_PROXY', name: 'Proxy2'})).ok).toBe(true);
    host.disconnect();

    // Restart on the same SQLite file
    await server.close();
    server = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((r) => server.httpServer.listen(0, '127.0.0.1', () => r()));
    port = (server.httpServer.address() as {port: number}).port;

    const reloaded = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((r) => reloaded.on('connect', () => r()));
    const resume = await emitIntent<{memberId: string}>(reloaded, {
      type: 'RESUME_SESSION',
      code: roomCode,
      sessionToken: '',
    });
    reloaded.disconnect();
    expect(resume).toBeDefined();

    // Check restored state directly from the server
    const snap = server.roomManager.getSnapshotForMember(roomCode, created.ok ? created.data!.memberId : '');
    expect(snap).not.toBeNull();
    const names = (snap!.lobbySettings.proxyPlayers ?? []).map((p) => p.name);
    expect(names).toEqual(['Proxy1', 'Proxy2']);
  });
});
