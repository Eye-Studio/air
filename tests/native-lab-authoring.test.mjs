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
} from '../native/tools/export-planet-scene.mjs';
import { buildLabScenePacket, validateLabScenePacket } from '../native/tools/export-lab-scene.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const exporter = join(root, 'native/tools/export-lab-scene.mjs');
const SEED = 0x414952;
const EYE_HEIGHT = 0;
const GEOMETRY_SCHEMA = 2;
const ROLE_GROUND = 3;
const ROLE_STATIC_WALL = 4;

const LAB_FILES = ['world.js', 'player.js', 'scene-lab-room.js'];

test('malformed Lab packets reject invalid lights, roles and nested physics', () => {
  const { MAX_LINE_LIGHTS, MAX_SPHERES, MAX_BOXES } = loadLabEngine().EngineWorld.constants;
  const original = buildLabScenePacket();
  const mutations = [
    p => { p.line_lights[0].radius = 0; },
    p => { p.line_lights[0].p0.pop(); },
    p => { p.line_lights[0].p1 = [...p.line_lights[0].p0]; },
    p => { p.line_lights[0].emission = Infinity; },
    p => { p.line_lights[0].color[0] = -1; },
    p => { p.box_roles[0] = 999; },
    p => { p.box_roles.pop(); },
    p => { p.geometry.body_radius = 6371000; },
    p => { p.geometry.sphere_physics[0].mass = 0; },
    p => { p.line_lights = Array.from({length: MAX_LINE_LIGHTS + 1}, () => p.line_lights[0]); },
  ];
  for (const mutate of mutations) {
    const packet = structuredClone(original);
    mutate(packet);
    assert.throws(() => validateLabScenePacket(packet, MAX_LINE_LIGHTS, MAX_SPHERES, MAX_BOXES));
  }
});

function loadLabEngine() {
  const context = vm.createContext({ window: {} });
  for (const rel of LAB_FILES) {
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

function expectedFromLabFactory(sceneSeed = SEED) {
  const { EngineSceneLabRoom, EngineWorld, EnginePlayer } = loadLabEngine();
  const { MAX_SPHERES, MAX_BOXES, MAX_LINE_LIGHTS, PLAYER_INDEX } = EngineWorld.constants;
  const playerCollisionRadius = EnginePlayer.COLLISION_RADIUS;
  const scene = EngineSceneLabRoom.createLabRoomScene({
    maxSpheres: MAX_SPHERES,
    playerIndex: PLAYER_INDEX,
    playerCollisionRadius,
    sceneSeed,
  });
  const { startFrame, spheres, sceneObjects, playerSphere } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;

  const outSpheres = [];
  const spherePhysics = [];
  let decorative = 0;
  let dormant = 0;
  for (const sphere of spheres) {
    if (sphere === playerSphere) continue;
    if (sphere.pos.y < -100) dormant++;
    else decorative++;
    outSpheres.push({
      center: localOffset(sphere.pos, origin, up, EYE_HEIGHT),
      radius: sphere.radius,
      color: [sphere.color.r, sphere.color.g, sphere.color.b],
      reflectivity: sphere.reflectivity,
      roughness: sphere.roughness,
      emission: sphere.emission === undefined ? 0 : sphere.emission,
    });
    spherePhysics.push({
      mass: sphere.mass === undefined ? BROWSER_SPHERE_PHYSICS_DEFAULTS.mass : sphere.mass,
      friction: sphere.friction === undefined ? BROWSER_SPHERE_PHYSICS_DEFAULTS.friction : sphere.friction,
      restitution: sphere.restitution === undefined
        ? BROWSER_SPHERE_PHYSICS_DEFAULTS.restitution
        : sphere.restitution,
    });
  }

  const boxes = [];
  const boxPhysics = [];
  const box_roles = [];
  const line_lights = [];
  for (const obj of sceneObjects) {
    if (obj.type === 'box') {
      const emission = obj.emission || 0;
      boxes.push({
        center: localOffset(obj.center, origin, up, EYE_HEIGHT),
        axis_x: [obj.axisX.x, obj.axisX.y, obj.axisX.z],
        axis_y: [obj.axisY.x, obj.axisY.y, obj.axisY.z],
        axis_z: [obj.axisZ.x, obj.axisZ.y, obj.axisZ.z],
        half: [obj.half.x, obj.half.y, obj.half.z],
        color: [obj.color.r, obj.color.g, obj.color.b],
        reflectivity: emission > 0 ? -obj.emission : obj.reflectivity,
        roughness: obj.roughness,
        material_type: obj.materialType === undefined ? 0 : obj.materialType,
      });
      boxPhysics.push({
        friction: obj.friction === undefined ? BROWSER_BOX_PHYSICS_DEFAULTS.friction : obj.friction,
        restitution: obj.restitution === undefined
          ? BROWSER_BOX_PHYSICS_DEFAULTS.restitution
          : obj.restitution,
      });
      if (obj.physicsRole === 'ground') box_roles.push(ROLE_GROUND);
      else if (obj.physicsRole === 'static-wall') box_roles.push(ROLE_STATIC_WALL);
      else throw new TypeError(`unexpected physicsRole ${obj.physicsRole}`);
    } else if (obj.type === 'lineLight') {
      line_lights.push({
        p0: localOffset(obj.p0, origin, up, EYE_HEIGHT),
        p1: localOffset(obj.p1, origin, up, EYE_HEIGHT),
        radius: obj.radius,
        color: [obj.color.r, obj.color.g, obj.color.b],
        emission: obj.emission,
      });
    } else {
      throw new TypeError(`unexpected object type ${obj.type}`);
    }
  }

  assert.ok(line_lights.length <= MAX_LINE_LIGHTS);
  assert.ok(boxes.length <= MAX_BOXES);

  return {
    scene,
    decorative,
    dormant,
    playerCollisionRadius,
    MAX_SPHERES,
    packet: JSON.parse(JSON.stringify({
      schema_version: 1,
      geometry: {
        schema_version: GEOMETRY_SCHEMA,
        body_radius: 0,
        latitude: 0,
        longitude: 0,
        eye_height: EYE_HEIGHT,
        spheres: outSpheres,
        boxes,
        sphere_physics: spherePhysics,
        box_physics: boxPhysics,
      },
      player_center: localOffset(playerSphere.pos, origin, up, EYE_HEIGHT),
      player_radius: playerCollisionRadius,
      box_roles,
      line_lights,
    })),
  };
}

test('packet matches independently evaluated Lab factory for every object and property', () => {
  const { packet: expected } = expectedFromLabFactory(SEED);
  const packet = buildLabScenePacket({ sceneSeed: SEED });
  assert.deepEqual(packet, expected);
  assert.equal(packet.geometry.schema_version, GEOMETRY_SCHEMA);
  assert.equal(packet.geometry.body_radius, 0);
  assert.equal(packet.geometry.latitude, 0);
  assert.equal(packet.geometry.longitude, 0);
  assert.equal(packet.geometry.eye_height, 0);
  for (let i = 0; i < expected.geometry.spheres.length; i++) {
    assert.deepEqual(packet.geometry.spheres[i], expected.geometry.spheres[i]);
    assert.deepEqual(packet.geometry.sphere_physics[i], expected.geometry.sphere_physics[i]);
  }
  for (let i = 0; i < expected.geometry.boxes.length; i++) {
    assert.deepEqual(packet.geometry.boxes[i], expected.geometry.boxes[i]);
    assert.deepEqual(packet.geometry.box_physics[i], expected.geometry.box_physics[i]);
  }
  assert.deepEqual(packet.box_roles, expected.box_roles);
  assert.deepEqual(packet.line_lights, expected.line_lights);
});

test('keeps 14 decorative + 17 dormant placeholders and excludes player from geometry', () => {
  const { scene, packet: expected, decorative, dormant, playerCollisionRadius, MAX_SPHERES } =
    expectedFromLabFactory(SEED);
  const packet = buildLabScenePacket({ sceneSeed: SEED });
  assert.equal(MAX_SPHERES, 32);
  assert.equal(decorative, 14);
  assert.equal(dormant, 17);
  assert.equal(packet.geometry.spheres.length, 31);
  assert.equal(packet.geometry.spheres.length, scene.spheres.length - 1);
  assert.equal(packet.geometry.spheres.length, expected.geometry.spheres.length);
  assert.equal(packet.player_radius, playerCollisionRadius);
  assert.equal(packet.player_radius, scene.playerSphere.radius);
  assert.notEqual(packet.player_radius, undefined);
  const playerLocal = localOffset(
    scene.playerSphere.pos, scene.startFrame.origin, scene.startFrame.up, EYE_HEIGHT,
  );
  assert.deepEqual(packet.player_center, playerLocal);
  for (const sphere of packet.geometry.spheres) {
    assert.notDeepEqual(sphere.center, playerLocal);
  }
  assert.deepEqual(packet.player_center, expected.player_center);
});

test('box_roles follow explicit physicsRole; emissive boxes use negative reflectivity', () => {
  const { scene, packet: expected } = expectedFromLabFactory(SEED);
  const packet = buildLabScenePacket({ sceneSeed: SEED });
  const boxObjs = scene.sceneObjects.filter(o => o.type === 'box');
  assert.equal(packet.box_roles.length, boxObjs.length);
  assert.equal(packet.geometry.boxes.length, boxObjs.length);
  assert.equal(packet.box_roles[0], ROLE_GROUND);
  assert.equal(boxObjs[0].physicsRole, 'ground');
  for (let i = 0; i < boxObjs.length; i++) {
    const role = boxObjs[i].physicsRole === 'ground' ? ROLE_GROUND : ROLE_STATIC_WALL;
    assert.equal(packet.box_roles[i], role);
    assert.ok(boxObjs[i].physicsRole === 'ground' || boxObjs[i].physicsRole === 'static-wall');
  }
  const emissive = boxObjs
    .map((obj, i) => ({ obj, i }))
    .filter(({ obj }) => (obj.emission || 0) > 0);
  assert.ok(emissive.length >= 2);
  for (const { obj, i } of emissive) {
    assert.equal(packet.geometry.boxes[i].reflectivity, -obj.emission);
    assert.equal(expected.geometry.boxes[i].reflectivity, -obj.emission);
    assert.ok(packet.geometry.boxes[i].reflectivity < 0);
  }
  const lights = scene.sceneObjects.filter(o => o.type === 'lineLight');
  assert.equal(packet.line_lights.length, lights.length);
  for (let i = 0; i < lights.length; i++) {
    assert.equal(packet.line_lights[i].emission, lights[i].emission);
    assert.ok(packet.line_lights[i].emission > 0);
    assert.equal(packet.line_lights[i].radius, lights[i].radius);
  }
  assert.deepEqual(packet.box_roles, expected.box_roles);
  assert.deepEqual(packet.line_lights, expected.line_lights);
});

test('seeded Lab output is deterministic and seed-parameterized', () => {
  const a = buildLabScenePacket({ sceneSeed: SEED });
  const b = buildLabScenePacket({ sceneSeed: SEED });
  const c = buildLabScenePacket({ sceneSeed: 1 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.geometry.spheres, c.geometry.spheres);
  assert.deepEqual(a, expectedFromLabFactory(SEED).packet);
  assert.deepEqual(c, expectedFromLabFactory(1).packet);
});

test('CLI writes JSON and module import does not run CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'air-lab-authoring-'));
  try {
    const out = join(dir, 'lab-scene.json');
    const result = spawnSync(process.execPath, [exporter, out], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(written, buildLabScenePacket({ sceneSeed: SEED }));
    assert.equal(written.schema_version, 1);
    assert.equal(written.geometry.schema_version, GEOMETRY_SCHEMA);
    assert.equal(written.player_radius, loadLabEngine().EnginePlayer.COLLISION_RADIUS);
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e',
      `process.argv[1]=''; await import(${JSON.stringify(new URL('../native/tools/export-lab-scene.mjs', import.meta.url).href)});`],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout, '');
  } finally {
    assert.match(relative(tmpdir(), dir), /^air-lab-authoring-[^/\\]+$/);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid sceneSeed fails closed before generation', () => {
  for (const sceneSeed of [-1, 1.5, 0x100000000, NaN, Infinity]) {
    assert.throws(() => buildLabScenePacket({ sceneSeed }), /unsigned 32-bit/);
  }
});
