import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildIndirectEnergyGpuFixture, compareIndirectEnergyGpu } from '../tools/indirect-energy-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildIndirectEnergyGpuFixture();

test('GPU fixture retains exact executing indirect bodies and real cosine sample hash', async () => {
  const { ray, builder, manifest } = await loadRayTransport('glass');
  // The retained receipt predates the optional rendered-frame serial ABI.
  // Keep its bytes and time fallback intact; the serial has a separate GPU gate.
  const current = manifest.buildRayPassWGSL(ray, 'indirect', { maxSpheres: 32, renderSampleTick: false });
  for (const name of ['secondaryBounceRadiance', 'pathMixBits', 'pathCosineSample', 'pathIndirect']) {
    assert.equal(builder.functionRange(fixture.source, name).text,
      builder.functionRange(current, name).text, name);
  }
  assert.equal(fixture.expected.length, 64);
  assert.match(fixture.source, /results\[gid.x \* 2u \+ 1u\]/);
  assert.match(fixture.source, /gid.x >= 8u/);
});

test('readback comparison rejects empty, stale, biased and nonfinite controls', () => {
  assert.ok(compareIndirectEnergyGpu(fixture.expected, fixture.expected));
  assert.throws(() => compareIndirectEnergyGpu([], fixture.expected));
  assert.equal(compareIndirectEnergyGpu(new Array(64).fill(-9876), fixture.expected), false);
  for (const value of [NaN, Infinity, -Infinity, 0.368]) {
    const changed = [...fixture.expected]; changed[32] = value;
    assert.equal(compareIndirectEnergyGpu(changed, fixture.expected), false);
  }
  assert.equal(fixture.mutant, fixture.source.replace('return diffuseSurface * indirect * 0.25;',
    'return diffuseSurface * indirect * (0.25 * 0.32 * 1.15);'));
});

test('retained real GPU receipt matches literal source and complete binary planes', () => {
  const base = new URL('../docs/evidence/indirect-energy-gpu-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));
  assert.equal(report.sourceSha256, createHash('sha256').update(fixture.source).digest('hex'));
  assert.deepEqual(report.expected, fixture.expected);
  assert.deepEqual(report.errors, []);
  for (const [name, source] of [['current', fixture.source], ['biased-control', fixture.mutant]]) {
    assert.equal(readFileSync(new URL(`${name}.wgsl`, base), 'utf8'), source);
    const bytes = readFileSync(new URL(`${name}.bin`, base));
    assert.equal(bytes.length, 256);
    const values = Array.from(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    assert.deepEqual(report.planes[name].values, values);
    assert.equal(compareIndirectEnergyGpu(values, fixture.expected), name === 'current');
  }
});
