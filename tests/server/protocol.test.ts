import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, describe, expect, it} from 'vitest';
import {io as ioClient, type Socket} from 'socket.io-client';
import type {AckResponse} from '../../src/protocol/errors.ts';
import type {RoomStateSnapshot} from '../../src/protocol/state.ts';
import type {GameState} from '../../src/engine/types.ts';
import {attachSpaFallback, createServerApp, type ServerAppInstance} from '../../src/server/app.ts';
import {SlidingWindowLimiter} from '../../src/server/rateLimit.ts';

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

describe('SPEC 3 & 9 Protocol, Permissions, Reconnect & Rate Limits', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startTestServer(skipRateLimit = true): Promise<{
    server: ServerAppInstance;
    url: string;
    tmpDir: string;
  }> {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-proto-'));
    const server = createServerApp({
      dbPath: path.join(tmpDir, 'test.db'),
      skipRateLimit,
    });
    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const url = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });
    return {server, url, tmpDir};
  }

  function connectClient(url: string, auth?: Record<string, string>): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = ioClient(url, {transports: ['websocket'], auth, reconnection: false});
      cleanups.push(async () => {
        s.disconnect();
      });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  }

  it('enforces full SPEC 3 permissions matrix, name uniqueness, reconnect, and snapshot parity', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);
    const specSock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(
      hostSock,
      {type: 'CREATE_ROOM', name: 'Alice', playing: true},
    );
    expect(createRes.ok).toBe(true);
    const {roomCode, sessionToken: hostToken} = createRes.ok
      ? createRes.data!
      : {roomCode: '', sessionToken: ''};

    // Name collision (case-insensitive)
    const dupName = await emitIntent(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'alice',
      role: 'player',
    });
    expect(dupName).toMatchObject({ok: false, code: 'NAME_TAKEN'});

    // Player 2 and Spectator join
    const p2Join = await emitIntent<{sessionToken: string; memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(p2Join.ok).toBe(true);
    const p2Id = p2Join.ok ? p2Join.data!.memberId : '';
    const p2Token = p2Join.ok ? p2Join.data!.sessionToken : '';

    const specJoin = await emitIntent<{sessionToken: string; memberId: string}>(specSock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Carol',
      role: 'spectator',
    });
    expect(specJoin.ok).toBe(true);

    // Non-host cannot start or update settings
    expect(await emitIntent(p2Sock, {type: 'START_GAME'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(
      await emitIntent(specSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
        scorelessTurnLimit: 6,
      }),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Host starts game
    const p2Wait = waitForState(p2Sock, (s) => s.game !== null);
    const specWait = waitForState(specSock, (s) => s.game !== null);
    const hostWait = waitForState(hostSock, (s) => s.game !== null);

    expect((await emitIntent(hostSock, {type: 'START_GAME'})).ok).toBe(true);
    const [hostSnap, p2Snap, specSnap] = await Promise.all([hostWait, p2Wait, specWait]);
    expect(hostSnap.game).toEqual(p2Snap.game);
    expect(p2Snap.game).toEqual(specSnap.game);

    // P2 tries to play out of turn -> NOT_YOUR_TURN
    expect(
      await emitIntent(p2Sock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 6, symbol: 'H', blank: false},
          {r: 7, c: 7, symbol: 'I', blank: false},
        ],
      }),
    ).toMatchObject({ok: false, code: 'NOT_YOUR_TURN'});

    // Spectator tries to play -> FORBIDDEN
    expect(
      await emitIntent(specSock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 6, symbol: 'H', blank: false},
          {r: 7, c: 7, symbol: 'I', blank: false},
        ],
      }),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Host plays on turn 1 (Alice) -> server scores 10 (H=4, I=1 -> 5*2=10)
    const p2AfterMove = waitForState(p2Sock, (s) => s.game?.turnIndex === 1);
    const moveRes = await emitIntent(hostSock, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 6, symbol: 'H', blank: false},
        {r: 7, c: 7, symbol: 'I', blank: false},
      ],
    });
    expect(moveRes.ok).toBe(true);
    const afterMoveSnap = await p2AfterMove;
    expect(afterMoveSnap.game?.scores[hostSnap.me.memberId]).toBe(10);

    // Non-host cannot pause, undo, adjust, skip
    expect(await emitIntent(p2Sock, {type: 'PAUSE'})).toMatchObject({ok: false, code: 'FORBIDDEN'});
    expect(await emitIntent(p2Sock, {type: 'UNDO'})).toMatchObject({ok: false, code: 'FORBIDDEN'});
    expect(await emitIntent(p2Sock, {type: 'SKIP_TURN'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(
      await emitIntent(p2Sock, {type: 'ADJUST_SCORE', playerId: p2Id, delta: 5, reason: 'test'}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Spectator cannot declare out
    expect(await emitIntent(specSock, {type: 'BEGIN_ENDING', declaredBy: p2Id})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // Late joiner cannot join as player
    const lateSock = await connectClient(url);
    expect(
      await emitIntent(lateSock, {type: 'JOIN_ROOM', code: roomCode, name: 'Dave', role: 'player'}),
    ).toMatchObject({ok: false, code: 'WRONG_PHASE'});

    // Reconnect P2 with token on a fresh socket
    p2Sock.disconnect();
    const p2Reconnected = ioClient(url, {
      transports: ['websocket'],
      auth: {roomCode, sessionToken: p2Token},
      reconnection: false,
    });
    cleanups.push(async () => {
      p2Reconnected.disconnect();
    });
    const resumedSnap = await waitForState(p2Reconnected, (s) => s.me.memberId === p2Id);
    expect(resumedSnap.game?.scores[hostSnap.me.memberId]).toBe(10);
    expect(hostToken.length).toBeGreaterThan(10);
  });

  it('rate limits rapid-fire socket intents with RATE_LIMITED', async () => {
    const {url} = await startTestServer(false);
    const sock = await connectClient(url);
    await emitIntent(sock, {type: 'CREATE_ROOM', name: 'Host', playing: false});

    const results = await Promise.all(
      Array.from({length: 15}, () => emitIntent(sock, {type: 'PAUSE'})),
    );
    expect(results.some((r) => !r.ok && r.code === 'RATE_LIMITED')).toBe(true);
  });

  it('supports SET_MEMBER_ROLE, SET_TURN_ORDER, EXCHANGE, CANCEL_ENDING, FINALIZE, REMATCH, TRANSFER_HOST, and KICK rules', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);
    const specSock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(
      hostSock,
      {type: 'CREATE_ROOM', name: 'Alice', playing: true},
    );
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';
    const aliceId = createRes.ok ? createRes.data!.memberId : '';

    const p2Join = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'spectator',
    });
    const bobId = p2Join.ok ? p2Join.data!.memberId : '';

    const specJoin = await emitIntent<{memberId: string}>(specSock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Carol',
      role: 'spectator',
    });
    const carolId = specJoin.ok ? specJoin.data!.memberId : '';

    // Host promotes Bob to player and sets turn order [Bob, Alice]
    expect(
      (await emitIntent(hostSock, {type: 'SET_MEMBER_ROLE', memberId: bobId, role: 'player'})).ok,
    ).toBe(true);

    const reorderedWait = waitForState(
      hostSock,
      (s) => s.lobbySettings.turnOrder[0] === bobId && s.lobbySettings.turnOrder[1] === aliceId,
    );
    expect(
      (await emitIntent(hostSock, {type: 'SET_TURN_ORDER', playerIds: [bobId, aliceId]})).ok,
    ).toBe(true);
    await reorderedWait;

    // Timer validation rejects 0-second chess/fixed timers
    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'chess', seconds: 0, penaltyPerMinute: 10},
        scorelessTurnLimit: 6,
      }),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'fixed', seconds: 0, penaltyPerMinute: 10},
        scorelessTurnLimit: 6,
      }),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    // Valid fixed timer configured so CANCEL_ENDING clock resume can be verified
    expect(
      (
        await emitIntent(hostSock, {
          type: 'UPDATE_SETTINGS',
          tileSetId: 'builtin-en-100',
          timer: {mode: 'fixed', seconds: 60, penaltyPerMinute: 10},
          scorelessTurnLimit: 6,
        })
      ).ok,
    ).toBe(true);

    // Start game -> Bob is turn 0
    const startedWait = waitForState(hostSock, (s) => s.game !== null);
    expect((await emitIntent(hostSock, {type: 'START_GAME'})).ok).toBe(true);
    const started = await startedWait;
    expect(started.game?.players.map((p) => p.id)).toEqual([bobId, aliceId]);

    // ADJUST_SCORE rejects delta: 0
    expect(
      await emitIntent(hostSock, {type: 'ADJUST_SCORE', playerId: bobId, delta: 0, reason: 'noop'}),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    // Bob plays EXCHANGE with tileCount and turn advances to Alice
    const afterExchange = waitForState(hostSock, (s) => s.game?.turnIndex === 1);
    expect((await emitIntent(p2Sock, {type: 'EXCHANGE', tileCount: 3})).ok).toBe(true);
    const exSnap = await afterExchange;
    expect(exSnap.game?.consecutiveScoreless).toBe(1);
    expect(exSnap.game?.events.some((e) => e.type === 'EXCHANGE' && e.tileCount === 3)).toBe(true);

    // Alice plays EXCHANGE without tileCount
    const afterExchange2 = waitForState(hostSock, (s) => s.game?.turnIndex === 0);
    expect((await emitIntent(hostSock, {type: 'EXCHANGE'})).ok).toBe(true);
    await afterExchange2;

    // Host kicks spectator Carol mid-game -> succeeds; kicking active player Bob mid-game -> rejected
    const kickedPromise = new Promise<string>((resolve) => {
      specSock.once('kicked', (payload: {reason?: string}) => resolve(payload.reason ?? ''));
    });
    expect((await emitIntent(hostSock, {type: 'KICK', memberId: carolId})).ok).toBe(true);
    expect(await kickedPromise).toBeTruthy();

    expect(await emitIntent(hostSock, {type: 'KICK', memberId: bobId})).toMatchObject({
      ok: false,
    });

    // Begin ending -> Cancel ending resumes clock
    const endingWait = waitForState(hostSock, (s) => s.game?.status === 'ending');
    expect((await emitIntent(hostSock, {type: 'BEGIN_ENDING'})).ok).toBe(true);
    await endingWait;

    const resumedGameWait = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect((await emitIntent(hostSock, {type: 'CANCEL_ENDING'})).ok).toBe(true);
    const resumedGame = await resumedGameWait;
    expect(resumedGame.game?.clock.turnStartedAtMs).not.toBeNull();

    // Begin ending again & Finalize -> finished
    expect((await emitIntent(hostSock, {type: 'BEGIN_ENDING'})).ok).toBe(true);
    expect(
      (await emitIntent(hostSock, {type: 'SET_LEFTOVERS', playerId: aliceId, symbols: ['A']})).ok,
    ).toBe(true);
    expect(
      (await emitIntent(p2Sock, {type: 'SET_LEFTOVERS', playerId: bobId, symbols: ['B']})).ok,
    ).toBe(true);
    const finishedWait = waitForState(hostSock, (s) => s.game?.status === 'finished');
    expect((await emitIntent(hostSock, {type: 'FINALIZE'})).ok).toBe(true);
    const finished = await finishedWait;
    expect(finished.game?.result?.ranking.length).toBe(2);

    // REMATCH resets scores, board, turn, and puts game back in_progress
    const rematchWait = waitForState(
      hostSock,
      (s) =>
        s.game?.status === 'in_progress' && s.game.turnNumber === 1 && s.game.events.length === 1,
    );
    expect((await emitIntent(hostSock, {type: 'REMATCH'})).ok).toBe(true);
    const rematch = await rematchWait;
    expect(rematch.game?.scores[aliceId]).toBe(0);
    expect(rematch.game?.scores[bobId]).toBe(0);

    // Finish again and verify TRANSFER_HOST & finished-game KICK
    expect((await emitIntent(hostSock, {type: 'BEGIN_ENDING'})).ok).toBe(true);
    expect((await emitIntent(hostSock, {type: 'FINALIZE'})).ok).toBe(true);

    // Kick player after finished succeeds
    expect((await emitIntent(hostSock, {type: 'KICK', memberId: bobId})).ok).toBe(true);

    // Rejoin Bob as spectator on finished room? Transfer host works to another member: test transfer host to Carol2
    const carol2 = await connectClient(url);
    const j2 = await emitIntent<{memberId: string}>(carol2, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Carol2',
      role: 'spectator',
    });
    const carol2Id = j2.ok ? j2.data!.memberId : '';
    const transferredWait = waitForState(carol2, (s) =>
      s.members.some((m) => m.id === carol2Id && m.isHost),
    );
    expect((await emitIntent(hostSock, {type: 'TRANSFER_HOST', memberId: carol2Id})).ok).toBe(true);
    await transferredWait;

    // Old host cannot rematch anymore; new host can
    expect(await emitIntent(hostSock, {type: 'REMATCH'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });

  it('deduplicates CREATE_ROOM/JOIN_ROOM clientIntentId, makes same-socket RESUME_SESSION idempotent, and emits room_closed on expiry', async () => {
    const {server, url} = await startTestServer(true);
    const s1 = await connectClient(url);
    const s2 = await connectClient(url);

    // Duplicate CREATE_ROOM with identical clientIntentId returns exact same room
    const cid = 'intent-create-dup-1';
    const c1 = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(s1, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
      clientIntentId: cid,
    });
    const c2 = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(s1, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
      clientIntentId: cid,
    });
    expect(c1.ok && c2.ok).toBe(true);
    if (c1.ok && c2.ok) {
      expect(c2.data?.roomCode).toBe(c1.data?.roomCode);
      expect(c2.data?.memberId).toBe(c1.data?.memberId);
    }

    const roomCode = c1.ok ? c1.data!.roomCode : '';
    const token = c1.ok ? c1.data!.sessionToken : '';

    // Duplicate JOIN_ROOM with identical clientIntentId returns exact same member
    const jid = 'intent-join-dup-1';
    const j1 = await emitIntent<{memberId: string}>(s2, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
      clientIntentId: jid,
    });
    const j2 = await emitIntent<{memberId: string}>(s2, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
      clientIntentId: jid,
    });
    expect(j1.ok && j2.ok).toBe(true);
    if (j1.ok && j2.ok) {
      expect(j2.data?.memberId).toBe(j1.data?.memberId);
    }

    // Same-socket RESUME_SESSION does not bump room version
    const aliceId = c1.ok ? c1.data!.memberId : '';
    const versionBefore = server.roomManager.getSnapshotForMember(roomCode, aliceId)?.version;
    const resumeAck = await emitIntent(s1, {
      type: 'RESUME_SESSION',
      code: roomCode,
      sessionToken: token,
    });
    expect(resumeAck.ok).toBe(true);
    const versionAfter = server.roomManager.getSnapshotForMember(roomCode, aliceId)?.version;
    expect(versionAfter).toBe(versionBefore);

    // Disconnecting all sockets marks room members disconnected and lets pruneExpiredRooms remove stale room
    s1.disconnect();
    s2.disconnect();
    await expect
      .poll(
        () =>
          server.roomManager
            .getSnapshotForMember(roomCode, aliceId)
            ?.members.every((m) => !m.connected) ?? false,
        {timeout: 2000},
      )
      .toBe(true);
    server.db.prepare('UPDATE rooms SET updated_at = ? WHERE code = ?').run(0, roomCode);
    const removed = server.roomManager.pruneExpiredRooms(Date.now());
    expect(removed).toContain(roomCode);

    // emitRoomClosed delivers room_closed to any connected socket
    const s3 = await connectClient(url);
    const c3 = await emitIntent<{roomCode: string}>(s3, {
      type: 'CREATE_ROOM',
      name: 'Eve',
      playing: true,
    });
    const roomCode2 = c3.ok ? c3.data!.roomCode : '';
    const closedPromise = new Promise<string>((resolve) => {
      s3.once('room_closed', (payload: {reason?: string}) => resolve(payload.reason ?? ''));
    });
    server.emitRoomClosed(roomCode2, 'Room expired due to inactivity.');
    expect(await closedPromise).toContain('expired');
  });

  it('prunes stale SlidingWindowLimiter buckets cleanly', () => {
    const limiter = new SlidingWindowLimiter();
    for (let i = 0; i < 205; i++) {
      expect(limiter.check(`user-${i}`, 5, 1000, 1000)).toBe(true);
    }
    expect(limiter.size()).toBe(205);
    // Advance beyond windowMs -> next check triggers stale prune
    expect(limiter.check('fresh', 5, 1000, 5000)).toBe(true);
    expect(limiter.size()).toBe(1);
  });

  it('serves production SPA fallback 200 HTML for /r/:code, /local, /tilesets and 404 for unknown /api/*', async () => {
    const {server, url, tmpDir} = await startTestServer(true);
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(distDir, {recursive: true});
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><body>SPA_OK</body></html>',
    );
    attachSpaFallback(server.app, distDir);

    const health = await fetch(`${url}/api/health`);
    expect(health.status).toBe(200);
    expect((await health.json()) as {ok: boolean}).toMatchObject({ok: true});

    const apiMissing = await fetch(`${url}/api/nonexistent`);
    expect(apiMissing.status).toBe(404);

    for (const route of ['/r/ABCDE', '/local', '/tilesets', '/tilesets/new']) {
      const res = await fetch(`${url}${route}`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('SPA_OK');
    }
  });

  it('enforces Manual Rack mode permissions, strict rack validation, and per-member Socket.IO privacy projection', async () => {
    const {url} = await startTestServer(true);
    const hostSpecSock = await connectClient(url);
    const p1Sock = await connectClient(url);
    const p2Sock = await connectClient(url);

    // Host joins as spectator (big screen), Alice & Bob join as players
    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSpecSock, {
      type: 'CREATE_ROOM',
      name: 'BigScreenHost',
      playing: false,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';

    const p1Join = await emitIntent<{memberId: string}>(p1Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Alice',
      role: 'player',
    });
    const p2Join = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    const p1Id = p1Join.ok ? p1Join.data!.memberId : '';
    const p2Id = p2Join.ok ? p2Join.data!.memberId : '';

    // Configure distributionMode = 'manual'
    expect(
      (
        await emitIntent(hostSpecSock, {
          type: 'UPDATE_SETTINGS',
          tileSetId: 'builtin-en-100',
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
          scorelessTurnLimit: 6,
          distributionMode: 'manual',
        })
      ).ok,
    ).toBe(true);

    const specStartWait = waitForState(hostSpecSock, (s) => s.game !== null);
    const p1StartWait = waitForState(p1Sock, (s) => s.game !== null);
    const p2StartWait = waitForState(p2Sock, (s) => s.game !== null);
    expect((await emitIntent(hostSpecSock, {type: 'START_GAME'})).ok).toBe(true);
    const [specStart, p1Start, p2Start] = await Promise.all([
      specStartWait,
      p1StartWait,
      p2StartWait,
    ]);

    expect(specStart.game?.allRacks).toEqual({[p1Id]: [], [p2Id]: []});
    expect(specStart.game?.bagTotal).toBe(100);
    expect(p1Start.game?.myRack).toEqual([]);
    expect(p1Start.game?.allRacks).toBeUndefined();
    expect(p2Start.game?.allRacks).toBeUndefined();

    // Spectator cannot call SET_RACK
    expect(await emitIntent(hostSpecSock, {type: 'SET_RACK', symbols: ['A']})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // Non-host player cannot call HOST_SET_RACK
    expect(
      await emitIntent(p1Sock, {type: 'HOST_SET_RACK', playerId: p2Id, symbols: ['Q']}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Alice sets her rack (including Q and ?) and Bob sets his rack (including Z and X)
    const specAfterP1Wait = waitForState(
      hostSpecSock,
      (s) => (s.game?.rackCounts?.[p1Id] ?? 0) === 7,
    );
    const p2AfterP1Wait = waitForState(p2Sock, (s) => (s.game?.rackCounts?.[p1Id] ?? 0) === 7);
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'SET_RACK',
          symbols: ['H', 'E', 'L', 'O', '?', 'Q', 'A'],
        })
      ).ok,
    ).toBe(true);
    await Promise.all([specAfterP1Wait, p2AfterP1Wait]);

    const specAfterP2Wait = waitForState(
      hostSpecSock,
      (s) => (s.game?.rackCounts?.[p2Id] ?? 0) === 4,
    );
    const p1AfterP2Wait = waitForState(p1Sock, (s) => (s.game?.rackCounts?.[p2Id] ?? 0) === 4);
    const p2AfterP2Wait = waitForState(p2Sock, (s) => (s.game?.myRack?.length ?? 0) === 4);
    expect(
      (
        await emitIntent(p2Sock, {
          type: 'SET_RACK',
          symbols: ['Z', 'X', 'J', 'K'],
        })
      ).ok,
    ).toBe(true);
    const [specSnap, p1Snap, p2Snap] = await Promise.all([
      specAfterP2Wait,
      p1AfterP2Wait,
      p2AfterP2Wait,
    ]);

    // Spectator sees open racks + exact bag counts
    expect(specSnap.game?.racks).toBeUndefined();
    expect(specSnap.game?.allRacks).toEqual({
      [p1Id]: ['H', 'E', 'L', 'O', '?', 'Q', 'A'],
      [p2Id]: ['Z', 'X', 'J', 'K'],
    });
    expect(specSnap.game?.bagCounts?.Q).toBe(0);
    expect(specSnap.game?.bagCounts?.Z).toBe(0);
    expect(specSnap.game?.bagTotal).toBe(89);

    // P1 sees ONLY own rack + unseenCounts (where Z, X, J, K still show count 1!), NO allRacks/bagCounts
    expect(p1Snap.game?.racks).toBeUndefined();
    expect(p1Snap.game?.allRacks).toBeUndefined();
    expect(p1Snap.game?.bagCounts).toBeUndefined();
    expect(p1Snap.game?.myRack).toEqual(['H', 'E', 'L', 'O', '?', 'Q', 'A']);
    expect(p1Snap.game?.unseenCounts?.Z).toBe(1);
    expect(p1Snap.game?.unseenCounts?.Q).toBe(0);
    expect(p1Snap.game?.rackCounts).toEqual({[p1Id]: 7, [p2Id]: 4});
    const serializedP1 = JSON.stringify(p1Snap);
    expect(serializedP1).not.toContain('"allRacks"');
    expect(serializedP1).not.toContain('"bagCounts"');
    // P2's SET_RACK event must not expose Z/X/J/K inside P1's payload
    const p2EventForP1 = p1Snap.game?.events.find(
      (e) => e.type === 'SET_RACK' && e.playerId === p2Id,
    );
    expect(p2EventForP1 && p2EventForP1.type === 'SET_RACK' ? p2EventForP1.symbols : null).toEqual(
      [],
    );

    // P2 sees ONLY own rack, NEVER P1's tiles
    expect(p2Snap.game?.racks).toBeUndefined();
    expect(p2Snap.game?.allRacks).toBeUndefined();
    expect(p2Snap.game?.bagCounts).toBeUndefined();
    expect(p2Snap.game?.myRack).toEqual(['Z', 'X', 'J', 'K']);
    expect(p2Snap.game?.unseenCounts?.Q).toBe(1);
    expect(p2Snap.game?.unseenCounts?.Z).toBe(0);

    // Over-pool duplicate Q rejected
    expect(await emitIntent(p2Sock, {type: 'SET_RACK', symbols: ['Z', 'Q']})).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });

    // Playing a word missing a non-blank L rejected
    expect(
      await emitIntent(p1Sock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 3, symbol: 'H', blank: false},
          {r: 7, c: 4, symbol: 'E', blank: false},
          {r: 7, c: 5, symbol: 'L', blank: false},
          {r: 7, c: 6, symbol: 'L', blank: false},
          {r: 7, c: 7, symbol: 'O', blank: false},
        ],
      }),
    ).toMatchObject({ok: false, code: 'INVALID_MOVE'});

    // Playing with blank '?' for second L succeeds and advances turn to Bob
    const p1MoveWait = waitForState(p1Sock, (s) => s.game?.turnIndex === 1);
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 7, c: 3, symbol: 'H', blank: false},
            {r: 7, c: 4, symbol: 'E', blank: false},
            {r: 7, c: 5, symbol: 'L', blank: false},
            {r: 7, c: 6, symbol: 'L', blank: true},
            {r: 7, c: 7, symbol: 'O', blank: false},
          ],
        })
      ).ok,
    ).toBe(true);
    const p1AfterMove = await p1MoveWait;
    expect(p1AfterMove.game?.myRack).toEqual(['Q', 'A']);

    // Host uses HOST_SET_RACK to fix Alice's rack to [] (cleared) and Bob exchanges Z -> turns back to Alice
    const p2ExchangeWait = waitForState(p1Sock, (s) => s.game?.turnIndex === 0);
    expect((await emitIntent(p2Sock, {type: 'EXCHANGE', symbols: ['Z']})).ok).toBe(true);
    const afterExSnap = await p2ExchangeWait;
    // Alice's view of Bob's EXCHANGE event must NOT leak 'Z'
    const bobExInP1 = afterExSnap.game?.events.find(
      (e) => e.type === 'EXCHANGE' && e.playerId === p2Id,
    );
    expect(
      bobExInP1 && bobExInP1.type === 'EXCHANGE' ? bobExInP1.symbols : undefined,
    ).toBeUndefined();
    expect(bobExInP1 && bobExInP1.type === 'EXCHANGE' ? bobExInP1.tileCount : undefined).toBe(1);

    // Alice clears her rack and triggers ending -> auto-populates Bob's remaining [X, J, K] (8+8+5=21)
    expect((await emitIntent(p1Sock, {type: 'SET_RACK', symbols: []})).ok).toBe(true);
    const endingWait = waitForState(hostSpecSock, (s) => s.game?.status === 'ending');
    expect((await emitIntent(p1Sock, {type: 'BEGIN_ENDING', declaredBy: p1Id})).ok).toBe(true);
    const endingSnap = await endingWait;
    expect(endingSnap.game?.ending?.leftovers).toEqual({
      [p1Id]: [],
      [p2Id]: ['X', 'J', 'K'],
    });
  });

  it('Milestone 3 (SPEC 15): enables auto bag mode, enforces EXCHANGE >= rackSize & UNDO, rejects SET_RACK/HOST_SET_RACK/SET_LEFTOVERS, and redacts bagOrder/nextBagOrder/opponent draws across initial, reconnect, and rematch payloads', async () => {
    const {server, url} = await startTestServer(true);
    const hostSpecSock = await connectClient(url);
    const p1Sock = await connectClient(url);
    const p2Sock = await connectClient(url);

    const specPayloads: RoomStateSnapshot[] = [];
    const p1Payloads: RoomStateSnapshot[] = [];
    const p2Payloads: RoomStateSnapshot[] = [];
    hostSpecSock.on('state', (s: RoomStateSnapshot) => specPayloads.push(s));
    p1Sock.on('state', (s: RoomStateSnapshot) => p1Payloads.push(s));
    p2Sock.on('state', (s: RoomStateSnapshot) => p2Payloads.push(s));

    const createRes = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(
      hostSpecSock,
      {type: 'CREATE_ROOM', name: 'BigScreen', playing: false},
    );
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';

    const p1Join = await emitIntent<{sessionToken: string; memberId: string}>(p1Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Alice',
      role: 'player',
    });
    expect(p1Join.ok).toBe(true);
    const p1Id = p1Join.ok ? p1Join.data!.memberId : '';
    const p1Token = p1Join.ok ? p1Join.data!.sessionToken : '';

    const p2Join = await emitIntent<{sessionToken: string; memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(p2Join.ok).toBe(true);
    const p2Id = p2Join.ok ? p2Join.data!.memberId : '';

    // 1. Host selects distributionMode: 'auto' in lobby
    const updRes = await emitIntent(hostSpecSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    });
    expect(updRes.ok).toBe(true);

    // 2. START_GAME deals 7 tiles sequentially to Alice and Bob, leaving 86 in bag
    const specStartWait = waitForState(hostSpecSock, (s) => s.game !== null);
    const p1StartWait = waitForState(p1Sock, (s) => s.game !== null);
    const p2StartWait = waitForState(p2Sock, (s) => s.game !== null);
    expect((await emitIntent(hostSpecSock, {type: 'START_GAME'})).ok).toBe(true);
    const [specStart, p1Start, p2Start] = await Promise.all([
      specStartWait,
      p1StartWait,
      p2StartWait,
    ]);

    expect(p1Start.game?.settings.distributionMode).toBe('auto');
    expect(p1Start.game?.myRack?.length).toBe(7);
    expect(p2Start.game?.myRack?.length).toBe(7);
    expect(specStart.game?.allRacks?.[p1Id]?.length).toBe(7);
    expect(specStart.game?.allRacks?.[p2Id]?.length).toBe(7);
    expect(specStart.game?.bagTotal).toBe(86);

    const p1InitialRack = [...(p1Start.game?.myRack ?? [])];
    const p2InitialRack = [...(p2Start.game?.myRack ?? [])];

    // 3. SET_RACK and HOST_SET_RACK must be rejected in 'auto' mode
    expect(await emitIntent(p1Sock, {type: 'SET_RACK', symbols: ['A']})).toMatchObject({
      ok: false,
      code: 'BAD_REQUEST',
    });
    expect(
      await emitIntent(hostSpecSock, {type: 'HOST_SET_RACK', playerId: p1Id, symbols: ['A']}),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    // 4. Alice plays 2 tiles across center -> auto-draws 2 tiles, rack stays 7, bagTotal -> 84
    const tile1 = p1InitialRack[0] === '?' ? 'E' : p1InitialRack[0];
    const tile2 = p1InitialRack[1] === '?' ? 'A' : p1InitialRack[1];
    const specMoveWait = waitForState(hostSpecSock, (s) => s.game?.turnIndex === 1);
    const p1MoveWait = waitForState(p1Sock, (s) => s.game?.turnIndex === 1);
    const p2MoveWait = waitForState(p2Sock, (s) => s.game?.turnIndex === 1);
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 7, c: 7, symbol: tile1, blank: p1InitialRack[0] === '?'},
            {r: 7, c: 8, symbol: tile2, blank: p1InitialRack[1] === '?'},
          ],
        })
      ).ok,
    ).toBe(true);
    const [specAfterMove, p1AfterMove, p2AfterMove] = await Promise.all([
      specMoveWait,
      p1MoveWait,
      p2MoveWait,
    ]);
    expect(p1AfterMove.game?.myRack?.length).toBe(7);
    expect(p1AfterMove.game?.bagTotal).toBe(84);

    // Opponent (Bob) must NOT see Alice's MOVE.drawn
    const moveEvForP2 = p2AfterMove.game?.events.find((e) => e.type === 'MOVE');
    expect((moveEvForP2 as {drawn?: string[]} | undefined)?.drawn).toBeUndefined();
    // Alice sees her own drawn tiles; spectator sees drawn tiles (but NEVER bagOrder)
    const moveEvForP1 = p1AfterMove.game?.events.find((e) => e.type === 'MOVE') as
      {drawn?: string[]} | undefined;
    const moveEvForSpec = specAfterMove.game?.events.find((e) => e.type === 'MOVE') as
      {drawn?: string[]} | undefined;
    expect(moveEvForP1?.drawn?.length).toBe(2);
    expect(moveEvForSpec?.drawn).toEqual(moveEvForP1?.drawn);

    // 5. Bob exchanges 2 tiles (allowed since bagTotal 84 >= 7) -> reshuffles bag, Bob keeps 7 tiles
    const p1AfterExWait = waitForState(p1Sock, (s) => s.game?.turnIndex === 0);
    const p2AfterExWait = waitForState(p2Sock, (s) => s.game?.turnIndex === 0);
    const specAfterExWait = waitForState(hostSpecSock, (s) => s.game?.turnIndex === 0);
    expect(
      (
        await emitIntent(p2Sock, {
          type: 'EXCHANGE',
          symbols: [p2InitialRack[0], p2InitialRack[1]],
        })
      ).ok,
    ).toBe(true);
    const [p1AfterEx, p2AfterEx, specAfterEx] = await Promise.all([
      p1AfterExWait,
      p2AfterExWait,
      specAfterExWait,
    ]);
    expect(p2AfterEx.game?.myRack?.length).toBe(7);
    expect(specAfterEx.game?.bagTotal).toBe(84);
    const exEvForP1 = p1AfterEx.game?.events.find((e) => e.type === 'EXCHANGE') as
      | {symbols?: string[]; drawn?: string[]; tileCount?: number; nextBagOrder?: string[]}
      | undefined;
    expect(exEvForP1?.symbols).toBeUndefined();
    expect(exEvForP1?.drawn).toBeUndefined();
    expect(exEvForP1?.nextBagOrder).toBeUndefined();
    expect(exEvForP1?.tileCount).toBe(2);

    // 6. Strict LIFO UNDO twice restores exact pre-exchange and pre-move racks + bagTotal
    const p2Undo1Wait = waitForState(p2Sock, (s) => s.game?.undoneSeqs.length === 1);
    expect((await emitIntent(hostSpecSock, {type: 'UNDO'})).ok).toBe(true);
    const p2Undo1 = await p2Undo1Wait;
    expect(p2Undo1.game?.myRack).toEqual(p2InitialRack);

    const p1Undo2Wait = waitForState(p1Sock, (s) => s.game?.undoneSeqs.length === 2);
    expect((await emitIntent(hostSpecSock, {type: 'UNDO'})).ok).toBe(true);
    const p1Undo2 = await p1Undo2Wait;
    expect(p1Undo2.game?.myRack).toEqual(p1InitialRack);
    expect(p1Undo2.game?.bagTotal).toBe(86);

    // 7. Reconnect via RESUME_SESSION receives projected auto state without bagOrder/nextBagOrder
    const p1ReconnectSock = await connectClient(url);
    p1ReconnectSock.on('state', (s: RoomStateSnapshot) => p1Payloads.push(s));
    const p1ReconnectWait = waitForState(p1ReconnectSock, (s) => s.game !== null);
    const resumeRes = await emitIntent(p1ReconnectSock, {
      type: 'RESUME_SESSION',
      code: roomCode,
      sessionToken: p1Token,
    });
    expect(resumeRes.ok).toBe(true);
    const p1Reconnected = await p1ReconnectWait;
    expect(p1Reconnected.game?.myRack).toEqual(p1InitialRack);

    // 8. Ending: SET_LEFTOVERS rejected in 'auto' mode; BEGIN_ENDING populates server racks
    expect((await emitIntent(p1ReconnectSock, {type: 'BEGIN_ENDING', declaredBy: p1Id})).ok).toBe(
      true,
    );
    expect(
      await emitIntent(p1ReconnectSock, {
        type: 'SET_LEFTOVERS',
        playerId: p1Id,
        symbols: ['A'],
      }),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    const finishedWait = waitForState(hostSpecSock, (s) => s.game?.status === 'finished');
    expect((await emitIntent(hostSpecSock, {type: 'FINALIZE'})).ok).toBe(true);
    await finishedWait;

    // 9. REMATCH starts a fresh shuffled auto game with 7-tile racks
    const specRematchWait = waitForState(
      hostSpecSock,
      (s) => s.game?.status === 'in_progress' && s.game?.events.length === 1,
    );
    const p1RematchWait = waitForState(
      p1ReconnectSock,
      (s) => s.game?.status === 'in_progress' && s.game?.events.length === 1,
    );
    expect((await emitIntent(hostSpecSock, {type: 'REMATCH'})).ok).toBe(true);
    const [specRematch, p1Rematch] = await Promise.all([specRematchWait, p1RematchWait]);
    expect(specRematch.game?.settings.distributionMode).toBe('auto');
    expect(p1Rematch.game?.myRack?.length).toBe(7);
    expect(specRematch.game?.bagTotal).toBe(86);

    // 10. Verify SQLite actually persisted bagOrder (sanity check that it exists server-side only)
    const dbEvents = server.db
      .prepare('SELECT json FROM events WHERE room_code = ? ORDER BY seq ASC')
      .all(roomCode) as {json: string}[];
    const startJson = JSON.parse(dbEvents[0].json) as {bagOrder?: string[]};
    expect(startJson.bagOrder?.length).toBe(100);

    // 11. PRIVACY CHECK (SPEC 3 / 15.7 + Patch v1.8): NO active socket payload emitted to spectator or players ever contains bagOrder, nextBagOrder, or .bag; finished payload reveals replay history
    for (const payload of [...specPayloads, ...p1Payloads, ...p2Payloads]) {
      expect((payload.game as unknown as {bag?: unknown} | null)?.bag).toBeUndefined();
      if (payload.game && payload.game.status !== 'finished') {
        const raw = JSON.stringify(payload);
        expect(raw).not.toContain('"bagOrder"');
        expect(raw).not.toContain('"nextBagOrder"');
      }
    }
    for (const payload of [...p1Payloads, ...p2Payloads]) {
      if (payload.game && payload.game.status !== 'finished') {
        const raw = JSON.stringify(payload);
        expect(raw).not.toContain('"allRacks"');
        expect(raw).not.toContain('"bagCounts"');
      }
    }
    const finishedSpecPayload = specPayloads.find((p) => p.game?.status === 'finished');
    expect(finishedSpecPayload).toBeDefined();
    expect((finishedSpecPayload?.game?.events[0] as {bagOrder?: string[]} | undefined)?.bagOrder?.length).toBe(100);
    expect(finishedSpecPayload?.game?.allRacks).toBeDefined();
  });

  it('Milestone 3 (SPEC 15.4): rejects EXCHANGE over socket when bag has fewer than rackSize tiles', async () => {
    const {server, url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';
    const aliceId = createRes.ok ? createRes.data!.memberId : '';

    const p2Join = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    const bobId = p2Join.ok ? p2Join.data!.memberId : '';

    const roomRow = server.db
      .prepare('SELECT settings_json FROM rooms WHERE code = ?')
      .get(roomCode) as {settings_json: string};
    const baseSettings = JSON.parse(roomRow.settings_json) as {
      tileSet: Record<string, unknown>;
      timer: {mode: 'none'; seconds: number; penaltyPerMinute: number};
      scorelessTurnLimit: number;
    };

    // Seed a small 19-tile set with rackSize=7 and 2 players -> initial bag has 19 - 14 = 5 (< 7) tiles
    const smallSet = {
      ...baseSettings.tileSet,
      id: 'small-ex-bag',
      rackSize: 7,
      blanks: 0,
      tiles: [
        {symbol: 'A', count: 10, points: 1},
        {symbol: 'E', count: 9, points: 1},
      ],
    };
    const startEv = {
      seq: 1,
      atMs: 1000,
      type: 'START',
      settings: {
        tileSet: smallSet,
        timer: baseSettings.timer,
        scorelessTurnLimit: 6,
        distributionMode: 'auto',
      },
      players: [
        {id: aliceId, memberId: aliceId, name: 'Alice', color: '#0F5132'},
        {id: bobId, memberId: bobId, name: 'Bob', color: '#1D4ED8'},
      ],
      firstPlayerIndex: 0,
      bagOrder: Array.from({length: 19}, (_, i) => (i % 2 === 0 ? 'A' : 'E')),
    };
    server.db
      .prepare('INSERT INTO events (room_code, seq, json) VALUES (?, ?, ?)')
      .run(roomCode, 1, JSON.stringify(startEv));
    (server.roomManager as unknown as {rooms: Map<string, unknown>}).rooms.delete(roomCode);

    const exRes = await emitIntent(hostSock, {type: 'EXCHANGE', symbols: ['A']});
    expect(exRes.ok).toBe(false);
    if (!exRes.ok) {
      expect(exRes.code).toBe('BAD_REQUEST');
      expect(exRes.message).toMatch(/7|rackSize|bag/i);
    }
  });

  it('Milestone 5 (SPEC 18): validates rack reorder multiset, broadcasts rack_order only to owner and spectators, allows off-turn/paused, and resets on rack changes or restart', async () => {
    const {server, url} = await startTestServer(true);
    const hostSpecSock = await connectClient(url);
    const p1Sock = await connectClient(url);
    const p2Sock = await connectClient(url);

    const p1RackOrders: Array<{playerId: string; symbols: string[]}> = [];
    const p2RackOrders: Array<{playerId: string; symbols: string[]}> = [];
    const specRackOrders: Array<{playerId: string; symbols: string[]}> = [];
    const p1States: RoomStateSnapshot[] = [];

    p1Sock.on('rack_order', (p: {playerId: string; symbols: string[]}) => p1RackOrders.push(p));
    p2Sock.on('rack_order', (p: {playerId: string; symbols: string[]}) => p2RackOrders.push(p));
    hostSpecSock.on('rack_order', (p: {playerId: string; symbols: string[]}) =>
      specRackOrders.push(p),
    );
    p1Sock.on('state', (s: RoomStateSnapshot) => p1States.push(s));

    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSpecSock, {
      type: 'CREATE_ROOM',
      name: 'BigScreen',
      playing: false,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';

    const p1Join = await emitIntent<{memberId: string}>(p1Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Alice',
      role: 'player',
    });
    const p2Join = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    const p1Id = p1Join.ok ? p1Join.data!.memberId : '';
    const p2Id = p2Join.ok ? p2Join.data!.memberId : '';

    expect(
      (
        await emitIntent(hostSpecSock, {
          type: 'UPDATE_SETTINGS',
          tileSetId: 'builtin-en-100',
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
          scorelessTurnLimit: 6,
          distributionMode: 'manual',
        })
      ).ok,
    ).toBe(true);

    const p1Started = waitForState(p1Sock, (s) => s.game !== null);
    expect((await emitIntent(hostSpecSock, {type: 'START_GAME'})).ok).toBe(true);
    await p1Started;

    const p1SetWait = waitForState(p1Sock, (s) => (s.game?.myRack?.length ?? 0) === 7);
    expect(
      (await emitIntent(p1Sock, {type: 'SET_RACK', symbols: ['H', 'E', 'L', 'L', 'O', 'A', 'B']}))
        .ok,
    ).toBe(true);
    await p1SetWait;

    const p2SetWait = waitForState(p2Sock, (s) => (s.game?.myRack?.length ?? 0) === 3);
    expect((await emitIntent(p2Sock, {type: 'SET_RACK', symbols: ['Q', 'Z', 'X']})).ok).toBe(true);
    await p2SetWait;

    // 1. Server rejects reorder that changes the tile multiset or length, and rejects spectators
    expect(
      await emitIntent(p1Sock, {
        type: 'REORDER_RACK',
        symbols: ['H', 'E', 'L', 'L', 'O', 'A', 'Z'],
      }),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});
    expect(
      await emitIntent(p1Sock, {
        type: 'REORDER_RACK',
        symbols: ['H', 'E', 'L', 'L', 'O', 'A'],
      }),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});
    expect(
      await emitIntent(hostSpecSock, {
        type: 'REORDER_RACK',
        symbols: ['H', 'E', 'L', 'L', 'O', 'A', 'B'],
      }),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // 2. Off-turn reorder by Bob succeeds and sends rack_order ONLY to Bob and Spectator (never Alice)
    p1RackOrders.length = 0;
    p2RackOrders.length = 0;
    specRackOrders.length = 0;
    const p1StatesBeforeReorder = p1States.length;

    const bobReorderRes = await emitIntent(p2Sock, {
      type: 'REORDER_RACK',
      symbols: ['X', 'Q', 'Z'],
    });
    expect(bobReorderRes.ok).toBe(true);

    await expect.poll(() => p2RackOrders.length, {timeout: 2000}).toBe(1);
    await expect.poll(() => specRackOrders.length, {timeout: 2000}).toBe(1);
    await new Promise((r) => setTimeout(r, 80));

    expect(p2RackOrders[0]).toEqual({playerId: p2Id, symbols: ['X', 'Q', 'Z']});
    expect(specRackOrders[0]).toEqual({playerId: p2Id, symbols: ['X', 'Q', 'Z']});
    expect(p1RackOrders).toHaveLength(0);
    expect(p1States.length).toBe(p1StatesBeforeReorder);

    // 3. Reorder allowed while paused; NOT saved to SQLite events or undoable
    const pauseWait = waitForState(p1Sock, (s) => s.game?.status === 'paused');
    expect((await emitIntent(hostSpecSock, {type: 'PAUSE'})).ok).toBe(true);
    await pauseWait;

    expect(
      (
        await emitIntent(p1Sock, {
          type: 'REORDER_RACK',
          symbols: ['B', 'A', 'H', 'E', 'L', 'L', 'O'],
        })
      ).ok,
    ).toBe(true);

    const dbEvents = server.db
      .prepare('SELECT json FROM events WHERE room_code = ? ORDER BY seq ASC')
      .all(roomCode) as {json: string}[];
    expect(dbEvents.some((r) => r.json.includes('REORDER_RACK'))).toBe(false);

    const resumeWait = waitForState(p1Sock, (s) => s.game?.status === 'in_progress');
    expect((await emitIntent(hostSpecSock, {type: 'RESUME'})).ok).toBe(true);
    await resumeWait;

    // 4. Order resets after a MOVE (Alice's remaining canonical tiles ['A', 'B'] rather than reordered ['B', 'A'])
    const moveWait = waitForState(p1Sock, (s) => s.game?.turnIndex === 1);
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 7, c: 3, symbol: 'H', blank: false},
            {r: 7, c: 4, symbol: 'E', blank: false},
            {r: 7, c: 5, symbol: 'L', blank: false},
            {r: 7, c: 6, symbol: 'L', blank: false},
            {r: 7, c: 7, symbol: 'O', blank: false},
          ],
        })
      ).ok,
    ).toBe(true);
    const p1AfterMove = await moveWait;
    expect(p1AfterMove.game?.myRack).toEqual(['A', 'B']);

    // 5. Order resets on EXCHANGE, SET_RACK, HOST_SET_RACK, and server restart
    const p2AfterExWait = waitForState(p2Sock, (s) => s.game?.turnIndex === 0);
    expect((await emitIntent(p2Sock, {type: 'EXCHANGE', symbols: ['Q']})).ok).toBe(true);
    const p2AfterEx = await p2AfterExWait;
    // Bob's previous reorder ['X', 'Q', 'Z'] was reset when Q was exchanged from canonical ['Q', 'Z', 'X'] -> ['Z', 'X']
    expect(p2AfterEx.game?.myRack).toEqual(['Z', 'X']);

    expect((await emitIntent(p1Sock, {type: 'REORDER_RACK', symbols: ['B', 'A']})).ok).toBe(true);
    const p1HostSetWait = waitForState(
      p1Sock,
      (s) => (s.game?.myRack?.length ?? 0) === 4 && s.game?.myRack?.[0] === 'A',
    );
    expect(
      (
        await emitIntent(p1Sock, {
          type: 'SET_RACK',
          symbols: ['A', 'B', 'C', 'D'],
        })
      ).ok,
    ).toBe(true);
    const p1HostSet = await p1HostSetWait;
    expect(p1HostSet.game?.myRack).toEqual(['A', 'B', 'C', 'D']);

    // Reorder in memory, then simulate server restart by clearing roomManager memory cache
    expect(
      (await emitIntent(p1Sock, {type: 'REORDER_RACK', symbols: ['D', 'C', 'B', 'A']})).ok,
    ).toBe(true);
    (server.roomManager as unknown as {rooms: Map<string, unknown>}).rooms.delete(roomCode);
    const reloadedSnap = server.roomManager.getSnapshotForMember(roomCode, p1Id);
    expect(reloadedSnap?.game?.myRack).toEqual(['A', 'B', 'C', 'D']);
  });

  it('Milestone 5 (SPEC 18): enforces 5 per second per-player rate limit on REORDER_RACK', async () => {
    const {url} = await startTestServer(false);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);

    const cRes = await emitIntent<{roomCode: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    const roomCode = cRes.ok ? cRes.data!.roomCode : '';
    await emitIntent(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });

    await emitIntent(hostSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    });

    const p1Started = waitForState(hostSock, (s) => s.game !== null);
    const p2Started = waitForState(p2Sock, (s) => s.game !== null);
    await emitIntent(hostSock, {type: 'START_GAME'});
    const [p1Snap, p2Snap] = await Promise.all([p1Started, p2Started]);

    const p1Rack = p1Snap.game!.myRack!;
    const p2Rack = p2Snap.game!.myRack!;

    // 7 rapid REORDER_RACK requests from Alice: 5 pass, >5 hits RATE_LIMITED
    const p1Results = [];
    for (let i = 0; i < 7; i++) {
      const next = i % 2 === 0 ? [...p1Rack].reverse() : [...p1Rack];
      p1Results.push(await emitIntent(hostSock, {type: 'REORDER_RACK', symbols: next}));
    }
    expect(p1Results.slice(0, 5).every((r) => r.ok)).toBe(true);
    expect(p1Results.slice(5).some((r) => !r.ok && r.code === 'RATE_LIMITED')).toBe(true);

    // Bob's independent per-player budget is untouched
    const bobRes = await emitIntent(p2Sock, {
      type: 'REORDER_RACK',
      symbols: [...p2Rack].reverse(),
    });
    expect(bobRes.ok).toBe(true);
  });

  it('SPEC 19: in strict-rack mode, host PASS on own turn logs normal PASS, out-of-turn PASS/PLAY_MOVE/EXCHANGE from host are rejected, and SKIP_TURN overrides other player', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);

    const cRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(cRes.ok).toBe(true);
    const roomCode = cRes.ok ? cRes.data!.roomCode : '';
    const hostId = cRes.ok ? cRes.data!.memberId : '';

    const jRes = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(jRes.ok).toBe(true);
    const bobId = jRes.ok ? jRes.data!.memberId : '';

    await emitIntent(hostSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    });

    const startWait = waitForState(hostSock, (s) => s.game !== null);
    await emitIntent(hostSock, {type: 'START_GAME'});
    await startWait;

    expect((await emitIntent(hostSock, {type: 'SET_RACK', symbols: ['H', 'I']})).ok).toBe(true);
    expect((await emitIntent(p2Sock, {type: 'SET_RACK', symbols: ['A', 'T']})).ok).toBe(true);

    // 1. Host's own turn (turnIndex 0): PASS is recorded as a normal PASS (playerId === byMemberId === hostId)
    const afterHostPassWait = waitForState(hostSock, (s) => s.game?.turnIndex === 1);
    expect((await emitIntent(hostSock, {type: 'PASS'})).ok).toBe(true);
    const afterHostPass = await afterHostPassWait;
    const lastEv = afterHostPass.game?.events[afterHostPass.game.events.length - 1];
    expect(lastEv?.type).toBe('PASS');
    if (lastEv?.type === 'PASS') {
      expect(lastEv.playerId).toBe(hostId);
      expect(lastEv.byMemberId).toBe(hostId);
    }

    // 2. Bob's turn (turnIndex 1): host cannot use rack actions (PASS, PLAY_MOVE, EXCHANGE) out of turn
    expect(await emitIntent(hostSock, {type: 'PASS'})).toMatchObject({
      ok: false,
      code: 'NOT_YOUR_TURN',
    });
    expect(
      await emitIntent(hostSock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 6, symbol: 'H', blank: false},
          {r: 7, c: 7, symbol: 'I', blank: false},
        ],
      }),
    ).toMatchObject({ok: false, code: 'NOT_YOUR_TURN'});
    expect(await emitIntent(hostSock, {type: 'EXCHANGE', symbols: ['H']})).toMatchObject({
      ok: false,
      code: 'NOT_YOUR_TURN',
    });

    // 3. Host uses SKIP_TURN (HostBubbles) to skip Bob's turn -> advances back to Alice
    const afterSkipWait = waitForState(hostSock, (s) => s.game?.turnIndex === 0);
    expect((await emitIntent(hostSock, {type: 'SKIP_TURN'})).ok).toBe(true);
    const afterSkip = await afterSkipWait;
    const skipEv = afterSkip.game?.events[afterSkip.game.events.length - 1];
    expect(skipEv?.type).toBe('SKIP_TURN');
    if (skipEv?.type === 'SKIP_TURN') {
      expect(skipEv.playerId).toBe(bobId);
      expect(skipEv.byMemberId).toBe(hostId);
    }
  });

  it('Milestone 1 (Multi-Device Lobby): ADD_LOCAL_PLAYER, REMOVE_LOCAL_PLAYER, shared 4-player cap, unique names, combined SET_TURN_ORDER, and TRANSFER_HOST reassignment', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const p2Sock = await connectClient(url);
    const p3Sock = await connectClient(url);
    const p4Sock = await connectClient(url);

    const cRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(cRes.ok).toBe(true);
    const roomCode = cRes.ok ? cRes.data!.roomCode : '';
    const hostId = cRes.ok ? cRes.data!.memberId : '';

    const j2Res = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(j2Res.ok).toBe(true);
    const bobId = j2Res.ok ? j2Res.data!.memberId : '';

    // 1. Non-creator cannot add local players
    expect(await emitIntent(p2Sock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 1'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // 2. Rejects duplicate name matching connected member (case-insensitive)
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'bob'})).toMatchObject({
      ok: false,
      code: 'NAME_TAKEN',
    });

    // 3. Creator adds two local players -> 4 players total (Alice, Bob, Guest 1, Guest 2)
    const add1Wait = waitForState(
      hostSock,
      (s) => (s.lobbySettings.localPlayers?.length ?? 0) === 1,
    );
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 1'})).toMatchObject({
      ok: true,
    });
    const add1Snap = await add1Wait;
    const guest1 = add1Snap.lobbySettings.localPlayers![0]!;
    expect(guest1.name).toBe('Guest 1');
    expect(guest1.controllerMemberId).toBe(hostId);
    expect(add1Snap.lobbySettings.turnOrder).toContain(guest1.id);

    // Rejects duplicate name matching existing local player
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'guest 1'})).toMatchObject({
      ok: false,
      code: 'NAME_TAKEN',
    });

    // Remote join colliding with local player name is also rejected
    expect(
      await emitIntent(p3Sock, {
        type: 'JOIN_ROOM',
        code: roomCode,
        name: 'GUEST 1',
        role: 'spectator',
      }),
    ).toMatchObject({ok: false, code: 'NAME_TAKEN'});

    const add2Wait = waitForState(
      hostSock,
      (s) => (s.lobbySettings.localPlayers?.length ?? 0) === 2,
    );
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 2'})).toMatchObject({
      ok: true,
    });
    const add2Snap = await add2Wait;
    const guest2 = add2Snap.lobbySettings.localPlayers![1]!;

    // 4. Shared 4-player cap blocks 5th player via ADD_LOCAL_PLAYER, JOIN_ROOM player, or SET_MEMBER_ROLE
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 3'})).toMatchObject({
      ok: false,
      code: 'ROOM_FULL',
    });
    expect(
      await emitIntent(p4Sock, {
        type: 'JOIN_ROOM',
        code: roomCode,
        name: 'Dave',
        role: 'player',
      }),
    ).toMatchObject({ok: false, code: 'ROOM_FULL'});

    // Spectator join still allowed
    const j3Res = await emitIntent<{memberId: string}>(p3Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Charlie',
      role: 'spectator',
    });
    expect(j3Res.ok).toBe(true);
    const charlieId = j3Res.ok ? j3Res.data!.memberId : '';

    expect(
      await emitIntent(hostSock, {type: 'SET_MEMBER_ROLE', memberId: charlieId, role: 'player'}),
    ).toMatchObject({ok: false, code: 'ROOM_FULL'});

    // 5. SET_TURN_ORDER accepts combined remote + local player IDs and rejects incomplete sets
    expect(
      await emitIntent(hostSock, {type: 'SET_TURN_ORDER', playerIds: [hostId, bobId]}),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});

    const orderWait = waitForState(hostSock, (s) => s.lobbySettings.turnOrder[0] === guest2.id);
    expect(
      await emitIntent(hostSock, {
        type: 'SET_TURN_ORDER',
        playerIds: [guest2.id, bobId, guest1.id, hostId],
      }),
    ).toMatchObject({ok: true});
    const orderSnap = await orderWait;
    expect(orderSnap.lobbySettings.turnOrder).toEqual([guest2.id, bobId, guest1.id, hostId]);

    // 6. REMOVE_LOCAL_PLAYER (non-creator rejected; creator removes guest2 -> room now has 3 players)
    expect(
      await emitIntent(p2Sock, {type: 'REMOVE_LOCAL_PLAYER', playerId: guest2.id}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    const remWait = waitForState(
      hostSock,
      (s) => (s.lobbySettings.localPlayers?.length ?? 0) === 1,
    );
    expect(
      await emitIntent(hostSock, {type: 'REMOVE_LOCAL_PLAYER', playerId: guest2.id}),
    ).toMatchObject({ok: true});
    const remSnap = await remWait;
    expect(remSnap.lobbySettings.turnOrder).toEqual([bobId, guest1.id, hostId]);

    // 7. TRANSFER_HOST reassigns controllerMemberId of remaining local players to the new creator
    const xferWait = waitForState(
      p2Sock,
      (s) => s.me.isHost && s.lobbySettings.localPlayers?.[0]?.controllerMemberId === bobId,
    );
    expect(await emitIntent(hostSock, {type: 'TRANSFER_HOST', memberId: bobId})).toMatchObject({
      ok: true,
    });
    const xferSnap = await xferWait;
    expect(xferSnap.lobbySettings.localPlayers?.[0]?.controllerMemberId).toBe(bobId);
  });

  it('Milestone 2 (Hybrid Multi-Device Gameplay): spectator-Creator plays local seats end-to-end, remote player plays own turns, racks stay isolated', async () => {
    const srv = await startTestServer(true);
    const [hostSock, bobSock, specSock] = await Promise.all([
      connectClient(srv.url),
      connectClient(srv.url),
      connectClient(srv.url),
    ]);

    // Spectator Creator adds 2 local pass-and-play seats; Bob joins as remote player; Charlie joins as pure spectator
    const cRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Creator',
      playing: false,
    });
    if (!cRes.ok || !cRes.data) throw new Error('create failed');
    const {roomCode} = cRes.data;

    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 1'})).toMatchObject({
      ok: true,
    });
    const bobJoin = await emitIntent<{memberId: string}>(bobSock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    if (!bobJoin.ok || !bobJoin.data) throw new Error('bob join failed');
    const bobId = bobJoin.data.memberId;

    const add2Wait = waitForState(
      hostSock,
      (s) => (s.lobbySettings.localPlayers?.length ?? 0) === 2,
    );
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest 2'})).toMatchObject({
      ok: true,
    });
    const lobbySnap = await add2Wait;
    const guest1 = lobbySnap.lobbySettings.localPlayers![0]!;
    const guest2 = lobbySnap.lobbySettings.localPlayers![1]!;

    expect(
      await emitIntent(specSock, {
        type: 'JOIN_ROOM',
        code: roomCode,
        name: 'BigScreen',
        role: 'spectator',
      }),
    ).toMatchObject({ok: true});

    // Enable manual rack mode and order turns: Guest 1 -> Bob -> Guest 2
    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
        scorelessTurnLimit: 6,
        distributionMode: 'manual',
      }),
    ).toMatchObject({ok: true});
    expect(
      await emitIntent(hostSock, {
        type: 'SET_TURN_ORDER',
        playerIds: [guest1.id, bobId, guest2.id],
      }),
    ).toMatchObject({ok: true});

    const hostStartWait = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    const bobStartWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    const specStartWait = waitForState(specSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    const [hostStart, bobStart, specStart] = await Promise.all([
      hostStartWait,
      bobStartWait,
      specStartWait,
    ]);

    expect(hostStart.game?.players.map((p) => p.name)).toEqual(['Guest 1', 'Bob', 'Guest 2']);
    expect(hostStart.game?.players[0]?.isLocal).toBe(true);
    expect(hostStart.game?.players[1]?.isLocal).toBeUndefined();
    expect(hostStart.game?.players[2]?.isLocal).toBe(true);

    // Creator sets racks for owned local seats; Bob sets Bob's rack; cross-ownership SET_RACK is FORBIDDEN
    expect(
      await emitIntent(hostSock, {
        type: 'SET_RACK',
        playerId: guest1.id,
        symbols: ['H', 'E', 'L', 'L', 'O'],
      }),
    ).toMatchObject({ok: true});
    expect(
      await emitIntent(hostSock, {
        type: 'SET_RACK',
        playerId: guest2.id,
        symbols: ['C', 'A', 'T'],
      }),
    ).toMatchObject({ok: true});
    expect(
      await emitIntent(hostSock, {
        type: 'SET_RACK',
        playerId: bobId,
        symbols: ['Q', 'Z'],
      }),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    const bobRackWait = waitForState(bobSock, (s) => (s.game?.myRacks?.[bobId]?.length ?? 0) === 2);
    const hostPostRackWait = waitForState(hostSock, (s) => s.game?.rackCounts?.[bobId] === 2);
    expect(await emitIntent(bobSock, {type: 'SET_RACK', symbols: ['Q', 'Z']})).toMatchObject({
      ok: true,
    });
    const [bobSnapAfterRack, hostSnapAfterRack] = await Promise.all([
      bobRackWait,
      hostPostRackWait,
    ]);

    // Verify strict rack isolation
    expect(hostSnapAfterRack.game?.allRacks).toBeUndefined();
    expect(hostSnapAfterRack.game?.myRacks).toEqual({
      [guest1.id]: ['H', 'E', 'L', 'L', 'O'],
      [guest2.id]: ['C', 'A', 'T'],
    });
    expect(bobSnapAfterRack.game?.allRacks).toBeUndefined();
    expect(bobSnapAfterRack.game?.myRacks).toEqual({
      [bobId]: ['Q', 'Z'],
    });
    // Pure spectator still sees allRacks
    expect(specStart.game?.allRacks).toBeDefined();
    expect(bobStart.game?.allRacks).toBeUndefined();

    // Turn 0 (Guest 1): Bob cannot act; Spectator-Creator plays HELLO for Guest 1 -> advances to Bob
    expect(await emitIntent(bobSock, {type: 'PASS'})).toMatchObject({
      ok: false,
      code: 'NOT_YOUR_TURN',
    });
    const turn1Wait = waitForState(hostSock, (s) => s.game?.turnIndex === 1);
    expect(
      await emitIntent(hostSock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 3, symbol: 'H', blank: false},
          {r: 7, c: 4, symbol: 'E', blank: false},
          {r: 7, c: 5, symbol: 'L', blank: false},
          {r: 7, c: 6, symbol: 'L', blank: false},
          {r: 7, c: 7, symbol: 'O', blank: false},
        ],
      }),
    ).toMatchObject({ok: true});
    await turn1Wait;

    // Turn 1 (Bob): Creator CANNOT act (PLAY_MOVE / PASS / EXCHANGE) or reorder Bob's rack
    expect(await emitIntent(hostSock, {type: 'PASS'})).toMatchObject({
      ok: false,
      code: 'NOT_YOUR_TURN',
    });
    expect(
      await emitIntent(hostSock, {type: 'REORDER_RACK', playerId: bobId, symbols: ['Z', 'Q']}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    const turn2Wait = waitForState(hostSock, (s) => s.game?.turnIndex === 2);
    expect(await emitIntent(bobSock, {type: 'PASS'})).toMatchObject({ok: true});
    const turn2Snap = await turn2Wait;
    expect(turn2Snap.game?.myRack).toEqual(['C', 'A', 'T']);

    // Turn 2 (Guest 2): Creator reorders Guest 2's rack and gets rack_order event
    const rackOrderWait = new Promise<{playerId: string; symbols: string[]}>((resolve) => {
      hostSock.once('rack_order', resolve);
    });
    expect(
      await emitIntent(hostSock, {
        type: 'REORDER_RACK',
        playerId: guest2.id,
        symbols: ['T', 'A', 'C'],
      }),
    ).toMatchObject({ok: true});
    expect(await rackOrderWait).toEqual({playerId: guest2.id, symbols: ['T', 'A', 'C']});

    // Ending & leftovers + Rematch with local seats
    const endingWait = waitForState(hostSock, (s) => s.game?.status === 'ending');
    expect(await emitIntent(hostSock, {type: 'BEGIN_ENDING', declaredBy: guest1.id})).toMatchObject(
      {ok: true},
    );
    await endingWait;

    // Creator can set leftovers for Guest 2, blocked for Bob; Bob sets Bob's leftovers
    expect(
      await emitIntent(hostSock, {
        type: 'SET_LEFTOVERS',
        playerId: guest2.id,
        symbols: ['C', 'A', 'T'],
      }),
    ).toMatchObject({ok: true});
    expect(
      await emitIntent(hostSock, {
        type: 'SET_LEFTOVERS',
        playerId: bobId,
        symbols: ['Q', 'Z'],
      }),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});
    expect(
      await emitIntent(bobSock, {
        type: 'SET_LEFTOVERS',
        playerId: bobId,
        symbols: ['Q', 'Z'],
      }),
    ).toMatchObject({ok: true});

    const finWait = waitForState(hostSock, (s) => s.game?.status === 'finished');
    expect(await emitIntent(hostSock, {type: 'FINALIZE'})).toMatchObject({ok: true});
    const finSnap = await finWait;
    expect(finSnap.game?.result?.ranking.length).toBe(3);

    const rematchWait = waitForState(
      hostSock,
      (s) => s.game?.status === 'in_progress' && s.game.turnNumber === 1,
    );
    expect(await emitIntent(hostSock, {type: 'REMATCH'})).toMatchObject({ok: true});
    const rematchSnap = await rematchWait;
    expect(rematchSnap.game?.players.map((p) => p.name)).toEqual(['Guest 1', 'Bob', 'Guest 2']);
    expect(rematchSnap.game?.players[0]?.isLocal).toBe(true);
  });

  it('END-1: Early Ending voting tracks connected devices, handles decline/disconnect, and runs immediately with 0 other player devices', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const bobSock = await connectClient(url);
    const specSock = await connectClient(url);

    // 1. Room with Host (spectator controlling 2 local seats) + Spectator only (0 other player devices)
    const soloCreate = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'TableHost',
      playing: false,
    });
    if (!soloCreate.ok) throw new Error(soloCreate.message);
    const soloCode = soloCreate.data!.roomCode;

    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Local 1'})).toMatchObject({
      ok: true,
    });
    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Local 2'})).toMatchObject({
      ok: true,
    });
    expect(
      await emitIntent(specSock, {
        type: 'JOIN_ROOM',
        code: soloCode,
        name: 'TV',
        role: 'spectator',
      }),
    ).toMatchObject({ok: true});

    const soloStartWait = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await soloStartWait;

    // Non-host spectator cannot propose or vote on Early Ending
    expect(await emitIntent(specSock, {type: 'PROPOSE_EARLY_ENDING'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // Only 1 connected player-controlling device (host controlling Local 1 & Local 2) -> ends immediately
    const soloEndingWait = waitForState(hostSock, (s) => s.game?.status === 'ending');
    expect(await emitIntent(hostSock, {type: 'PROPOSE_EARLY_ENDING'})).toMatchObject({ok: true});
    const soloEndingSnap = await soloEndingWait;
    expect(soloEndingSnap.game?.ending?.finisherId).toBeUndefined();
    expect(soloEndingSnap.earlyEndingVote).toBeUndefined();

    // 2. Multi-device room: Host + 1 local seat + Bob (remote player device) + TV (spectator)
    const multiCreate = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    if (!multiCreate.ok) throw new Error(multiCreate.message);
    const multiCode = multiCreate.data!.roomCode;
    const aliceId = multiCreate.data!.memberId;

    expect(
      await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Proxy Guest'}),
    ).toMatchObject({ok: true});
    const bobJoin = await emitIntent<{memberId: string}>(bobSock, {
      type: 'JOIN_ROOM',
      code: multiCode,
      name: 'Bob',
      role: 'player',
    });
    if (!bobJoin.ok) throw new Error(bobJoin.message);
    const bobId = bobJoin.data!.memberId;

    const multiSpecSock = await connectClient(url);
    expect(
      await emitIntent(multiSpecSock, {
        type: 'JOIN_ROOM',
        code: multiCode,
        name: 'WallScreen',
        role: 'spectator',
      }),
    ).toMatchObject({ok: true});

    const multiStartWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await multiStartWait;

    // Bob proposes Early Ending -> eligibleMemberIds are just the 2 connected devices [aliceId, bobId]
    const voteOpenWait = waitForState(hostSock, (s) => Boolean(s.earlyEndingVote));
    expect(await emitIntent(bobSock, {type: 'PROPOSE_EARLY_ENDING'})).toMatchObject({ok: true});
    const voteOpenSnap = await voteOpenWait;
    expect(voteOpenSnap.earlyEndingVote).toEqual({
      proposedByMemberId: bobId,
      proposedByName: 'Bob',
      eligibleMemberIds: expect.arrayContaining([aliceId, bobId]),
      confirmedMemberIds: [bobId],
    });
    expect(voteOpenSnap.earlyEndingVote?.eligibleMemberIds.length).toBe(2);
    expect(voteOpenSnap.game?.status).toBe('in_progress');

    // Host declines -> vote clears and game remains in_progress
    const voteClearedWait = waitForState(bobSock, (s) => s.earlyEndingVote === undefined);
    expect(await emitIntent(hostSock, {type: 'VOTE_EARLY_ENDING', accept: false})).toMatchObject({
      ok: true,
    });
    const voteClearedSnap = await voteClearedWait;
    expect(voteClearedSnap.game?.status).toBe('in_progress');

    // Host proposes, Bob confirms -> unanimous -> BEGIN_ENDING (no finisher)
    const voteReopenWait = waitForState(bobSock, (s) => Boolean(s.earlyEndingVote));
    expect(await emitIntent(hostSock, {type: 'PROPOSE_EARLY_ENDING'})).toMatchObject({ok: true});
    await voteReopenWait;

    const multiEndingWait = waitForState(hostSock, (s) => s.game?.status === 'ending');
    expect(await emitIntent(bobSock, {type: 'VOTE_EARLY_ENDING', accept: true})).toMatchObject({
      ok: true,
    });
    const multiEndingSnap = await multiEndingWait;
    expect(multiEndingSnap.game?.ending?.finisherId).toBeUndefined();
    expect(multiEndingSnap.earlyEndingVote).toBeUndefined();

    // Cancel ending, propose again, and disconnect Bob -> remaining connected device (Alice) finishes unanimously
    const resumeWait = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'CANCEL_ENDING'})).toMatchObject({ok: true});
    await resumeWait;

    const voteWait3 = waitForState(hostSock, (s) => Boolean(s.earlyEndingVote));
    expect(await emitIntent(hostSock, {type: 'PROPOSE_EARLY_ENDING'})).toMatchObject({ok: true});
    await voteWait3;

    const disconnectEndingWait = waitForState(hostSock, (s) => s.game?.status === 'ending');
    bobSock.disconnect();
    const disconnectEndingSnap = await disconnectEndingWait;
    expect(disconnectEndingSnap.game?.ending?.finisherId).toBeUndefined();
    expect(disconnectEndingSnap.earlyEndingVote).toBeUndefined();
  });

  it('PARITY-1: BACK_TO_LOBBY is host-only on finished games, clears room events, preserves settings/players, and allows starting again', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const bobSock = await connectClient(url);
    const specSock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    if (!createRes.ok) throw new Error(createRes.message);
    const code = createRes.data!.roomCode;

    expect(await emitIntent(hostSock, {type: 'ADD_LOCAL_PLAYER', name: 'Guest'})).toMatchObject({
      ok: true,
    });
    const bobJoin = await emitIntent<{memberId: string}>(bobSock, {
      type: 'JOIN_ROOM',
      code,
      name: 'Bob',
      role: 'player',
    });
    expect(bobJoin.ok).toBe(true);
    expect(
      await emitIntent(specSock, {
        type: 'JOIN_ROOM',
        code,
        name: 'TV',
        role: 'spectator',
      }),
    ).toMatchObject({ok: true});

    const startWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await startWait;

    // Non-host player & spectator are forbidden during active play too
    expect(await emitIntent(bobSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(await emitIntent(specSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // Host can exit to lobby mid-game, returning all devices cleanly while keeping settings & members
    const activeExitHostWait = waitForState(hostSock, (s) => s.game === null);
    const activeExitBobWait = waitForState(bobSock, (s) => s.game === null);
    const activeExitSpecWait = waitForState(specSock, (s) => s.game === null);
    expect(await emitIntent(hostSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({ok: true});
    const [activeHostLobby, activeBobLobby, activeSpecLobby] = await Promise.all([
      activeExitHostWait,
      activeExitBobWait,
      activeExitSpecWait,
    ]);
    expect(activeHostLobby.game).toBeNull();
    expect(activeBobLobby.game).toBeNull();
    expect(activeSpecLobby.game).toBeNull();

    // Restart and finish the game to confirm BACK_TO_LOBBY also works post-game
    const postActiveRestartWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await postActiveRestartWait;

    // Finish the game
    expect(await emitIntent(hostSock, {type: 'BEGIN_ENDING'})).toMatchObject({ok: true});
    const finWait = waitForState(hostSock, (s) => s.game?.status === 'finished');
    expect(await emitIntent(hostSock, {type: 'FINALIZE'})).toMatchObject({ok: true});
    await finWait;

    // Non-host player & spectator are forbidden
    expect(await emitIntent(bobSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(await emitIntent(specSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    // Host returns everyone to lobby
    const hostLobbyWait = waitForState(hostSock, (s) => s.game === null);
    const bobLobbyWait = waitForState(bobSock, (s) => s.game === null);
    const specLobbyWait = waitForState(specSock, (s) => s.game === null);
    expect(await emitIntent(hostSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({ok: true});

    const [hostLobby, bobLobby, specLobby] = await Promise.all([
      hostLobbyWait,
      bobLobbyWait,
      specLobbyWait,
    ]);
    expect(hostLobby.game).toBeNull();
    expect(bobLobby.game).toBeNull();
    expect(specLobby.game).toBeNull();
    expect(hostLobby.members).toHaveLength(3);
    expect(hostLobby.lobbySettings.localPlayers?.map((p) => p.name)).toEqual(['Guest']);

    // Host can adjust settings and start a new game from the lobby
    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'fixed', seconds: 90, penaltyPerMinute: 10},
        scorelessTurnLimit: 4,
      }),
    ).toMatchObject({ok: true});
    const restartWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    const restarted = await restartWait;
    expect(restarted.game?.settings.scorelessTurnLimit).toBe(4);
    expect(restarted.game?.players.map((p) => p.name)).toEqual(['Alice', 'Guest', 'Bob']);
  });

  it('ADJ-1: enforces host-only ADJUST_TIME (chess & fixed) and ADJUST_MOVE (off & manual, rejected in auto) with SQLite in-place mutation + audit event persistence across room reload', async () => {
    const {server, url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const bobSock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    if (!createRes.ok) throw new Error(createRes.message);
    const code = createRes.data!.roomCode;
    const aliceId = createRes.data!.memberId;

    const bobJoin = await emitIntent<{memberId: string; sessionToken: string}>(bobSock, {
      type: 'JOIN_ROOM',
      code,
      name: 'Bob',
      role: 'player',
    });
    if (!bobJoin.ok) throw new Error(bobJoin.message);
    const bobId = bobJoin.data!.memberId;

    // 1. Configure Fixed timer (60s) and off distributionMode
    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'fixed', seconds: 60, penaltyPerMinute: 10},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
      }),
    ).toMatchObject({ok: true});

    const startWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await startWait;

    // Non-host cannot ADJUST_TIME or ADJUST_MOVE
    expect(
      await emitIntent(bobSock, {type: 'ADJUST_TIME', playerId: aliceId, remainingSeconds: 120}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Alice plays AT (4 pts) and Bob plays E (3 pts)
    const afterM2Wait = waitForState(bobSock, (s) => s.game?.turnIndex === 1);
    expect(
      await emitIntent(hostSock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 6, symbol: 'A', blank: false},
          {r: 7, c: 7, symbol: 'T', blank: false},
        ],
      }),
    ).toMatchObject({ok: true});
    await afterM2Wait;

    const afterM3Wait = waitForState(hostSock, (s) => s.game?.turnIndex === 0);
    expect(
      await emitIntent(bobSock, {
        type: 'PLAY_MOVE',
        tiles: [{r: 7, c: 8, symbol: 'E', blank: false}],
      }),
    ).toMatchObject({ok: true});
    await afterM3Wait;

    // Non-host cannot call ADJUST_MOVE
    expect(await emitIntent(bobSock, {type: 'ADJUST_MOVE', targetSeq: 2, tiles: []})).toMatchObject(
      {ok: false, code: 'FORBIDDEN'},
    );

    // Host adjusts active player (Alice) time in Fixed mode to 150s
    const afterTimeWait = waitForState(
      bobSock,
      (s) => s.game?.clock.fixedOverrides?.[aliceId] === 150,
    );
    expect(
      await emitIntent(hostSock, {type: 'ADJUST_TIME', playerId: aliceId, remainingSeconds: 150}),
    ).toMatchObject({ok: true});
    const timeSnap = await afterTimeWait;
    expect(timeSnap.game?.events.some((e) => e.type === 'ADJUST_TIME')).toBe(true);

    // Host attempts breaking move adjustment (shifting #2 onto #3's occupied cell) -> rejected atomically, DB unchanged
    expect(
      await emitIntent(hostSock, {
        type: 'ADJUST_MOVE',
        targetSeq: 2,
        tiles: [
          {r: 7, c: 7, symbol: 'A', blank: false},
          {r: 7, c: 8, symbol: 'T', blank: false},
        ],
      }),
    ).toMatchObject({ok: false, code: 'INVALID_MOVE'});

    // Host changes #2's A -> Z (10) and T -> blank T (0): Alice 20, Bob 11, and logs ADJUST_MOVE
    const afterAdjMoveWait = waitForState(
      bobSock,
      (s) => s.game?.scores[aliceId] === 20 && s.game?.scores[bobId] === 11,
    );
    expect(
      await emitIntent(hostSock, {
        type: 'ADJUST_MOVE',
        targetSeq: 2,
        tiles: [
          {r: 7, c: 6, symbol: 'Z', blank: false},
          {r: 7, c: 7, symbol: 'T', blank: true},
        ],
      }),
    ).toMatchObject({ok: true});
    const adjMoveSnap = await afterAdjMoveWait;
    expect(adjMoveSnap.game?.events.some((e) => e.type === 'ADJUST_MOVE')).toBe(true);

    // Evict in-memory room to force SQLite reload and confirm in-place MOVE mutation + audit log persisted
    (server.roomManager as unknown as {rooms: Map<string, unknown>}).rooms.delete(code);
    const reloadedSnap = server.roomManager.getSnapshotForMember(code, aliceId);
    expect(reloadedSnap?.game?.scores[aliceId]).toBe(20);
    expect(reloadedSnap?.game?.scores[bobId]).toBe(11);
    expect(reloadedSnap?.game?.events.some((e) => e.type === 'ADJUST_MOVE')).toBe(true);
    expect(reloadedSnap?.game?.events.some((e) => e.type === 'ADJUST_TIME')).toBe(true);

    // Host clears Bob's move #3 to 0 tiles -> succeeds cleanly
    const afterClearWait = waitForState(bobSock, (s) => s.game?.scores[bobId] === 0);
    expect(
      await emitIntent(hostSock, {type: 'ADJUST_MOVE', targetSeq: 3, tiles: []}),
    ).toMatchObject({ok: true});
    const clearedSnap = await afterClearWait;
    expect(clearedSnap.game?.board[7][8]).toBeNull();

    // Finish & Rematch into Auto mode -> ADJUST_MOVE is disabled (BAD_REQUEST)
    expect(await emitIntent(hostSock, {type: 'BEGIN_ENDING'})).toMatchObject({ok: true});
    expect(await emitIntent(hostSock, {type: 'FINALIZE'})).toMatchObject({ok: true});
    expect(await emitIntent(hostSock, {type: 'BACK_TO_LOBBY'})).toMatchObject({ok: true});
    expect(
      await emitIntent(hostSock, {
        type: 'UPDATE_SETTINGS',
        tileSetId: 'builtin-en-100',
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
        scorelessTurnLimit: 6,
        distributionMode: 'auto',
      }),
    ).toMatchObject({ok: true});
    const autoStartWait = waitForState(
      hostSock,
      (s) => s.game?.settings.distributionMode === 'auto',
    );
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await autoStartWait;
    expect(
      await emitIntent(hostSock, {type: 'ADJUST_MOVE', targetSeq: 2, tiles: []}),
    ).toMatchObject({ok: false, code: 'BAD_REQUEST'});
  });

  it('LEAVE-1: LEAVE_ROOM abandons player seats, auto-skips turns, transfers Host on Host departure, and deletes empty rooms', async () => {
    const {url} = await startTestServer(true);
    const hostSock = await connectClient(url);
    const bobSock = await connectClient(url);
    const carolSock = await connectClient(url);
    const specSock = await connectClient(url);

    const createRes = await emitIntent<{roomCode: string; sessionToken: string; memberId: string}>(
      hostSock,
      {type: 'CREATE_ROOM', name: 'Alice', playing: true},
    );
    if (!createRes.ok) throw new Error(createRes.message);
    const code = createRes.data!.roomCode;
    const aliceToken = createRes.data!.sessionToken;
    const aliceId = createRes.data!.memberId;

    const bobJoin = await emitIntent<{memberId: string; sessionToken: string}>(bobSock, {
      type: 'JOIN_ROOM',
      code,
      name: 'Bob',
      role: 'player',
    });
    if (!bobJoin.ok) throw new Error(bobJoin.message);
    const bobId = bobJoin.data!.memberId;
    const bobToken = bobJoin.data!.sessionToken;

    const carolJoin = await emitIntent<{memberId: string}>(carolSock, {
      type: 'JOIN_ROOM',
      code,
      name: 'Carol',
      role: 'player',
    });
    if (!carolJoin.ok) throw new Error(carolJoin.message);
    const carolId = carolJoin.data!.memberId;

    const specJoin = await emitIntent<{memberId: string}>(specSock, {
      type: 'JOIN_ROOM',
      code,
      name: 'TV',
      role: 'spectator',
    });
    if (!specJoin.ok) throw new Error(specJoin.message);

    // Ensure turn order is Alice -> Bob -> Carol
    expect(
      await emitIntent(hostSock, {type: 'SET_TURN_ORDER', playerIds: [aliceId, bobId, carolId]}),
    ).toMatchObject({ok: true});

    const startWait = waitForState(bobSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await startWait;

    // Spectator leaves without emitting an ABANDON event
    const specLeaveWait = waitForState(hostSock, (s) => s.members.length === 3);
    expect(await emitIntent(specSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    const afterSpecLeave = await specLeaveWait;
    expect(afterSpecLeave.game?.abandonedPlayerIds ?? []).toEqual([]);

    // Alice plays AT -> Bob becomes active
    const bobTurnWait = waitForState(
      carolSock,
      (s) => s.game?.players[s.game.turnIndex]?.id === bobId,
    );
    expect(
      await emitIntent(hostSock, {
        type: 'PLAY_MOVE',
        tiles: [
          {r: 7, c: 6, symbol: 'A', blank: false},
          {r: 7, c: 7, symbol: 'T', blank: false},
        ],
      }),
    ).toMatchObject({ok: true});
    await bobTurnWait;

    // Bob leaves room mid-turn -> Bob seat abandoned, turn auto-skips to Carol immediately, and Bob's token becomes invalid
    const afterBobLeaveWait = waitForState(
      carolSock,
      (s) =>
        (s.game?.abandonedPlayerIds ?? []).includes(bobId) &&
        s.game?.players[s.game.turnIndex]?.id === carolId,
    );
    expect(await emitIntent(bobSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    const afterBobLeave = await afterBobLeaveWait;
    expect(afterBobLeave.members.map((m) => m.id)).toEqual([aliceId, carolId]);
    expect(
      await emitIntent(bobSock, {type: 'RESUME_SESSION', code, sessionToken: bobToken}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Host (Alice) leaves room while Carol remains -> Host transfers to Carol and Alice's seat is abandoned
    const afterHostLeaveWait = waitForState(
      carolSock,
      (s) =>
        s.me.isHost &&
        s.members.length === 1 &&
        (s.game?.abandonedPlayerIds ?? []).includes(aliceId) &&
        (s.game?.abandonedPlayerIds ?? []).includes(bobId),
    );
    expect(await emitIntent(hostSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    const afterHostLeave = await afterHostLeaveWait;
    expect(afterHostLeave.me.isHost).toBe(true);
    expect(
      await emitIntent(hostSock, {type: 'RESUME_SESSION', code, sessionToken: aliceToken}),
    ).toMatchObject({ok: false, code: 'FORBIDDEN'});

    // Carol (now Host & last member) leaves -> room is deleted cleanly
    expect(await emitIntent(carolSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    expect(
      await emitIntent(carolSock, {type: 'RESUME_SESSION', code, sessionToken: aliceToken}),
    ).toMatchObject({ok: false, code: 'ROOM_NOT_FOUND'});
  });

  it('GET /api/rooms/:code returns public room status without leaking private fields and 404s when missing or malformed', async () => {
    const {url} = await startTestServer();

    // Missing and malformed room codes return 404
    const missingRes = await fetch(`${url}/api/rooms/ZZZZZ`);
    expect(missingRes.status).toBe(404);
    expect(missingRes.headers.get('cache-control')).toBe('no-store');

    const badRes = await fetch(`${url}/api/rooms/${encodeURIComponent('bad!code')}`);
    expect(badRes.status).toBe(404);

    // Create room with host Alice (playing) and join Bob (playing)
    const hostSock = await connectClient(url);
    const bobSock = await connectClient(url);
    const createRes = await emitIntent<{roomCode: string; sessionToken: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'SecretHostName',
      playing: true,
    });
    if (!createRes.ok) throw new Error(createRes.message);
    const code = createRes.data!.roomCode;
    const hostToken = createRes.data!.sessionToken;

    // Lobby lookup (lowercase code accepted) returns strictly public metadata
    const lobbyRes = await fetch(`${url}/api/rooms/${code.toLowerCase()}`);
    expect(lobbyRes.status).toBe(200);
    expect(lobbyRes.headers.get('cache-control')).toBe('no-store');
    const lobbyBody = (await lobbyRes.json()) as Record<string, unknown>;
    expect(lobbyBody).toEqual({
      code,
      phase: 'lobby',
      playerCount: 1,
      maxPlayers: 4,
      spectatorCount: 0,
      maxSpectators: 20,
      canJoinAsPlayer: true,
      canJoinAsSpectator: true,
    });
    const rawLobbyText = JSON.stringify(lobbyBody);
    expect(rawLobbyText).not.toContain('SecretHostName');
    expect(rawLobbyText).not.toContain(hostToken);

    // Start game with 2 players -> phase becomes in_progress, canJoinAsPlayer is false
    expect(
      await emitIntent(bobSock, {type: 'JOIN_ROOM', code, name: 'Bob', role: 'player'}),
    ).toMatchObject({ok: true});
    const started = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect(await emitIntent(hostSock, {type: 'START_GAME'})).toMatchObject({ok: true});
    await started;

    const liveRes = await fetch(`${url}/api/rooms/${code}`);
    expect(liveRes.status).toBe(200);
    expect(await liveRes.json()).toEqual({
      code,
      phase: 'in_progress',
      playerCount: 2,
      maxPlayers: 4,
      spectatorCount: 0,
      maxSpectators: 20,
      canJoinAsPlayer: false,
      canJoinAsSpectator: true,
    });

    // Both leave -> room deleted -> 404 again
    expect(await emitIntent(bobSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    expect(await emitIntent(hostSock, {type: 'LEAVE_ROOM'})).toMatchObject({ok: true});
    const goneRes = await fetch(`${url}/api/rooms/${code}`);
    expect(goneRes.status).toBe(404);
  });
});
