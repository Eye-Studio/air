import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { buildTerrainTriangleBvhFixture } from './terrain-triangle-bvh-fixture.mjs';
import { instrumentTerrainDdaTrace } from './terrain-dda-trace.mjs';
import { TERRAIN_TRIANGLE_BVH_WGSL } from '../shaders/webgpu/terrain-triangle-bvh.mjs';

export function buildTerrainBvhBoundaryFixture() {
  const base = buildTerrainTriangleBvhFixture();
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  const range = selector.functionRange;
  const dda = range(base.sources.reference, 'intersectTerrainPatchLocalAt');
  const instrumented = instrumentTerrainDdaTrace(dda.text);
  const triangle = range(base.sources.reference, 'terrainIntersectTriangle').text;
  let bary = triangle.replace('fn terrainIntersectTriangle(', 'fn boundaryTriangleBarycentrics(')
    .replace('-> f32 {', '-> vec4f {').replaceAll('return -1.0;', 'return vec4f(0.0, 0.0, -1.0, 0.0);');
  const finalReturn = 'return select(-1.0, t, t == t);';
  if (bary.split(finalReturn).length !== 2) throw Error('Canonical triangle barycentric return drift');
  bary = bary.replace(finalReturn, 'return vec4f(u, v, barycentricGuard, det);');
  const maxSteps = 2 * base.grid.cells + 8, acceptedLimit = 64;
  const extras = `
const TERRAIN_DDA_TRACE_ROWS_PER_RAY: u32 = ${maxSteps * 3}u;
@group(0) @binding(4) var<storage, read_write> terrainDdaTrace: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> boundaryAccepted: array<vec4u>;
struct BoundaryResult { dda: vec4f, bvh: vec4f, ids: vec4u, details: vec4u }
@group(0) @binding(6) var<storage, read_write> boundaryResults: array<BoundaryResult>;
${instrumented.globals}
${dda.text.replace('fn intersectTerrainPatchLocalAt(', 'fn boundaryUninstrumentedDda(')}
${bary}
${TERRAIN_TRIANGLE_BVH_WGSL}
@compute @workgroup_size(32) fn terrainBoundaryMain(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&bvhQueries) || id.x >= arrayLength(&boundaryResults)) { return; }
  let q = bvhQueries[id.x];
  terrainDdaTraceRayIndex = id.x;
  terrainDdaTraceCount = 0u;
  terrainDdaTraceWinner = 0xffffffffu;
  terrainDdaTraceOverflow = 0u;
  let original = intersectTerrainPatchLocalAt(0, q.origin.x, q.origin.y, q.origin.z,
    q.direction.x, q.direction.y, q.direction.z, q.origin.w, q.direction.w);
  let reference = boundaryUninstrumentedDda(0, q.origin.x, q.origin.y, q.origin.z,
    q.direction.x, q.direction.y, q.direction.z, q.origin.w, q.direction.w);
  let accelerated = terrainTriangleBvhQuery(q.origin.xyz, q.direction.xyz, q.origin.w, q.direction.w,
    ${base.packet.nodeCount}u, ${base.packet.triangleOffset}u, ${base.packet.triangleCount}u);
  var acceptedCount = 0u;
  for (var tri = 0u; tri < ${base.packet.triangleCount}u; tri++) {
    let start = ${base.packet.triangleOffset}u + tri * 16u;
    let a = vec3f(terrainBvhData[start], terrainBvhData[start + 1u], terrainBvhData[start + 2u]);
    let b = vec3f(terrainBvhData[start + 3u], terrainBvhData[start + 4u], terrainBvhData[start + 5u]);
    let c = vec3f(terrainBvhData[start + 6u], terrainBvhData[start + 7u], terrainBvhData[start + 8u]);
    let t = terrainIntersectTriangle(q.origin.x, q.origin.y, q.origin.z, q.direction.x, q.direction.y, q.direction.z,
      a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (!(t >= q.origin.w && t <= q.direction.w)) { continue; }
    let bary = boundaryTriangleBarycentrics(q.origin.x, q.origin.y, q.origin.z, q.direction.x, q.direction.y, q.direction.z,
      a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (acceptedCount < ${acceptedLimit}u) {
      let record = (id.x * ${acceptedLimit}u + acceptedCount) * 2u;
      boundaryAccepted[record] = vec4u(tri, (tri / 2u) % ${base.grid.cells}u,
        (tri / 2u) / ${base.grid.cells}u, bitcast<u32>(t));
      let outside = bary.x < 0.0 || bary.y < 0.0 || bary.x + bary.y > 1.0;
      boundaryAccepted[record + 1u] = vec4u(bitcast<u32>(bary.x), bitcast<u32>(bary.y), bitcast<u32>(bary.z), select(0u, 1u, outside));
    }
    acceptedCount += 1u;
  }
  boundaryResults[id.x] = BoundaryResult(original, accelerated.hit,
    vec4u(terrainDdaTraceWinner, accelerated.triangle, acceptedCount,
      select(0u, 0xb044d123u, accelerated.status == 1u
        && all(bitcast<vec4u>(original) == bitcast<vec4u>(reference)))),
    vec4u(terrainDdaTraceCount, terrainDdaTraceOverflow,
      select(0u, 1u, acceptedCount > ${acceptedLimit}u), id.x));
}
`;
  const raw = base.sources.reference.slice(0, dda.start) + instrumented.text + base.sources.reference.slice(dda.end);
  const source = selector.selectStageModuleSource(raw + extras, 'terrainBoundaryMain');
  const rays = base.rays.slice(4096 * 8), labels = base.labels.slice(4096);
  return { scope: 'Diagnostic synthetic boundary rays, unchanged canonical DDA plus independent BVH and accepted-neighbor enumeration. Not resident terrain, performance or a compatibility fix.',
    source, sha256: createHash('sha256').update(source).digest('hex'),
    terrain: base.terrain, bvh: base.bvh, rays, labels, originalIndices: labels.map((_, i) => i + 4096),
    rayCount: labels.length, grid: base.grid, packet: base.packet, maxSteps, traceRowsPerRay: maxSteps * 3,
    acceptedLimit, traceLayout: instrumented.layout, completion: 0xb044d123 };
}
