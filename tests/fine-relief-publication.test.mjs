import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { loadGlobalRelief, createPlanetReliefStream } from '../env/browser/global-relief.mjs';

const pack = new URL('../assets/world/terrain/global/tiles-60s/manifest.json', import.meta.url);
test('actual60s window changes publish to real Jolt at a translated planetary boundary',
  { skip: !existsSync(pack) && 'Permanent60s assets absent' }, async () => {
    const scope = vm.createContext({ window: {}, console, Math, AbortController, setTimeout, clearTimeout });
    for (const path of ['engine/world.js', 'engine/world/terrain-cell.js',
      'engine/terrain/height-grid.js', 'engine/terrain/runtime-patch.js',
      'engine/terrain/regional-stream.js', 'engine/terrain/gpu-packet.js',
      'engine/terrain/lattice-residency.js', 'engine/physics/water-terrain.js',
      'engine/physics/jolt-body.js', 'env/browser/terrain-stream.js']) {
      vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), scope);
    }
    const apis = scope.window, h = apis.EngineTerrainHeightGrid;
    const body = { radius: 6371000, center: { x: 1e12, y: 0, z: -1e12 } };
    const fetch = async url => new Response(readFileSync(new URL(`..${url}`, import.meta.url)));
    const lat = 46.5, startLon = 12.4999;
    let payload = await loadGlobalRelief({ radius: body.radius, detail: { lat, lon: startLon }, fetch });
    const factory = await h.createGeographicPatchAsync({ body, world: apis.EngineWorld,
      lat, lon: startLon, halfExtent: 512, spacing: 32, verticalDatum: h.EGM2008_VERTICAL_DATUM,
      sampleHeight: (phi, lambda) => payload.relief.sampleHeight(phi, lambda) });
    const encoded = h.encodeMeshBinary(factory.mesh);
    let patch = apis.EngineTerrainRuntimePatch.load(
      apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h), encoded.buffer, { heightGrid: h });
    let stream = await apis.EngineBrowserTerrainStream.create({ apis, body, initialPatch: patch,
      globalRelief: payload.relief });
    const source = createPlanetReliefStream({ apis, body, initial: { payload, patch, stream }, fetch });
    const Jolt = await (await import('jolt-physics')).default();
    const adapter = apis.EngineJoltBody.createJoltBodyAdapter(Jolt);
    const player = { pos: { ...patch.frame.origin }, vel: { x: 0, y: 0, z: 0 },
      radius: .4, mass: 80, friction: .9, restitution: 0 };
    const args = { spheres: [player], sceneObjects: [], playerIndex: 0, player,
      bodyCenter: body.center, bodyRadius: body.radius, dt: 0, g: 0,
      physicsInterest: { sphereIndices: [0], objectIndices: [] }, terrainPatch: patch };
    let liveGpu = payload.packet, swaps = 0;
    try {
      for (const lon of [12.5001, 12.4999, 12.5001]) {
        player.pos = apis.EngineWorld.latLonToWorld({ lat, lon,
          height: payload.relief.sampleHeight(lat, lon) + 1 }, body);
        args.playerUp = apis.EngineWorld.geographicFrame({ lat, lon, height: 0 }, body).up;
        adapter.stepBody(args);
        source.request({ lat, lon });
        const deadline = Date.now() + 5000;
        while (!source.stats().readyKey && !source.stats().error && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 1));
        }
        assert.equal(source.stats().error, null);
        assert.ok(source.stats().readyKey, 'actual source and replacement mesh ready');
        const requiredPoints = apis.EngineBrowserTerrainStream.requiredPoints(args);
        assert.equal(source.publish({ physicsArgs: args, requiredPoints, renderOrigin: player.pos,
          adapter, validatePatch: (next, origin) => apis.EngineTerrainGpuPacket.packCollection([next], origin),
          prepareGpu(packet) {
            const previous = liveGpu;
            return { commit() { liveGpu = packet; }, rollback() { liveGpu = previous; }, dispose() {} };
          }, onPublish(next) {
            payload = next.payload; patch = next.patch; stream = next.stream; args.terrainPatch = patch;
          } }), true, source.stats().error || 'source switch committed');
        swaps++;
        assert.equal(liveGpu, payload.packet);
        assert.equal(adapter.getStats().terrainSwapCount, swaps);
        args.dt = 1 / 120; args.g = 9.81;
        for (let i = 0; i < 120; i++) adapter.stepBody(args);
        const contact = patch.queryWorld(player.pos);
        const gap = ['x', 'y', 'z'].reduce((sum, axis) => sum
          + (player.pos[axis] - contact.point[axis]) * contact.normal[axis], 0) - player.radius;
        assert.ok(Math.abs(gap) < .008, `same source Jolt contact gap ${gap}`);
        args.dt = 0; args.g = 0;
        assert.equal(adapter.getStats().pendingTerrainTxn, false);
      }
      assert.equal(swaps, 3);
    } finally { source.dispose(); adapter.destroy(); }
  });
