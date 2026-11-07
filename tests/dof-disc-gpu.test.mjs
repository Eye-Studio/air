import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { assessRetainedDofShape } from '../tools/dof-shape-assessment.mjs';
import { assessDofImpulseResults } from '../tools/dof-impulse-acceptance.mjs';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

const root = name => new URL(`../docs/evidence/dof-${name}-20261107/`, import.meta.url);
const read = (name, file) => readFileSync(new URL(file, root(name)));
const json = (name, file = 'report.json') => JSON.parse(read(name, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-disc-gather.js', import.meta.url), 'utf8'), scope);
const sourceSha = hash(scope.window.EngineShaderChunks.webgpuRay.createRayDofDiscGatherWGSL());

test('exact disc candidate passes unchanged energy and filled-disc gates on actual retained GPU frames', async () => {
  const report = json('disc-impulse'); assert.equal(report.sourceSha256, sourceSha); assert.deepEqual(report.errors, []);
  const results = [];
  for (const result of report.results) {
    const mean = new Float64Array(64 * 64 * 4);
    for (let seed = 0; seed < result.frames; seed++) {
      const bytes = gunzipSync(read('disc-impulse', `${result.name}-${result.mode}-${seed}.bin.gz`));
      assert.equal(bytes.length, mean.length * 2);
      for (let i = 0; i < mean.length; i++) mean[i] += decodeHalf(bytes.readUInt16LE(i * 2)) / result.frames;
    }
    const metrics = measureDofImpulse({ width: 64, height: 64, rgba: mean, channel: 0, center: [30, 32] });
    assert.deepEqual(metrics, result.metrics); results.push({ ...result, metrics });
  }
  assert.equal(assessDofImpulseResults({ results, center: [30, 32] }).passed, true);
  const shape = await assessRetainedDofShape(fileURLToPath(root('disc-impulse')));
  assert.deepEqual(shape, json('disc-impulse', 'shape-assessment.json')); assert.equal(shape.passed, true);
  for (const result of shape.results) assert.equal(result.metrics.darkCorePixels, 0);
});

test('disc production owner matches independent full chain and isolates odd 63/65 pixel eyes', () => {
  const owner = json('disc-owner'), image = json('disc-image');
  assert.equal(owner.sourceSha256.gather, sourceSha); assert.equal(image.sourceSha256.gather, sourceSha);
  assert.equal(owner.ownerSourceSha256, hash(readFileSync(new URL('../rhi/webgpu-dof-owner.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n')));
  assert.equal(owner.passed, true); assert.equal(image.passed, true); assert.deepEqual(owner.errors, []); assert.deepEqual(image.errors, []);
  for (const mode of [1, 2, 3]) assert.deepEqual(read('disc-owner', `mode${mode}.bin`), read('disc-image', `mode${mode}.bin`));
  const left = read('disc-owner', 'left-only.bin'), both = read('disc-owner', 'both-eyes.bin');
  for (let p = 0; p < 128 * 80; p++) for (let c = 0; c < 4; c++) {
    const x = p % 128, expected = x < 63 ? [8, 0, 0, .375][c] : [0, 0, 8, .625][c];
    assert.ok(Math.abs(decodeHalf(both.readUInt16LE(p * 8 + c * 2)) - expected) < .008);
    if (x >= 63) assert.equal(left.readUInt16LE(p * 8 + c * 2), 0x7e00);
  }
  assert.equal(owner.offViews, 0); assert.equal(owner.disposedRetainedBytes, 0);
});

test('screen-sized component costs bind exact sources and retained hardware timestamps, not game FPS', () => {
  const inputs = [];
  for (const name of ['binned-full-cost', 'disc-full-cost']) {
    const report = json(name), index = json(name, 'packet-index.json');
    const archive = read(name, index.packetArchive.file);
    assert.equal(archive.length, index.packetArchive.bytes); assert.equal(hash(archive), index.packetArchive.sha256);
    assert.equal(report.width, 960); assert.equal(report.height, 544); assert.equal(report.records.length, 6);
    assert.equal(report.fixtureMode, 'cost'); assert.equal(report.controls.cpuPrecorrectedReference, false);
    assert.equal(report.sourceSha256.gather, name.startsWith('disc') ? sourceSha : '805c7e7b49219791c3edc1c233acd7ca1a19477e77be46ee00e11b7d16a8aff7');
    assert.equal(report.performanceAccepted, false); assert.equal(report.ordinaryAccepted, false);
    assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []); inputs.push(report.inputPins);
    for (const mode of report.batchTiming.modes) {
      const raw = read(name, mode.packet.file); assert.equal(hash(raw), mode.packet.sha256);
      const samples = [];
      for (let i = 0; i < 10; i++) {
        const begin = raw.readBigUInt64LE(i * 256), end = raw.readBigUInt64LE(i * 256 + 8);
        assert.ok(end > begin); const ms = Number(end - begin) / 1e6;
        assert.equal(ms, mode.rows[i].gpuMs); if (i >= 2) samples.push(ms);
      }
      samples.sort((a, b) => a - b);
      assert.equal(mode.medianGpuMs, (samples[3] + samples[4]) / 2); assert.equal(mode.p95GpuMs, samples[7]);
    }
  }
  assert.deepEqual(inputs[0], inputs[1]);
});
