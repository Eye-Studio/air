import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLargeLiquidRayFixtures } from '../native/tools/liquid-large-ray-fixture.mjs';
import { validateLiquidRayResults } from '../native/tools/liquid-ray-fixture.mjs';

test('wide-grid rays have independent plane hits and malformed-header negatives', () => {
  const fixtures = makeLargeLiquidRayFixtures();
  assert.ok(fixtures[0].field[2] > 64);
  const results = fixtures.map(f => ({ name: f.name, actual: f.expected.flatMap(e =>
    [e.t ?? -1,...(e.normal ?? [0,0,0]),Number(e.valid),Number(e.exhausted),Number(e.entering ?? false),0]) }));
  assert.equal(validateLiquidRayResults(fixtures, results).hits, 2);
  results[0].actual[0] = -1;
  assert.throws(() => validateLiquidRayResults(fixtures, results), /intersection/);
});
