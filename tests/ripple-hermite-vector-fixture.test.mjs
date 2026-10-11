import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHermiteVectorFixture } from '../tools/ripple-hermite-vector-fixture.mjs';

test('vector GPU fixture covers rectangular cells, all edges and arbitrary mixed derivatives', () => {
  const { fixture, shader } = buildHermiteVectorFixture();
  assert.equal(fixture.cases[0].expected.length, 512 * 4);
  assert.deepEqual(fixture.cases[0].dispatch, [8, 1, 1]);
  const words = Uint32Array.from(fixture.cases[0].bindings[0]);
  const values = new Float32Array(words.buffer);
  assert.equal(values.length, 512 * 20);
  assert.ok(values[16] !== values[17], 'rectangular from first case');
  const uv = Array.from({ length: 512 }, (_, i) => [values[i * 20 + 18], values[i * 20 + 19]]);
  for (const axis of [0, 1]) for (const edge of [0, 1]) assert.ok(uv.some(p => p[axis] === edge));
  assert.match(shader, /dot\(rows,dbz\)\/sz/);
  assert.equal(fixture.absolute_tolerance, 1e-6);
});

test('rectangular GPU negative changes only derivative divisor, never input or expected oracle', () => {
  const positive = buildHermiteVectorFixture();
  const negative = buildHermiteVectorFixture(true);
  assert.deepEqual(negative.fixture, positive.fixture);
  assert.equal(negative.shader, positive.shader.replace('dot(rows,dbz)/sz', 'dot(rows,dbz)/sx'));
  assert.notEqual(negative.shader, positive.shader);
});
