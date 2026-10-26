import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import {
  BROWSER_BOX_PHYSICS_DEFAULTS,
  BROWSER_SPHERE_PHYSICS_DEFAULTS,
  buildPlanetScenePacket,
  validatePlanetScenePacket,
} from '../native/tools/export-planet-scene.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const exporter = join(root, 'native/tools/export-planet-scene.mjs');
const SEED = 0x414952;
const EYE_HEIGHT = 1.65;
const SCHEMA_VERSION = 2;

function loadEngine() {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../engine/scene.js', import.meta.url), 'utf8'), context);
  return context.window;
}

function localOffset(world, origin, up, eyeHeight) {
  return [
    world.x - origin.x - up.x * eyeHeight,
    world.y - origin.y - up.y * eyeHeight,
    world.z - origin.z - up.z * eyeHeight,
  ];
}

function expectedFromFactory(sceneSeed = SEED) {
  const { EngineScene, EngineWorld } = loadEngine();
  const { MAX_SPHERES, PLAYER_INDEX } = EngineWorld.constants;
  const scene = EngineScene.createDefaultScene({
    sceneMode: 'earth',
    spawnMode: 'surface',
    maxSpheres: MAX_SPHERES,
    playerIndex: PLAYER_INDEX,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: 6371000,
    normalize3: EngineWorld.normalize3,
    sceneSeed,
  });
  const { startFrame, spheres, sceneObjects, playerSphere } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;
  const outSpheres = [];
  const spherePhysics = [];
  for (const sphere of spheres) {
    if (sphere === playerSphere) continue;
    outSpheres.push({
      center: localOffset(sphere.pos, origin, up, EYE_HEIGHT),
      radius: sphere.radius,
      color: [sphere.color.r, sphere.color.g, sphere.color.b],
      reflectivity: sphere.reflectivity,
      roughness: sphere.roughness,
      emission: 0,
    });
    spherePhysics.push({
      mass: sphere.mass === undefined ? BROWSER_SPHERE_PHYSICS_DEFAULTS.mass : sphere.mass,
      friction: sphere.friction === undefined ? BROWSER_SPHERE_PHYSICS_DEFAULTS.friction : sphere.friction,
      restitution: sphere.restitution === undefined
        ? BROWSER_SPHERE_PHYSICS_DEFAULTS.restitution
        : sphere.restitution,
    });
  }
  const boxObjs = sceneObjects.filter(o => o.type === 'box');
  const boxes = boxObjs.map(obj => ({
    center: localOffset(obj.center, origin, up, EYE_HEIGHT),
    axis_x: [obj.axisX.x, obj.axisX.y, obj.axisX.z],
    axis_y: [obj.axisY.x, obj.axisY.y, obj.axisY.z],
    axis_z: [obj.axisZ.x, obj.axisZ.y, obj.axisZ.z],
    half: [obj.half.x, obj.half.y, obj.half.z],
    color: [obj.color.r, obj.color.g, obj.color.b],
    reflectivity: obj.reflectivity,
    roughness: obj.roughness,
    material_type: 0,
  }));
  const boxPhysics = boxObjs.map(obj => ({
    friction: obj.friction === undefined ? BROWSER_BOX_PHYSICS_DEFAULTS.friction : obj.friction,
    restitution: obj.restitution === undefined
      ? BROWSER_BOX_PHYSICS_DEFAULTS.restitution
      : obj.restitution,
  }));
  return { scene, packet: JSON.parse(JSON.stringify({
    schema_version: SCHEMA_VERSION,
    body_radius: 6371000,
    latitude: EngineScene.START_LAT_DEG,
    longitude: EngineScene.START_LON_DEG,
    eye_height: EYE_HEIGHT,
    spheres: outSpheres,
    boxes,
    sphere_physics: spherePhysics,
    box_physics: boxPhysics,
  })) };
}

test('packet matches directly evaluated factory for every object and property', () => {
  const { packet: expected } = expectedFromFactory(SEED);
  const packet = buildPlanetScenePacket({ sceneSeed: SEED });
  assert.deepEqual(packet, expected);
  for (let i = 0; i < expected.spheres.length; i++) {
    assert.deepEqual(packet.spheres[i], expected.spheres[i]);
    assert.deepEqual(packet.sphere_physics[i], expected.sphere_physics[i]);
  }
  for (let i = 0; i < expected.boxes.length; i++) {
    assert.deepEqual(packet.boxes[i], expected.boxes[i]);
    assert.deepEqual(packet.box_physics[i], expected.box_physics[i]);
  }
});

test('authored prop physics equals factory mass/friction/restitution and indexes geometry', () => {
  const { scene, packet: expected } = expectedFromFactory(SEED);
  const packet = buildPlanetScenePacket({ sceneSeed: SEED });
  assert.equal(packet.schema_version, SCHEMA_VERSION);
  assert.equal(packet.sphere_physics.length, packet.spheres.length);
  assert.equal(packet.box_physics.length, packet.boxes.length);
  const nonPlayer = scene.spheres.filter(s => s !== scene.playerSphere);
  for (let i = 0; i < nonPlayer.length; i++) {
    assert.equal(packet.sphere_physics[i].mass, nonPlayer[i].mass);
    assert.equal(packet.sphere_physics[i].friction, nonPlayer[i].friction);
    assert.equal(packet.sphere_physics[i].restitution, nonPlayer[i].restitution);
    assert.equal(packet.sphere_physics[i].friction, 0.1);
  }
  const boxes = scene.sceneObjects.filter(o => o.type === 'box');
  for (let i = 0; i < boxes.length; i++) {
    assert.equal(packet.box_physics[i].friction, boxes[i].friction);
    assert.equal(packet.box_physics[i].restitution, boxes[i].restitution);
    assert.equal(packet.box_physics[i].friction, 0.28);
    assert.equal(packet.box_physics[i].restitution, 0.35);
  }
  assert.deepEqual(packet.sphere_physics, expected.sphere_physics);
  assert.deepEqual(packet.box_physics, expected.box_physics);
});

test('malformed physics schema is rejected without silent defaulting', () => {
  const { EngineWorld } = loadEngine();
  const { MAX_SPHERES, MAX_BOXES } = EngineWorld.constants;
  const base = buildPlanetScenePacket({ sceneSeed: SEED });
  const clone = () => JSON.parse(JSON.stringify(base));
  const bad = [
    () => { const p = clone(); p.schema_version = 1; return p; },
    () => { const p = clone(); p.sphere_physics.pop(); return p; },
    () => { const p = clone(); p.box_physics.push({ ...p.box_physics[0] }); return p; },
    () => { const p = clone(); p.sphere_physics[0].mass = 0; return p; },
    () => { const p = clone(); p.sphere_physics[0].mass = Number.NaN; return p; },
    () => { const p = clone(); p.sphere_physics[0].friction = -0.1; return p; },
    () => { const p = clone(); p.box_physics[0].restitution = -0.01; return p; },
    () => { const p = clone(); delete p.sphere_physics; return p; },
  ];
  for (const make of bad) {
    assert.throws(() => validatePlanetScenePacket(make(), MAX_SPHERES, MAX_BOXES));
  }
  const highFriction = clone();
  highFriction.sphere_physics[0].friction = 1.5;
  assert.equal(validatePlanetScenePacket(highFriction, MAX_SPHERES, MAX_BOXES).sphere_physics[0].friction, 1.5);
});

test('excludes playerSphere exactly and keeps capacity without truncation', () => {
  const { scene, packet: expected } = expectedFromFactory(SEED);
  const packet = buildPlanetScenePacket({ sceneSeed: SEED });
  assert.equal(packet.spheres.length, scene.spheres.length - 1);
  assert.equal(packet.spheres.length, expected.spheres.length);
  const playerLocal = localOffset(
    scene.playerSphere.pos, scene.startFrame.origin, scene.startFrame.up, EYE_HEIGHT
  );
  for (const sphere of packet.spheres) {
    assert.notDeepEqual(sphere.center, playerLocal);
  }
  assert.ok(packet.spheres.length <= 32);
  assert.ok(packet.boxes.length <= 32);
  assert.ok(packet.boxes.length > 1);
});

test('seeded output is deterministic and seed-parameterized', () => {
  const a = buildPlanetScenePacket({ sceneSeed: SEED });
  const b = buildPlanetScenePacket({ sceneSeed: SEED });
  const c = buildPlanetScenePacket({ sceneSeed: 1 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.spheres, c.spheres);
  assert.deepEqual(a, expectedFromFactory(SEED).packet);
  assert.deepEqual(c, expectedFromFactory(1).packet);
});

test('house is multiwall with doorway, not a solid block; offsets stay finite/local', () => {
  const { scene, packet } = expectedFromFactory(SEED);
  const names = scene.sceneObjects.map(o => o.name);
  assert.ok(names.includes('house.front.left'));
  assert.ok(names.includes('house.front.right'));
  assert.ok(names.includes('house.front.header'));
  assert.ok(names.includes('house.left.wall'));
  assert.ok(names.includes('house.right.wall'));
  assert.equal(names.filter(n => n === 'house').length, 0);
  const front = scene.sceneObjects.filter(o => String(o.name).startsWith('house.front.'));
  assert.ok(front.length >= 3);
  const solid = scene.sceneObjects.find(o =>
    o.name === 'house' || (o.half?.x >= 3 && o.half?.z >= 2.5 && o.half?.y >= 1.5 && String(o.name).startsWith('house') && !String(o.name).includes('.'))
  );
  assert.equal(solid, undefined);
  const doorway = scene.localSurfacePoint(5.5, 1.0, -3.5);
  for (const object of scene.sceneObjects) {
    const delta = {x:doorway.x-object.center.x,y:doorway.y-object.center.y,z:doorway.z-object.center.z};
    const inside = ['X','Y','Z'].every((axis,index) => {
      const a = object[`axis${axis}`];
      return Math.abs(delta.x*a.x+delta.y*a.y+delta.z*a.z) <= object.half[['x','y','z'][index]]+0.36;
    });
    assert.equal(inside,false,`player clearance blocked at doorway by ${object.name}`);
  }
  assert.equal(packet.boxes.length, scene.sceneObjects.filter(o => o.type === 'box').length);
  for (const box of packet.boxes) {
    const len = Math.hypot(...box.center);
    assert.ok(Number.isFinite(len) && len < 50, `local box offset too large: ${len}`);
  }
  for (const sphere of packet.spheres) {
    const len = Math.hypot(...sphere.center);
    assert.ok(Number.isFinite(len) && len < 50, `local sphere offset too large: ${len}`);
  }
  assert.deepEqual(packet, buildPlanetScenePacket({ sceneSeed: SEED }));
});

test('CLI writes JSON and module import does not run CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'air-planet-authoring-'));
  try {
    const out = join(dir, 'planet-scene.json');
    const result = spawnSync(process.execPath, [exporter, out], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(written, buildPlanetScenePacket({ sceneSeed: SEED }));
    assert.equal(written.schema_version, SCHEMA_VERSION);
    assert.equal(written.latitude, 23);
    assert.equal(written.longitude, 0);
    assert.equal(written.eye_height, 1.65);
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e',
      `process.argv[1]=''; await import(${JSON.stringify(new URL('../native/tools/export-planet-scene.mjs', import.meta.url).href)});`],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.equal(imported.status,0,imported.stderr);
    assert.equal(imported.stdout,'');
  } finally {
    assert.match(relative(tmpdir(), dir), /^air-planet-authoring-[^/\\]+$/);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid sceneSeed fails closed before generation', () => {
  for (const sceneSeed of [-1, 1.5, 0x100000000, NaN, Infinity]) {
    assert.throws(() => buildPlanetScenePacket({ sceneSeed }), /unsigned 32-bit/);
  }
});
