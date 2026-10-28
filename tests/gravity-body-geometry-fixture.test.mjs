import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBodyGeometryFixture } from '../tools/gravity-body-geometry-fixture.mjs';

test('geometry fixture uses actual global solver, masks and explicit triangle DDA', () => {
  const fixture = buildBodyGeometryFixture();
  for (const name of ['intersectGlobalReliefDistance', 'gravityBodySphereRootMasked',
    'terrainIntersectTriangle', 'intersectTerrainPatchLocalAt', 'gravityBodyOccluded'])
    assert.ok(fixture.code.includes(`fn ${name}(`), name);
  assert.match(fixture.code, /let terrain = intersectTerrainPatch\(ro, rd, terrainMinT, 1\.0e12\);/);
  assert.match(fixture.code, /@binding\(16\)/);
  assert.match(fixture.code, /@binding\(18\)/);
  assert.equal(fixture.scenarios.length, 8);
  assert.equal(fixture.cases.length, 884);
  assert.deepEqual(fixture.cases.at(-2).slice(4, 7), [0, 1, 0]);
  assert.deepEqual(fixture.cases.at(-1).slice(4, 7), [0, -1, 0]);
  for (const scenario of fixture.scenarios) {
    assert.ok(scenario.global.length >= 144);
    if (scenario.label.endsWith('valley')) assert.equal(scenario.terrain[32], -12);
    if (scenario.label.endsWith('peak')) assert.equal(scenario.terrain[32], 12);
    if (scenario.label.endsWith('atlas')) {
      assert.equal(scenario.terrain[2], 2);
      assert.equal(scenario.terrain[3], scenario.terrain.length);
      assert.equal(scenario.terrain[scenario.terrain[8] + 32], -12);
      assert.equal(scenario.terrain[scenario.terrain[9] + 32], 12);
    }
  }
});
