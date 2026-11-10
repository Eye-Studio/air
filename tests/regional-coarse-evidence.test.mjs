import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { assertRegionalReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializeRegionalReliefSource } from '../shaders/webgpu/regional-relief-source.mjs';
import { specializeOverviewReliefSource } from '../shaders/webgpu/overview-relief-source.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = await readFile(new URL('../docs/evidence/regional-coarse-20261110/qualification.zip', import.meta.url));
assert.equal(sha(bytes), '512809ad5d96ee3fefb9b0014f82c6be7b7a59f285933cc35eafcbb608e41851');
const zip = unzipSync(bytes), get = name => { assert.ok(zip[name], name); return Buffer.from(zip[name]); };
const report = JSON.parse(get('probe/report.json'));

test('actual coarse-only v1 GPU samples preserve header and full height without inventing fine detail', () => {
  const owner = JSON.parse(get('owner.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.equal(report.coarseOnly, true); assert.equal(report.count, 169);
  assert.deepEqual(report.errors, []);
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = get('probe/' + name); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  }
  const raw = get('probe/relief.bin');
  assert.equal(assertRegionalReliefPacket(new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)).hasFine, false);
  const actual = get('probe/regional.bin');
  assert.deepEqual(actual, get('probe/baseline.bin')); assert.deepEqual(actual, get('probe/rejectedOverview.bin'));
  const heights = [];
  for (let i = 0; i < 169; i++) {
    assert.equal(actual.readFloatLE(i * 16), 1); assert.equal(actual.readFloatLE(i * 16 + 8), 0);
    const height = actual.readFloatLE(i * 16 + 4); assert.ok(Number.isFinite(height));
    assert.equal(height, actual.readFloatLE(i * 16 + 12)); heights.push(height);
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 1000, 'Real varied global elevations required');
});

test('executed coarse probes match current canonical and regional shader closures', async () => {
  const h = await loadRayTransport('direct');
  const p = { maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
    primaryWater: false, cloudTransport: false, lineLighting: false };
  const canonical = h.manifest.buildDirectTransportWGSL(h.ray, p).files['direct-lighting.wgsl'];
  const entry = get('runner.mjs').toString().match(/const entry=`([\s\S]*?)`;/)[1];
  for (const [name, source] of Object.entries({ baseline: canonical,
    regional: specializeRegionalReliefSource(canonical, h.builder.functionRange),
    rejectedOverview: specializeOverviewReliefSource(canonical, h.builder.functionRange) })) {
    assert.equal(h.window.EngineWgslModuleSelector.selectStageModuleSource(source + entry, 'regionalFineMain'),
      get('probe/' + name + '.wgsl').toString());
  }
});
