import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createTerrainCanonicalCamera } from './terrain-canonical-camera.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { rayTriangleNearestSet } from './terrain-triangle-oracle.mjs';

const axes = ['x', 'y', 'z'];
const vector = v => axes.map(a => v[a]);

/** Independent, bounded source/oracle inputs; not ordinary-game or FPS acceptance. */
export async function createTerrainHitPassFixture() {
  const scope = vm.createContext({ window: {}, Math, console });
  for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch', 'terrain/regional-stream']) {
    vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
  }
  const api = scope.window, h = api.EngineTerrainHeightGrid;
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const body = { radius: 6371000, center: { x: 0, y: 0, z: 0 } };
  const factory = h.createGeographicPatch({ body, world: api.EngineWorld,
    lat: 23, lon: 0, halfExtent: 8, spacing: 2, verticalDatum: h.EGM2008_VERTICAL_DATUM,
    sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon) });
  const encoded = h.encodeMeshBinary(factory.mesh);
  const runtime = api.EngineTerrainRuntimePatch.load(
    api.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h), encoded.buffer, { heightGrid: h });
  const patch = JSON.parse(JSON.stringify({ body: runtime.body, anchor: runtime.anchor,
    verticalDatum: runtime.verticalDatum, grid: runtime.grid, frame: runtime.frame,
    mesh: { positions: Array.from(runtime.mesh.positions), indices: Array.from(runtime.mesh.indices),
      vertexCount: runtime.mesh.vertexCount, triangleCount: runtime.mesh.triangleCount } }));
  const camera = await createTerrainCanonicalCamera();
  const { source } = await loadRayTransport('specular');
  const triangle = source.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)?.[0];
  if (!triangle) throw Error('Canonical terrainIntersectTriangle required');
  const wgsl = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl,
    { clipDepth: true, residentOrigin: true });
  const phases = [[0, 0], ...[...camera.wgsl.matchAll(/vec2f\((-?0\.25),\s*(-?0\.25)\)/g)]
    .map(m => [Number(m[1]), Number(m[2])])];
  if (phases.length !== 5) throw Error('Canonical five-phase camera required');
  const width = 32, height = 24;
  const east = vector(patch.frame.east), upAxis = vector(patch.frame.up), south = vector(patch.frame.south);
  const pitch = .4;
  const right = east;
  const forward = south.map((s, i) => (-Math.cos(pitch) * s - Math.sin(pitch) * upAxis[i]) || 0);
  const up = upAxis.map((u, i) => Math.cos(pitch) * u - Math.sin(pitch) * south[i]);
  const views = [0, 1].map(move => {
    const phase = move ? 2 : 0, eyeOffsetX = move ? 16 : 0, eyeWidth = move ? 16 : width;
    const position = vector(patch.frame.origin).map((v, i) => v + 1.75 * upAxis[i] + move * east[i]);
    const projectionOptions = { camera: { position, right, up, forward }, fovDegrees: 60,
      view: { width: eyeWidth, height, eyeOffsetX, framebufferWidth: width, framebufferHeight: height },
      coverageOffset: phases[phase], rayYSign: -1, near: .1, far: 100, depthMode: 'reverse' };
    // Use original f64 runtime vertices, never shared mesh-source/GPU packing output.
    const positions = [];
    for (let v = 0; v < runtime.mesh.positions.length; v += 3) {
      for (let a = 0; a < 3; a++) positions.push(patch.frame.origin[axes[a]] - position[a]
        + runtime.mesh.positions[v] * east[a] + runtime.mesh.positions[v + 1] * upAxis[a]
        + runtime.mesh.positions[v + 2] * south[a]);
    }
    const geometry = { positions, indices: Array.from(runtime.mesh.indices) };
    const expected = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (x < eyeOffsetX || x >= eyeOffsetX + eyeWidth) { expected.push(null); continue; }
      const bx = (x - eyeOffsetX + .5 - eyeWidth / 2 + phases[phase][0]) / height;
      const by = -(y + .5 - height / 2 + phases[phase][1]) / height;
      const d = forward.map((f, a) => f + Math.tan(Math.PI / 6) * (bx * right[a] + by * up[a]));
      const length = Math.hypot(...d), rd = d.map(v => v / length);
      const speed = rd.reduce((sum, v, a) => sum + v * forward[a], 0);
      const hits = rayTriangleNearestSet(geometry, [0, 0, 0], rd,
        { minT: .1 / speed, maxT: 100 / speed });
      expected.push(hits.length ? hits.map(({ t, normal }) => ({ t, normal })) : null);
    }
    const active = expected.filter((_, i) => i % width >= eyeOffsetX && i % width < eyeOffsetX + eyeWidth);
    if (!active.some(Boolean) || !active.some(v => v === null)) throw Error('Visible and empty active pixels required');
    return { projectionOptions, cameraUniforms: Array.from(camera.makeUniforms({ width: eyeWidth, height,
      eyeOffsetX, fovDegrees: 60, phase, right, up, forward })), expected };
  });
  return { wgsl, cameraByteLength: camera.uniformByteLength, width, height, patch, views,
    distanceAllowanceMeters: 1e-4, normalAllowance: 2e-4 };
}
