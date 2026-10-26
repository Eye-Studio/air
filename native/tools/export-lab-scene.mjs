import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import {
  DEFAULT_SCENE_SEED,
  localOffset,
  requireSceneSeed,
  serializeEngineSceneGeometry,
  validatePlanetScenePacket,
} from './export-planet-scene.mjs';

const SCHEMA_VERSION = 1;
/** Lab is authored in local meters; no planetary eye-height shift. */
const EYE_HEIGHT = 0;
const BODY_RADIUS = 0;
const LATITUDE = 0;
const LONGITUDE = 0;

const ROLE_GROUND = 3;
const ROLE_STATIC_WALL = 4;

const LAB_KEYS = Object.freeze([
  'schema_version', 'geometry', 'player_center', 'player_radius', 'box_roles', 'line_lights',
]);
const LINE_LIGHT_KEYS = Object.freeze([
  'p0', 'p1', 'radius', 'color', 'emission',
]);

const LAB_ENGINE_FILES = Object.freeze([
  'world.js',
  'player.js',
  'scene-lab-room.js',
]);

function loadLabEngine() {
  const context = vm.createContext({ window: {} });
  for (const rel of LAB_ENGINE_FILES) {
    vm.runInContext(
      readFileSync(new URL(`../../engine/${rel}`, import.meta.url), 'utf8'),
      context,
    );
  }
  return context.window;
}

function requireFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function requireNonnegativeFinite(value, label) {
  const n = requireFinite(value, label);
  if (n < 0) {
    throw new RangeError(`${label} must be nonnegative`);
  }
  return n;
}

function requireExactKeys(object, keys, label) {
  const actual = Object.keys(object);
  if (actual.length !== keys.length || keys.some((key, i) => actual[i] !== key)) {
    throw new TypeError(`${label} schema mismatch: expected [${keys.join(',')}], got [${actual.join(',')}]`);
  }
}

function asColorNonnegative(c, label) {
  return [
    requireNonnegativeFinite(c.r, `${label}.r`),
    requireNonnegativeFinite(c.g, `${label}.g`),
    requireNonnegativeFinite(c.b, `${label}.b`),
  ];
}

function roleFromPhysicsRole(role, index) {
  if (role === 'ground') return ROLE_GROUND;
  if (role === 'static-wall') return ROLE_STATIC_WALL;
  throw new TypeError(
    `Unsupported or missing physicsRole for box[${index}]: ${role === undefined ? '(missing)' : role}`,
  );
}

function serializeLineLight(obj, origin, up, eyeHeight, index) {
  const p0 = localOffset(obj.p0, origin, up, eyeHeight);
  const p1 = localOffset(obj.p1, origin, up, eyeHeight);
  const radius = requireFinite(obj.radius, `line_lights[${index}].radius`);
  if (!(radius > 0)) {
    throw new RangeError(`line_lights[${index}].radius must be positive`);
  }
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  if (!(Math.hypot(dx, dy, dz) > 0)) {
    throw new RangeError(`line_lights[${index}] segment must be nonzero`);
  }
  const out = {
    p0,
    p1,
    radius,
    color: asColorNonnegative(obj.color, `line_lights[${index}].color`),
    emission: requireNonnegativeFinite(obj.emission, `line_lights[${index}].emission`),
  };
  requireExactKeys(out, LINE_LIGHT_KEYS, `line_lights[${index}]`);
  return out;
}

export function validateLabScenePacket(packet, maxLineLights, maxSpheres, maxBoxes) {
  requireExactKeys(packet, LAB_KEYS, 'lab packet');
  if (packet.schema_version !== SCHEMA_VERSION) {
    throw new RangeError(`schema_version must be ${SCHEMA_VERSION}`);
  }
  if (!packet.geometry || typeof packet.geometry !== 'object') {
    throw new TypeError('geometry must be an object');
  }
  validatePlanetScenePacket(packet.geometry, maxSpheres, maxBoxes);
  if (packet.geometry.body_radius !== 0 || packet.geometry.eye_height !== 0) {
    throw new RangeError('Lab geometry requires a local zero-radius frame');
  }
  if (!Array.isArray(packet.player_center) || packet.player_center.length !== 3) {
    throw new TypeError('player_center must be a length-3 array');
  }
  packet.player_center.forEach((n, i) => requireFinite(n, `player_center[${i}]`));
  requireFinite(packet.player_radius, 'player_radius');
  if (!(packet.player_radius > 0)) {
    throw new RangeError('player_radius must be positive');
  }
  if (!Array.isArray(packet.box_roles) || !Array.isArray(packet.line_lights)) {
    throw new TypeError('box_roles and line_lights must be arrays');
  }
  if (packet.box_roles.length !== packet.geometry.boxes.length) {
    throw new RangeError('box_roles length must match geometry.boxes');
  }
  for (let i = 0; i < packet.box_roles.length; i++) {
    const role = packet.box_roles[i];
    if (role !== ROLE_GROUND && role !== ROLE_STATIC_WALL) {
      throw new RangeError(`box_roles[${i}] must be ${ROLE_GROUND} or ${ROLE_STATIC_WALL}`);
    }
  }
  if (!Number.isInteger(maxLineLights) || maxLineLights < 0) {
    throw new TypeError('maxLineLights must be a nonnegative integer');
  }
  if (packet.line_lights.length > maxLineLights) {
    throw new RangeError(
      `Line light count ${packet.line_lights.length} exceeds capacity ${maxLineLights}`,
    );
  }
  packet.line_lights.forEach((light, index) => {
    requireExactKeys(light, LINE_LIGHT_KEYS, `line_lights[${index}]`);
    for (const key of ['p0', 'p1', 'color']) {
      if (!Array.isArray(light[key]) || light[key].length !== 3) {
        throw new TypeError(`line_lights[${index}].${key} must have three components`);
      }
    }
    light.p0.forEach((n, i) => requireFinite(n, `line_lights[${index}].p0[${i}]`));
    light.p1.forEach((n, i) => requireFinite(n, `line_lights[${index}].p1[${i}]`));
    requireFinite(light.radius, `line_lights[${index}].radius`);
    if (!(light.radius > 0) || !Number.isFinite(Math.fround(light.radius)) || Math.fround(light.radius) === 0) {
      throw new RangeError('Line radius must remain positive finite in f32');
    }
    const a = light.p0.map(Math.fround), b = light.p1.map(Math.fround);
    if (!a.concat(b, light.color.map(Math.fround), Math.fround(light.emission)).every(Number.isFinite)
        || a.every((v, i) => v === b[i])) {
      throw new RangeError('Line light must remain finite and nonzero after f32 conversion');
    }
    light.color.forEach((n, i) => requireNonnegativeFinite(n, `line_lights[${index}].color[${i}]`));
    requireNonnegativeFinite(light.emission, `line_lights[${index}].emission`);
  });
  return packet;
}

/**
 * Build Lab authoring JSON from actual EngineSceneLabRoom (DOM-free VM).
 * Geometry/physics reuse serializeEngineSceneGeometry (schema2); line lights and
 * explicit collider roles are Lab wrapper fields. Emissive boxes use browser
 * reflectivity=-emission packing without mutating source radiance.
 */
export function buildLabScenePacket({ sceneSeed = DEFAULT_SCENE_SEED } = {}) {
  requireSceneSeed(sceneSeed);
  const { EngineSceneLabRoom, EngineWorld, EnginePlayer } = loadLabEngine();
  const {
    MAX_SPHERES: maxSpheres,
    MAX_BOXES: maxBoxes,
    MAX_LINE_LIGHTS: maxLineLights,
    PLAYER_INDEX: playerIndex,
  } = EngineWorld.constants;
  const playerCollisionRadius = EnginePlayer.COLLISION_RADIUS;
  const scene = EngineSceneLabRoom.createLabRoomScene({
    maxSpheres,
    playerIndex,
    playerCollisionRadius,
    sceneSeed,
  });

  const boxes = [];
  const lineLightObjs = [];
  for (let i = 0; i < scene.sceneObjects.length; i++) {
    const obj = scene.sceneObjects[i];
    if (obj.type === 'box') {
      boxes.push(obj);
    } else if (obj.type === 'lineLight') {
      lineLightObjs.push(obj);
    } else {
      throw new TypeError(`Unsupported authored object type: ${obj.type}`);
    }
  }

  if (lineLightObjs.length > maxLineLights) {
    throw new RangeError(
      `Line light count ${lineLightObjs.length} exceeds capacity ${maxLineLights}`,
    );
  }

  const box_roles = boxes.map((obj, index) => roleFromPhysicsRole(obj.physicsRole, index));
  const geometry = serializeEngineSceneGeometry({
    ...scene,
    sceneObjects: boxes,
  }, {
    bodyRadius: BODY_RADIUS,
    latitude: LATITUDE,
    longitude: LONGITUDE,
    eyeHeight: EYE_HEIGHT,
    maxSpheres,
    maxBoxes,
  });

  const { startFrame, playerSphere } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;
  const player_center = localOffset(playerSphere.pos, origin, up, EYE_HEIGHT);
  const line_lights = lineLightObjs.map((obj, index) =>
    serializeLineLight(obj, origin, up, EYE_HEIGHT, index));

  return validateLabScenePacket({
    schema_version: SCHEMA_VERSION,
    geometry,
    player_center,
    player_radius: requireFinite(playerCollisionRadius, 'player_radius'),
    box_roles,
    line_lights,
  }, maxLineLights, maxSpheres, maxBoxes);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const output = process.argv[2];
  if (!output) throw new Error('Expected JSON output path');
  writeFileSync(output, `${JSON.stringify(buildLabScenePacket(), null, 2)}\n`);
}
