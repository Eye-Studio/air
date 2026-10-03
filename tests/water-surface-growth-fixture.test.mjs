import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSurfaceGrowthFixtures, validateSurfaceGrowthResults } from '../native/tools/liquid-surface-growth-fixture.mjs';

test('growth fixtures distinguish allocated capacity, active count and frozen rollback', () => {
  const fixtures = makeSurfaceGrowthFixtures();
  for (const f of fixtures.filter(f => !f.expectFailure)) {
    assert.equal(f.uniformWords[3], f.nodeCount);
    assert.equal(new Float32Array(new Uint32Array(f.uniformWords).buffer)[19], 1);
  }
  const results = fixtures.map(f => ({ name: f.name, actual: f.expected.map(Math.fround),
    status: f.expectFailure ? [1,0,0,0] : [0,f.activeNodeCount,f.uniformWords[0] ? 1 : 0,0] }));
  assert.equal(validateSurfaceGrowthResults(fixtures, results).cases, 9);
  assert.ok(fixtures.some(f => f.activeNodeCount < f.nodeCount));
  const wrongCount = structuredClone(results);
  wrongCount[0].status[1] = fixtures[0].nodeCount;
  assert.throws(() => validateSurfaceGrowthResults(fixtures, wrongCount), /every node/);
  const tail = structuredClone(results);
  tail[0].actual[tail[0].actual.length - 1] += .000001;
  assert.throws(() => validateSurfaceGrowthResults(fixtures, tail), /inactive tail/);
  const rollback = structuredClone(results);
  rollback[5].actual[rollback[5].actual.length - 1] += 1;
  assert.throws(() => validateSurfaceGrowthResults(fixtures, rollback), /rollback/);
});
