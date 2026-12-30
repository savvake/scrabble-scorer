import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, describe, expect, it} from 'vitest';
import {io as ioClient, type Socket} from 'socket.io-client';
import type {AckResponse} from '../../src/protocol/errors.ts';
import type {RoomStateSnapshot} from '../../src/protocol/state.ts';
import {DEFAULT_CHALLENGE_SETTINGS} from '../../src/engine/dictionary.ts';
import type {DictionarySummary} from '../../src/engine/types.ts';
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

describe('SPEC 15 Dictionaries REST API & Server Challenge Flow', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(dbFile: string): Promise<{server: ServerAppInstance; url: string}> {
    const server = createServerApp({dbPath: dbFile, skipRateLimit: true});
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    return {server, url: `http://127.0.0.1:${port}`};
  }

  function connectClient(url: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = ioClient(url, {transports: ['websocket'], reconnection: false});
      cleanups.push(async () => {
        s.disconnect();
      });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  }

  it('seeds built-in WESPA, checks words, enforces owner upload/delete, and persists across restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-dict-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    let inst = await bootServer(dbFile);
    cleanups.push(async () => {
      await inst.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const ownerA = 'dict-owner-alpha-1234';
    const ownerB = 'dict-owner-beta-5678';

    const listRes = await fetch(`${inst.url}/api/dictionaries`, {
      headers: {'X-Owner-Key': ownerA},
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as DictionarySummary[];
    const wespa = list.find((d) => d.id === 'builtin-en-wespa');
    expect(wespa).toBeDefined();
    expect(wespa?.locale).toBe('en');
    expect(wespa?.builtIn).toBe(true);
    expect(wespa?.canDelete).toBe(false);
    expect(wespa?.wordCount).toBe(279076);

    const checkValid = await fetch(`${inst.url}/api/dictionaries/builtin-en-wespa/check`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({word: 'qi'}),
    });
    expect(checkValid.status).toBe(200);
    expect(await checkValid.json()).toMatchObject({normalized: 'QI', valid: true});

    const checkInvalid = await fetch(`${inst.url}/api/dictionaries/builtin-en-wespa/check`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({word: 'zzzzzz'}),
    });
    expect(checkInvalid.status).toBe(200);
    expect(await checkInvalid.json()).toMatchObject({normalized: 'ZZZZZZ', valid: false});

    // Cannot delete built-in
    const delBuiltIn = await fetch(`${inst.url}/api/dictionaries/builtin-en-wespa`, {
      method: 'DELETE',
      headers: {'X-Owner-Key': ownerA},
    });
    expect(delBuiltIn.status).toBe(403);

    // Upload custom word list
    const uploadRes = await fetch(`${inst.url}/api/dictionaries`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({
        name: 'Custom House List',
        locale: 'en',
        rawText: '# header\nqi\nQI\nxq\na\nza extra comment\n',
      }),
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as DictionarySummary & {
      diagnostics: {duplicatesRemoved: number; ignoredLines: number};
    };
    expect(uploaded.wordCount).toBe(3); // QI, XQ, ZA
    expect(uploaded.canDelete).toBe(true);
    expect(uploaded.diagnostics.duplicatesRemoved).toBe(1);

    // Different owner cannot delete
    const delForbidden = await fetch(`${inst.url}/api/dictionaries/${uploaded.id}`, {
      method: 'DELETE',
      headers: {'X-Owner-Key': ownerB},
    });
    expect(delForbidden.status).toBe(403);

    // Restart server & verify persistence + filter
    await inst.server.close();
    inst = await bootServer(dbFile);

    const filteredRes = await fetch(`${inst.url}/api/dictionaries?locale=en&q=house`, {
      headers: {'X-Owner-Key': ownerA},
    });
    const filtered = (await filteredRes.json()) as DictionarySummary[];
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe(uploaded.id);
    expect(filtered[0]?.canDelete).toBe(true);

    const delOwner = await fetch(`${inst.url}/api/dictionaries/${uploaded.id}`, {
      method: 'DELETE',
      headers: {'X-Owner-Key': ownerA},
    });
    expect(delOwner.status).toBe(200);
  });

  it('handles auto-judged dictionary challenges, auto-deal bag privacy, and manual host pause adjudication', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-chal-srv-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    const inst = await bootServer(dbFile);
    cleanups.push(async () => {
      await inst.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const hostSock = await connectClient(inst.url);
    const p2Sock = await connectClient(inst.url);
    const specSock = await connectClient(inst.url);

    const createRes = await emitIntent<{roomCode: string; memberId: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';

    const joinRes = await emitIntent<{memberId: string}>(p2Sock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Bob',
      role: 'player',
    });
    expect(joinRes.ok).toBe(true);

    const specJoin = await emitIntent(specSock, {
      type: 'JOIN_ROOM',
      code: roomCode,
      name: 'Watcher',
      role: 'spectator',
    });
    expect(specJoin.ok).toBe(true);

    // Configure Dictionary Judge + Auto Deal + Double Challenge
    const cfgRes = await emitIntent(hostSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 1500, penaltyPerMinute: 10},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        challengerScope: 'next_player',
        windowMode: 'action',
        judgeMode: 'dictionary',
        dictionaryId: 'builtin-en-wespa',
      },
    });
    expect(cfgRes.ok).toBe(true);

    const waitStart = waitForState(p2Sock, (s) => s.game?.status === 'in_progress');
    const startRes = await emitIntent(hostSock, {type: 'START_GAME', firstPlayerIndex: 0});
    expect(startRes.ok).toBe(true);
    const started = await waitStart;
    const aliceRack = started.game!.allRacks
      ? started.game!.allRacks[started.game!.players[0]!.id]!
      : [];
    // Wait: p2Sock snapshot shouldn't have Alice's rack; get Alice's rack from hostSock or wait
    expect(aliceRack).toEqual([]);

    // Request latest snapshot for host by doing a harmless reorder or inspecting host state via socket listener
    const hostSnapPromise = waitForState(hostSock, (s) => Boolean(s.game));
    // Re-trigger state via NOOP? Just update settings? No, socket already received state on START_GAME; let's attach listener before START_GAME in second part, or use getSnapshotForMember!
    const hostSnap = inst.server.roomManager.getSnapshotForMember(
      roomCode,
      createRes.ok ? createRes.data!.memberId : '',
    )!;
    void hostSnapPromise;
    const hRack = hostSnap.game!.myRack!;
    expect(hRack).toHaveLength(7);

    // Alice plays 2 tiles from her rack at (7,7) and (7,8) (probably bogus word unless lucky, either way challenge works!)
    const waitAfterMove = waitForState(
      p2Sock,
      (s) => (s.game?.challengeWindow?.targetSeq ?? 0) === 2,
    );
    const moveRes = await emitIntent(hostSock, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 7, symbol: hRack[0] === '?' ? 'X' : hRack[0]!, blank: hRack[0] === '?'},
        {r: 7, c: 8, symbol: hRack[1] === '?' ? 'Z' : hRack[1]!, blank: hRack[1] === '?'},
      ],
    });
    expect(moveRes.ok).toBe(true);
    const afterMove = await waitAfterMove;
    expect(afterMove.game!.challengeWindow?.targetSeq).toBe(2);

    // Spectator cannot challenge
    const specChal = await emitIntent(specSock, {type: 'RAISE_CHALLENGE'});
    expect(specChal.ok).toBe(false);
    if (!specChal.ok) expect(specChal.code).toBe('FORBIDDEN');

    // Bob challenges Alice's move
    const waitAfterChal = waitForState(p2Sock, (s) => Boolean(s.game?.lastChallengeOutcome));
    const bobChal = await emitIntent(p2Sock, {type: 'RAISE_CHALLENGE'});
    expect(bobChal.ok).toBe(true);
    const afterChal = await waitAfterChal;
    expect(afterChal.game!.lastChallengeOutcome).toBeTruthy();

    // Verify nextBagOrder is NEVER leaked to players in events
    const chalEvent = afterChal.game!.events.find((e) => e.type === 'CHALLENGE_RESOLVED');
    expect(chalEvent).toBeDefined();
    expect(
      chalEvent && 'nextBagOrder' in chalEvent ? chalEvent.nextBagOrder : undefined,
    ).toBeUndefined();

    // Now test Manual Judge Off flow in a second room
    const host2 = await connectClient(inst.url);
    const p2b = await connectClient(inst.url);
    const c2 = await emitIntent<{roomCode: string}>(host2, {
      type: 'CREATE_ROOM',
      name: 'Host2',
      playing: true,
    });
    const code2 = c2.ok ? c2.data!.roomCode : '';
    await emitIntent(p2b, {type: 'JOIN_ROOM', code: code2, name: 'Challenger', role: 'player'});
    await emitIntent(host2, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 1500, penaltyPerMinute: 10},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'manual',
      },
    });
    await emitIntent(host2, {type: 'START_GAME', firstPlayerIndex: 0});
    await emitIntent(host2, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'X', blank: false},
      ],
    });

    const waitPaused = waitForState(p2b, (s) => s.game?.status === 'paused');
    const raiseManual = await emitIntent(p2b, {type: 'RAISE_CHALLENGE'});
    expect(raiseManual.ok).toBe(true);
    const pausedSnap = await waitPaused;
    expect(pausedSnap.game!.pendingChallenge?.targetSeq).toBe(2);

    // Moves and resume are blocked while paused for pending manual ruling
    const blockedPass = await emitIntent(p2b, {type: 'PASS'});
    expect(blockedPass.ok).toBe(false);
    const blockedResume = await emitIntent(host2, {type: 'RESUME'});
    expect(blockedResume.ok).toBe(false);

    // Non-host cannot resolve manual challenge
    const nonHostResolve = await emitIntent(p2b, {type: 'RESOLVE_MANUAL_CHALLENGE', valid: false});
    expect(nonHostResolve.ok).toBe(false);
    if (!nonHostResolve.ok) expect(nonHostResolve.code).toBe('FORBIDDEN');

    // Host rules word invalid -> retracts move and automatically resumes game
    const waitResumed = waitForState(p2b, (s) => s.game?.status === 'in_progress');
    const hostResolve = await emitIntent(host2, {type: 'RESOLVE_MANUAL_CHALLENGE', valid: false});
    expect(hostResolve.ok).toBe(true);
    const resumedSnap = await waitResumed;
    expect(resumedSnap.game!.pendingChallenge).toBeNull();
    expect(resumedSnap.game!.retractedMoveSeqs).toContain(2);
    expect(resumedSnap.game!.board[7]![7]).toBeNull();
  });

  it('preserves strictReject (Valid-only) in Multi-Device UPDATE_SETTINGS and enforces it on PLAY_MOVE', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-strict-srv-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    const inst = await bootServer(dbFile);
    cleanups.push(async () => {
      await inst.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const hostSock = await connectClient(inst.url);
    const p2Sock = await connectClient(inst.url);

    const createRes = await emitIntent<{roomCode: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';
    await emitIntent(p2Sock, {type: 'JOIN_ROOM', code: roomCode, name: 'Bob', role: 'player'});

    const waitStrict = waitForState(
      hostSock,
      (s) => s.lobbySettings.challenge?.strictReject === true,
    );
    const updRes = await emitIntent(hostSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: false,
        judgeMode: 'dictionary',
        dictionaryId: 'builtin-en-wespa',
        strictReject: true,
      },
    });
    expect(updRes.ok).toBe(true);
    const strictSnap = await waitStrict;
    expect(strictSnap.lobbySettings.challenge?.strictReject).toBe(true);
    expect(strictSnap.lobbySettings.challenge?.enabled).toBe(false);

    const waitStarted = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect((await emitIntent(hostSock, {type: 'START_GAME', firstPlayerIndex: 0})).ok).toBe(true);
    await waitStarted;

    // Invalid word is rejected on submit
    const badMove = await emitIntent(hostSock, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'X', blank: false},
      ],
    });
    expect(badMove.ok).toBe(false);
    if (!badMove.ok) {
      expect(badMove.code).toBe('INVALID_MOVE');
      expect(badMove.details).toBe('INVALID_WORD');
    }

    // Valid word is accepted with no challenge window opened
    const waitValidMove = waitForState(hostSock, (s) => (s.game?.turnNumber ?? 1) === 2);
    const goodMove = await emitIntent(hostSock, {
      type: 'PLAY_MOVE',
      tiles: [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'I', blank: false},
      ],
    });
    expect(goodMove.ok).toBe(true);
    const afterGood = await waitValidMove;
    expect(afterGood.game?.challengeWindow).toBeNull();
  });

  it('supports per-word wordIndices & mixed wordValids host rulings over Socket.IO and enforces overtime forfeit auto-finalize', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-patch1-srv-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    const inst = await bootServer(dbFile);
    cleanups.push(async () => {
      await inst.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const hostSock = await connectClient(inst.url);
    const p2Sock = await connectClient(inst.url);

    const createRes = await emitIntent<{roomCode: string}>(hostSock, {
      type: 'CREATE_ROOM',
      name: 'Alice',
      playing: true,
    });
    expect(createRes.ok).toBe(true);
    const roomCode = createRes.ok ? createRes.data!.roomCode : '';
    await emitIntent(p2Sock, {type: 'JOIN_ROOM', code: roomCode, name: 'Bob', role: 'player'});

    const updRes = await emitIntent(hostSock, {
      type: 'UPDATE_SETTINGS',
      tileSetId: 'builtin-en-100',
      timer: {mode: 'fixed', seconds: 30, penaltyPerMinute: 10, maxOvertimeSeconds: 60},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        challengerScope: 'any_opponent',
        windowMode: 'action',
        judgeMode: 'manual',
        preset: 'custom',
        rules: {
          validChallengerPts: -2,
          validChallengerBurn: false,
          validChallengedPts: 3,
          invalidChallengerPts: 5,
          invalidChallengedPts: -4,
          validChallengerPerWord: true,
          validChallengedPerWord: false,
          invalidChallengerPerWord: true,
          invalidChallengedPerWord: true,
        },
      },
    });
    expect(updRes.ok).toBe(true);

    const waitStart = waitForState(hostSock, (s) => s.game?.status === 'in_progress');
    expect((await emitIntent(hostSock, {type: 'START_GAME', firstPlayerIndex: 0})).ok).toBe(true);
    await waitStart;

    // Alice plays QI at (7,7)-(7,8)
    expect(
      (
        await emitIntent(hostSock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 7, c: 7, symbol: 'Q', blank: false},
            {r: 7, c: 8, symbol: 'I', blank: false},
          ],
        })
      ).ok,
    ).toBe(true);

    // Bob plays parallel IN at (8,7)-(8,8) forming IN, Q? wait: (7,7)=Q, (7,8)=I -> (8,7)=A (QA), (8,8)=T (IT), across AT => words ['AT', 'QA', 'IT']
    const waitBobMove = waitForState(hostSock, (s) => s.game?.challengeWindow?.targetSeq === 3);
    expect(
      (
        await emitIntent(p2Sock, {
          type: 'PLAY_MOVE',
          tiles: [
            {r: 8, c: 7, symbol: 'A', blank: false},
            {r: 8, c: 8, symbol: 'T', blank: false},
          ],
        })
      ).ok,
    ).toBe(true);
    const afterBob = await waitBobMove;
    expect(afterBob.game?.challengeWindow?.words.map((w) => w.text)).toEqual(['AT', 'QA', 'IT']);

    // Empty or out-of-bounds wordIndices rejected
    const badChal = await emitIntent(hostSock, {type: 'RAISE_CHALLENGE', wordIndices: []});
    expect(badChal.ok).toBe(false);
    const oobChal = await emitIntent(hostSock, {type: 'RAISE_CHALLENGE', wordIndices: [5]});
    expect(oobChal.ok).toBe(false);

    // Alice challenges subset [0, 1] ('AT', 'QA')
    const waitPending = waitForState(hostSock, (s) => Boolean(s.game?.pendingChallenge));
    const chalRes = await emitIntent(hostSock, {type: 'RAISE_CHALLENGE', wordIndices: [0, 1]});
    expect(chalRes.ok).toBe(true);
    const pendingSnap = await waitPending;
    expect(pendingSnap.game?.pendingChallenge?.words.map((w) => w.text)).toEqual(['AT', 'QA']);

    // Host resolves mixed: AT valid, QA invalid -> validCount=1, invalidCount=1, succeeded=true
    // Alice (challenger) delta: 1*-2 + 1*5 = +3; Bob (challenged) delta: 0 + 1*-4 = -4
    const waitResolved = waitForState(
      hostSock,
      (s) => s.game?.status === 'in_progress' && s.game?.lastChallengeOutcome !== null,
    );
    const resolveRes = await emitIntent(hostSock, {
      type: 'RESOLVE_MANUAL_CHALLENGE',
      valid: false,
      wordValids: [true, false],
    });
    expect(resolveRes.ok).toBe(true);
    const resolvedSnap = await waitResolved;
    expect(resolvedSnap.game?.lastChallengeOutcome?.succeeded).toBe(true);
    expect(resolvedSnap.game?.lastChallengeOutcome?.challengerDelta).toBe(3);
    expect(resolvedSnap.game?.lastChallengeOutcome?.challengedDelta).toBe(-4);

    // Advance time past active player's fixed 30s + maxOvertimeSeconds 60s deadline (95s later)
    // In a 2-player game, forfeiting active player leaves 1 active player -> auto-finalizes!
    const changed = inst.server.roomManager.checkOvertimeForfeits(Date.now() + 95_000);
    expect(changed).toContain(roomCode);
    const finalSnap = inst.server.roomManager.getSnapshotForMember(
      roomCode,
      createRes.ok ? (createRes.data as {memberId?: string}).memberId ?? '' : '',
    );
    expect(finalSnap?.game?.status).toBe('finished');
    expect(finalSnap?.game?.forfeitedPlayerIds?.length).toBe(1);
    const forfeitedId = finalSnap!.game!.forfeitedPlayerIds![0]!;
    const winner = finalSnap!.game!.result?.ranking.find((r) => r.rank === 1);
    const loser = finalSnap!.game!.result?.ranking.find((r) => r.playerId === forfeitedId);
    expect(winner?.playerId).not.toBe(forfeitedId);
    expect(loser?.forfeited).toBe(true);
  });
});
