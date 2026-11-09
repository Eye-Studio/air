import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildSkyFieldDomainFixture } from './sky-field-domain-fixture.mjs';
import { loadSceneSkyBakeFixture } from '../scene-sky-bake-gpu.mjs';
import { loadEarthSpawnPatch } from '../../native/tools/earth-terrain-assets.mjs';

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** CPU inputs only. DEM clearance, geometric altitude and captured-frame relief
 * altitude are distinct facts; none is used to move or admit a receiver.
 */
export async function buildReliefSkyClearanceFixture() {
  const domain = await buildSkyFieldDomainFixture();
  const captured = await loadSceneSkyBakeFixture();
  const patch = await loadEarthSpawnPatch();
  assert.equal(domain.origins.length, 40);
  assert.deepEqual(captured.descriptor.bodyCenter, domain.worldCenter);
  assert.equal(captured.descriptor.radius, domain.geometry.body_radius);
  assert.equal(captured.frame[59], 370);
  assert.deepEqual(Array.from(captured.frame.slice(60, 63)), captured.origin);
  const near = domain.origins.find(o => o.name === 'doorway-near');
  assert.ok(near);
  const controls = [
    { name: 'control:near-floor', heightAboveNearTerrain: 0 },
    { name: 'control:below-near-floor', heightAboveNearTerrain: -1 },
  ].map(control => ({ ...control, kind: 'control',
    worldPosition: near.worldPosition.map((v, i) => v
      + domain.up[i] * (control.heightAboveNearTerrain - near.floorBias)) }));
  const points = [...domain.origins, ...controls].map(record => {
    const worldPosition = [...record.worldPosition];
    const ground = patch.queryWorld({ x: worldPosition[0], y: worldPosition[1], z: worldPosition[2] });
    assert.ok(ground, record.name);
    const terrainClearance = dot(sub(worldPosition,
      [ground.point.x, ground.point.y, ground.point.z]), domain.up);
    const positionF64 = sub(worldPosition, captured.origin);
    const positionF32 = positionF64.map(Math.fround);
    assert.ok(positionF32.every(Number.isFinite));
    if (record.position) record.position.forEach((v, i) =>
      assert.ok(Math.abs(v - (worldPosition[i] - domain.renderOrigin[i])) < 2e-9));
    return { name: record.name, kind: record.kind, worldPosition,
      authoredRenderPosition: record.position ? [...record.position] : null,
      authoredPosition: record.authoredPosition ? [...record.authoredPosition] : null,
      authoredGeometricAltitude: Math.hypot(...sub(worldPosition, domain.worldCenter)) - domain.geometry.body_radius,
      expectedDEM: { terrainClearance, aboveOrOnTerrain: terrainClearance >= -1e-8,
        originalTerrainClearance: record.terrainClearance ?? null,
        heightAboveNearTerrain: record.heightAboveNearTerrain ?? null },
      positionF64, positionF32 };
  });
  const positions = new Float32Array(points.length * 4);
  points.forEach((p, i) => positions.set([...p.positionF32, 1], i * 4));
  const frame = captured.frame.slice();
  const metadata = {
    version: 1, pointCount: points.length, domainOriginCount: 40, points,
    capturedOrigin: [...captured.origin], authoredRenderOrigin: [...domain.renderOrigin],
    bodyCenter: [...domain.worldCenter], radius: domain.geometry.body_radius,
    capturedCameraPosition: Array.from(frame.slice(4, 7)), capturedCameraHeight: frame[59],
    capturedGeometricCameraAltitude: Math.hypot(...sub(captured.origin.map((v, i) => v + frame[4 + i]),
      domain.worldCenter)) - domain.geometry.body_radius,
    anchor: [...domain.anchor], up: [...domain.up],
    sourceReferences: {
      frame: { path: 'docs/evidence/relief-query-counters-20261106/scene-uniform.bin.gz',
        sha256: sha(captured.frameBytes), originalBytes: captured.frameBytes.length,
        padding: '16 trailing zero bytes; captured height 370 retained unchanged' },
      relief: { path: 'docs/evidence/relief-texture-20261106/textureProbe.bin.gz',
        sha256: sha(captured.relief), bytes: captured.relief.length, pinVerifiedBy: 'loadSceneSkyBakeFixture' },
      house: domain.provenance,
    },
    inputLayout: 'one vec4f per point: captured-render-relative metres XYZ, W=1',
    outputLayout: 'one vec4f per point: canonical relief field, radial altitude, radial minus field, 1',
    scope: 'CPU fixture only; unchanged authored receivers. DEM facts do not certify captured relief clearance. Empty resident terrain is explicit; no sky/visibility/spatial admission.',
  };
  return { metadata, frame, positions, relief: captured.relief };
}
