import test from 'node:test';
import assert from 'node:assert/strict';
import { orbitalSlabOpportunity } from '../tools/survey-orbital-body-bound.mjs';

test('body-informed screen distinguishes original empty slabs and extra candidate exclusions', () => {
  assert.equal(orbitalSlabOpportunity(1000, 1, 10).originalSlabContinues, false);
  assert.equal(orbitalSlabOpportunity(1000, 0, 10).originalSlabContinues, false);
  const opportunity = orbitalSlabOpportunity(1000, -1, 10);
  assert.equal(opportunity.originalSlabContinues, true);
  assert.equal(opportunity.rawBodyCouldReject, true);
  assert.equal(orbitalSlabOpportunity(-1000, 1, 10).rawBodyCouldReject, true);
});
test('ties, crossings, missing roots and unsupported domains retain original work', () => {
  for (const args of [[1000, -1, 875], [1000, -1, 1000], [1000, -1, -1],
    [0, 1, 10], [1000, -1, 1e9], [1000, -3, 10]])
    assert.equal(orbitalSlabOpportunity(...args).rawBodyCouldReject, false);
  assert.throws(() => orbitalSlabOpportunity(NaN, 0, 1), /Finite/);
});
