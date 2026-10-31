import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { assertOverviewReliefPacket } from './candidates/overview-relief-capability.mjs';
import { specializeOverviewReliefSource } from './candidates/overview-relief-source.mjs';

export async function buildOverviewReliefFixture(bytes) {
  const relief = decodeGlobalRelief(bytes), radius = 6371000, cameraHeight = 200000;
  const packet = relief.gpuPacket(radius), capability = assertOverviewReliefPacket(packet);
  const transport = await loadRayTransport('specular');
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, lineLighting: false, reliefDirectionalBounds: true };
  const graph = transport.manifest.buildSpecularTransportWGSL(transport.ray, params);
  const base = graph.files['specular-expand.wgsl'];
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  const candidate = specializeOverviewReliefSource(base, selector.functionRange);
  const coarse = selector.functionRange(candidate, 'globalReliefCoarseHeight');
  const control = candidate.slice(0, coarse.start)
    + 'fn globalReliefCoarseHeight(lat: f32, lon: f32) -> f32 { return 0.0; }'
    + candidate.slice(coarse.end);
  const entry = `
struct OverviewRay { origin: vec4f, direction: vec4f, sample: vec4f }
struct OverviewResult { hit: vec4u, field: vec4u, flags: vec4u }
@group(1) @binding(0) var<storage, read> overviewRays: array<OverviewRay>;
@group(1) @binding(1) var<storage, read_write> overviewResults: array<OverviewResult>;
@compute @workgroup_size(32) fn overviewProbeMain(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&overviewRays) || id.x >= arrayLength(&overviewResults)) { return; }
  let q = overviewRays[id.x];
  let hit = intersectGlobalRelief(q.origin.xyz, q.direction.xyz, q.origin.w, q.direction.w);
  let height = globalReliefSampleHeight(q.sample.x, q.sample.y);
  let field = globalReliefField(q.origin.xyz);
  overviewResults[id.x] = OverviewResult(bitcast<vec4u>(hit),
    bitcast<vec4u>(vec4f(height, field, globalRelief[6], 0.0)),
    vec4u(select(0u, 1u, globalReliefEnabled()), id.x, 0x0fe41234u, 0u));
}`;
  const sources = Object.fromEntries(Object.entries({ reference: base, candidate, omittedHeight: control })
    .map(([name, source]) => [name, selector.selectStageModuleSource(source + entry, 'overviewProbeMain')]));
  const structure = base.match(/struct FrameUniforms \{([\s\S]*?)\n\};/);
  if (!structure) throw Error('Frame uniform declaration');
  const names = Array.from(structure[1].matchAll(/^\s*(\w+): vec4f,/gm), m => m[1]);
  if (names.length !== 31) throw Error('Frame uniform shape changed');
  const uniforms = new Float32Array(names.length * 4);
  const set = (name, values) => { const index = names.indexOf(name); if (index < 0) throw Error(name); uniforms.set(values, index * 4); };
  set('resolutionEyeTime', [788, 559, 0, 0]);
  set('camPosFov', [0, 0, 0, 55]);
  set('characterParams', [0, radius, 0, 0]);
  set('bodyCenterRadius', [0, -(radius + cameraHeight), 0, cameraHeight]);
  const rays = [], cases = [];
  for (const latitude of [-90, -89.999, -80, -45, 0, 23, 55, 80, 89.999, 90]) {
    for (const longitude of [-1080, -180.001, -180, -179.999, -90, 0, 37, 90, 179.999, 180, 540, 1080]) {
      const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
      const direction = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
      for (const height of [2, 200000]) {
        const scale = [0.5, 1, 2][cases.length % 3];
        const r = radius + relief.sampleHeight(latitude, longitude) + height;
        rays.push(direction[0] * r, direction[1] * r - radius - cameraHeight, direction[2] * r, 0.01,
          ...direction.map(x => -x * scale), 1e8, latitude, longitude, 0, 0);
        cases.push({ kind: 'radial', latitude, longitude, height, scale });
      }
    }
  }
  for (let i = 0; i < 64; i++) {
    const angle = i * Math.PI * 2 / 64;
    rays.push(0, 0, 0, 0.01, Math.cos(angle), -0.1 - (i % 4) * 0.1, Math.sin(angle), 1e8,
      i % 2 ? 89.999 : -89.999, i * 37 - 1080, 0, 0);
    cases.push({ kind: 'grazing', angle, downward: 0.1 + (i % 4) * 0.1 });
  }
  const hash = data => createHash('sha256').update(data).digest('hex');
  return { packet, fixture: { scope: 'Controlled overview-v1 Earth-data queries, including poles/dateline/nonunit/grazing. Not captured game rays, scene HDR, pipeline compilation or FPS acceptance.',
    capability, params, sources, hashes: Object.fromEntries(Object.entries(sources).map(([name, code]) => [name, hash(code)])),
    dataSHA256: hash(bytes), uniforms: Array.from(uniforms), rays, cases, count: cases.length,
    rayStrideBytes: 48, resultStrideBytes: 48, completion: 0x0fe41234 } };
}
