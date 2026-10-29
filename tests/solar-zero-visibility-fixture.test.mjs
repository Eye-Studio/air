import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSolarZeroVisibilityFixtures, restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';

test('zero solar GPU fixture compares actual shading against its strict prior body in all three families', async () => {
  const fixtures = await buildSolarZeroVisibilityFixtures();
  assert.equal(fixtures.length, 15);
  for (const fixture of fixtures) {
    assert.equal(fixture.shaders.length, 2);
    assert.deepEqual(fixture.sequences, [[0], [1]]);
    assert.ok(fixture.colorWords.length > 0);
    assert.ok(!fixture.shaders[0].includes('if (sunShadow != 0.0)'));
    assert.match(fixture.shaders[1], /if \(sunShadow != 0\.0\)/);
    assert.match(fixture.shaders[0], /let cityEmission/);
    assert.match(fixture.shaders[1], /let cityEmission/);
    assert.match(fixture.scope, /not scene\/FPS acceptance/);
    assert.equal(restoreSolarZeroVisibilityHistory(fixture.shaders[1]), fixture.shaders[0].replace(/\s+/g, ''));
    assert.throws(() => restoreSolarZeroVisibilityHistory(fixture.shaders[1] + fixture.shaders[1]), /Duplicate/);
    assert.throws(() => restoreSolarZeroVisibilityHistory(fixture.shaders[1].replace('sunAtmosphereColor(pos)', 'sunAtmosphereColor(pos + vec3f(1.0))')), /Changed/);
  }
});
