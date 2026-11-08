import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import {
  createEngineVmHost, loadEngineScripts, loadTerrainEngine, loadEarthSpawnPatch,
  resolveDefaultAssetRoot, EARTH_SPAWN_MANIFEST_REL,
} from '../native/tools/earth-terrain-assets.mjs';
import {
  serializeEngineSceneGeometry, sceneRenderOrigin, localOffset, EYE_HEIGHT,
  DEFAULT_SCENE_SEED, requireSceneSeed,
} from '../native/tools/export-planet-scene.mjs';

const vec = v => [v.x, v.y, v.z];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sha = s => createHash('sha256').update(s).digest('hex');
const HOUSE_HASH = 'c04fd5ca7d500351787a9b50cdf6cb3a4b5600c5c13f4952b7cbadda61d6f1b0';

/** Fail closed: producer has no public layout metadata. Observe lexical authoring
 * variables in an isolated VM, never infer openings from box names or bounds.
 * The reviewed function hash pins the relationship of those variables to walls.
 */
export function observeHouseLayoutSource(source) {
  source = source.replaceAll('\r\n', '\n');
  const house = source.slice(source.indexOf('  function addHouseObject('), source.indexOf('  function randColor('));
  if (sha(house) !== HOUSE_HASH) throw Error('Earth house authoring changed: layout metadata requires review');
  const marker = '    const addBackSegment = (name, e0, e1, color = wallColor) => {';
  if (source.split(marker).length !== 2) throw Error('Earth house layout observation anchor missing/ambiguous');
  return source.replace(marker, `    window.__houseLayout = {
      centerE, centerN, width, depth, height, wall, frontN, backN,
      leftE, rightE, doorW, doorH, winW, winH, winY, leftWinE, rightWinE,
    };\n${marker}`);
}

/** Equal-area disk strata lifted to a cosine hemisphere in the actual ENU basis. */
export function cosineHemisphereDirections(up, east, north, count = 4096) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 1048576) throw RangeError('Invalid direction count');
  const radicalInverse = value => {
    let x = value, result = 0, scale = 0.5;
    while (x > 0) { result += (x % 2) * scale; x = Math.floor(x / 2); scale *= 0.5; }
    return result;
  };
  return Array.from({ length: count }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / count), phi = 2 * Math.PI * radicalInverse(i);
    const x = r * Math.cos(phi), z = r * Math.sin(phi), y = Math.sqrt(1 - r * r);
    return { direction: up.map((u, k) => u * y + east[k] * x + north[k] * z),
      pdf: y / Math.PI, weight: 1 / count };
  });
}

/** Real authored Earth/DEM geometry. All returned values are JSON-friendly f64.
 * render_origin is body-relative; geometry/sample positions are render-relative
 * world XYZ, NOT ENU components. Player collision sphere and astronaut omitted.
 */
export async function buildEarthHouseSkyFixture({
  sceneSeed = DEFAULT_SCENE_SEED, assetRoot = resolveDefaultAssetRoot(), directionCount = 4096,
} = {}) {
  requireSceneSeed(sceneSeed);
  const { context, window: w } = createEngineVmHost();
  loadEngineScripts(context, ['world.js', 'bodies.js', 'player.js', 'terrain/gpu-packet.js']);
  const source = readFileSync(new URL('../engine/scene.js', import.meta.url), 'utf8');
  vm.runInContext(observeHouseLayoutSource(source), context, { filename: 'engine/scene.js (layout observer)' });
  loadTerrainEngine(context);
  const patch = await loadEarthSpawnPatch({ assetRoot, window: w, context });
  const body = w.EngineBodies.createDefaultWorld().primaryContext;
  const world = w.EngineWorld;
  const { MAX_SPHERES: maxSpheres, MAX_BOXES: maxBoxes, PLAYER_INDEX: playerIndex } = world.constants;
  const latitude = body.spawn.latDeg, longitude = body.spawn.lonDeg;
  const scene = w.EngineScene.createDefaultScene({ sceneMode: 'earth', spawnMode: 'surface',
    maxSpheres, playerIndex, bodyCenter: body.center, bodyRadius: body.radius,
    normalize3: world.normalize3, spawnLatDeg: latitude, spawnLonDeg: longitude,
    sceneSeed, terrainPatch: patch, playerCollisionRadius: w.EnginePlayer.COLLISION_RADIUS,
    playerGroundOffset: w.EnginePlayer.GROUND_OFFSET });
  const layout = { ...w.__houseLayout };
  const origin = sceneRenderOrigin(scene.startFrame, EYE_HEIGHT);
  const up = vec(scene.startFrame.up), east = vec(scene.startFrame.east), north = vec(scene.startFrame.north);
  const bias = 0.005;
  // Fractions select floor receivers from the reviewed producer layout, not a
  // surrogate room. Deep center avoids the two authored rear window apertures.
  const receivers = [
    ['doorway-near', layout.centerE, layout.frontN - layout.wall / 2 - layout.doorW / 4],
    ['interior-deep', layout.centerE, layout.backN + layout.wall / 2 + layout.depth / 5],
    ['doorway-outside', layout.centerE, layout.frontN + layout.wall / 2 + layout.doorW / 4],
  ];
  const samples = receivers.map(([name, e, n]) => {
    const p = scene.localSurfacePoint(e, bias, n);
    return { name, position: localOffset(p, scene.startFrame.origin, scene.startFrame.up, EYE_HEIGHT),
      normal: [...up], worldPosition: vec(p), authoredPosition: [e, bias, n], floorBias: bias };
  });
  const geometry = serializeEngineSceneGeometry(scene, { bodyRadius: body.radius,
    latitude, longitude, eyeHeight: EYE_HEIGHT, maxSpheres, maxBoxes });
  return {
    geometry, player_index: -1, renderOrigin: vec(origin), render_origin: sub(vec(origin), vec(body.center)),
    worldCenter: vec(body.center), bodyCenter: sub(vec(body.center), vec(origin)), up, east, north,
    samples, directions: cosineHemisphereDirections(up, east, north, directionCount),
    terrain: Array.from(w.EngineTerrainGpuPacket.pack(patch, origin)), layout,
    provenance: { factory: 'engine/scene.js:createDefaultScene', houseAuthoringSha256: HOUSE_HASH,
      sceneSourceSha256: sha(source.replaceAll('\r\n', '\n')), sceneSeed,
      terrainManifest: EARTH_SPAWN_MANIFEST_REL, metadataMethod: 'isolated VM lexical layout observation; reviewed function hash',
      playerCollisionSphereExcluded: true, playerIndex,
      limits: ['Astronaut mesh omitted; player collision proxy is not a visual caster.',
        'CPU reference tests authored box/sphere visibility only, not DEM/body/atmosphere or GPU radiance.',
        'Floor normal uses authored terrain frame up, not a per-point terrain slope normal.',
        'Samples are 5 mm above terrain; no authored floor slab exists.'] },
  };
}

/** Independent double-precision slab reference, including inside-origin exits. */
export function rayBoxDistance(origin, direction, box, tMin = 1e-6) {
  const delta = sub(origin, box.center);
  let enter = -Infinity, exit = Infinity;
  for (const [i, axis] of [box.axis_x, box.axis_y, box.axis_z].entries()) {
    const o = dot(delta, axis), d = dot(direction, axis), h = box.half[i];
    if (Math.abs(d) < 1e-15) { if (Math.abs(o) > h) return Infinity; continue; }
    const a = (-h - o) / d, b = (h - o) / d;
    enter = Math.max(enter, Math.min(a, b)); exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return Infinity;
  }
  return enter > tMin ? enter : exit > tMin ? exit : Infinity;
}

export function raySphereDistance(origin, direction, sphere, tMin = 1e-6) {
  const delta = sub(origin, sphere.center), a = dot(direction, direction);
  const b = dot(delta, direction), c = dot(delta, delta) - sphere.radius ** 2;
  const disc = b * b - a * c;
  if (disc < 0 || !(a > 0)) return Infinity;
  const root = Math.sqrt(disc), enter = (-b - root) / a, exit = (-b + root) / a;
  return enter > tMin ? enter : exit > tMin ? exit : Infinity;
}

export function geometricSkyVisibility(geometry, position, direction, { tMin = 1e-6, tMax = Infinity } = {}) {
  return !geometry.boxes.some(box => rayBoxDistance(position, direction, box, tMin) < tMax)
    && !geometry.spheres.some(sphere => raySphereDistance(position, direction, sphere, tMin) < tMax);
}

/** Cosine-weighted fraction; multiply by pi for unit-radiance irradiance, not
 * for Lambertian outgoing radiance with unit albedo. No sky model is invented.
 */
export function cpuGeometricSkyReference(fixture) {
  return fixture.samples.map(sample => {
    const visible = fixture.directions.map(({ direction }) => geometricSkyVisibility(fixture.geometry, sample.position, direction));
    const fraction = visible.reduce((sum, yes, i) => sum + (yes ? fixture.directions[i].weight : 0), 0);
    return { name: sample.name, visibleCount: visible.filter(Boolean).length,
      sampleCount: visible.length, cosineVisibility: fraction, unitSkyIrradiance: Math.PI * fraction, visible };
  });
}
