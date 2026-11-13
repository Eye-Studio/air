import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { createEngineVmHost, loadEngineScripts, createAssetRootFetch,
  resolveDefaultAssetRoot } from '../../native/tools/earth-terrain-assets.mjs';
import { loadGlobalRelief } from '../../engine/terrain/planet-relief-stream.mjs';
import { createReliefTerrainPatch } from '../../engine/terrain/relief-terrain-patch.mjs';
import { observeHouseLayoutSource, cosineHemisphereDirections } from '../earth-house-sky-fixture.mjs';
import { sceneRenderOrigin, serializeEngineSceneGeometry, DEFAULT_SCENE_SEED } from '../../native/tools/export-planet-scene.mjs';

const vec = p => [p.x, p.y, p.z];
const xyz = p => ({ x: p[0], y: p[1], z: p[2] });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** Actual boot loader/mesh/house/packing paths, with a file-only host port.
 * Point service absence is explicit; never relabel the fallback as point detail.
 */
export async function buildCurrentEarthSurfaceFixture({ pointFetch } = {}) {
  if (pointFetch !== undefined && typeof pointFetch !== 'function') throw TypeError('Point fetch port required');
  const host = createEngineVmHost(), { context, window: apis } = host;
  loadEngineScripts(context, ['world.js', 'bodies.js', 'player.js', 'world/terrain-cell.js',
    'terrain/height-grid.js', 'terrain/runtime-patch.js', 'terrain/regional-stream.js', 'terrain/gpu-packet.js']);
  const sceneSource = readFileSync(new URL('../../engine/scene.js', import.meta.url), 'utf8');
  vm.runInContext(observeHouseLayoutSource(sceneSource), context);
  vm.runInContext(readFileSync(new URL('../../rhi/webgpu-uniforms.js', import.meta.url), 'utf8'), context);
  const body = apis.EngineBodies.createDefaultWorld().primaryContext;
  const lat = body.spawn.latDeg, lon = body.spawn.lonDeg;
  const assetFetch = createAssetRootFetch(resolveDefaultAssetRoot()), requests = [];
  // This worktree mounts the permanent tile pack. Give that exact mount its
  // own bounded host port; do not weaken the repository port's junction guard.
  const fineRoot = realpathSync(new URL('../../assets/world/terrain/global/tiles-60s/', import.meta.url));
  const fineFetch = createAssetRootFetch(fineRoot);
  const finePrefix = '/assets/world/terrain/global/tiles-60s/';
  const fetchPort = async (url, init) => {
    const response = await (pointFetch && url.startsWith('/world-data/terrain-detail/copernicus-point-v1/')
      ? pointFetch(url, init) : url.startsWith(finePrefix)
      ? fineFetch('/' + url.slice(finePrefix.length), init) : assetFetch(url, init));
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    requests.push({ url, status: response.status, bytes: bytes.length, sha256: sha(bytes) });
    return response;
  };
  const payload = await loadGlobalRelief({ radius: body.radius, detail: { lat, lon, point: true },
    fetch: fetchPort, crypto: webcrypto });
  if (pointFetch) assert.ok(payload.relief.pointField,
    `Requested real point service must supply point detail, not silent fallback: ${JSON.stringify(payload.pointStatus)}`);
  const patch = await createReliefTerrainPatch({ apis, body, relief: payload.relief, lat, lon });
  const { MAX_SPHERES: maxSpheres, PLAYER_INDEX: playerIndex } = apis.EngineWorld.constants;
  const scene = apis.EngineScene.createDefaultScene({ sceneMode: 'earth', spawnMode: 'surface',
    maxSpheres, playerIndex, bodyCenter: body.center, bodyRadius: body.radius,
    normalize3: apis.EngineWorld.normalize3, spawnLatDeg: lat, spawnLonDeg: lon,
    sceneSeed: DEFAULT_SCENE_SEED, terrainPatch: patch,
    playerCollisionRadius: apis.EnginePlayer.COLLISION_RADIUS,
    playerGroundOffset: apis.EnginePlayer.GROUND_OFFSET });
  const origin = sceneRenderOrigin(scene.startFrame), up = vec(scene.startFrame.up);
  const east = vec(scene.startFrame.east), north = vec(scene.startFrame.north);
  const layout = apis.__houseLayout;
  const authored = [
    ['doorway-near', layout.centerE, layout.frontN - layout.wall / 2 - layout.doorW / 4, .005],
    ['interior-deep', layout.centerE, layout.backN + layout.wall / 2 + layout.depth / 5, .005],
    ['doorway-outside', layout.centerE, layout.frontN + layout.wall / 2 + layout.doorW / 4, .005],
    ['control:near-floor', layout.centerE, layout.frontN - layout.wall / 2 - layout.doorW / 4, 0],
    ['control:below-near-floor', layout.centerE, layout.frontN - layout.wall / 2 - layout.doorW / 4, -1],
  ];
  const receivers = authored.map(([name, e, n, height]) => {
    const world = scene.localSurfacePoint(e, height, n);
    const local = patch.worldToLocal(world), ground = patch.queryLocal(local.x, local.z);
    assert.ok(ground);
    return { name, worldPosition: vec(world), position: vec(world).map((v, i) => v - vec(origin)[i]),
      authoredPosition: [e, height, n], residentClearance: local.y - ground.height };
  });
  const directions = cosineHemisphereDirections(up, east, north, 256);
  const rays = [];
  for (const receiver of receivers) {
    const selected = [...(receiver.name.startsWith('control:') ? [] : directions.map(d => d.direction)), up, up.map(v => -v)];
    for (const [index, direction] of selected.entries()) {
      const position = receiver.position.map(Math.fround);
      const minT = Math.max(1e-4, Math.max(1, ...position.map(Math.abs)) * 1e-6);
      const reference = patch.intersectRay(xyz(receiver.worldPosition), xyz(direction), minT, 1e12);
      rays.push({ receiver: receiver.name, index, position, direction, minT,
        cpuResidentDistance: reference?.t ?? -1 });
    }
  }
  const packedRays = new Float32Array(rays.length * 8);
  rays.forEach((ray, i) => { packedRays.set([...ray.position, 1, ...ray.direction, 0], i * 8); });
  const uniform = new Float32Array(128);
  const zero = { x: 0, y: 0, z: 0 }, color = { r: 0, g: 0, b: 0 };
  const frame = { time: 0, fov: 60, aperture: 0, focusDist: 7, showCrosshair: 0,
    enableShadows: 1, shadowMethod: 0, enableReflections: 0, enableSmartReflections: 0,
    reflectionBlurMethod: 0, enableReflectionShadows: 0, dofMode: 0, ambientMethod: 0,
    exposure: 1, enableAA: 0, frameAlpha: 1, reflectionMaxDist: 100, lightIntensity: 0,
    glowStrength: 0, sphereCount: 0, lightColor: color, playerLightPos: zero,
    playerLightIntensity: 0, playerLightColor: color, sunDir: scene.startFrame.up,
    sunIntensity: 36, enableSun: 1, sunAngularRadius: .00465, enableAtmosphere: 1,
    atmosphereDensity: 1, atmosphereThickness: 1, atmosphereColor: color,
    proceduralMipFiltering: 0, enableLensGhosts: 0, enableLensStreak: 0,
    gravityBodyRadius: body.radius };
  const cameraHeight = Math.hypot(origin.x - body.center.x, origin.y - body.center.y,
    origin.z - body.center.z) - body.radius;
  const localBody = vec(body.center).map((v, i) => v - vec(origin)[i]);
  apis.EngineWebGPUUniforms.writeWebGPUUniforms({
    device: { queue: { writeBuffer() {} } }, buffer: {}, uniformData: uniform, frame,
    view: { camPos: zero, camYaw: 0, camPitch: 0, bodyCenter: xyz(localBody),
      cameraHeight, renderOrigin: origin, eyeOffsetX: 0, resolutionWidth: 64, resolutionHeight: 32 },
    viewCameraBasis: () => ({ forward: scene.startFrame.north, right: scene.startFrame.east, up: scene.startFrame.up }),
    terrainTileUniform: [0, 0, 0, 0],
  });
  assert.ok(uniform.every(Number.isFinite));
  const terrain = apis.EngineTerrainGpuPacket.pack(patch, origin);
  const relief = payload.relief.gpuPacket(body.radius, { bodyCenter: vec(body.center), renderOrigin: vec(origin) });
  const geometry = serializeEngineSceneGeometry(scene, { bodyRadius: body.radius,
    latitude: lat, longitude: lon, maxSpheres, maxBoxes: apis.EngineWorld.constants.MAX_BOXES });
  return { frame: uniform, terrain, relief, packedRays, geometry,
    localSurfacePoint: scene.localSurfacePoint,
    body,
    payload, world: apis.EngineWorld, terrainPatch: patch, framePacket: frame,
    metadata: { version: 1, bodyCenter: vec(body.center), radius: body.radius,
      origin: vec(origin), cameraHeight, up, east, north, receivers, rays,
      source: payload.source, pointStatus: payload.pointStatus ?? null,
      pointDetail: !!payload.relief.pointField, reliefVersion: relief[0], grid: patch.grid,
      requests, assetMounts: { fineRoot }, sceneSeed: DEFAULT_SCENE_SEED,
      scope: 'Current shared loader/factory/mesh/house/uniform paths, file-host inputs; no live browser state, props/actor visibility or sky radiance qualification.' } };
}
