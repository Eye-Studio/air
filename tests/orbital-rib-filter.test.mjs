import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {restoreOrbitalRibFilterHistory} from './helpers/orbital-rib-filter-history.mjs';
import { buildOrbitalRibFilterFixture, loadOrbitalRibFilterSource,
  orbitalRibCoverageReference as coverage, orbitalRibFootprintReference as footprint,
} from '../tools/orbital-rib-filter-fixture.mjs';

const contract = await loadOrbitalRibFilterSource();
const { sigma0, period } = contract;
const close = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test('actual glow uses local ray/surface footprint and only the approved delta can restore old byte pins', async () => {
  const {builder, source} = await loadRayTransport('glass');
  const glow = builder.functionRange(source, 'orbitalTubeHoopGlow').text;
  assert.match(glow, /orbitalLocalDirection\(hitWorld - camPos\)/);
  assert.match(glow, /orbitalLocalDirection\(nor\)/);
  assert.match(glow, /orbitalRibArcFootprint\(p, viewDir, localNormal,/);
  assert.match(glow, /orbitalRibPeriodicCoverage\(arc, sigma\)/);
  assert.doesNotMatch(glow, /min\([^;]*14\.0|let rib = exp/);
  assert.doesNotMatch(restoreOrbitalRibFilterHistory(source), /fn orbitalRibPeriodicCoverage/);
  const drift = source.replace('footprint >= spacing * 1.5', 'footprint >= spacing * 1.6');
  assert.notEqual(drift, source);
  assert.throws(() => restoreOrbitalRibFilterHistory(drift), /filter drift/);
  const unrelated = source.replace('fn orbitalRingSpin() -> f32 {\n  return 0.0;',
    'fn orbitalRingSpin() -> f32 {\n  return 1.0;');
  assert.notEqual(unrelated, source);
  assert.match(restoreOrbitalRibFilterHistory(unrelated), /fn orbitalRingSpin\(\) -> f32 \{\n  return 1\.0;/);
});

test('fixture extracts actual assembled helpers and preserves packed f32 ABI', async () => {
  const fixture = await buildOrbitalRibFilterFixture();
  assert.equal(fixture.input.length, fixture.count * 16);
  assert.equal(fixture.expected.length, fixture.count * 4);
  assert.ok(fixture.count > 5000);
  assert.ok(fixture.input.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff));
  assert.ok(fixture.expected.every(Number.isFinite));
  for (const helper of contract.helpers) assert.ok(fixture.source.includes(helper));
  assert.match(fixture.source, /fn orbitalRibPeriodicCoverage\(/);
  assert.match(fixture.source, /fn orbitalRibArcFootprint\(/);
  assert.match(fixture.source, /@compute @workgroup_size\(64\)/);
  const words = new Uint32Array(fixture.input);
  const floats = new Float32Array(words.buffer);
  for (let i = 0; i < fixture.count; i++) {
    const c = Array.from(floats.slice(i * 16, (i + 1) * 16));
    const fp = footprint(c.slice(4, 7), c.slice(8, 11), c.slice(12, 15), c[2], c[3]);
    assert.equal(fixture.expected[i * 4], coverage(c[0], c[1], sigma0, period));
    assert.equal(fixture.expected[i * 4 + 1], fp);
    assert.equal(fixture.expected[i * 4 + 2], coverage(c[0], fp, sigma0, period));
    assert.equal(fixture.expected[i * 4 + 3], 0);
  }
});

test('reference conserves integrated energy over a period at every footprint scale', () => {
  const target = Math.sqrt(Math.PI) * sigma0;
  for (const sigma of [-1, 0, sigma0, 2, 14, period * 0.25, period, period * 1.5, period * 1000]) {
    const count = 16384;
    let integral = 0;
    for (let i = 0; i < count; i++) integral += coverage((i + 0.5) * period / count, sigma, sigma0, period) * period / count;
    close(integral, target, 3e-12);
  }
});

test('energyRanges identify dense f32 phase sweeps for GPU channel-0 glow integration', async () => {
  const fixture = await buildOrbitalRibFilterFixture();
  const floats = new Float32Array(new Uint32Array(fixture.input).buffer);
  const sigmas = [];
  let previousEnd = 0;
  for (const { start, count, meanExpected } of fixture.energyRanges) {
    assert.ok(Number.isInteger(start) && start >= previousEnd);
    assert.equal(count, 2048);
    assert.ok(start + count <= fixture.count);
    previousEnd = start + count;
    const sigma = floats[start * 16 + 1];
    sigmas.push(sigma);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const offset = (start + i) * 16;
      assert.equal(floats[offset], Math.fround((i + 0.5) * period / count));
      assert.equal(floats[offset + 1], sigma);
      const narrowedExpected = coverage(floats[offset], sigma, sigma0, period);
      assert.equal(fixture.expected[(start + i) * 4], narrowedExpected);
      sum += narrowedExpected;
    }
    close(meanExpected, Math.sqrt(Math.PI) * sigma0 / period);
    close(sum / count, meanExpected, 1e-10);
  }
  for (const sigma of [0, 1, 25, 100, 1000]) assert.ok(sigmas.includes(sigma));
});

test('reference is periodic, seam-continuous, positive, and tends to the authored glow mean', () => {
  for (const sigma of [0, 14, period * 0.25, period, period * 1.5, period * 100]) {
    for (const arc of [-period / 2, -0.25, 0, period / 2, period * 1.125]) {
      const value = coverage(arc, sigma, sigma0, period);
      assert.ok(value >= 0 && value <= 1 + 1e-14);
      close(value, coverage(arc + 17 * period, sigma, sigma0, period));
    }
    close(coverage(period / 2 - 1e-6, sigma, sigma0, period), coverage(-period / 2 + 1e-6, sigma, sigma0, period));
  }
  for (const arc of [0, period / 3, period / 2]) {
    close(coverage(arc, period * 10, sigma0, period), Math.sqrt(Math.PI) * sigma0 / period);
  }
  close(coverage(0, -100, sigma0, period), coverage(0, 0, sigma0, period));
});

test('reference stays continuous at production thresholds and its independent representation switch', () => {
  for (const ratio of [0.25, 1, 1.5]) {
    const sigma = Math.sqrt((ratio * period) ** 2 - sigma0 ** 2);
    for (const arc of [0, period / 8, period / 2]) {
      close(coverage(arc, sigma * (1 - 1e-8), sigma0, period),
        coverage(arc, sigma * (1 + 1e-8), sigma0, period), 2e-9);
    }
  }
});

test('footprint matches independent ray-plane finite differences away from singularities', () => {
  for (const radius of [1000, 6371000, 1e8]) {
    const p = [radius * 0.03, 25, radius * 0.2];
    for (const sign of [-1, 1]) {
      const d = [0.2, sign * 0.7, 0.4], n = [0.3, 1, -0.2];
      const nd = n.reduce((sum, v, i) => sum + v * d[i], 0);
      const arc = point => radius * Math.atan2(point[2], radius + point[0]);
      const h = radius * 1e-6;
      const derivatives = [0, 1, 2].map(axis => {
        const sample = delta => {
          const offset = [0, 0, 0]; offset[axis] = delta;
          const t = -n[axis] * delta / nd;
          return arc(p.map((v, i) => v + offset[i] + d[i] * t));
        };
        return (sample(h) - sample(-h)) / (2 * h);
      });
      close(footprint(p, d, n, radius, 2.5), 2.5 * Math.hypot(...derivatives), 2e-9);
    }
  }
});

test('grazing footprint handles both signs, direction normalization, and negative pixel sigma', () => {
  const p = [12, 30, 50], n = [1, 1, 0], radius = 1000;
  const positive = footprint(p, [1, -1 + 1e-6, 0.3], n, radius, 2);
  const negative = footprint(p, [1, -1 - 1e-6, 0.3], n, radius, 2);
  assert.ok(positive > 1000 && negative > 1000);
  assert.ok(Math.abs(positive - negative) > 0.01);
  close(positive, footprint(p, [7, 7 * (-1 + 1e-6), 2.1], n.map(v => v * 5), radius, 2), 1e-10);
  assert.equal(footprint(p, [0, 1, 1], n, radius, -1), 0);
});

test('negative control rejects the old constant-peak Gaussian widening', () => {
  let oldEnergy = 0, normalizedEnergy = 0;
  const sigma = 14, count = 8192;
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * period / count - period / 2;
    oldEnergy += Math.exp(-((x / sigma) ** 2)) * period / count;
    normalizedEnergy += coverage(x, sigma, sigma0, period) * period / count;
  }
  close(normalizedEnergy, Math.sqrt(Math.PI) * sigma0, 1e-12);
  assert.ok(oldEnergy / normalizedEnergy > 20, 'old widening must fail authored Gaussian glow energy conservation');
});
