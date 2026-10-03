import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidGeometricSpec, packLiquidGeometricParameters,
  reconstructLiquidGeometricReference } from '../engine/water/geometric-field.mjs';
import { makeLiquidGeometricFixtures, inspectLiquidGeometricResults } from '../native/tools/liquid-geometric-fixture.mjs';

const pack = points => new Float32Array(points.flatMap(p => [...p, 1]));
const spec = createLiquidGeometricSpec();

test('mass-equivalent isolated radius encloses particle volume independently of kernel peak', () => {
  const volume = 4 * Math.PI / 3 * spec.radiusM ** 3;
  assert.ok(Math.abs(volume / spec.particleVolumeM3 - 1) < 2e-7);
  const queries = pack([[0, 0, 0], [.002, 0, 0], [.006, 0, 0], [.02, 0, 0]]);
  const field = reconstructLiquidGeometricReference(queries, pack([[0, 0, 0]]), spec);
  for (let i = 0; i < 3; i++) assert.equal(field[i * 4], Math.fround(spec.radiusM - queries[i * 4]));
  assert.ok(field[0] > 0);
  assert.ok(field[8] < 0);
  assert.equal(field[12], -spec.influenceM);
});

test('equal-weight particle pair has analytic center; geometric field is not additive density', () => {
  const field = reconstructLiquidGeometricReference(pack([[0, 0, 0], [0, .003, 0]]),
    pack([[-.003, 0, 0], [.003, 0, 0]]), spec);
  assert.equal(field[0], spec.radiusM);
  assert.equal(field[4], Math.fround(spec.radiusM - Math.fround(.003)));
  const duplicate = reconstructLiquidGeometricReference(pack([[0, 0, 0]]), pack([[0, 0, 0], [0, 0, 0]]), spec);
  assert.equal(duplicate[0], spec.radiusM);
  // Duplicate mass does NOT double occupied volume. This is an explicit known
  // limitation, not a conservation acceptance test for the final renderer.
});

test('isolated droplet remains translation invariant in rebased coordinates', () => {
  const p = pack([[2.415, -.005, -1.7]]);
  const q = pack([[p[0] + .002, p[1], p[2]]]);
  const value = reconstructLiquidGeometricReference(q, p, spec)[0];
  assert.ok(Math.abs(value - (spec.radiusM - Math.abs(q[0] - p[0]))) < 1e-9);
});

test('geometric packet is 32 bytes, independent from density surface ABI', () => {
  const words = packLiquidGeometricParameters(12, 3, spec);
  assert.equal(words.byteLength, 32);
  assert.deepEqual([...words.slice(0, 4)], [12, 3, 8192, 0]);
  assert.deepEqual([...new Float32Array(words.buffer).slice(4)], [spec.influenceM, spec.radiusM, 0, 0]);
  const raw = { influenceM: .0080000005, radiusM: .004, maxVisits: 8192 };
  assert.throws(() => packLiquidGeometricParameters(1, 1, raw), /specification/);
  assert.throws(() => reconstructLiquidGeometricReference(pack([[0, 0, 0]]), pack([[Math.fround(raw.influenceM), 0, 0]]), raw), /specification/);
});

test('unequal tiny weights at large local x retain the independently computed positive sign', () => {
  const s = createLiquidGeometricSpec({ influenceM: 1e-15, particleVolumeM3: 1e-45 });
  const a = Math.fround(3.0000000340435383e-19), b = Math.fround(-3.1234498748679935e-16);
  const wa = (1 - (a / s.influenceM) ** 2) ** 3, wb = (1 - (b / s.influenceM) ** 2) ** 3;
  const expected = s.radiusM - Math.abs((wa * a + wb * b) / (wa + wb));
  const actual = reconstructLiquidGeometricReference(pack([[4095, 0, 0]]), pack([[4095, a, 0], [4095, b, 0]]), s)[0];
  assert.ok(actual > 0);
  assert.ok(Math.abs(actual / expected - 1) < 1e-7);
});

test('tiny field validation cannot accept a fabricated wrong-sign result under an absolute floor', () => {
  const c = makeLiquidGeometricFixtures().find(c => c.name === 'tiny-normal-metric');
  const actual = [...c.expected]; actual[0] = -Math.fround(1e-25);
  assert.throws(() => inspectLiquidGeometricResults([c], [{ name: c.name, actual, status: [0, 1, 1, 0] }]), /geometric error/);
  assert.throws(() => createLiquidGeometricSpec({ influenceM: 1e-39, particleVolumeM3: 1e-117 }), RangeError);
});

test('malformed rollback allocation witness requires failure and untouched full publication', () => {
  const c = makeLiquidGeometricFixtures().find(c => c.observeOnly);
  assert.ok(c.frozen.length < c.initialPublished.length);
  assert.throws(() => inspectLiquidGeometricResults([c], [{ name: c.name,
    actual: c.initialPublished, status: [0, 1, 1, 0] }]), /invalid geometric publication/);
  assert.deepEqual(inspectLiquidGeometricResults([c], [{ name: c.name,
    actual: c.initialPublished, status: [1, 0, 0, 0] }]).cases, 1);
});

test('invalid metric, local points and work budgets reject, never omit particles', () => {
  for (const options of [{ particleVolumeM3: 0 }, { influenceM: Infinity },
    { influenceM: .001 }, { maxVisits: 0 }, { particleVolumeM3: 1e-300 }]) {
    assert.throws(() => createLiquidGeometricSpec(options), RangeError);
  }
  assert.throws(() => packLiquidGeometricParameters(4096, 8192, spec), /work capacity/);
  assert.throws(() => reconstructLiquidGeometricReference(pack([[0, 0, 0]]),
    pack([[0, 0, 0], [.001, 0, 0]]), createLiquidGeometricSpec({ maxVisits: 1 })), /visit budget/);
  assert.throws(() => reconstructLiquidGeometricReference(pack([[4097, 0, 0]]), pack([]), spec), /rebased/);
  assert.throws(() => reconstructLiquidGeometricReference(new Float32Array([0, 0, NaN, 1]), pack([]), spec), TypeError);
});
