import test from 'node:test';
import assert from 'node:assert/strict';
import { scatterDofReference } from '../tools/dof-scatter-reference.mjs';
import { measureDofShape, assessDofShape } from '../tools/dof-shape-metrics.mjs';

function disc() {
  const width = 64, height = 64, center = [30, 32], radius = 24;
  const rgba = new Float64Array(width * height * 4), radii = new Float64Array(width * height).fill(radius);
  rgba[(center[1] * width + center[0]) * 4] = 8;
  const reference = scatterDofReference({ width, height, rgba, radii });
  return { width, height, center, radius, reference, values: reference.slice() };
}
test('uniform aperture shape is independent of total exposure', () => {
  const input = disc(); input.values = input.reference.map(v => v * 16);
  const result = assessDofShape(measureDofShape(input));
  assert.equal(result.passed, true); assert.equal(result.metrics.normalizedL1, 0);
  assert.equal(result.metrics.darkCoreFraction, 0);
});
test('symmetric sparse lobes fail shape despite correct mass and center', () => {
  const input = disc(); input.values.fill(0);
  for (const [dx, dy] of [[-8, 0], [8, 0], [0, -8], [0, 8]])
    input.values[(input.center[1] + dy) * input.width + input.center[0] + dx] = 2;
  const result = assessDofShape(measureDofShape(input));
  assert.equal(result.metrics.mass, 8); assert.equal(result.passed, false);
  assert.ok(result.metrics.darkCoreFraction > .9);
});
test('zero light is rejected as empty, not accepted as an aperture', () => {
  const input = disc(); input.values.fill(0);
  const result = assessDofShape(measureDofShape(input));
  assert.equal(result.passed, false); assert.equal(result.metrics.darkCoreFraction, 1);
});
test('shape gate refuses missing or malformed planes', () => {
  assert.throws(() => measureDofShape(), /geometry/);
  const input = disc(); input.values[1] = NaN;
  assert.throws(() => measureDofShape(input), /planes/);
  assert.throws(() => assessDofShape({ normalizedL1: NaN, darkCoreFraction: 0 }), /metrics/);
});
