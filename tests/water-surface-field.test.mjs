import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidSurfaceSpec, packLiquidSurfaceParameters, reconstructLiquidSurfaceReference, sampleLiquidSurface } from '../engine/water/surface-field.mjs';
import { makeSurfaceFixtures, validateSurfaceResults } from '../native/tools/liquid-surface-fixture.mjs';

const defaults = { min: [-.2, -.2, -.2], step: [.04, .04, .04], dimensions: [11, 11, 11], support: .08, particleVolume: .000512 };
const spec = () => createLiquidSurfaceSpec(defaults);

test('surface packet authenticates immutable specifications and preserves 80-byte ABI', () => {
  const s = spec(), words = packLiquidSurfaceParameters(s, 2);
  assert.equal(words.byteLength, 80);
  assert.deepEqual(Array.from(words.slice(12, 15)), [11, 11, 11]);
  assert.equal(new Float32Array(words.buffer)[7], s.support);
  assert.equal(words[3], s.nodeCount);
  assert.equal(new Float32Array(words.buffer)[18], 0);
  assert.equal(new Float32Array(words.buffer)[19], 0);
  assert.throws(() => packLiquidSurfaceParameters({ ...s, maxVisits: -1 }, 2), /canonical/);
  assert.throws(() => reconstructLiquidSurfaceReference(new Float32Array(), { ...s }), /canonical/);
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, support: '0.08' }), /numbers/);
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, isoLevel: true }), /numbers/);
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, dimensions: new Array(3) }), /dimensions/);
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, min: new Array(3) }), /min/);
});

test('opt-in growDomain packs capacity in control.w and exact grow flag in float19', () => {
  const s = spec();
  const legacyFit = packLiquidSurfaceParameters(s, 3, { fitDomain: true });
  assert.equal(legacyFit.byteLength, 80);
  assert.equal(legacyFit[3], s.nodeCount);
  assert.equal(new Float32Array(legacyFit.buffer)[18], 1);
  assert.equal(new Float32Array(legacyFit.buffer)[19], 0);

  const capacity = 623328;
  const grown = packLiquidSurfaceParameters(s, 3, { fitDomain: true, growDomain: true, nodeCapacity: capacity });
  assert.equal(grown.byteLength, 80);
  assert.equal(grown[3], capacity);
  assert.deepEqual(Array.from(grown.slice(12, 15)), [11, 11, 11]);
  const floats = new Float32Array(grown.buffer);
  assert.equal(floats[18], 1);
  assert.equal(floats[19], 1);
  assert.equal(packLiquidSurfaceParameters(s, 0, { fitDomain: true, growDomain: true })[3], s.nodeCount);

  assert.throws(() => packLiquidSurfaceParameters(s, 1, { growDomain: true }), /fitDomain/);
  assert.throws(() => packLiquidSurfaceParameters(s, 1, { fitDomain: true, growDomain: true, nodeCapacity: s.nodeCount - 1 }), /capacity/);
  assert.throws(() => packLiquidSurfaceParameters(s, 1, { fitDomain: true, growDomain: true, nodeCapacity: 1048577 }), /capacity/);
  assert.throws(() => packLiquidSurfaceParameters(s, 1, { fitDomain: true, growDomain: true, nodeCapacity: 32.5 }), /capacity/);
  assert.throws(() => packLiquidSurfaceParameters(s, 1, { fitDomain: true, growDomain: '1' }), /growth mode/);
  assert.throws(() => packLiquidSurfaceParameters(s, 1, { fitDomain: true, growDomain: true, nodeCapacity: 0 }), /capacity/);
});

test('surface rejects collapsed grids, unsafe kernel intermediates and aggregate overflow', () => {
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, min: [1, 1, 1], step: [1e-8, 1e-8, 1e-8], dimensions: [64, 64, 64] }), /collapse/);
  assert.throws(() => createLiquidSurfaceSpec({ ...defaults, min: [0, 0, 0], step: [5e-16, 5e-16, 5e-16], support: 1e-15, particleVolume: 1e-10 }), /range/);
  const large = createLiquidSurfaceSpec({ ...defaults, support: .08, particleVolume: 1e33 });
  assert.throws(() => packLiquidSurfaceParameters(large, 8192), /aggregate/);
});

test('surface scalar and gradient follow single-particle poly6 in meters', () => {
  const s = spec(), field = reconstructLiquidSurfaceReference(new Float32Array([0, 0, 0, 1]), s);
  const x = 6, y = 5, z = 5, index = ((z * 11 + y) * 11 + x) * 4;
  const q = [x, y, z].map((i, k) => s.coordinates[k][i] / s.support);
  const a = 1 - q.reduce((sum, n) => sum + n * n, 0);
  assert.ok(Math.abs(field.nodes[index] - s.amplitude * a ** 3) < 1e-12);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(field.nodes[index + 1 + k] + 6 * s.amplitude / s.support * q[k] * a ** 2) < 1e-10);
  assert.equal(sampleLiquidSurface(field, [...s.max]).inside, true);
});

test('continuous interpolation derivative agrees with finite differences off axis', () => {
  const s = spec(), field = reconstructLiquidSurfaceReference(new Float32Array([.012, -.017, .008, 1]), s);
  const p = [.023, -.011, .019], sample = sampleLiquidSurface(field, p), epsilon = 1e-6;
  for (let k = 0; k < 3; k++) {
    const plus = [...p], minus = [...p]; plus[k] += epsilon; minus[k] -= epsilon;
    const derivative = (sampleLiquidSurface(field, plus).value - sampleLiquidSurface(field, minus).value) / (2 * epsilon);
    assert.ok(Math.abs(derivative - sample.gradient[k]) < 1e-8);
  }
});

test('surface validator rejects partial rollback tails and missing GPU execution', () => {
  const fixtures = makeSurfaceFixtures();
  const results = fixtures.map(f => ({ name: f.name, actual: f.expected.map(Math.fround), status: [Number(f.expectFailure), f.nodeCount, f.positions.length ? 1 : 0, 0] }));
  assert.equal(validateSurfaceResults(fixtures, results).cases, 19);
  const failure = fixtures.findIndex(f => f.expectFailure);
  results[failure].actual[results[failure].actual.length - 1] = fixtures[failure].initialPublished.at(-1);
  assert.throws(() => validateSurfaceResults(fixtures, results), /rollback/);
  results[failure].actual = fixtures[failure].expected.map(Math.fround);
  results[1].status[2] = 0;
  assert.throws(() => validateSurfaceResults(fixtures, results), /did not execute/);
});
