import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { WEB_RUNTIME_FILES, assertWebRuntimeInputs } from '../tools/web-runtime-inputs.mjs';

test('runtime build guard requires deployed rocket mesh, texture and dedicated WASM/glue', async () => {
  const rocket = WEB_RUNTIME_FILES.filter(path => path.includes('/rocket/') || path.includes('/rocket-flight/'));
  assert.equal(rocket.length, 4);
  for (const extension of ['json', 'png', 'js', 'wasm']) assert.ok(rocket.some(path => path.endsWith('.' + extension)));
  const root = await mkdtemp(join(tmpdir(), 'air-runtime-inputs-'));
  try {
    for (const path of WEB_RUNTIME_FILES) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), 'fixture');
    }
    await mkdir(join(root, 'shaders/compute'), { recursive: true });
    await assertWebRuntimeInputs(root);
    for (const path of rocket) {
      await truncate(join(root, path), 0);
      await assert.rejects(assertWebRuntimeInputs(root), error => error.message.includes(path) && error.message.includes('nonempty'));
      await rm(join(root, path));
      await assert.rejects(assertWebRuntimeInputs(root), error => error.message.includes(path) && error.message.includes('missing'));
      await writeFile(join(root, path), 'fixture');
    }
    await assertWebRuntimeInputs(root);
  } finally { await rm(root, { recursive: true, force: true }); }
});
