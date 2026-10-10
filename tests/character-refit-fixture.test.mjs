import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSmallRefitFixture } from '../tools/character-refit-fixture.mjs';

test('GPU execution fixture retains independent CPU reference and explicit recovery cases', () => {
  const f = makeSmallRefitFixture();
  assert.equal(f.triangleCount, 129);
  assert.equal(f.nodeCount, 257);
  assert.equal(f.vertexCount, 387);
  assert.equal(f.cases.length, 4);
  assert.equal(f.cases[2].expectStatus, 1);
  assert.ok(f.cases.every(c => c.pose.every(Number.isFinite) && c.model.every(Number.isFinite)));
  assert.deepEqual(f.cases[3].expected, f.cases[0].expected);
  assert.notDeepEqual(f.cases[1].expected, f.cases[0].expected);
  const uv = f.nodeCount * 8 + 9;
  assert.equal(f.cases[1].expected[uv], 0.125);
  assert.ok(Object.is(f.cases[0].expected[uv], -0));
  assert.equal(f.cases[0].expected[uv + 1], -0.25);
  assert.equal(f.cases[0].expected[uv + 2], 1.5);
  const serialized = JSON.parse(JSON.stringify(f));
  assert.ok(serialized.cases[0].negativeZeroPose.includes(f.vertexCount * 3));
  assert.ok(serialized.cases[0].negativeZeroExpected.includes(uv));
  assert.equal(f.metadata.length, 129 * 5 - 1);
});
