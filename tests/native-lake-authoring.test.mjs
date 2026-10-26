import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { buildPlanetScenePacket } from '../native/tools/export-planet-scene.mjs';
import { buildLakeScenePacket } from '../native/tools/export-lake-scene.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const lakeExporter = join(root, 'native/tools/export-lake-scene.mjs');
const SEED = 0x414952;
const EYE_HEIGHT = 1.65;
const BODY_RADIUS = 6371000;

const LAKE_FILES = [
  'world.js',
  'terrain/height-grid.js',
  'terrain/runtime-patch.js',
  'water/basin.js',
  'water/planet-basin.js',
  'water/wave-model.js',
  'scene.js',
  'game/lake-scene.js',
  'terrain/gpu-packet.js',
  'water/gpu-packet.js',
];

function loadLakeEngine() {
  const context = vm.createContext({ window: {} });
  for (const rel of LAKE_FILES) {
    vm.runInContext(readFileSync(new URL(`../engine/${rel}`, import.meta.url), 'utf8'), context);
  }
  return context.window;
}

function localOffset(world, origin, up, eyeHeight) {
  return [
    world.x - origin.x - up.x * eyeHeight,
    world.y - origin.y - up.y * eyeHeight,
    world.z - origin.z - up.z * eyeHeight,
  ];
}

function renderOrigin(startFrame, eyeHeight = EYE_HEIGHT) {
  const { origin, up } = startFrame;
  return {
    x: origin.x + up.x * eyeHeight,
    y: origin.y + up.y * eyeHeight,
    z: origin.z + up.z * eyeHeight,
  };
}

function expectedFromLakeFactory(sceneSeed = SEED) {
  const {
    EngineLakeScene,
    EngineScene,
    EngineWorld,
    EngineTerrainGpuPacket,
    EngineWaterGpuPacket,
  } = loadLakeEngine();
  const { MAX_SPHERES, MAX_BOXES, PLAYER_INDEX } = EngineWorld.constants;
  const scene = EngineLakeScene.createLakeScene({
    body: { center: { x: 0, y: 0, z: 0 }, radius: BODY_RADIUS, geodeticModel: 'sphere' },
    anchor: { lat: 23, lon: 0, height: 0 },
    maxSpheres: MAX_SPHERES,
    playerIndex: PLAYER_INDEX,
    sceneSeed,
  });
  const { startFrame, spheres, sceneObjects, playerSphere, lake, waterBodies, lakeSpawn } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;
  const originRef = renderOrigin(startFrame);
  const outSpheres = [];
  for (const sphere of spheres) {
    if (sphere === playerSphere) continue;
    outSpheres.push({
      center: localOffset(sphere.pos, origin, up, EYE_HEIGHT),
      radius: sphere.radius,
      color: [sphere.color.r, sphere.color.g, sphere.color.b],
      reflectivity: sphere.reflectivity,
      roughness: sphere.roughness,
      emission: sphere.emission === undefined ? 0 : sphere.emission,
    });
  }
  const boxes = sceneObjects.filter(o => o.type === 'box').map(obj => ({
    center: localOffset(obj.center, origin, up, EYE_HEIGHT),
    axis_x: [obj.axisX.x, obj.axisX.y, obj.axisX.z],
    axis_y: [obj.axisY.x, obj.axisY.y, obj.axisY.z],
    axis_z: [obj.axisZ.x, obj.axisZ.y, obj.axisZ.z],
    half: [obj.half.x, obj.half.y, obj.half.z],
    color: [obj.color.r, obj.color.g, obj.color.b],
    reflectivity: obj.reflectivity,
    roughness: obj.roughness,
    material_type: obj.materialType === undefined ? 0 : obj.materialType,
  }));
  const terrainView = EngineTerrainGpuPacket.pack(lake.terrainPatch, originRef);
  const waterView = EngineWaterGpuPacket.pack(waterBodies, originRef);
  const packet = JSON.parse(JSON.stringify({
    schema_version: 1,
    geometry: {
      schema_version: 1,
      body_radius: BODY_RADIUS,
      latitude: EngineScene.START_LAT_DEG,
      longitude: EngineScene.START_LON_DEG,
      eye_height: EYE_HEIGHT,
      spheres: outSpheres,
      boxes,
    },
    player_center: localOffset(playerSphere.pos, origin, up, EYE_HEIGHT),
    terrain: Array.from(terrainView),
    water: Array.from(waterView),
  }));
  return {
    scene,
    lakeSpawn,
    terrainApi: EngineTerrainGpuPacket,
    waterApi: EngineWaterGpuPacket,
    terrainView,
    waterView,
    packet,
  };
}

test('lake packet matches independently evaluated factory and packers', () => {
  const { packet: expected, scene, terrainView, waterView } = expectedFromLakeFactory(SEED);
  const packet = buildLakeScenePacket({ sceneSeed: SEED });
  assert.deepEqual(Object.keys(packet), ['schema_version', 'geometry', 'player_center', 'terrain', 'water']);
  assert.deepEqual(packet, expected);
  assert.equal(packet.geometry.spheres.length, scene.spheres.length - 1);
  assert.equal(packet.terrain.length, terrainView.length);
  assert.equal(packet.water.length, waterView.length);
});

test('spawn is dry shore with positive clearance; player_center matches relocated player', () => {
  const { scene, lakeSpawn, packet } = expectedFromLakeFactory(SEED);
  assert.ok(lakeSpawn.dryClearance > 0);
  const localX = lakeSpawn.east;
  const localZ = -lakeSpawn.north;
  const water = scene.lake.queryWaterLocal(localX, localZ);
  assert.equal(water.depth, 0);
  const exported = buildLakeScenePacket({ sceneSeed: SEED });
  assert.deepEqual(exported.player_center, packet.player_center);
  const playerLocal = localOffset(
    scene.playerSphere.pos, scene.startFrame.origin, scene.startFrame.up, EYE_HEIGHT
  );
  assert.deepEqual(exported.player_center, playerLocal);
  for (const sphere of exported.geometry.spheres) {
    assert.notDeepEqual(sphere.center, playerLocal);
  }
});

test('seeded lake output is deterministic and seed-parameterized', () => {
  const a = buildLakeScenePacket({ sceneSeed: SEED });
  const b = buildLakeScenePacket({ sceneSeed: SEED });
  const c = buildLakeScenePacket({ sceneSeed: 1 });
  assert.deepEqual(a, b);
  assert.deepEqual(a, expectedFromLakeFactory(SEED).packet);
  assert.deepEqual(c, expectedFromLakeFactory(1).packet);
  assert.notDeepEqual(a.geometry.spheres, c.geometry.spheres);
});

test('terrain/water pack coverage and height arrays match actual pack views', () => {
  const { packet, terrainApi, waterApi, terrainView, waterView, scene } = expectedFromLakeFactory(SEED);
  const exported = buildLakeScenePacket({ sceneSeed: SEED });
  assert.equal(exported.terrain[terrainApi.HDR_ENABLED], 1);
  assert.equal(exported.water[waterApi.HDR_ENABLED], 1);
  const cells = exported.terrain[terrainApi.HDR_CELLS];
  assert.ok(Number.isInteger(cells) && cells > 0);
  assert.equal(exported.terrain.length, terrainApi.HEADER_FLOATS + (cells + 1) * (cells + 1));
  assert.equal(exported.terrain.length, terrainView.length);
  assert.equal(exported.water.length, waterApi.HEADER_FLOATS);
  assert.equal(exported.water.length, waterView.length);
  assert.ok(exported.terrain.length < terrainApi.CAPACITY_FLOATS);
  assert.ok(exported.water.length <= waterApi.CAPACITY_FLOATS);
  assert.deepEqual(exported.terrain, packet.terrain);
  assert.deepEqual(exported.water, packet.water);
  const heights = exported.terrain.slice(terrainApi.HEADER_FLOATS);
  assert.equal(heights.length, (cells + 1) * (cells + 1));
  assert.ok(heights.every(Number.isFinite));
  assert.ok(Number.isFinite(scene.lake.terrainPatch.grid.cells));
});

test('lake CLI writes JSON and module import does not run CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'air-lake-authoring-'));
  try {
    const out = join(dir, 'lake-scene.json');
    const result = spawnSync(process.execPath, [lakeExporter, out], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(written, buildLakeScenePacket({ sceneSeed: SEED }));
    assert.equal(written.schema_version, 1);
    assert.equal(written.geometry.latitude, 23);
    assert.equal(written.geometry.longitude, 0);
    assert.equal(written.geometry.eye_height, 1.65);
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e',
      `process.argv[1]=''; await import(${JSON.stringify(new URL('../native/tools/export-lake-scene.mjs', import.meta.url).href)});`],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout, '');
  } finally {
    assert.match(relative(tmpdir(), dir), /^air-lake-authoring-[^/\\]+$/);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid lake sceneSeed fails closed before generation', () => {
  for (const sceneSeed of [-1, 1.5, 0x100000000, NaN, Infinity]) {
    assert.throws(() => buildLakeScenePacket({ sceneSeed }), /unsigned 32-bit/);
  }
});

test('planet serializer behavior preserved after refactor', () => {
  const a = buildPlanetScenePacket({ sceneSeed: SEED });
  const b = buildPlanetScenePacket({ sceneSeed: SEED });
  assert.deepEqual(a, b);
  assert.equal(a.schema_version, 1);
  assert.equal(a.latitude, 23);
  assert.equal(a.longitude, 0);
  assert.equal(a.eye_height, 1.65);
  assert.ok(a.spheres.length > 0);
  assert.ok(a.boxes.length > 1);
  for (const sceneSeed of [-1, 1.5, 0x100000000, NaN, Infinity]) {
    assert.throws(() => buildPlanetScenePacket({ sceneSeed }), /unsigned 32-bit/);
  }
});
