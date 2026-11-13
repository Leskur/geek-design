import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Store } from './db';
import type { LocalStorage } from './storage';

export type CollectedRefs = {
  objectHashes: string[];
  artifactKeys: string[];
  uploadIds: string[];
};

function manifestHashes(manifest: any, into: Set<string>) {
  for (const asset of Object.values(manifest?.assets || {}) as { hash?: string }[])
    if (typeof asset?.hash === 'string') into.add(asset.hash);
  if (typeof manifest?.cover?.hash === 'string') into.add(manifest.cover.hash);
}

async function readManifest(storage: LocalStorage, key: string) {
  try {
    return JSON.parse(await fsp.readFile(storage.path('artifacts', key, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

export async function collectDesignRefs(
  store: Store,
  storage: LocalStorage,
  designIds: string[],
): Promise<CollectedRefs> {
  const objectHashes = new Set<string>(),
    artifactKeys = new Set<string>(),
    uploadIds = new Set<string>();
  for (const designId of designIds) {
    const d = store.one('SELECT hash,artifact_key FROM designs WHERE id=?', designId);
    if (typeof d?.hash === 'string') objectHashes.add(d.hash);
    if (typeof d?.artifact_key === 'string') artifactKeys.add(d.artifact_key);
    for (const u of store.all('SELECT id FROM uploads WHERE design_id=?', designId))
      uploadIds.add(u.id);
  }
  for (const key of artifactKeys) {
    const manifest = await readManifest(storage, key);
    if (manifest) manifestHashes(manifest, objectHashes);
  }
  return {
    objectHashes: [...objectHashes],
    artifactKeys: [...artifactKeys],
    uploadIds: [...uploadIds],
  };
}

export async function purgeUploadFiles(storage: LocalStorage, uploadIds: string[]) {
  for (const id of uploadIds) {
    for (const name of [id, `${id}.json`]) {
      try {
        await fsp.unlink(storage.path('uploads', name));
      } catch {}
    }
  }
}

export async function purgeArtifacts(store: Store, storage: LocalStorage, keys: string[]) {
  for (const key of keys) {
    if (store.one('SELECT 1 FROM designs WHERE artifact_key=?', key)) continue;
    store.run('DELETE FROM artifacts WHERE key=?', key);
    try {
      await fsp.rm(storage.path('artifacts', key), { recursive: true, force: true });
    } catch {}
  }
}

export async function purgeObjects(store: Store, storage: LocalStorage, hashes: string[]) {
  if (!hashes.length) return;
  const referenced = new Set<string>();
  for (const r of store.all('SELECT DISTINCT hash FROM designs WHERE hash IS NOT NULL'))
    referenced.add(r.hash);
  for (const a of store.all('SELECT key FROM artifacts')) {
    const manifest = await readManifest(storage, a.key);
    if (manifest) manifestHashes(manifest, referenced);
  }
  for (const hash of hashes) {
    if (referenced.has(hash)) continue;
    store.run('DELETE FROM objects WHERE hash=?', hash);
    try {
      if (fs.existsSync(storage.object(hash))) await fsp.unlink(storage.object(hash));
    } catch {}
  }
}

export async function reclaimStorage(store: Store, storage: LocalStorage, refs: CollectedRefs) {
  await purgeUploadFiles(storage, refs.uploadIds);
  await purgeArtifacts(store, storage, refs.artifactKeys);
  await purgeObjects(store, storage, refs.objectHashes);
}

/** Run only before workers start or after a worker exits, never during extraction. */
export async function collectGarbage(store: Store) {
  const storage = store.storage;
  const objectFiles: string[] = [];
  for (const dir of await fsp.readdir(storage.path('objects'), { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^[a-f0-9]{2}$/.test(dir.name)) continue;
    for (const file of await fsp.readdir(storage.path('objects', dir.name), {
      withFileTypes: true,
    }))
      if (file.isFile() && /^[a-f0-9]{64}$/.test(file.name) && file.name.startsWith(dir.name))
        objectFiles.push(file.name);
  }
  const artifactDirs = await fsp.readdir(storage.path('artifacts'), { withFileTypes: true });

  // Keep the final reference check and removal synchronous so a request cannot
  // reuse a file between those operations. Directory enumeration above yields.
  const hashes = new Set<string>(),
    keys = new Set<string>();
  for (const d of store.all('SELECT hash,artifact_key FROM designs')) {
    if (d.hash) hashes.add(d.hash);
    if (d.artifact_key) keys.add(d.artifact_key);
  }
  for (const u of store.all(
    "SELECT hash FROM uploads WHERE status IN ('uploading','received','verifying')",
  ))
    hashes.add(u.hash);
  for (const a of store.all(
    "SELECT key,hash FROM artifacts WHERE status IN ('queued','running')",
  )) {
    keys.add(a.key);
    hashes.add(a.hash);
  }
  for (const key of keys) {
    const a = store.one('SELECT hash FROM artifacts WHERE key=?', key);
    if (a) hashes.add(a.hash);
    const manifestFile = storage.path('artifacts', key, 'manifest.json');
    if (!fs.existsSync(manifestFile)) continue;
    // Abort on unreadable manifests rather than risk removing live assets.
    manifestHashes(JSON.parse(fs.readFileSync(manifestFile, 'utf8')), hashes);
  }
  for (const dir of artifactDirs) {
    if (!dir.isDirectory() || !/^[a-f0-9]{64}-[a-zA-Z0-9_-]+$/.test(dir.name)) continue;
    if (keys.has(dir.name)) continue;
    // LocalStorage.path verifies that the resolved directory stays inside dataDir.
    fs.rmSync(storage.path('artifacts', dir.name), { recursive: true, force: true });
    store.run('DELETE FROM artifacts WHERE key=?', dir.name);
  }
  for (const hash of objectFiles) {
    if (hashes.has(hash)) continue;
    fs.rmSync(storage.object(hash), { force: true });
    store.run('DELETE FROM objects WHERE hash=?', hash);
  }
  for (const u of store.all(
    "SELECT id FROM uploads WHERE status IN ('verified','failed','cancelled')",
  )) {
    for (const name of [u.id, `${u.id}.json`])
      fs.rmSync(storage.path('uploads', name), { force: true });
  }
}
