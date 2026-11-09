import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCurrentSkyInterpolationFixture, summarizeCurrentSkyInterpolation, unpackCurrentSkyRadiance,
  CURRENT_SKY_LIMITS } from '../tools/helpers/current-sky-interpolation-fixture.mjs';
import { diffuseSkyFieldDirection } from '../shaders/webgpu/diffuse-sky-field.mjs';
const fixture = await buildCurrentSkyInterpolationFixture(), m = fixture.metadata;

test('coherent actual receivers include cosine, fractional seam/horizon and anchor controls over 18 daylight Suns', () => {
  assert.equal(m.samples.length, 1024); assert.equal(m.sunCases.length, 18);
  assert.equal(m.surface.pointDetail, false);
  assert.deepEqual(m.limits, CURRENT_SKY_LIMITS);
  assert.equal(m.samples.filter(s => s.kind === 'cosine').length, 768);
  assert.equal(m.samples.filter(s => s.kind === 'fractional').length, 192);
  assert.equal(m.samples.filter(s => s.kind === 'anchor-node').length, 64);
  for (const sample of m.samples) {
    assert.ok(Math.abs(Math.hypot(...sample.direction) - 1) < 1e-10);
    assert.ok(Math.hypot(...sample.position.map((v, i) => v - m.anchorLocal[i])) < 9);
    if (sample.coordinate) assert.deepEqual(sample.direction,
      diffuseSkyFieldDirection(sample.coordinate, [64, 32], m.surface.east, m.surface.up, m.surface.north));
  }
  for (const name of ['doorway-near', 'interior-deep', 'doorway-outside']) {
    const cosine = m.samples.filter(s => s.receiver === name && s.kind === 'cosine');
    assert.equal(cosine.length, 256);
    assert.equal(cosine.reduce((sum, s) => sum + s.weight, 0), 1);
    assert.ok(cosine.some(s => s.visible === 0) && cosine.some(s => s.visible === 1));
  }
  assert.ok(m.samples.some(s => s.kind === 'fractional' && s.coordinate[0] === 63.5));
  for (const [i, sun] of m.sunCases.entries()) {
    assert.equal(fixture.frames[i][46], 1); assert.equal(fixture.frames[i][48], 1);
    assert.deepEqual(Array.from(fixture.frames[i].slice(40, 43)), sun.direction.map(Math.fround));
    assert.equal(fixture.frames[i][59], fixture.scene.frame[59]);
  }
});

function constant(value) {
  const bytes = new Float32Array(m.samples.length * m.sunCases.length * 4);
  for (let i = 0; i < bytes.length; i += 4) bytes.set([value, value, value, 1], i);
  return bytes;
}
test('known-lit comparison requires daylight energy and retains cosine visibility without visible-count renormalization', () => {
  const exact = constant(1), lookup = constant(1);
  const same = summarizeCurrentSkyInterpolation(m, exact, lookup);
  assert.equal(same.qualificationPassed, true);
  for (const receiver of same.cases[0].receivers.filter(r => r.name !== 'anchor')) {
    const fraction = m.samples.filter(s => s.receiver === receiver.name && s.kind === 'cosine')
      .reduce((sum, s) => sum + s.visible * s.weight, 0);
    assert.equal(receiver.roomEnergy, 3 * fraction);
    assert.ok(receiver.energy > receiver.roomEnergy);
  }
  assert.equal(summarizeCurrentSkyInterpolation(m, constant(0), constant(0)).qualificationPassed, false);
  assert.equal(summarizeCurrentSkyInterpolation(m, exact, constant(1.1)).qualificationPassed, false);
});
test('poison, missing completion and all-fallback substitution cannot masquerade as interpolation', () => {
  const exact = constant(1), poisoned = constant(1); poisoned[0] = NaN;
  assert.throws(() => summarizeCurrentSkyInterpolation(m, exact, poisoned));
  const incomplete = constant(1); incomplete[3] = 0;
  assert.throws(() => summarizeCurrentSkyInterpolation(m, exact, incomplete));
  const fallback = constant(1); for (let i = 3; i < fallback.length; i += 4) fallback[i] = 2;
  assert.equal(summarizeCurrentSkyInterpolation(m, exact, fallback).qualificationPassed, false);
});
test('paired binary unpacking preserves actual ref/lookup values and fallback markers', () => {
  const words = new Float32Array([1, 2, 3, 1, 4, 5, 6, 2]);
  const decoded = unpackCurrentSkyRadiance(new Uint8Array(words.buffer));
  assert.deepEqual(Array.from(decoded.exact), [1, 2, 3, 1]);
  assert.deepEqual(Array.from(decoded.lookup), [4, 5, 6, 2]);
  assert.throws(() => unpackCurrentSkyRadiance(new Uint8Array(3)));
});
