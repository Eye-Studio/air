import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadGlobalRelief, createPlanetReliefStream } from '../env/browser/global-relief.mjs';
import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT as ROOT } from '../engine/terrain/point-relief-demand.mjs';

const sourceRoot = new URL('../assets/world/terrain/copernicus-dem-30m/', import.meta.url);
const plans = [pointReliefPlan(55.74, 37.62), pointReliefPlan(55.74, 37.68)];
const hashes = ['745da8f7fadec017e281f153a0d55f2d69ae9a1310e1a15da5c24de9de986017',
  'e973f484711bc477193a95b2c70cfb91fdea19a48268b935322041d43e23fef3'];
const haveSources = plans.every(p => existsSync(new URL(p.file, sourceRoot)))
  && existsSync(new URL('../assets/world/terrain/global/tiles-60s/manifest.json', import.meta.url));

import { prepareReliefMigration } from '../engine/terrain/relief-migration.mjs';

for (const initialPoint of [true, false]) test(initialPoint
  ? 'actual point windows initialize authored terrain and switch real Jolt inside the same ETOPO parent'
  : 'ETOPO fallback upgrades live actor, static box and actual Jolt atomically after service restoration',
  { skip: !haveSources && 'Permanent point regions/ETOPO not prepared on this host' }, async () => {
    const scope = vm.createContext({ window: { EngineBodyPhysics: {} }, console, Math, AbortController, setTimeout, clearTimeout });
    for (const path of ['engine/world.js', 'engine/world/terrain-cell.js', 'engine/terrain/height-grid.js',
      'engine/terrain/runtime-patch.js', 'engine/terrain/regional-stream.js', 'engine/terrain/gpu-packet.js',
      'engine/terrain/lattice-residency.js', 'engine/physics/water-terrain.js', 'engine/physics/jolt-body.js',
      'env/browser/terrain-stream.js', 'engine/physics/engine.js']) {
      vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), scope);
    }
    const apis = scope.window, h = apis.EngineTerrainHeightGrid;
    const body = { radius: 6371000, center: { x: 1e12, y: 0, z: -1e12 } };
    const entries = plans.map((p, i) => {
      const bytes = readFileSync(new URL(p.file, sourceRoot));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[i]);
      return JSON.parse(readFileSync(new URL(p.file.replace(/\.bin$/, '.json'), sourceRoot), 'utf8'));
    });
    let bootstrap = true;
    const fetch = async url => {
      if (url.startsWith(ROOT + '/')) {
        if (bootstrap && !initialPoint) return new Response('', { status: 404 });
        const index = plans.findIndex(p => url.endsWith(p.file) || url.endsWith(p.file.replace(/\.bin$/, '.json')));
        assert.ok(index >= 0, `expected point request ${url}`);
        return url.endsWith('.json') ? new Response(JSON.stringify({ root: ROOT, key: plans[index].key, status: 'ready', entry: entries[index] }),
          { headers: { 'content-type': 'application/json', 'x-air-world-data': '1' } })
          : new Response(readFileSync(new URL(plans[index].file, sourceRoot)),
            { headers: { 'content-type': 'application/octet-stream', 'x-air-world-data': '1' } });
      }
      return new Response(readFileSync(new URL(`..${url}`, import.meta.url)));
    };
    const lat = 55.74, startLon = 37.62;
    let payload = await loadGlobalRelief({ radius: body.radius, detail: { lat, lon: startLon, point: true }, fetch });
    bootstrap = false;
    assert.equal(!!payload.relief.pointField, initialPoint);
    if (initialPoint) assert.equal(payload.relief.pointRegion.key, plans[0].key);
    const factory = await h.createGeographicPatchAsync({ body, world: apis.EngineWorld,
      lat, lon: startLon, halfExtent: 512, spacing: initialPoint ? 4 : 16, verticalDatum: h.EGM2008_VERTICAL_DATUM,
      sampleHeight: (phi, lambda) => payload.relief.sampleHeight(phi, lambda) });
    const encoded = h.encodeMeshBinary(factory.mesh);
    let patch = apis.EngineTerrainRuntimePatch.load(
      apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h), encoded.buffer, { heightGrid: h });
    let stream = await apis.EngineBrowserTerrainStream.create({ apis, body, initialPatch: patch, globalRelief: payload.relief });
    const source = createPlanetReliefStream({ apis, body, initial: { payload, patch, stream }, fetch, pointDetail: true });
    const Jolt = await (await import('jolt-physics')).default();
    let adapter = apis.EngineJoltBody.createJoltBodyAdapter(Jolt);
    const engine = apis.EnginePhysics.createPhysicsEngine({ maxSpheres: 1, floatsPerSphere: 10 });
    Object.assign(engine.jolt, { body: adapter, module: Jolt, ready: true });
    const player = { pos: { ...patch.frame.origin }, vel: { x: 0, y: 0, z: 0 },
      radius: .4, mass: 80, friction: .9, restitution: 0 };
    const frame = apis.EngineWorld.geographicFrame({ lat, lon: startLon, height: 0 }, body);
    const box = { type: 'box', name: 'migrating.house', center: { ...patch.frame.origin },
      axisX: frame.east, axisY: frame.up, axisZ: { x: -frame.north.x, y: -frame.north.y, z: -frame.north.z },
      half: { x: 1, y: 2, z: 1 }, friction: .7, restitution: .1 };
    const args = { spheres: [player], sceneObjects: [box], playerIndex: 0, player,
      bodyCenter: body.center, bodyRadius: body.radius, dt: 0, g: 0,
      physicsInterest: { sphereIndices: [0], objectIndices: [0] }, terrainPatch: patch };
    let swaps = 0, maxGap = 0, maxRadialDifference = 0;
    const activationMs = [];
    try {
      for (const lon of [37.64, 37.60, 37.64]) {
        const previousHeight = payload.relief.sampleHeight(lat, lon);
        player.pos = apis.EngineWorld.latLonToWorld({ lat, lon, height: previousHeight + 1 }, body);
        box.center = apis.EngineWorld.latLonToWorld({ lat, lon: lon + .0001,
          height: payload.relief.sampleHeight(lat, lon + .0001) + 2 }, body);
        args.playerUp = apis.EngineWorld.geographicFrame({ lat, lon, height: 0 }, body).up;
        adapter.stepBody(args); source.request({ lat, lon });
        const deadline = Date.now() + 10000;
        while (!source.stats().readyKey && !source.stats().error && Date.now() < deadline) await new Promise(r => setTimeout(r, 1));
        assert.equal(source.stats().error, null); assert.ok(source.stats().readyKey);
        let failGpu = false;
        const publication = { physicsArgs: args, requiredPoints: apis.EngineBrowserTerrainStream.requiredPoints(args),
          renderOrigin: player.pos, adapter,
          prepareActivation: (candidate, previous) => {
            const started = performance.now();
            const transaction = prepareReliefMigration({ body,
              previous: previous.payload.relief, next: candidate.payload.relief,
              physicsArgs: { ...args, terrainPatch: candidate.patch },
              prepareWorld: nextArgs => engine.prepareWorldGeneration(nextArgs) });
            activationMs.push(performance.now() - started);
            return transaction;
          },
          validatePatch: (next, origin) => apis.EngineTerrainGpuPacket.packCollection([next], origin),
          prepareGpu(packet) { assert.equal(packet[0], 3); return { commit() { if (failGpu) throw Error('injected GPU rejection'); }, rollback() {}, dispose() {} }; },
          onPublish(next) { payload = next.payload; patch = next.patch; stream = next.stream; args.terrainPatch = patch; },
        };
        if (!initialPoint && swaps === 0) {
          const before = JSON.stringify({ player, box }), previousPayload = payload, previousPatch = patch;
          failGpu = true;
          assert.equal(source.publish(publication), false);
          assert.match(source.stats().error, /injected GPU rejection/);
          assert.equal(JSON.stringify({ player, box }), before, 'all host values roll back across VM prototypes');
          assert.equal(engine.jolt.body, adapter); assert.equal(adapter.getStats().terrainOwned, true);
          assert.equal(payload, previousPayload); assert.equal(patch, previousPatch);
          failGpu = false;
        }
        assert.equal(source.publish(publication), true, source.stats().error || 'point source committed');
        adapter = engine.jolt.body;
        if (initialPoint || swaps > 0) assert.ok(Math.abs(payload.relief.sampleHeight(lat, lon) - previousHeight) < 1e-7, 'overlap cannot change occupied height');
        else {
          assert.equal(!!payload.relief.pointField, true);
          assert.ok(Math.abs(payload.relief.sampleHeight(lat, lon) - previousHeight) > .05, 'actual source changes occupied height');
          assert.equal(patch.grid.spacing, 4);
          const geo = apis.EngineWorld.worldToGeodetic(player.pos, body);
          assert.ok(Math.abs(geo.height - payload.relief.sampleHeight(geo.lat, geo.lon) - 1) < .001, 'actor clearance retained');
          const boxGeo = apis.EngineWorld.worldToGeodetic(box.center, body);
          assert.ok(Math.abs(boxGeo.height - payload.relief.sampleHeight(boxGeo.lat, boxGeo.lon) - 2) < .001, 'static clearance retained');
        }
        swaps++; assert.equal(adapter.getStats().terrainSwapCount, swaps - (initialPoint ? 0 : 1));
        args.dt = 1 / 120; args.g = 9.81;
        for (let i = 0; i < 120; i++) adapter.stepBody(args);
        const contact = patch.queryWorld(player.pos);
        const gap = ['x', 'y', 'z'].reduce((sum, axis) => sum + (player.pos[axis] - contact.point[axis]) * contact.normal[axis], 0) - player.radius;
        maxGap = Math.max(maxGap, Math.abs(gap)); assert.ok(Math.abs(gap) < .012, `Jolt contact gap ${gap}`);
        const geo = apis.EngineWorld.worldToGeodetic(contact.point, body);
        maxRadialDifference = Math.max(maxRadialDifference, Math.abs(geo.height - payload.relief.sampleHeight(geo.lat, geo.lon)));
        args.dt = 0; args.g = 0;
      }
      assert.ok(maxRadialDifference < .08, `render/collider radial difference ${maxRadialDifference}`);
      assert.equal(swaps, 3); console.info(JSON.stringify({ initialPoint, pointSwaps: swaps, contactSteps: 360, maxGap, maxRadialDifference, activationMs, translation: 1e12 }));
    } finally { source.dispose(); adapter.destroy(); }
  });
