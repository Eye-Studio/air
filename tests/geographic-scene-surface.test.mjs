import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const scope = vm.createContext({ window: {}, Math, setTimeout });
for (const file of ['world', 'bodies', 'scene', 'terrain/height-grid',
  'terrain/runtime-patch', 'terrain/regional-stream']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
}
const a = scope.window;
test('geographic game starts use actual global heights for all authored occupants', async () => {
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  for (const [latDeg, lonDeg] of [[46.5, 9.5], [28, 86.9], [90, 0], [-90, 0], [0, 180]]) {
    const body = a.EngineBodies.createDefaultWorld({ spawn: { latDeg, lonDeg } }).primaryContext;
    const lat = body.spawn.latDeg, lon = body.spawn.lonDeg;
    const h = a.EngineTerrainHeightGrid;
    const factory = await h.createGeographicPatchAsync({ body, world: a.EngineWorld,
      lat, lon, halfExtent: 512, spacing: 32, verticalDatum: h.EGM2008_VERTICAL_DATUM,
      sampleHeight: (phi, lambda) => relief.sampleHeight(phi, lambda) });
    const binary = h.encodeMeshBinary(factory.mesh);
    const patch = a.EngineTerrainRuntimePatch.load(
      a.EngineTerrainRegionalStream.buildManifest(factory, binary, body, h), binary.buffer, { heightGrid: h });
    const scene = a.EngineScene.createDefaultScene({ sceneMode: 'earth', spawnMode: 'surface',
      bodyCenter: body.center, bodyRadius: body.radius,
      spawnLatDeg: lat, spawnLonDeg: lon, terrainPatch: patch,
      maxSpheres: 16, playerIndex: 0, normalize3: a.EngineWorld.normalize3, sceneSeed: 0x414952 });
    assert.equal(scene.terrainPatch, patch);
    assert.ok(Math.abs(patch.anchor.height - relief.sampleHeight(lat, lon)) < 1e-8);
    for (const sphere of scene.spheres) {
      const local = patch.worldToLocal(sphere.pos);
      const sample = patch.queryLocal(local.x, local.z);
      const expected = sphere === scene.playerSphere ? 0.89 : sphere.radius;
      assert.ok(Math.abs(local.y - sample.height - expected) < 1e-6,
        `source-consistent placement at ${lat},${lon}`);
    }
    assert.ok(scene.sceneObjects.every(box => patch.queryWorld(box.center)));
    assert.throws(() => a.EngineScene.createDefaultScene({ sceneMode: 'earth', spawnMode: 'surface',
      bodyCenter: body.center, bodyRadius: body.radius, terrainPatch: patch,
      spawnLatDeg: lat === 90 ? 89 : lat + 1, spawnLonDeg: lon,
      maxSpheres: 16, playerIndex: 0, normalize3: a.EngineWorld.normalize3 }), /does not fit spawn/);
  }
});
