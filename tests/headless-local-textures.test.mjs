import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { createHeadlessLocalTextures } from '../tools/helpers/headless-local-textures.mjs';

test('local QA adapter forbids network and paths outside the selected asset root', async () => {
  const assets = createHeadlessLocalTextures(process.cwd());
  for (const url of ['https://example.org/assets/a.png', '/not-assets/a.png', '/assets/../../secret.png',
    '/assets/%5C..%5C..%5Csecret.png']) await assert.rejects(assets.fetch(url));
  assert.deepEqual(assets.snapshot(), {});
});

test('bounded PNG decode and external upload preserve data and explicit flipY', async () => {
  const assets = createHeadlessLocalTextures(process.cwd());
  const data = Buffer.from([1, 2, 3, 255, 4, 5, 6, 255]);
  const encoded = PNG.sync.write({ width: 1, height: 2, data });
  const image = await assets.createImageBitmap(new Blob([encoded]));
  assert.deepEqual([image.width, image.height], [1, 2]); assert.deepEqual(image.data, data);
  const calls = [], queue = { writeTexture(...args) { calls.push(args); } }, target = { texture: {} };
  assets.copyExternal(queue, { source: image }, target, [1, 2]);
  assert.equal(calls[0][0], target); assert.deepEqual(calls[0][1], data);
  assets.copyExternal(queue, { source: image, flipY: true }, target, [1, 2]);
  assert.deepEqual(Array.from(calls[1][1]), [4, 5, 6, 255, 1, 2, 3, 255]);
  image.close(); assert.throws(() => assets.copyExternal(queue, { source: image }, target, [1, 2]));
});

test('oversized or unsupported QA bitmaps reject instead of silently substituting assets', async () => {
  const assets = createHeadlessLocalTextures(process.cwd());
  const oversized = Buffer.alloc(24); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(oversized);
  oversized.writeUInt32BE(4097, 16); oversized.writeUInt32BE(1, 20);
  await assert.rejects(assets.createImageBitmap(new Blob([oversized])), /Bounded/);
  await assert.rejects(assets.createImageBitmap(new Blob(['<svg/>'])), /PNG\/JPEG/);
});
