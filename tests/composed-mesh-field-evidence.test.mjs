import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('original GPU v4 field retains sampled CPU agreement and signed mesh controls', async () => {
  const zip = readFileSync(new URL('../docs/evidence/composed-mesh-field-20261113/gpu.zip', import.meta.url));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(zip), 'e4da5c4af76386de73f512104eaa281bcd3fe24652ab83fd6287568ef0afd69d');
  const files = unzipSync(zip), read = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  assert.equal(read('relief-packet.bin').length, 12886552);
  assert.equal(sha(read('relief-packet.bin')), '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  assert.equal(read('uniforms.bin').length, 512);
  const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
  assert.equal(selector.functionRange(read('executed.wgsl').toString(), 'globalReliefField').text,
    selector.functionRange(h.ray.createGlobalReliefWGSL(), 'globalReliefField').text);
  const points = read('points.bin'), actual = read('actual.bin'), roles = JSON.parse(read('roles.json')), report = JSON.parse(read('report.json'));
  assert.equal(points.length, 192 * 16); assert.equal(actual.length, 195 * 16); assert.equal(roles.length, 192);
  let maxDifference = 0, maxOnMesh = 0, below = 0, above = 0;
  for (let i = 0; i < 192; i++) {
    const value = actual.readFloatLE(i * 16);
    assert.ok(Number.isFinite(value)); assert.equal(actual.readFloatLE(i * 16 + 8), 1);
    assert.equal(actual.readFloatLE(i * 16 + 4), points.readFloatLE(i * 16 + 12));
    assert.equal(points.readFloatLE(i * 16 + 12), Math.fround(roles[i].expected));
    maxDifference = Math.max(maxDifference, Math.abs(value - roles[i].expected));
    if (roles[i].offset === 0) maxOnMesh = Math.max(maxOnMesh, Math.abs(value));
    else if (roles[i].offset < 0 && value < 0) below++;
    else if (roles[i].offset > 0 && value > 0) above++;
  }
  assert.equal(maxDifference, report.maxCpuGpuDifference); assert.equal(maxOnMesh, report.maxOnMeshField);
  assert.equal(below, 64); assert.equal(above, 64); assert.deepEqual(report.errors, []); assert.equal(report.replacementAccepted, false);
  for (let offset = 192 * 16; offset < actual.length; offset += 4) assert.equal(actual.readUInt32LE(offset), 0xdeadbeef);
});
