import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { RAY_ALIGNED_TRIANGLE_CANDIDATE } from '../tools/helpers/ray-aligned-triangle-candidate.mjs';
const root = new URL('../docs/evidence/geographic-raster-bvh-20261113/', import.meta.url);

test('actual GPU candidate repairs the recorded seam misses without hiding raster gate failure', async () => {
  const [old, candidate, source, report] = await Promise.all([
    readFile(new URL('canonical-query.bin', root)), readFile(new URL('candidate-query.bin', root)),
    readFile(new URL('triangle.wgsl', root), 'utf8'), readFile(new URL('report.json', root), 'utf8').then(JSON.parse)
  ]);
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(old), 'a7f8b301c2e5b5ad5ce097312babd98d9fb722e317fcefb4539906fd44378600');
  assert.equal(sha(candidate), 'e85966559a7573ee7bdf7f7d0f29639fb4bb24842601bf9e3706e10b5d1fa6c0');
  assert.equal(sha(source), '7437e59999a51e96a39475e2acaa01f6f6350992ab9e8d8fe8510705c23df916');
  assert.equal(source.replaceAll('\r\n', '\n'), RAY_ALIGNED_TRIANGLE_CANDIDATE);
  assert.equal(old.length, (4225 + 3) * 64); assert.equal(candidate.length, old.length);
  let repaired = 0, maxExistingHitDelta = 0;
  for (let i = 0; i < 4225; i++) {
    const offset = i * 64;
    assert.equal(candidate.readFloatLE(offset + 44), 1);
    assert.equal(candidate.readUInt32LE(offset + 60), 1);
    assert.ok(candidate.readUInt32LE(offset + 48) <= 1024);
    const status = old.readFloatLE(offset + 44);
    assert.ok(status === 0 || status === 1);
    if (!status) repaired++;
    else maxExistingHitDelta = Math.max(maxExistingHitDelta, Math.abs(old.readFloatLE(offset) - candidate.readFloatLE(offset)));
  }
  assert.equal(repaired, 44); assert.ok(maxExistingHitDelta < .0002);
  for (const bytes of [old, candidate]) for (let p = 4225 * 64; p < bytes.length; p += 4)
    assert.equal(bytes.readUInt32LE(p), 0xdeadbeef);
  assert.equal(report.predicate, 'ray-aligned'); assert.equal(report.gpuQuery.hits, 4225);
  assert.equal(report.accepted, false); assert.equal(report.records[0].gatePassed, false);
  assert.equal(report.records[1].gatePassed, true);
});
