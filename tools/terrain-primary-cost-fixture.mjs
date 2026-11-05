import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createTerrainCanonicalCamera } from './terrain-canonical-camera.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { createTerrainPrimaryConsumerWGSL } from '../shaders/webgpu/terrain-primary-consumer.mjs';

const axes = ['x', 'y', 'z'];
const vector = value => axes.map(axis => value[axis]);

/** Counter-free inputs only; timing and GPU quality acceptance belong to the caller. */
export async function createTerrainPrimaryCostFixture({ width = 384, height = 216,
  cells = 256, spacing = 4 } = {}) {
  if (![width, height].every(v => Number.isSafeInteger(v) && v >= 1 && v <= 1024)) {
    throw new RangeError('width and height must be integers in 1..1024');
  }
  if (!Number.isSafeInteger(cells) || cells < 2 || cells > 256 || (cells & (cells - 1))) {
    throw new RangeError('cells must be a dyadic integer in 2..256');
  }
  if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < .25 || spacing > 64) {
    throw new RangeError('spacing must be finite in 0.25..64 meters');
  }
  if (cells * spacing / 2 > 4096) throw new RangeError('halfExtent must not exceed 4096 meters');
  const scope = vm.createContext({ window: {}, Math, console, Float64Array, Float32Array });
  for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch',
    'terrain/regional-stream', 'terrain/gpu-packet']) {
    vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
  }
  const api = scope.window, grid = api.EngineTerrainHeightGrid;
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const body = { radius: 6371000, center: { x: 0, y: 0, z: 0 } };
  const factory = grid.createGeographicPatch({ body, world: api.EngineWorld,
    lat: 23, lon: 0, halfExtent: cells * spacing / 2, spacing,
    verticalDatum: grid.EGM2008_VERTICAL_DATUM,
    sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon) });
  const encoded = grid.encodeMeshBinary(factory.mesh);
  const runtime = api.EngineTerrainRuntimePatch.load(
    api.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, grid),
    encoded.buffer, { heightGrid: grid });
  const patch = JSON.parse(JSON.stringify({ body: runtime.body, anchor: runtime.anchor,
    verticalDatum: runtime.verticalDatum, grid: runtime.grid, frame: runtime.frame,
    mesh: { positions: Array.from(runtime.mesh.positions), indices: Array.from(runtime.mesh.indices),
      vertexCount: runtime.mesh.vertexCount, triangleCount: runtime.mesh.triangleCount } }));
  const camera = await createTerrainCanonicalCamera();
  const transport = await loadRayTransport('specular');
  const canonical = transport.manifest.buildRayPassWGSL(transport.ray, 'trace',
    { maxSpheres: 32, globalRelief: true, worldGeometry: true });
  const triangle = canonical.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)?.[0];
  if (!triangle) throw new Error('Canonical terrainIntersectTriangle required');
  const hitWGSL = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl,
    { clipDepth: true, residentOrigin: true });
  const right = vector(patch.frame.east), radialUp = vector(patch.frame.up);
  const south = vector(patch.frame.south), pitch = .4;
  const forward = south.map((s, i) => (-Math.cos(pitch) * s - Math.sin(pitch) * radialUp[i]) || 0);
  const up = radialUp.map((u, i) => Math.cos(pitch) * u - Math.sin(pitch) * south[i]);
  // Keep the geographic source origin intact; only the render origin is the camera.
  const position = vector(patch.frame.origin).map((v, i) => v + 1.75 * radialUp[i]);
  const projectionOptions = { camera: { position, right, up, forward }, fovDegrees: 60,
    view: { width, height, eyeOffsetX: 0, framebufferWidth: width, framebufferHeight: height },
    coverageOffset: [0, 0], rayYSign: -1, near: 1e-5,
    far: null, depthMode: 'reverse' }; // Serialized infinite far; caller restores Infinity.
  const cameraUniforms = Array.from(camera.makeUniforms({ width, height, fovDegrees: 60,
    phase: 0, right, up, forward }));
  const fields = [...canonical.match(/struct FrameUniforms \{([\s\S]*?)\};/)[1]
    .matchAll(/(\w+): vec4f/g)].map(m => m[1]);
  if (fields.length * 16 !== camera.uniformByteLength) throw new Error('Frame/camera ABI drift');
  const uniforms = [...cameraUniforms];
  const set = (name, values) => {
    if (!fields.includes(name)) throw new Error(`Missing frame field ${name}`);
    uniforms.splice(fields.indexOf(name) * 4, values.length, ...values);
  };
  set('bodyCenterRadius', [...position.map(v => -v), Math.hypot(...position) - body.radius]);
  set('characterParams', [0, body.radius, 0, 0]);
  set('orbitalFrame', [1, 0, -200000, 0]);
  const terrain = api.EngineTerrainGpuPacket.pack(runtime,
    Object.fromEntries(axes.map((axis, i) => [axis, position[i]])));
  const spheres = new Float32Array(32 * 16);
  spheres.set([...forward.map(v => v * 1.1), .25, .7, .1, .1, .05, .4, 0, 0, 0]);
  const center = forward.map((v, i) => v * 2 + right[i] * .6);
  const boxes = new Float32Array([...center, .3, ...right, .3, ...up, .3,
    ...forward, .1, .2, .65, .3, .8, 0, 0, 0, 0]);
  return { width, height, patch, hitWGSL, cameraByteLength: camera.uniformByteLength,
    projectionOptions, cameraUniforms, uniforms, fields, terrain: Array.from(terrain),
    spheres: Array.from(spheres), boxes: Array.from(boxes), canonical,
    candidate: createTerrainPrimaryConsumerWGSL(canonical, transport.window.EngineWgslModuleSelector),
    distanceAllowanceMeters: 1e-4, normalAllowance: 2e-4, colorAllowance: .002,
    queryInstrumentation: false };
}
