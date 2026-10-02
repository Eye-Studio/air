import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidSurfaceSpec } from '../engine/water/surface-field.mjs';
import { intersectLiquidSurfaceReference } from '../engine/water/surface-rays-reference.mjs';
import { makeLiquidRayFixtures, validateLiquidRayResults } from '../native/tools/liquid-ray-fixture.mjs';

function plane() {
  const spec = createLiquidSurfaceSpec({ min: [-1, -1, -1], step: [.5, .5, .5], dimensions: [5, 5, 5], support: .5, particleVolume: .125, isoLevel: 1 });
  const nodes = new Float64Array(spec.nodeCount * 4);
  for (let z = 0; z < 5; z++) for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) nodes[((z * 5 + y) * 5 + x) * 4] = 1 + spec.coordinates[0][x];
  return { spec, nodes };
}

test('liquid ray oracle preserves parameter units, entry and exit orientation', () => {
  const field = plane();
  const entering = intersectLiquidSurfaceReference(field, { origin: [-2, .1, .2], direction: [2, 0, 0] });
  assert.ok(Math.abs(entering.t - 1) < 1e-10);
  assert.equal(entering.entering, true);
  assert.ok(Math.abs(entering.normal[0] + 1) < 1e-12);
  assert.ok(Math.hypot(...entering.normal.slice(1)) < 1e-12);
  const exiting = intersectLiquidSurfaceReference(field, { origin: [.7, .1, .2], direction: [-1, 0, 0] });
  assert.ok(Math.abs(exiting.t - .7) < 1e-10);
  assert.equal(exiting.entering, false);
});

test('liquid ray oracle distinguishes miss, interval clipping and exhausted reference budget', () => {
  const field = plane();
  assert.equal(intersectLiquidSurfaceReference(field, { origin: [-2, 2, 0], direction: [1, 0, 0] }).t, -1);
  assert.equal(intersectLiquidSurfaceReference(field, { origin: [-2, 0, 0], direction: [1, 0, 0], tMax: 1.8 }).t, -1);
  assert.throws(() => intersectLiquidSurfaceReference(field, { origin: [-2, 0, 0], direction: [1, 0, 0] }, { maxEvaluations: 1 }), /budget/);
});

test('rounded slab endpoints cannot manufacture an oracle root outside the lattice', () => {
  const spec = createLiquidSurfaceSpec({ min: [.1, .1, .1], step: [.1, .1, .1], dimensions: [3, 3, 3], support: .1, particleVolume: .001, isoLevel: 1 });
  const nodes = new Float32Array(spec.nodeCount * 4);
  for (let i = 0; i < spec.nodeCount; i++) nodes[i * 4] = 2 + spec.coordinates[0][i % 3];
  const hit = intersectLiquidSurfaceReference({ spec, nodes }, { origin: [-2.6093507604673505, .15, .15], direction: [2.3827708350960166, 0, 0] });
  assert.equal(hit.t, -1);
});

test('liquid GPU validator catches false hits, missing exits and wrong budget flags', () => {
  const fixtures = makeLiquidRayFixtures();
  const results = fixtures.map(f => ({ name: f.name, actual: f.expected.flatMap(e => [e.t ?? -1, ...(e.normal ?? [0, 0, 0]), Number(e.valid), Number(e.exhausted), Number(e.entering ?? false), 0]) }));
  assert.equal(validateLiquidRayResults(fixtures, results).hits, 14);
  const miss = fixtures.findIndex(f => f.name === 'liquid-near-tangent-miss');
  results[miss].actual[0] = .5;
  assert.throws(() => validateLiquidRayResults(fixtures, results), /false hit/);
  results[miss].actual[0] = -1;
  const exitT = results[0].actual[8]; results[0].actual[8] = -1;
  assert.throws(() => validateLiquidRayResults(fixtures, results), /intersection/);
  results[0].actual[8] = exitT;
  const budget = fixtures.findIndex(f => f.name === 'liquid-budget-exhausted'); results[budget].actual[5] = 0;
  assert.throws(() => validateLiquidRayResults(fixtures, results), /budget/);
});

test('uncertain earlier contacts retain true reference hits instead of accepting later roots', () => {
  const fixtures = makeLiquidRayFixtures();
  const mixed = fixtures.find(f => f.name === 'liquid-earlier-uncertainty-later-root');
  assert.ok(Math.abs(mixed.referenceHit.t - 1 / 7) < 1e-7);
  assert.equal(mixed.expected[0].valid, false);
  const tangent = fixtures.find(f => f.name === 'liquid-nonbinary-tangent-unresolved');
  assert.ok(Math.abs(tangent.referenceHit.t - 1 / 13) < 1e-10);
  assert.equal(tangent.expected[0].valid, false);
});
