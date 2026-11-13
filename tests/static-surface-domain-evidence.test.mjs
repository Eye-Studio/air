import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { STATIC_SURFACE_DOMAIN_WGSL } from '../shaders/webgpu/static-surface-domain.mjs';
import { referenceRange } from '../tools/static-surface-domain-gpu.mjs';

test('GPU intervals enclose uploaded plane-domain references and retain ambiguous fallback', () => {
  const zip = readFileSync(new URL('../docs/evidence/static-surface-domain-20261113/gpu.zip', import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'), 'de13d54448661adb3d13eca35cb88d5c8a5be6d941243a9b09c5bec7b81f1437');
  const files = unzipSync(zip), inputBytes = Buffer.from(files['input.bin']), output = Buffer.from(files['output.bin']);
  const input = new Float32Array(inputBytes.buffer.slice(inputBytes.byteOffset, inputBytes.byteOffset + inputBytes.byteLength));
  const roles = JSON.parse(Buffer.from(files['roles.json']));
  const report = JSON.parse(Buffer.from(files['report.json']));
  assert.ok(Buffer.from(files['executed.wgsl']).toString().startsWith(STATIC_SURFACE_DOMAIN_WGSL));
  assert.equal(roles.length, 52); assert.equal(input.length, 52 * 28); assert.equal(output.length, 55 * 32);
  const counts = [0, 0, 0];
  for (let i = 0; i < 52; i++) {
    const status = output.readUInt32LE(i * 32 + 16), r = [0, 1, 2, 3].map(k => output.readFloatLE(i * 32 + k * 4));
    assert.ok(status < 3); counts[status]++;
    assert.equal(output.readUInt32LE(i * 32 + 20), 1);
    if (roles[i].startsWith('invalid-')) { assert.equal(status, 0); continue; }
    const exact = referenceRange(input.subarray(i * 28, (i + 1) * 28));
    if (status === 1) assert.equal(exact, null);
    if (status === 2) {
      assert.ok(exact); assert.ok(r[0] <= exact[0] && r[1] >= exact[1]);
      assert.ok(r[2] >= exact[0] && r[3] <= exact[1] && r[2] < r[3]);
    }
  }
  assert.deepEqual(counts, [12, 17, 23]); assert.deepEqual(report.counts, counts); assert.deepEqual(report.errors, []);
  for (let offset = 52 * 32; offset < output.length; offset += 4) assert.equal(output.readUInt32LE(offset), 0xdeadbeef);
});
