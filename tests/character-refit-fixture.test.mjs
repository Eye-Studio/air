import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { makeSmallRefitFixture } from '../tools/character-refit-fixture.mjs';

test('authored GPU fixture has a closed local module dependency set', () => {
  const fixture = new URL('../tools/character-refit-fixture.mjs', import.meta.url);
  const source = readFileSync(fixture, 'utf8');
  let count = 0;
  for (const match of source.matchAll(/import(?:\s*\(|[^;]*?\bfrom\s*)['"](\.[^'"]+)['"]/g)) {
    assert.ok(existsSync(new URL(match[1], fixture)), `missing fixture dependency: ${match[1]}`);
    count++;
  }
  assert.ok(count >= 4, 'fixture must include the shared refit, plan, model and skinning modules');
});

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
