import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { createTerrainTriangleBvh } from '../engine/terrain/triangle-bvh.mjs';
import { TERRAIN_TRIANGLE_BVH_WGSL } from '../shaders/webgpu/terrain-triangle-bvh.mjs';

/** Synthetic authored grid, canonical DDA and canonical leaf predicates.
 * This is not a resident world patch or a captured secondary-ray workload.
 */
export function buildTerrainTriangleBvhFixture({ cells = 32, spacing = 8 } = {}) {
  if (!Number.isInteger(cells) || cells < 2 || cells > 128 || !(spacing > 0 && spacing <= 32)) {
    throw RangeError('Bounded terrain BVH fixture grid');
  }
  const context = { window: {} };
  vm.createContext(context);
  for (const name of ['wgsl-module-selector', 'ray-intersections']) {
    vm.runInContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), context);
  }
  const full = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
  const selector = context.window.EngineWgslModuleSelector;
  const start = full.indexOf('const TERRAIN_GPU_VERSION_2:');
  const end = selector.functionRange(full, 'intersectTerrainPatchLocalAt').end;
  if (start < 0 || end <= start) throw Error('Canonical terrain helper range drift');
  const canonical = full.slice(start, end);
  const headerFile = readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  const constants = headerFile.slice(headerFile.indexOf('const TERRAIN_GPU_VERSION: f32'),
    headerFile.indexOf('${createCoverageSamplePatternWGSL()}'));
  if (!constants.includes('TERRAIN_MAX_CELLS')) throw Error('Canonical terrain constants drift');
  const count = cells + 1, half = cells * spacing / 2;
  const positions = new Float32Array(count * count * 3);
  const indices = new Uint32Array(cells * cells * 6);
  const terrain = new Float32Array(32 + count * count);
  terrain.set([1, 1, cells, spacing, -half, half, -half, half]);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
    const x = -half + i * spacing, z = -half + j * spacing;
    const y = Math.fround(4 * Math.sin(x / 37) * Math.cos(z / 29) + x * 0.07);
    positions.set([x, y, z], (j * count + i) * 3);
    terrain[32 + j * count + i] = y;
    min = Math.min(min, y); max = Math.max(max, y);
    if (i < cells && j < cells) {
      const a = j * count + i, b = a + 1, c = a + count, d = c + 1;
      indices.set([a, c, b, b, c, d], (j * cells + i) * 6);
    }
  }
  terrain[8] = min; terrain[9] = max;
  const packet = createTerrainTriangleBvh(positions, indices);
  const rows = [], labels = [];
  const ray = (label, origin, direction, minT = 0.001, maxT = 10000) => {
    rows.push(...origin, minT, ...direction, maxT); labels.push(label);
  };
  for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) {
    const x = -half + (i + 0.371) * cells * spacing / 32;
    const z = -half + (j + 0.619) * cells * spacing / 32;
    ray('down', [x, 30, z], [0, -1, 0]);
    ray('oblique', [x, 25, z], [0.4, -0.7, -0.2]);
    ray('nonunit', [x, 20, z], [-0.13, -2, 0.08]);
    ray('miss', [x, 30, z], [0.2, 0.8, 0.1]);
  }
  for (let i = 0; i < count; i++) {
    const x = -half + i * spacing;
    for (const delta of [0, -0.00001, 0.00001]) {
      ray('edge', [x + delta, 50, 0], [0, -1, 0]);
      ray('grazing', [-half - 1, 2 + delta, x], [1, -0.0001, 0]);
    }
  }
  const declarations = `
${constants}
@group(0) @binding(0) var<storage, read> terrainPatch: array<f32>;
@group(0) @binding(1) var<storage, read> terrainBvhData: array<f32>;
struct BvhQuery { origin: vec4f, direction: vec4f }
@group(0) @binding(2) var<storage, read> bvhQueries: array<BvhQuery>;
struct BvhOutput { hit: vec4f, info: vec4u }
@group(0) @binding(3) var<storage, read_write> bvhOutputs: array<BvhOutput>;
`;
  const entry = expression => `
@compute @workgroup_size(32) fn terrainBvhMain(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&bvhQueries) || id.x >= arrayLength(&bvhOutputs)) { return; }
  let q = bvhQueries[id.x];
  ${expression}
  bvhOutputs[id.x] = BvhOutput(value, vec4u(status, id.x, 0x7e44b123u, visits));
}`;
  const candidate = `${declarations}${canonical}${TERRAIN_TRIANGLE_BVH_WGSL}` + entry(`
  let result = terrainTriangleBvhQuery(q.origin.xyz, q.direction.xyz, q.origin.w, q.direction.w,
    ${packet.nodeCount}u, ${packet.triangleOffset}u, ${packet.triangleCount}u);
  let value = result.hit; let status = result.status; let visits = result.triangleTests;`);
  const reference = `${declarations}${canonical}` + entry(`
  let value = intersectTerrainPatchLocalAt(0, q.origin.x, q.origin.y, q.origin.z,
    q.direction.x, q.direction.y, q.direction.z, q.origin.w, q.direction.w);
  let status = 1u; let visits = 0u;`);
  // Independent traversal oracle: same canonical predicate, no AABBs/tree.
  const brute = `${declarations}${canonical}` + entry(`
  var bestT = q.direction.w; var found = false; var normal = vec3f(-1.0);
  for (var tri = 0u; tri < ${packet.triangleCount}u; tri++) {
    let start = ${packet.triangleOffset}u + tri * 16u;
    let a = vec3f(terrainBvhData[start], terrainBvhData[start + 1u], terrainBvhData[start + 2u]);
    let b = vec3f(terrainBvhData[start + 3u], terrainBvhData[start + 4u], terrainBvhData[start + 5u]);
    let c = vec3f(terrainBvhData[start + 6u], terrainBvhData[start + 7u], terrainBvhData[start + 8u]);
    let t = terrainIntersectTriangle(q.origin.x, q.origin.y, q.origin.z,
      q.direction.x, q.direction.y, q.direction.z, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (t >= q.origin.w && t <= q.direction.w && (!found || t < bestT)) {
      bestT = t; found = true;
      normal = terrainTriangleNormalLocal(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  }
  var value = vec4f(-1.0); if (found) { value = vec4f(bestT, normal); }
  let status = 1u; let visits = ${packet.triangleCount}u;`);
  const sources = { reference: selector.selectStageModuleSource(reference, 'terrainBvhMain'),
    candidate: selector.selectStageModuleSource(candidate, 'terrainBvhMain'),
    brute: selector.selectStageModuleSource(brute, 'terrainBvhMain') };
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  return { scope: 'Synthetic authored grid/rays; canonical DDA versus same explicit triangles in BVH. NOT actual resident terrain, global relief, full-frame cost or FPS.',
    grid: { cells, spacing }, sources, hashes: Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, hash(value)])),
    terrain: Array.from(terrain), bvh: Array.from(packet.data), rays: rows, labels,
    packet: { nodeCount: packet.nodeCount, triangleOffset: packet.triangleOffset, triangleCount: packet.triangleCount, bytes: packet.bytes },
    expectedMarker: 0x7e44b123, rayCount: labels.length };
}
