import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const SCHEMA_VERSION = 2;
export const EYE_HEIGHT = 1.65;
export const DEFAULT_SCENE_SEED = 0x414952;
const BODY_RADIUS = 6371000;
const BODY_CENTER = Object.freeze({ x: 0, y: 0, z: 0 });

/** Browser jolt-body.js defaults when factory omits a prop field (not recomputed mass). */
export const BROWSER_SPHERE_PHYSICS_DEFAULTS = Object.freeze({
  mass: 1,
  friction: 0.4,
  restitution: 0.2,
});
export const BROWSER_BOX_PHYSICS_DEFAULTS = Object.freeze({
  friction: 0.4,
  restitution: 0.25,
});

const PACKET_KEYS = Object.freeze([
  'schema_version', 'body_radius', 'latitude', 'longitude', 'eye_height',
  'spheres', 'boxes', 'sphere_physics', 'box_physics',
]);
const SPHERE_KEYS = Object.freeze([
  'center', 'radius', 'color', 'reflectivity', 'roughness', 'emission',
]);
const BOX_KEYS = Object.freeze([
  'center', 'axis_x', 'axis_y', 'axis_z', 'half', 'color', 'reflectivity', 'roughness', 'material_type',
]);
const SPHERE_PHYSICS_KEYS = Object.freeze(['mass', 'friction', 'restitution']);
const BOX_PHYSICS_KEYS = Object.freeze(['friction', 'restitution']);

function loadEngine() {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../../engine/world.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../../engine/scene.js', import.meta.url), 'utf8'), context);
  return context.window;
}

function requireFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function requireExactKeys(object, keys, label) {
  const actual = Object.keys(object);
  if (actual.length !== keys.length || keys.some((key, i) => actual[i] !== key)) {
    throw new TypeError(`${label} schema mismatch: expected [${keys.join(',')}], got [${actual.join(',')}]`);
  }
}

function asVec3(v, label) {
  const out = [requireFinite(v.x, `${label}.x`), requireFinite(v.y, `${label}.y`), requireFinite(v.z, `${label}.z`)];
  return out;
}

function asColor(c, label) {
  return [
    requireFinite(c.r, `${label}.r`),
    requireFinite(c.g, `${label}.g`),
    requireFinite(c.b, `${label}.b`),
  ];
}

/** Local xyz relative to startFrame.origin + up * eyeHeight (f64 before any f32 downcast). */
export function localOffset(world, origin, up, eyeHeight) {
  return [
    world.x - origin.x - up.x * eyeHeight,
    world.y - origin.y - up.y * eyeHeight,
    world.z - origin.z - up.z * eyeHeight,
  ].map((n, i) => requireFinite(n, `local[${i}]`));
}

/** Same local render origin used for geometry / player / terrain / water authoring. */
export function sceneRenderOrigin(startFrame, eyeHeight = EYE_HEIGHT) {
  const { origin, up } = startFrame;
  return {
    x: origin.x + up.x * eyeHeight,
    y: origin.y + up.y * eyeHeight,
    z: origin.z + up.z * eyeHeight,
  };
}

function requireUnitInterval(value, label) {
  const n = requireFinite(value, label);
  if (n < 0 || n > 1) {
    throw new RangeError(`${label} must be in [0,1]`);
  }
  return n;
}

function requirePositiveMass(value, label) {
  const n = requireFinite(value, label);
  if (!(n > 0) || !Number.isFinite(Math.fround(n)) || !(Math.fround(n) > 0)) {
    throw new RangeError(`${label} must be a finite positive f32-representable mass`);
  }
  return n;
}

function requireFriction(value, label) {
  const n = requireFinite(value, label);
  if (n < 0 || !Number.isFinite(Math.fround(n))) {
    throw new RangeError(`${label} must be nonnegative finite f32-representable friction`);
  }
  return n;
}

function validateSphere(sphere, index) {
  requireExactKeys(sphere, SPHERE_KEYS, `spheres[${index}]`);
  sphere.center.forEach((n, i) => requireFinite(n, `spheres[${index}].center[${i}]`));
  requireFinite(sphere.radius, `spheres[${index}].radius`);
  sphere.color.forEach((n, i) => requireFinite(n, `spheres[${index}].color[${i}]`));
  requireFinite(sphere.reflectivity, `spheres[${index}].reflectivity`);
  requireFinite(sphere.roughness, `spheres[${index}].roughness`);
  requireFinite(sphere.emission, `spheres[${index}].emission`);
}

function validateBox(box, index) {
  requireExactKeys(box, BOX_KEYS, `boxes[${index}]`);
  for (const key of ['center', 'axis_x', 'axis_y', 'axis_z', 'half', 'color']) {
    if (!Array.isArray(box[key]) || box[key].length !== 3) {
      throw new TypeError(`boxes[${index}].${key} must be a length-3 array`);
    }
    box[key].forEach((n, i) => requireFinite(n, `boxes[${index}].${key}[${i}]`));
  }
  requireFinite(box.reflectivity, `boxes[${index}].reflectivity`);
  requireFinite(box.roughness, `boxes[${index}].roughness`);
  requireFinite(box.material_type, `boxes[${index}].material_type`);
}

function validateSpherePhysics(physics, index) {
  requireExactKeys(physics, SPHERE_PHYSICS_KEYS, `sphere_physics[${index}]`);
  requirePositiveMass(physics.mass, `sphere_physics[${index}].mass`);
  requireFriction(physics.friction, `sphere_physics[${index}].friction`);
  requireUnitInterval(physics.restitution, `sphere_physics[${index}].restitution`);
}

function validateBoxPhysics(physics, index) {
  requireExactKeys(physics, BOX_PHYSICS_KEYS, `box_physics[${index}]`);
  requireFriction(physics.friction, `box_physics[${index}].friction`);
  requireUnitInterval(physics.restitution, `box_physics[${index}].restitution`);
}

function spherePhysicsFromFactory(sphere, index) {
  const mass = sphere.mass === undefined
    ? BROWSER_SPHERE_PHYSICS_DEFAULTS.mass
    : sphere.mass;
  const friction = sphere.friction === undefined
    ? BROWSER_SPHERE_PHYSICS_DEFAULTS.friction
    : sphere.friction;
  const restitution = sphere.restitution === undefined
    ? BROWSER_SPHERE_PHYSICS_DEFAULTS.restitution
    : sphere.restitution;
  const out = {
    mass: requirePositiveMass(mass, `sphere[${index}].mass`),
    friction: requireFriction(friction, `sphere[${index}].friction`),
    restitution: requireUnitInterval(restitution, `sphere[${index}].restitution`),
  };
  validateSpherePhysics(out, index);
  return out;
}

function boxPhysicsFromFactory(obj, index) {
  const friction = obj.friction === undefined
    ? BROWSER_BOX_PHYSICS_DEFAULTS.friction
    : obj.friction;
  const restitution = obj.restitution === undefined
    ? BROWSER_BOX_PHYSICS_DEFAULTS.restitution
    : obj.restitution;
  const out = {
    friction: requireFriction(friction, `box[${index}].friction`),
    restitution: requireUnitInterval(restitution, `box[${index}].restitution`),
  };
  validateBoxPhysics(out, index);
  return out;
}

export function validatePlanetScenePacket(packet, maxSpheres, maxBoxes) {
  requireExactKeys(packet, PACKET_KEYS, 'packet');
  if (packet.schema_version !== SCHEMA_VERSION) {
    throw new RangeError(`schema_version must be ${SCHEMA_VERSION}`);
  }
  requireFinite(packet.body_radius, 'body_radius');
  requireFinite(packet.latitude, 'latitude');
  requireFinite(packet.longitude, 'longitude');
  requireFinite(packet.eye_height, 'eye_height');
  if (!Array.isArray(packet.spheres) || !Array.isArray(packet.boxes)
      || !Array.isArray(packet.sphere_physics) || !Array.isArray(packet.box_physics)) {
    throw new TypeError('spheres, boxes, sphere_physics and box_physics must be arrays');
  }
  if (packet.spheres.length > maxSpheres) {
    throw new RangeError(`Sphere count ${packet.spheres.length} exceeds capacity ${maxSpheres}`);
  }
  if (packet.boxes.length > maxBoxes) {
    throw new RangeError(`Box count ${packet.boxes.length} exceeds capacity ${maxBoxes}`);
  }
  if (packet.sphere_physics.length !== packet.spheres.length) {
    throw new RangeError('sphere_physics length must match spheres');
  }
  if (packet.box_physics.length !== packet.boxes.length) {
    throw new RangeError('box_physics length must match boxes');
  }
  packet.spheres.forEach(validateSphere);
  packet.boxes.forEach(validateBox);
  packet.sphere_physics.forEach(validateSpherePhysics);
  packet.box_physics.forEach(validateBoxPhysics);
  return packet;
}

/**
 * Serialize actual EngineScene spheres/boxes into the Planet authoring schema.
 * Excludes playerSphere; localizes against startFrame.origin + up * eyeHeight in f64.
 */
export function serializeEngineSceneGeometry(scene, {
  bodyRadius = BODY_RADIUS,
  latitude,
  longitude,
  eyeHeight = EYE_HEIGHT,
  maxSpheres,
  maxBoxes,
} = {}) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    throw new TypeError('serializeEngineSceneGeometry requires latitude and longitude');
  }
  if (!Number.isInteger(maxSpheres) || !Number.isInteger(maxBoxes)) {
    throw new TypeError('serializeEngineSceneGeometry requires maxSpheres and maxBoxes');
  }
  const { startFrame, spheres, sceneObjects, playerSphere } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;

  const outSpheres = [];
  const outSpherePhysics = [];
  for (let i = 0; i < spheres.length; i++) {
    const sphere = spheres[i];
    if (sphere === playerSphere) continue;
    const physicsIndex = outSpheres.length;
    outSpheres.push({
      center: localOffset(sphere.pos, origin, up, eyeHeight),
      radius: requireFinite(sphere.radius, `sphere[${i}].radius`),
      color: asColor(sphere.color, `sphere[${i}].color`),
      reflectivity: requireFinite(sphere.reflectivity, `sphere[${i}].reflectivity`),
      roughness: requireFinite(sphere.roughness, `sphere[${i}].roughness`),
      emission: sphere.emission === undefined ? 0 : requireFinite(sphere.emission, `sphere[${i}].emission`),
    });
    outSpherePhysics.push(spherePhysicsFromFactory(sphere, physicsIndex));
  }

  const outBoxes = [];
  const outBoxPhysics = [];
  for (let i = 0; i < sceneObjects.length; i++) {
    const obj = sceneObjects[i];
    if (obj.type !== 'box') throw new TypeError(`Unsupported authored object type: ${obj.type}`);
    const emission = obj.emission === undefined ? 0 : requireFinite(obj.emission, `box[${i}].emission`);
    if (emission < 0) throw new RangeError(`box[${i}].emission must be nonnegative`);
    outBoxes.push({
      center: localOffset(obj.center, origin, up, eyeHeight),
      axis_x: asVec3(obj.axisX, `box[${i}].axisX`),
      axis_y: asVec3(obj.axisY, `box[${i}].axisY`),
      axis_z: asVec3(obj.axisZ, `box[${i}].axisZ`),
      half: asVec3(obj.half, `box[${i}].half`),
      color: asColor(obj.color, `box[${i}].color`),
      // Same shared primitive ABI as the browser: a negative lane is emitted radiance.
      reflectivity: emission > 0 ? -emission : requireFinite(obj.reflectivity, `box[${i}].reflectivity`),
      roughness: requireFinite(obj.roughness, `box[${i}].roughness`),
      material_type: obj.materialType === undefined ? 0 : requireFinite(obj.materialType, `box[${i}].materialType`),
    });
    outBoxPhysics.push(boxPhysicsFromFactory(obj, i));
  }

  return validatePlanetScenePacket({
    schema_version: SCHEMA_VERSION,
    body_radius: bodyRadius,
    latitude,
    longitude,
    eye_height: eyeHeight,
    spheres: outSpheres,
    boxes: outBoxes,
    sphere_physics: outSpherePhysics,
    box_physics: outBoxPhysics,
  }, maxSpheres, maxBoxes);
}

export function requireSceneSeed(sceneSeed) {
  if (!Number.isInteger(sceneSeed) || sceneSeed < 0 || sceneSeed > 0xffffffff) {
    throw new RangeError('sceneSeed must be an unsigned 32-bit integer');
  }
  return sceneSeed;
}

/** Build Earth surface authored geometry JSON from EngineScene.createDefaultScene (f64 locals). */
export function buildPlanetScenePacket({ sceneSeed = DEFAULT_SCENE_SEED } = {}) {
  requireSceneSeed(sceneSeed);
  const { EngineScene, EngineWorld } = loadEngine();
  const { MAX_SPHERES: maxSpheres, MAX_BOXES: maxBoxes, PLAYER_INDEX: playerIndex } = EngineWorld.constants;
  const scene = EngineScene.createDefaultScene({
    sceneMode: 'earth',
    spawnMode: 'surface',
    maxSpheres,
    playerIndex,
    bodyCenter: { ...BODY_CENTER },
    bodyRadius: BODY_RADIUS,
    normalize3: EngineWorld.normalize3,
    sceneSeed,
  });
  return serializeEngineSceneGeometry(scene, {
    bodyRadius: BODY_RADIUS,
    latitude: EngineScene.START_LAT_DEG,
    longitude: EngineScene.START_LON_DEG,
    eyeHeight: EYE_HEIGHT,
    maxSpheres,
    maxBoxes,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const output = process.argv[2];
  if (!output) throw new Error('Expected JSON output path');
  writeFileSync(output, `${JSON.stringify(buildPlanetScenePacket(), null, 2)}\n`);
}
