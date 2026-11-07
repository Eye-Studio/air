import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { PNG } from 'pngjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';
import { assessDofImpulseResults } from '../tools/dof-impulse-acceptance.mjs';
import { buildDofImpulseCases } from '../tools/dof-impulse-gpu.mjs';
import { scatterDofReference } from '../tools/dof-scatter-reference.mjs';

const root = name => new URL(`../docs/evidence/dof-binned-${name}-20261107/`, import.meta.url);
const json = (base, name = 'report.json') => JSON.parse(readFileSync(new URL(name, base), 'utf8'));
const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-binned-gather.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createRayDofBinnedGatherWGSL();
const sha = createHash('sha256').update(source).digest('hex');
const decode = bytes => Float64Array.from({ length: bytes.length / 2 }, (_, i) => decodeHalf(bytes.readUInt16LE(i * 2)));

test('binned shader retains each source radius before filtering and uses paired finite normalization', () => {
  assert.match(source, /rawRadius < 0\.5 \|\| rawRadius <= lower/);
  assert.match(source, /if \(f32\(pair\) >= acceptedPairs\)/);
  assert.match(source, /weightX \* weightY \* pairs \/ acceptedPairs/);
  assert.match(source, /index \/ 2u/); assert.match(source, /\(index & 1u\) != 0u/);
  assert.match(source, /array<f32, 6>\(1\.0, 2\.0, 4\.0, 8\.0, 16\.0, 32\.0\)/);
  assert.match(source, /binnedHash\(frame.sizeModeSeed.w \* 0x9e3779b9u\)/);
  assert.doesNotMatch(source, /textureSampleLevel\(nearIn|gid.x \+ gid.y|var nearLayer =[^;]*texture|nearLayer \/ max/);
  assert.match(source, /radius \* radius \* 0\.5/);
  assert.match(source, /binnedReconstructionOffset/);
  for (const match of source.matchAll(/textureSampleLevel\([^;]+/g)) assert.match(match[0], /, 0\.0\)/);
});

test('actual binned impulse readbacks pass the UNCHANGED failed-baseline budgets', () => {
  const base = root('impulse'), report = json(base), assessment = json(base, 'assessment.json'), fixture = buildDofImpulseCases();
  assert.equal(report.sourceSha256, sha); assert.equal(readFileSync(new URL('gather.wgsl', base), 'utf8'), source);
  assert.equal(report.variant, 'binned'); assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  assert.deepEqual(assessDofImpulseResults({ results: report.results, center: fixture.center }), assessment);
  assert.equal(assessment.passed, true); assert.equal(assessment.complete, true);
  const referenceCache = new Map();
  for (const result of report.results) {
    const mean = new Float64Array(64 * 64 * 4);
    for (let seed = 0; seed < result.frames; seed++) {
      const bytes = gunzipSync(readFileSync(new URL(`${result.name}-${result.mode}-${seed}.bin.gz`, base)));
      assert.equal(bytes.length, mean.length * 2);
      const values = decode(bytes), frameMetrics = measureDofImpulse({ width: 64, height: 64, rgba: values, center: fixture.center });
      assert.ok(Math.abs(frameMetrics.mass / 8 - 1) < .05);
      assert.ok(Math.hypot(frameMetrics.centroid[0] - 30, frameMetrics.centroid[1] - 32) < 1);
      values.forEach((v, i) => mean[i] += v / result.frames);
    }
    assert.deepEqual(measureDofImpulse({ width: 64, height: 64, rgba: mean, center: fixture.center }), result.metrics);
    if (result.neighborMetrics) assert.deepEqual(measureDofImpulse({ width: 64, height: 64, rgba: mean, center: fixture.neighbor, channel: 2 }), result.neighborMetrics);
    if (!referenceCache.has(result.name)) {
      const spec = fixture.cases.find(c => c.name === result.name), p = spec.kind === 'near' ? 0 : 1;
      const radii = Float32Array.from({ length: 4096 }, (_, i) => spec.levels[0][2][i * 4 + p]);
      const scalar = scatterDofReference({ width: 64, height: 64, rgba: spec.levels[0][p], radii });
      const rgba = new Float64Array(4096 * 4); scalar.forEach((v, i) => rgba[i * 4] = v);
      referenceCache.set(result.name, measureDofImpulse({ width: 64, height: 64, rgba, center: fixture.center }));
    }
    const reference = referenceCache.get(result.name);
    assert.ok(Math.abs(reference.mass - 8) < 1e-12);
    // Radial moment only: this is not a pointwise disc-shape/occlusion oracle.
    assert.ok(Math.abs(result.metrics.rmsRadius / reference.rmsRadius - 1) < .2);
  }
  for (const mode of [1, 2, 3]) {
    const a = report.results.find(r => r.name === 'near-2' && r.mode === mode), b = report.results.find(r => r.name === 'near-mixed' && r.mode === mode);
    assert.deepEqual(a.metrics, b.metrics);
  }
});

test('rounded CoC threshold retains actual positive binary16 coverage in every mode', () => {
  const base = root('constant'), report = json(base);
  assert.equal(report.sourceSha256, sha); assert.equal(report.cases.length, 15);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  for (const c of report.cases) for (let p = 0; p < 2; p++) {
    const bytes = readFileSync(new URL(`${c.name}-${c.mode}-${p}.bin`, base));
    assert.equal(bytes.length, 2048); assert.equal(c.omittedDispatchPoison, true);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) for (let channel = 0; channel < 4; channel++) {
      assert.ok(Math.abs(decodeHalf(bytes.readUInt16LE(y * 256 + x * 8 + channel * 2)) - c.expected[p][channel]) < (c.tolerance ?? .02));
    }
  }
  assert.ok(report.cases.filter(c => c.name === 'rounded-threshold').every(c => c.expected[0][3] > 0 && c.tolerance < c.expected[0][3]));
});

test('complete-chain retained PNG is decoded from actual binned GPU pixels', () => {
  const base = root('image'), report = json(base), png = PNG.sync.read(readFileSync(new URL('layered-panels.png', base)));
  assert.equal(report.sourceSha256.gather, sha); assert.equal(report.variant, 'binned'); assert.deepEqual(report.errors, []);
  assert.equal(report.faintCoverageHdr, true); assert.equal(report.fractionalOriginalAlpha, .375);
  const { width, height } = report;
  assert.equal(png.width, width * 12); assert.equal(png.height, height * 3);
  const panels = [readFileSync(new URL('input-color.bin', base)), ...[1, 2, 3].map(m => readFileSync(new URL(`mode${m}.bin`, base)))];
  for (const [m, bytes] of panels.entries()) {
    assert.equal(bytes.length, width * height * 8);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      assert.equal(decodeHalf(bytes.readUInt16LE((y * width + x) * 8 + 6)), 1);
      for (let c = 0; c < 3; c++) {
        const v = decodeHalf(bytes.readUInt16LE((y * width + x) * 8 + c * 2)), expected = Math.round(255 * (v / (1 + v)) ** (1 / 2.2));
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) assert.equal(png.data[((y * 3 + dy) * png.width + (m * width + x) * 3 + dx) * 4 + c], expected);
      }
    }
  }
});

test('component cost receipt comes from GPU timestamp deltas, not wall time or reported FPS', () => {
  const base = root('cost'), report = json(base);
  assert.equal(report.sourceSha256.binned, sha); assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.deepEqual(report.size, [480, 270]); assert.equal(report.results.length, 27);
  for (const r of report.results) {
    const raw = readFileSync(new URL(`${r.kind}-${r.mode}-${r.cohort}.timestamps.bin`, base));
    assert.equal(raw.length, 192);
    const ms = Array.from({ length: 12 }, (_, i) => Number(raw.readBigUInt64LE((i * 2 + 1) * 8) - raw.readBigUInt64LE(i * 16)) / 1e6);
    assert.deepEqual(ms, r.ms); assert.ok(ms.every(v => v >= 0));
    const sorted = ms.slice(2).sort((a, b) => a - b);
    assert.equal((sorted[4] + sorted[5]) / 2, r.medianMs);
    assert.equal(r.positiveIntervals, ms.filter(v => v > 0).length); assert.equal(r.medianResolved, r.medianMs > 0);
  }
});
