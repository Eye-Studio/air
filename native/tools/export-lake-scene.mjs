import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import {
  DEFAULT_SCENE_SEED,
  EYE_HEIGHT,
  localOffset,
  requireSceneSeed,
  sceneRenderOrigin,
  serializeEngineSceneGeometry,
} from './export-planet-scene.mjs';

const SCHEMA_VERSION = 1;
const BODY_RADIUS = 6371000;
const BODY_CENTER = Object.freeze({ x: 0, y: 0, z: 0 });
const ANCHOR = Object.freeze({ lat: 23, lon: 0, height: 0 });

const LAKE_KEYS = Object.freeze([
  'schema_version', 'geometry', 'player_center', 'terrain', 'water',
]);

const LAKE_ENGINE_FILES = Object.freeze([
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
]);

function loadLakeEngine() {
  const context = vm.createContext({ window: {} });
  for (const rel of LAKE_ENGINE_FILES) {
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

function requireExactKeys(object, keys, label) {
  const actual = Object.keys(object);
  if (actual.length !== keys.length || keys.some((key, i) => actual[i] !== key)) {
    throw new TypeError(`${label} schema mismatch: expected [${keys.join(',')}], got [${actual.join(',')}]`);
  }
}

/** Copy the actual pack() typed-array view — never pad to CAPACITY_FLOATS. */
function floatsFromPackView(view, label) {
  if (!view || typeof view.length !== 'number' || !Number.isInteger(view.length) || view.length < 1) {
    throw new TypeError(`${label}: expected non-empty pack() typed-array view`);
  }
  const out = new Array(view.length);
  for (let i = 0; i < view.length; i++) {
    out[i] = requireFinite(view[i], `${label}[${i}]`);
  }
  return out;
}

function validateLakePacket(packet) {
  requireExactKeys(packet, LAKE_KEYS, 'lake packet');
  if (packet.schema_version !== SCHEMA_VERSION) {
    throw new RangeError(`schema_version must be ${SCHEMA_VERSION}`);
  }
  if (!packet.geometry || typeof packet.geometry !== 'object') {
    throw new TypeError('geometry must be an object');
  }
  if (!Array.isArray(packet.player_center) || packet.player_center.length !== 3) {
    throw new TypeError('player_center must be a length-3 array');
  }
  packet.player_center.forEach((n, i) => requireFinite(n, `player_center[${i}]`));
  if (!Array.isArray(packet.terrain) || !Array.isArray(packet.water)) {
    throw new TypeError('terrain and water must be arrays');
  }
  packet.terrain.forEach((n, i) => requireFinite(n, `terrain[${i}]`));
  packet.water.forEach((n, i) => requireFinite(n, `water[${i}]`));
  return packet;
}

/**
 * Build Lake authoring JSON from actual EngineLakeScene + GPU packers (DOM-free VM).
 * Geometry uses the shared Planet EngineScene serializer (schema v2 + parallel
 * sphere_physics/box_physics); terrain/water/spawn/weather pack() views stay unchanged.
 */
export function buildLakeScenePacket({ sceneSeed = DEFAULT_SCENE_SEED } = {}) {
  requireSceneSeed(sceneSeed);
  const {
    EngineLakeScene,
    EngineScene,
    EngineWorld,
    EngineTerrainGpuPacket,
    EngineWaterGpuPacket,
  } = loadLakeEngine();
  const { MAX_SPHERES: maxSpheres, MAX_BOXES: maxBoxes, PLAYER_INDEX: playerIndex } = EngineWorld.constants;
  const scene = EngineLakeScene.createLakeScene({
    body: { center: { ...BODY_CENTER }, radius: BODY_RADIUS, geodeticModel: 'sphere' },
    anchor: { ...ANCHOR },
    maxSpheres,
    playerIndex,
    sceneSeed,
  });
  const eyeHeight = EYE_HEIGHT;
  const { startFrame, playerSphere, lake, waterBodies } = scene;
  const origin = startFrame.origin;
  const up = startFrame.up;
  const renderOrigin = sceneRenderOrigin(startFrame, eyeHeight);

  const geometry = serializeEngineSceneGeometry(scene, {
    bodyRadius: BODY_RADIUS,
    latitude: EngineScene.START_LAT_DEG,
    longitude: EngineScene.START_LON_DEG,
    eyeHeight,
    maxSpheres,
    maxBoxes,
  });

  const player_center = localOffset(playerSphere.pos, origin, up, eyeHeight);
  const terrainView = EngineTerrainGpuPacket.pack(lake.terrainPatch, renderOrigin);
  const waterView = EngineWaterGpuPacket.pack(waterBodies, renderOrigin);

  return validateLakePacket({
    schema_version: SCHEMA_VERSION,
    geometry,
    player_center,
    terrain: floatsFromPackView(terrainView, 'terrain'),
    water: floatsFromPackView(waterView, 'water'),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const output = process.argv[2];
  if (!output) throw new Error('Expected JSON output path');
  writeFileSync(output, `${JSON.stringify(buildLakeScenePacket(), null, 2)}\n`);
}
