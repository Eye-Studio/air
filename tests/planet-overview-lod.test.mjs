import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { preparePlanetOverviewLod } from '../engine/world/planet-overview-lod.mjs';
import { selectGeometryScreenLod } from '../engine/render/geometry-screen-lod.mjs';
const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const relief = () => decodeGlobalRelief(encodeGlobalRelief(8, 4, Float32Array.from({ length: 32 }, (_, i) => i * 20 - 200)));

test('owned base field gets a whole-mesh bound, far admission and near rejection', () => {
  const source = relief(), result = preparePlanetOverviewLod({ world: scope.window.EngineWorld, relief: source,
    radius: 6371000, longitudeSegments: 16, latitudeSegments: 8 });
  assert.equal(result.coverage.certified, true); assert.equal(result.level.errorCertified, true);
  assert.ok(result.level.errorBoundMeters > 0 && result.level.errorBoundMeters < 6371000);
  const select = (distance, referenceSource = source) => selectGeometryScreenLod({
    cameraBounds: { center: [0, 0, distance], radiusMeters: result.boundingRadiusMeters },
    projection: { width: 1000, height: 1000, scaleX: 2, scaleY: 2, nearMeters: .1 },
    levels: [result.level], referenceSource });
  assert.equal(select(1e10).selectedId, 'planet-overview');
  assert.equal(select(6571000).referenceRequired, true);
  assert.equal(select(1e10, relief()).observations[0].reason, 'source-generation-mismatch');
});

test('synthetic radial source probes fit the complete conditional envelope', () => {
  const source = relief(), result = preparePlanetOverviewLod({ world: scope.window.EngineWorld, relief: source,
    radius: 6371000, longitudeSegments: 16, latitudeSegments: 8 });
  const { positions: p, indices } = result.mesh;
  for (let t = 0; t < indices.length; t += 3) {
    const point = [0, 1, 2].map(k => (p[indices[t] * 3 + k] + p[indices[t + 1] * 3 + k] + p[indices[t + 2] * 3 + k]) / 3 * 1000);
    const geo = scope.window.EngineWorld.worldToGeodetic({ x: point[0], y: point[1], z: point[2] }, { center: { x: 0, y: 0, z: 0 }, radius: 6371000 });
    const sourceRadius = 6371000 + source.sampleHeight(geo.lat, geo.lon);
    assert.ok(Math.abs(Math.hypot(...point) - sourceRadius) <= result.level.errorBoundMeters);
  }
});

test('composed or unowned samplers cannot inherit a base-only certificate', () => {
  assert.throws(() => preparePlanetOverviewLod({ world: scope.window.EngineWorld, relief: { ...relief() }, radius: 6371000 }), /Owned/);
});
