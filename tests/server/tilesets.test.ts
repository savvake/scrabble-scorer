import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, describe, expect, it} from 'vitest';
import {RTL_FIXTURE_SET} from '../../src/engine/tileset.ts';
import {createServerApp, type ServerAppInstance} from '../../src/server/app.ts';

describe('SPEC 7.3-7.4 Tile Set Library REST API & Persistence', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootApp(
    dbFile: string,
    maxPerOwner = 50,
  ): Promise<{server: ServerAppInstance; baseUrl: string}> {
    const server = createServerApp({
      dbPath: dbFile,
      maxTileSetsPerOwner: maxPerOwner,
      skipRateLimit: true,
    });
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    return {server, baseUrl: `http://127.0.0.1:${port}`};
  }

  it('enforces owner keys, If-Match 409 conflicts, Unicode validation, limits, and survives restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-ts-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    let instance = await bootApp(dbFile, 3);
    cleanups.push(async () => {
      await instance.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const ownerA = 'owner-key-alpha-1234';
    const ownerB = 'owner-key-beta-5678';

    // Built-in set exists and cannot be edited or deleted
    const listRes = await fetch(`${instance.baseUrl}/api/tilesets`, {
      headers: {'X-Owner-Key': ownerA},
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {id: string; canEdit: boolean}[];
    expect(list.find((x) => x.id === 'builtin-en-100')?.canEdit).toBe(false);

    const editBuiltIn = await fetch(`${instance.baseUrl}/api/tilesets/builtin-en-100`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA, 'If-Match': '1'},
      body: JSON.stringify(RTL_FIXTURE_SET),
    });
    expect(editBuiltIn.status).toBe(403);

    // Invalid Unicode symbol -> 400 with fieldErrors
    const badRes = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({
        ...RTL_FIXTURE_SET,
        tiles: [{symbol: '?', count: 2, points: 1}],
      }),
    });
    expect(badRes.status).toBe(400);

    // Create RTL fixture set
    const createRes = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify(RTL_FIXTURE_SET),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {id: string; revision: number; canEdit: boolean};
    expect(created.canEdit).toBe(true);
    expect(created.revision).toBe(1);

    // Wrong owner cannot edit or delete -> 403
    const wrongEdit = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerB, 'If-Match': '1'},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Hijacked'}),
    });
    expect(wrongEdit.status).toBe(403);

    const wrongDel = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      method: 'DELETE',
      headers: {'X-Owner-Key': ownerB},
    });
    expect(wrongDel.status).toBe(403);

    // Owner updates -> revision 2; stale revision 1 -> 409
    const okEdit = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA, 'If-Match': '1'},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Arabic Updated'}),
    });
    expect(okEdit.status).toBe(200);
    const updated = (await okEdit.json()) as {revision: number; name: string};
    expect(updated.revision).toBe(2);

    const staleEdit = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA, 'If-Match': '1'},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Stale'}),
    });
    expect(staleEdit.status).toBe(409);

    // Per-owner limit (maxPerOwner = 3)
    await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Set 2'}),
    });
    await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Set 3'}),
    });
    const overLimit = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({...RTL_FIXTURE_SET, name: 'Set 4'}),
    });
    expect(overLimit.status).toBe(429);

    // Restart server and verify persistence
    await instance.server.close();
    instance = await bootApp(dbFile, 3);
    const getAfterRestart = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      headers: {'X-Owner-Key': ownerA},
    });
    expect(getAfterRestart.status).toBe(200);
    const afterRestart = (await getAfterRestart.json()) as {name: string; canEdit: boolean};
    expect(afterRestart.name).toBe('Arabic Updated');
    expect(afterRestart.canEdit).toBe(true);

    // Delete works for owner
    const delRes = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`, {
      method: 'DELETE',
      headers: {'X-Owner-Key': ownerA},
    });
    expect(delRes.status).toBe(200);
    const missing = await fetch(`${instance.baseUrl}/api/tilesets/${created.id}`);
    expect(missing.status).toBe(404);
  });

  it('preserves valid non-builtin UUID on restore, returns 409 if already restored, and protects built-in ID', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrabble-ts-restore-'));
    const dbFile = path.join(tmpDir, 'db.sqlite');
    const instance = await bootApp(dbFile, 10);
    cleanups.push(async () => {
      await instance.server.close();
      fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const ownerA = 'owner-restore-alpha-1111';
    const ownerB = 'owner-restore-beta-2222';
    const restoreUuid = '11111111-2222-4333-8444-555555555555';

    // First client restores set with its original UUID
    const res1 = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({...RTL_FIXTURE_SET, id: restoreUuid, name: 'Restored Arabic'}),
    });
    expect(res1.status).toBe(201);
    const rec1 = (await res1.json()) as {id: string; name: string};
    expect(rec1.id).toBe(restoreUuid);

    // Second client attempting simultaneous restore of same UUID gets 409 + current record
    const res2 = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerB},
      body: JSON.stringify({...RTL_FIXTURE_SET, id: restoreUuid, name: 'Restored Arabic'}),
    });
    expect(res2.status).toBe(409);
    const body2 = (await res2.json()) as {error: string; current?: {id: string; canEdit: boolean}};
    expect(body2.current?.id).toBe(restoreUuid);
    expect(body2.current?.canEdit).toBe(false);

    // Reserved built-in ID cannot be overwritten via POST; server mints a fresh UUID
    const resBuiltIn = await fetch(`${instance.baseUrl}/api/tilesets`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Owner-Key': ownerA},
      body: JSON.stringify({...RTL_FIXTURE_SET, id: 'builtin-en-100', name: 'Hijack'}),
    });
    expect(resBuiltIn.status).toBe(201);
    const recBuiltIn = (await resBuiltIn.json()) as {id: string};
    expect(recBuiltIn.id).not.toBe('builtin-en-100');
  });
});
