import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../server/app';
import { collectGarbage } from '../server/gc';
import { PARSER_VERSION } from '../shared/document';

test('storage sweep removes old versions and terminal uploads but preserves shared and active data', async () => {
  const root = await mkdtemp(path.resolve('.test-output/gc-'));
  const { app, store, storage } = await createApp({ dataDir: root, startJobs: false });
  try {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/register',
      headers: { host: 'test.local', origin: 'http://test.local' },
      payload: { username: 'owner', password: 'abc123' },
    });
    const userId = signup.json().id,
      spaceId = store.one('SELECT id FROM spaces').id;
    const [old, current, shared, sharedAsset, oldAsset, pending, queued, orphan] = 'abcdefgh'
      .split('')
      .map((_, i) => (i + 1).toString(16).repeat(64));
    const key = (hash: string) => `${hash}-${PARSER_VERSION}`;
    for (const hash of [old, current, shared, sharedAsset, oldAsset, pending, queued, orphan]) {
      await mkdir(path.dirname(storage.object(hash)), { recursive: true });
      await writeFile(storage.object(hash), hash);
      store.run('INSERT INTO objects VALUES(?,?,?)', hash, 64, 1);
    }
    for (const hash of [old, current, shared, queued]) {
      await mkdir(storage.path('artifacts', key(hash)), { recursive: true });
      await writeFile(
        storage.path('artifacts', key(hash), 'manifest.json'),
        JSON.stringify({
          assets: { shared: { hash: sharedAsset } },
          ...(hash === old ? { cover: { hash: oldAsset } } : {}),
        }),
      );
      store.run(
        'INSERT INTO artifacts(key,hash,version,status,created) VALUES(?,?,?,?,1)',
        key(hash),
        hash,
        PARSER_VERSION,
        hash === queued ? 'queued' : 'ready',
      );
    }
    for (const [id, hash] of [
      ['latest', current],
      ['another-design', shared],
    ])
      store.run(
        "INSERT INTO designs(id,space_id,name,created_by,hash,artifact_key,status,created,updated) VALUES(?,?,?,?,?,?,'ready',1,1)",
        id,
        spaceId,
        id,
        userId,
        hash,
        key(hash),
      );
    for (const status of [
      'uploading',
      'received',
      'verifying',
      'verified',
      'failed',
      'cancelled',
    ]) {
      store.run(
        'INSERT INTO uploads(id,design_id,user_id,size,hash,filename,status,created) VALUES(?,?,?,64,?,?,?,1)',
        status,
        'latest',
        userId,
        pending,
        'test.sketch',
        status,
      );
      await writeFile(storage.path('uploads', status), 'upload');
      await writeFile(storage.path('uploads', status + '.json'), '{}');
    }
    await collectGarbage(store);
    for (const hash of [old, oldAsset, orphan]) {
      assert.equal(fs.existsSync(storage.object(hash)), false);
      assert.equal(store.one('SELECT hash FROM objects WHERE hash=?', hash), undefined);
    }
    assert.equal(fs.existsSync(storage.path('artifacts', key(old))), false);
    for (const hash of [current, shared, sharedAsset, pending, queued])
      assert.equal(fs.existsSync(storage.object(hash)), true);
    for (const hash of [current, shared, queued])
      assert.equal(fs.existsSync(storage.path('artifacts', key(hash))), true);
    for (const status of ['uploading', 'received', 'verifying', 'verified', 'failed', 'cancelled'])
      for (const suffix of ['', '.json'])
        assert.equal(
          fs.existsSync(storage.path('uploads', status + suffix)),
          ['uploading', 'received', 'verifying'].includes(status),
        );
    await collectGarbage(store);
    assert.equal(fs.existsSync(storage.object(current)), true);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
