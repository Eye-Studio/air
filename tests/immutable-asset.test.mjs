import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeImmutableAsset } from '../tools/immutable-asset.mjs';

test('concurrent same-byte publication produces one complete permanent file', async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-immutable-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'tile.bin'), bytes = Buffer.alloc(1024 * 1024, 0x6d);
  await Promise.all(Array.from({ length: 12 }, () => writeImmutableAsset(path, bytes)));
  assert.deepEqual(await readFile(path), bytes);
  assert.deepEqual(await readdir(root), ['tile.bin']);
});

test('foreign and truncated permanent assets are preserved, not repaired by overwriting', async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-immutable-foreign-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const existing of [Buffer.from('old'), Buffer.alloc(12, 1)]) {
    const path = join(root, 'tile.bin');
    await writeFile(path, existing);
    await assert.rejects(writeImmutableAsset(path, Buffer.alloc(12, 2)), /Foreign existing/);
    assert.deepEqual(await readFile(path), existing);
    assert.deepEqual(await readdir(root), ['tile.bin']);
  }
});
