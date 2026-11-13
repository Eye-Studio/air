import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('query cost capture preserves raw GPU timestamps and final overwrite results', () => {
  const zip = readFileSync(new URL('../docs/evidence/geographic-query-cost-20261113/gpu.zip', import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'), 'acd9e08c1a8964fe2b55b0ce092849046ec2cefaffc4ab842b2a149547f6a01e');
  const files = unzipSync(zip), report = JSON.parse(Buffer.from(files['report.json']));
  const normalize = x => x.toString().replaceAll('\r\n', '\n');
  for (const [name, path] of Object.entries({ 'source-tool.mjs': 'tools/geographic-query-cost-gpu.mjs',
    'source-pass.mjs': 'rhi/static-mesh-query-pass.mjs', 'source-query.mjs': 'shaders/webgpu/static-mesh-query.mjs',
    'source-triangle.mjs': 'tools/helpers/ray-aligned-triangle-candidate.mjs' }))
    assert.equal(normalize(Buffer.from(files[name])), normalize(readFileSync(new URL('../' + path, import.meta.url))));
  assert.equal(report.scenePerformanceAccepted, false); assert.deepEqual(report.errors, []); assert.equal(report.records.length, 6);
  for (const record of report.records) {
    assert.equal(record.count, 4225); assert.equal(record.batches, 16); assert.equal(record.samples, 12); assert.equal(record.warm, 4);
    const sorted = record.rawTimes.map(t => {
      const begin = BigInt(t.begin), end = BigInt(t.end); assert.ok(end >= begin);
      assert.equal(begin % 65536n, 0n); assert.equal(end % 65536n, 0n);
      assert.equal(t.milliseconds, Number(end - begin) / 1e6); return t.milliseconds;
    }).sort((a, b) => a - b);
    assert.equal(record.medianMilliseconds, (sorted[5] + sorted[6]) / 2);
    const bytes = Buffer.from(files[`${record.cohort}-${record.anyHit ? 'any' : 'nearest'}.bin`]);
    assert.equal(bytes.length, (4225 + 3) * 64);
    let hits = 0, misses = 0;
    for (let i = 0; i < 4225; i++) {
      const hit = record.cohort === 'hits' || record.cohort === 'mixed' && i % 2 === 0;
      assert.equal(bytes.readFloatLE(i * 64 + 44), hit ? 1 : 0);
      assert.equal(bytes.readUInt32LE(i * 64 + 60), 1); if (hit) hits++; else misses++;
    }
    assert.equal(record.hits, hits); assert.equal(record.misses, misses);
    for (let offset = 4225 * 64; offset < bytes.length; offset += 4) assert.equal(bytes.readUInt32LE(offset), 0xdeadbeef);
  }
});
