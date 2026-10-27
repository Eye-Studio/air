import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { beginBmngPyramid } from '../tools/cook-bmng-pyramid.mjs';
import { verifyBmngPyramidPack } from '../tools/bmng-pyramid-pack.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

test('pyramid generation is resumable, leaves complete roots intact and rejects foreign data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-pyramid-checkpoint-'));
  try {
    await beginBmngPyramid(root);
    const file = join(root, 'manifest.json'), partial = await readFile(file, 'utf8');
    assert.equal(JSON.parse(partial).status, 'partial');
    await assert.rejects(verifyBmngPyramidPack(root), /Incomplete/);
    await beginBmngPyramid(root); assert.equal(await readFile(file, 'utf8'), partial);
    const complete = JSON.stringify({ ...JSON.parse(partial), status: 'complete', witness: 'preserved exact bytes' });
    await writeFile(file, complete); await beginBmngPyramid(root);
    assert.equal(await readFile(file, 'utf8'), complete);
    const foreign = JSON.stringify({ ...JSON.parse(complete), recipe: 'foreign' });
    await writeFile(file, foreign); await assert.rejects(beginBmngPyramid(root), /Foreign/);
    assert.equal(await readFile(file, 'utf8'), foreign);
  } finally { await rm(root, { recursive: true }); }
});

test('unknown candidate files are preserved and release traversal excludes working checkpoints', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-pyramid-foreign-'));
  try {
    await writeFile(join(root, 'user-data.bin'), 'preserve');
    await assert.rejects(beginBmngPyramid(root), /Unknown/);
    assert.equal(await readFile(join(root, 'user-data.bin'), 'utf8'), 'preserve');
    for (const suffix of ['/rows', '/rows/6/0.json', '/1/04/0.jpg', '/7/256/0.jpg']) {
      assert.equal(includeReleaseAsset(`assets/world/imagery/nasa-bmng-august/tiles-lod${suffix}`), false);
    }
    for (const suffix of ['', '/manifest.json', '/levels', '/columns/7', '/7/0/0.jpg']) {
      assert.equal(includeReleaseAsset(`assets/world/imagery/nasa-bmng-august/tiles-lod${suffix}`), true);
    }
  } finally { await rm(root, { recursive: true }); }
});
