import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifySkyColorReadback } from '../tools/verify-sky-body-query-readback.mjs';

const root = new URL('../docs/evidence/sky-query-color-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('final-report.json', root)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', root)), { maxOutputLength: 2 * 1024 * 1024 })]));
const input = gunzipSync(readFileSync(new URL('../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)), { maxOutputLength: 65 * 1024 * 1024 });
assert.equal(createHash('sha256').update(input).digest('hex'), '4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675');
const meta = JSON.parse(input.subarray(16, 16 + input.readUInt32LE(8))), payload = input.subarray(16 + input.readUInt32LE(8));
const indices = [];
for (let n = 0; n < report.records; n++) {
  const offset = n * meta.layout.recordStride;
  if (payload.readFloatLE(offset + meta.layout.isSpecularOffset) < 0.5 || payload.readFloatLE(offset + meta.layout.applyReflectionOffset) < 0.5) continue;
  if (payload.readFloatLE(offset + meta.layout.leafHitDistanceOffset) < 0) indices.push(n);
}

test('full captured sky color is bit-identical, nonempty and rejects missing dependencies', () => {
  const result = verifySkyColorReadback(report, buffers, indices);
  assert.equal(result.skyRecords, 5087);
  assert.equal(result.positiveRgb, 15261);
  assert.equal(result.colorSha256, '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d');
  assert.equal(report.performanceAccepted, false, 'Numerical success is not performance admission');
});

test('rehashing a corrupted color/control cannot bypass semantic checks', () => {
  for (const name of ['candidate', 'omitFirstRoot', 'badVolume']) {
    const key = `${name}-colors.bin`, changed = { ...buffers, [key]: Buffer.from(buffers[key]) }, r = structuredClone(report);
    changed[key].writeUInt32LE(0, indices[0] * 16);
    r.artifacts.find(a => a.name === key).sha256 = createHash('sha256').update(changed[key]).digest('hex');
    assert.throws(() => verifySkyColorReadback(r, changed, indices));
  }
  assert.throws(() => verifySkyColorReadback({ ...report, ok: false }, buffers, indices));
  assert.throws(() => verifySkyColorReadback(report, buffers, [2, 1]));
});
