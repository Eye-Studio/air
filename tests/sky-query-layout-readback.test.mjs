import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifySkyLayoutReadback } from '../tools/verify-sky-query-layout-readback.mjs';

const root = new URL('../docs/evidence/sky-query-layout-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', root)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', root)), { maxOutputLength: 8 * 1024 * 1024 })]));
const input = gunzipSync(readFileSync(new URL('../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)), { maxOutputLength: 65 * 1024 * 1024 });
assert.equal(createHash('sha256').update(input).digest('hex'), '4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675');
const meta = JSON.parse(input.subarray(16, 16 + input.readUInt32LE(8))), data = input.subarray(16 + input.readUInt32LE(8));
const indices = [];
for (let n = 0; n < report.records; n++) {
  const at = n * meta.layout.recordStride;
  if (data.readFloatLE(at + meta.layout.isSpecularOffset) < .5 || data.readFloatLE(at + meta.layout.applyReflectionOffset) < .5) continue;
  if (data.readFloatLE(at + meta.layout.leafHitDistanceOffset) < 0) indices.push(n);
}

test('retained GPU layouts preserve every request/root and full sky color with one shared Sun', () => {
  const result = verifySkyLayoutReadback(report, buffers, indices);
  assert.deepEqual(result.firstQueries, { candidate: 10174, coherent: 10174, sharedSun: 5088 });
  assert.equal(report.performanceAccepted, false);
});

test('rehashed first-query corruption and duplicate shared-Sun writer are rejected', () => {
  for (const [name, at, value] of [
    ['coherent-first-requests.bin', indices[0] * 32, 0x7fc00000],
    ['sharedSun-first-ready.bin', (report.records + 1) * 4, 7],
    ['sharedSun-first-roots.bin', report.records * 4, 0],
  ]) {
    const r = structuredClone(report), b = { ...buffers, [name]: Buffer.from(buffers[name]) };
    b[name].writeUInt32LE(value, at);
    r.artifacts.find(a => a.name === name).sha256 = createHash('sha256').update(b[name]).digest('hex');
    assert.throws(() => verifySkyLayoutReadback(r, b, indices));
  }
});
