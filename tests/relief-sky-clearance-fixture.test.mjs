import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefSkyClearanceFixture } from '../tools/helpers/relief-sky-clearance-fixture.mjs';
import { buildSkyFieldDomainFixture } from '../tools/helpers/sky-field-domain-fixture.mjs';
import { loadSceneSkyBakeFixture } from '../tools/scene-sky-bake-gpu.mjs';
import { buildReliefSkyClearanceProgram } from '../tools/relief-sky-clearance-gpu.mjs';

const fixture = await buildReliefSkyClearanceFixture();
const domain = await buildSkyFieldDomainFixture();
const captured = await loadSceneSkyBakeFixture();

test('retains all 40 actual domain origins and separate authored/DEM facts', () => {
  assert.equal(fixture.metadata.domainOriginCount, 40);
  assert.equal(fixture.metadata.pointCount, 42);
  domain.origins.forEach((origin, i) => {
    const point = fixture.metadata.points[i];
    assert.equal(point.name, origin.name);
    assert.deepEqual(point.worldPosition, origin.worldPosition);
    assert.deepEqual(point.authoredRenderPosition, origin.position);
    assert.equal(point.authoredGeometricAltitude, origin.physicalHeight);
    assert.ok(Math.abs(point.expectedDEM.terrainClearance - origin.terrainClearance) < 2e-9);
  });
  assert.equal(fixture.metadata.points.filter(p => p.kind === 'actual-receiver').length, 3);
  assert.deepEqual(fixture.metadata.points.find(p => p.kind === 'field-anchor').worldPosition, domain.anchor);
});

test('captured frame is byte-exact including height 370; relief pin comes from common loader', () => {
  assert.deepEqual(fixture.frame, captured.frame);
  assert.deepEqual(fixture.relief, captured.relief);
  assert.equal(fixture.frame[59], 370);
  assert.equal(fixture.metadata.capturedCameraHeight, 370);
  assert.ok(Math.abs(fixture.metadata.capturedGeometricCameraAltitude - 369.7980620507151) < 1e-8);
  assert.equal(fixture.metadata.sourceReferences.relief.sha256,
    '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
});

test('F64 world minus capture origin precedes F32; authored context is not capture context', () => {
  let wrongContext = false, prematureError = 0;
  fixture.metadata.points.forEach((point, i) => {
    point.worldPosition.forEach((v, axis) => {
      const expected = v - captured.origin[axis];
      assert.equal(point.positionF64[axis], expected);
      assert.equal(point.positionF32[axis], Math.fround(expected));
      assert.equal(fixture.positions[i * 4 + axis], Math.fround(expected));
      prematureError = Math.max(prematureError,
        Math.abs(expected - (Math.fround(v) - Math.fround(captured.origin[axis]))));
      wrongContext ||= point.authoredRenderPosition !== null
        && Math.abs(point.authoredRenderPosition[axis] - expected) > 1;
    });
    assert.equal(fixture.positions[i * 4 + 3], 1);
  });
  assert.ok(wrongContext);
  assert.ok(prematureError > .01);
});

test('floor and underground controls stay in place and retain independent DEM signs', () => {
  const floor = fixture.metadata.points.find(p => p.name === 'control:near-floor');
  const below = fixture.metadata.points.find(p => p.name === 'control:below-near-floor');
  assert.ok(Math.abs(floor.expectedDEM.terrainClearance) < 1e-8);
  assert.ok(Math.abs(below.expectedDEM.terrainClearance + 1) < 1e-8);
  assert.equal(below.expectedDEM.aboveOrOnTerrain, false);
  floor.worldPosition.forEach((v, i) => assert.equal(below.worldPosition[i],
    domain.origins[0].worldPosition[i] + domain.up[i] * (-1 - domain.origins[0].floorBias)));
});

test('diagnostic source uses canonical point helpers, no root or atmosphere work', async () => {
  const program = await buildReliefSkyClearanceProgram();
  assert.equal(program.entryPoint, 'reliefSkyClearanceMain');
  assert.match(program.code, /let field=globalReliefField\(pos\)/);
  assert.match(program.code, /let radial=globalReliefRadialAltitude\(pos\)/);
  assert.match(program.code, /vec4f\(field,radial,radial-field,1\.0\)/);
  assert.doesNotMatch(program.code, /\bfn\s+(?:intersectGravityBody|integrate\w*Atmosphere\w*|globalReliefTrace\w*)\s*\(/);
  assert.deepEqual(program.bindGroups[0].entries.map(e => e.binding), [0, 18]);
  assert.deepEqual(program.bindGroups[1].entries.map(e => e.binding), [10, 11]);
});
