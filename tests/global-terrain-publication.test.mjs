import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createTerrainMeshResidency } from '../rhi/terrain-mesh-residency.mjs';
import { createTerrainSourcePublication } from '../rhi/terrain-source-publication.mjs';

test('ordinary host atomically publishes real global meshes into Jolt beyond the old 4km lattice', async () => {
  const scope = vm.createContext({ window: {}, console, Math, AbortController,
    setTimeout, clearTimeout });
  for (const path of ['engine/world.js', 'engine/world/terrain-cell.js',
    'engine/terrain/height-grid.js', 'engine/terrain/runtime-patch.js',
    'engine/terrain/regional-stream.js', 'engine/terrain/gpu-packet.js',
    'engine/terrain/lattice-residency.js', 'engine/physics/water-terrain.js',
    'engine/physics/jolt-body.js', 'env/browser/terrain-stream.js']) {
    vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), scope);
  }
  const apis = scope.window;
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const body = { radius: 6371000, center: { x: 1e12, y: 0, z: -1e12 } };
  const h = apis.EngineTerrainHeightGrid;
  const factory = await h.createGeographicPatchAsync({ body, world: apis.EngineWorld,
    lat: 23, lon: 0, halfExtent: 512, spacing: 32,
    verticalDatum: h.EGM2008_VERTICAL_DATUM,
    sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon) });
  const encoded = h.encodeMeshBinary(factory.mesh);
  let patch = apis.EngineTerrainRuntimePatch.load(
    apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h),
    encoded.buffer, { heightGrid: h });
  const stream = await apis.EngineBrowserTerrainStream.create({ apis, body,
    initialPatch: patch, globalRelief: relief,
    fetch: () => { throw Error('global near surface must not fetch regional tiles'); } });
  let meshUploads = 0, maxSurfaceDifferenceMeters = 0, maxHeightConversionMeters = 0;
  const meshPublication = createTerrainSourcePublication({ owner: createTerrainMeshResidency({ maxBytes: 16 * 1024 * 1024,
    allocate(packet) { meshUploads++; return { data: packet.data.slice() }; }, destroy() {} }) });
  const initialMesh = meshPublication.prepare(patch); initialMesh.commit(); initialMesh.dispose();
  const Jolt = await (await import('jolt-physics')).default();
  const adapter = apis.EngineJoltBody.createJoltBodyAdapter(Jolt);
  const player = { pos: { ...patch.frame.origin }, vel: { x: 0, y: 0, z: 0 },
    radius: 0.4, mass: 80, friction: 0.9, restitution: 0 };
  const sleeper = { ...player, pos: { x: 0, y: 0, z: 0 }, vel: { x: 2, y: 3, z: 4 } };
  const dormant = JSON.stringify(sleeper);
  const args = { spheres: [player, sleeper], sceneObjects: [], playerIndex: 0, player,
    bodyCenter: body.center, bodyRadius: body.radius, dt: 0, g: 0,
    physicsInterest: { sphereIndices: [0], objectIndices: [] } };
  try {
    for (let step = 0; step <= 20; step++) {
      const lon = step * 300 / (body.radius * Math.cos(23 * Math.PI / 180)) * 180 / Math.PI;
      player.pos = apis.EngineWorld.latLonToWorld({ lat: 23, lon,
        height: relief.sampleHeight(23, lon) + 1 }, body);
      args.playerUp = apis.EngineWorld.geographicFrame({ lat: 23, lon, height: 0 }, body).up;
      args.terrainPatch = patch;
      adapter.stepBody(args); // Rebase first, before staging a collider in this world.
      const requiredPoints = apis.EngineBrowserTerrainStream.requiredPoints(args);
      const requested = stream.request({ focus: player.pos, requiredPoints, occupants: args });
      assert.notEqual(requested.status, 'failed');
      if (step === 0) continue;
      const until = Date.now() + 5000;
      while (!stream.stats().hasReady && !stream.stats().error && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      assert.equal(stream.stats().error, undefined);
      assert.ok(stream.stats().hasReady, 'new geographic mesh completed');
      const before = adapter.getStats();
      assert.equal(stream.publish({ physicsArgs: args, requiredPoints,
        renderOrigin: player.pos, adapter,
        prepareRender: (next, options) => meshPublication.prepare(next, options),
        onPublish(next) { patch = next; args.terrainPatch = next; } }), true);
      assert.equal(adapter.getStats().terrainSwapCount, before.terrainSwapCount + 1);
      assert.equal(patch.verticalDatum.input, 'egm2008-orthometric');
      assert.ok(patch.queryWorld(player.pos));
      const next = adapter.stepBody(args);
      assert.equal(next.terrainOwned, true);
      assert.equal(next.rebuilt, false, 'committed fingerprint avoids a second world rebuild');
      assert.equal(adapter.getStats().pendingTerrainTxn, false);
      const lease = meshPublication.acquire();
      assert.equal(lease.metadata.source, patch, 'rendering and Jolt use the same published source');
      assert.deepEqual(lease.metadata.renderOrigin, [patch.frame.origin.x, patch.frame.origin.y, patch.frame.origin.z]);
      const words = lease.resource.data;
      for (let triangle = 0; triangle < lease.metadata.triangleCount; triangle += 127) {
        const offset = triangle * 12;
        const point = Object.fromEntries(['x','y','z'].map((axis, k) => [axis, lease.metadata.renderOrigin[k]
          + (words[offset + k] + words[offset + 4 + k] + words[offset + 8 + k]) / 3]));
        const sample = patch.queryWorld(point);
        assert.ok(sample);
        const distance = Math.hypot(point.x - sample.point.x, point.y - sample.point.y, point.z - sample.point.z);
        assert.ok(distance <= lease.metadata.errorMeters + .001, `render/physics surface mismatch ${distance}`);
        assert.ok(distance < .001, `absolute source/surface mismatch ${distance}`);
        maxSurfaceDifferenceMeters = Math.max(maxSurfaceDifferenceMeters, distance);
      }
      for (let i = 1; i < patch.mesh.positions.length; i += 3) maxHeightConversionMeters = Math.max(maxHeightConversionMeters,
        Math.abs(patch.mesh.positions[i] - Math.fround(patch.mesh.positions[i])));
      lease.release(Promise.resolve()); await meshPublication.whenIdle();
      args.dt = 1 / 120; args.g = 9.81;
      for (let tick = 0; tick < 90; tick++) adapter.stepBody(args);
      const surface = patch.queryWorld(player.pos);
      const gap = ['x', 'y', 'z'].reduce((sum, axis) => sum
        + (player.pos[axis] - surface.point[axis]) * surface.normal[axis], 0) - player.radius;
      assert.ok(Math.abs(gap) < 0.008, `actual contact clearance after reanchor: ${gap}`);
      args.dt = 0; args.g = 0;
      assert.equal(JSON.stringify(sleeper), dormant);
    }
    assert.equal(stream.stats().published, 20);
    assert.equal(stream.stats().source, 'global-egm2008');
    assert.equal(meshUploads, 21, 'one upload per published generation including initial source');
    console.info('terrain-source-cohort-evidence', JSON.stringify({ publications: 20, meshUploads,
      maxSurfaceDifferenceMeters, maxHeightConversionMeters, actualGpu: false }));
  } finally { stream.dispose(); adapter.destroy(); meshPublication.dispose(); await meshPublication.whenIdle(); }
});
