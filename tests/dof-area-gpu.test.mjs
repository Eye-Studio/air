import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { assessRetainedDofShape } from '../tools/dof-shape-assessment.mjs';
import { assessDofImpulseResults } from '../tools/dof-impulse-acceptance.mjs';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';
import { readDofMeanFrames } from './helpers/dof-mean-frames.mjs';

const root = name => new URL(`../docs/evidence/dof-${name}-20261107/`, import.meta.url);
const read = (name, file) => readFileSync(new URL(file, root(name)));
const json = (name, file = 'report.json') => JSON.parse(read(name, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const scope = { window: {} };
for (const name of ['disc', 'area']) vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/ray-dof-${name}-gather.js`, import.meta.url), 'utf8'), scope);
const sourceSha = hash(scope.window.EngineShaderChunks.webgpuRay.createRayDofAreaGatherWGSL());

test('cell-integrated candidate preserves exact-source energy and aperture-shape gates', async () => {
  const report = json('area-impulse'); assert.equal(report.sourceSha256, sourceSha); assert.deepEqual(report.errors, []);
  const results = report.results.map(result => {
    const rgba = readDofMeanFrames(root('area-impulse'), result);
    const metrics = measureDofImpulse({ width: 64, height: 64, rgba, center: [30, 32] });
    assert.deepEqual(metrics, result.metrics); return { ...result, metrics };
  });
  assert.equal(assessDofImpulseResults({ results, center: [30, 32] }).passed, true);
  const shape = await assessRetainedDofShape(fileURLToPath(root('area-impulse')));
  assert.deepEqual(shape, json('area-impulse', 'shape-assessment.json')); assert.equal(shape.passed, true);
  assert.ok(shape.results.every(r => r.metrics.darkCoreFraction === 0 && r.metrics.normalizedL1 < .01));
});
test('adjacent binary16 CoCs remove the real lattice jump without relaxing continuity or energy gates', () => {
  for (const variant of ['disc', 'area']) {
    const report = json(variant + '-continuity'); assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
    if (variant === 'area') assert.equal(report.sourceSha256, sourceSha);
    for (const check of report.continuity.checks) {
      const pair = report.results.filter(r => r.kind === check.kind && r.mode === check.mode).sort((a, b) => a.radius - b.radius);
      assert.deepEqual(pair.map(r => r.radius), [2.828125, 2.830078125]);
      const [a, b] = pair.map(r => readDofMeanFrames(root(variant + '-continuity'), r));
      const sum = values => { let mass = 0; for (let p = 0; p < 4096; p++) mass += values[p * 4]; return mass; };
      const massA = sum(a), massB = sum(b); let l1 = 0;
      for (let p = 0; p < 4096; p++) l1 += Math.abs(a[p * 4] / massA - b[p * 4] / massB);
      assert.equal(l1, check.normalizedL1); assert.equal(check.maximum, .01);
      assert.ok(Math.abs(massA / 8 - 1) <= .05 && Math.abs(massB / 8 - 1) <= .05);
      assert.equal(check.passed, variant === 'area');
      assert.ok(variant === 'area' ? l1 < .001 : l1 > .8);
    }
  }
});
test('same area source executes through owner, odd eyes and screen-sized full optical chain', () => {
  const owner = json('area-owner'), image = json('area-image'), cost = json('area-full-cost');
  for (const r of [owner, image, cost]) { assert.equal(r.passed, true); assert.equal(r.sourceSha256.gather, sourceSha); assert.deepEqual(r.errors, []); }
  for (const mode of [1, 2, 3]) assert.deepEqual(read('area-owner', `mode${mode}.bin`), read('area-image', `mode${mode}.bin`));
  assert.equal(owner.offViews, 0); assert.equal(owner.disposedRetainedBytes, 0);
  assert.equal(owner.stereo.find(r => r.name === 'both-eyes').noEyeColorMixing, true);
  assert.equal(cost.width, 960); assert.equal(cost.height, 544); assert.equal(cost.performanceAccepted, false);
  assert.equal(cost.records.length, 6);
  const index = json('area-full-cost', 'packet-index.json'), archive = read('area-full-cost', index.packetArchive.file);
  assert.equal(hash(archive), index.packetArchive.sha256);
  for (const mode of cost.batchTiming.modes) {
    const raw = read('area-full-cost', mode.packet.file); assert.equal(hash(raw), mode.packet.sha256);
    const samples = [];
    for (let i = 0; i < 10; i++) {
      const begin = raw.readBigUInt64LE(i * 256), end = raw.readBigUInt64LE(i * 256 + 8);
      assert.ok(end > begin); const ms = Number(end - begin) / 1e6;
      assert.equal(ms, mode.rows[i].gpuMs); if (i >= 2) samples.push(ms);
    }
    samples.sort((a, b) => a - b); assert.equal(mode.medianGpuMs, (samples[3] + samples[4]) / 2);
    assert.equal(mode.p95GpuMs, samples[7]);
  }
});
