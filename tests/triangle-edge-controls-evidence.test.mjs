import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { RAY_ALIGNED_TRIANGLE_CANDIDATE } from '../tools/helpers/ray-aligned-triangle-candidate.mjs';
import { createStaticMeshQueryWGSL } from '../shaders/webgpu/static-mesh-query.mjs';

test('authenticated GPU edge controls retain misses, degeneracy and explicit exhaustion', () => {
  const zip = readFileSync(new URL('../docs/evidence/triangle-edge-controls-20261113/gpu.zip', import.meta.url));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip), '8d63ed4b9cfb0cb689e2f147fdb9d5e663b86b2883737a88d63824582208c54d');
  const files = unzipSync(zip), bytes = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  const json = name => JSON.parse(bytes(name));
  for (const [name, pin] of Object.entries(json('index.json').pins)) {
    assert.equal(bytes(name).length, pin.bytes); assert.equal(sha(bytes(name)), pin.sha256);
  }
  assert.equal(bytes('executed.wgsl').toString(), createStaticMeshQueryWGSL(RAY_ALIGNED_TRIANGLE_CANDIDATE));
  assert.deepEqual(json('errors.json'), []);
  const report = json('report.json');
  assert.equal(report.predicate, 'ray-aligned'); assert.equal(report.performanceAccepted, false);
  for (const record of report.records) {
    const degenerate = record.cohort === 'degenerate', count = degenerate ? 2 : 33;
    assert.equal(record.count, count);
    const raw = bytes(`${record.cohort}-${record.mode}.bin`);
    assert.equal(raw.length, (count + 3) * 64);
    const statuses = { 0: 0, 1: 0, 2: 0, 3: 0 };
    for (let i = 0; i < count; i++) {
      const status = raw.readFloatLE(i * 64 + 44);
      assert.ok(status in statuses); statuses[status]++;
      assert.equal(raw.readUInt32LE(i * 64 + 60), 1);
    }
    assert.equal(statuses[1], record.hits); assert.equal(statuses[0], record.misses);
    assert.equal(statuses[3], record.exhausted);
    for (let i = count * 64; i < raw.length; i += 4) assert.equal(raw.readUInt32LE(i), 0xdeadbeef);
    if (degenerate) assert.deepEqual(statuses, { 0: 2, 1: 0, 2: 0, 3: 0 });
    else if (record.mode === 'budget') assert.deepEqual(statuses, { 0: 2, 1: 0, 2: 0, 3: 31 });
    else assert.deepEqual(statuses, { 0: 10, 1: 23, 2: 0, 3: 0 });
  }
  assert.equal(report.records.length, 12);
});
