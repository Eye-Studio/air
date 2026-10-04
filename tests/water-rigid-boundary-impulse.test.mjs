import test from 'node:test';
import assert from 'node:assert/strict';
import { rigidBoundaryImpulseReference as impulse } from '../engine/water/rigid-boundary-impulse-reference.mjs';
const positions = new Float64Array([2, 3, 0, 7, 1, 4, 0, -7, 0, -1, 0, 42]);
const forces = new Float64Array([100, 100, 100, 0, 0, 2, 0, 0, 3, 0, 0, 0, 1000, 1000, 1000, 0]);
const settings = { countF: 1, countB: 3, bodyCount: 2, center: [1, 3, 0], dt: .25 };
test('integrates body forces and center-relative torque, never floor or fluid forces', () => {
  assert.deepEqual(impulse(positions, forces, settings), { linear: [.75, .5, 0], angular: [0, 0, -.25] });
  const moved = positions.slice();
  for (let i = 0; i < moved.length; i++) if (i % 4 !== 3) moved[i] += [100, 200, 300][i % 4];
  assert.deepEqual(impulse(moved, forces, { ...settings, center: [101, 203, 300] }), impulse(positions, forces, settings));
});
test('pause and no body return zero without floor contributions; inputs remain unchanged', () => {
  const before = positions.slice();
  for (const extra of [{ dt: 0 }, { bodyCount: 0 }]) assert.deepEqual(impulse(positions, forces, { ...settings, ...extra }),
    { linear: [0, 0, 0], angular: [0, 0, 0] });
  assert.deepEqual(positions, before);
});
test('rejects invalid counts, buffers, local frame, dt and nonfinite body forces', () => {
  for (const extra of [{ countF: -1 }, { countB: 1 }, { bodyCount: 4 }, { dt: -1 }, { dt: Infinity },
    { center: [0, 0, 5000] }, { countF: 65536 }]) assert.throws(() => impulse(positions, forces, { ...settings, ...extra }));
  assert.throws(() => impulse(positions.slice(0, 4), forces, settings));
  const bad = forces.slice(); bad[4] = Infinity;
  assert.throws(() => impulse(positions, bad, settings));
});

test('fixed reference retains a pure couple lost by summing moving-origin moments', () => {
  const settings = { countF: 0, countB: 1, bodyCount: 1, center: [0, 0, 0], dt: 1 };
  const a = impulse(new Float64Array([0, 0, 0, 0]), new Float64Array([.001, 0, 0, 0]), settings);
  const b = impulse(new Float64Array([0, .01, 0, 0]), new Float64Array([-.001, 0, 0, 0]), settings);
  assert.deepEqual(a.linear.map((v, k) => v + b.linear[k]), [0, 0, 0]);
  assert.ok(Math.abs(a.angular[2] + b.angular[2] - .00001) < 1e-20);
  const lost = impulse(new Float64Array([0, .01, 0, 0]), new Float64Array([-.001, 0, 0, 0]),
    { ...settings, center: [0, .01, 0] });
  assert.equal(a.angular[2] + lost.angular[2], 0);
});
