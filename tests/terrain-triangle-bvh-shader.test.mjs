import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { TERRAIN_TRIANGLE_BVH_WGSL } from '../shaders/webgpu/terrain-triangle-bvh.mjs';

const context = { window: {} };
vm.createContext(context);
for (const name of ['wgsl-module-selector', 'ray-intersections']) {
  vm.runInContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), context);
}
const intersections = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
const range = context.window.EngineWgslModuleSelector.functionRange;
const helpers = ['terrainIntersectTriangle', 'terrainTriangleNormalLocal', 'clipTerrainRayAabb']
  .map(name => range(intersections, name).text).join('\n');
const entry = `
@group(0) @binding(0) var<storage, read> terrainBvhData: array<f32>;
@group(0) @binding(1) var<storage, read_write> results: array<TerrainTriangleBvhResult>;
struct Query { origin: vec4f, direction: vec4f, packet: vec4u }
@group(0) @binding(2) var<storage, read> queries: array<Query>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&queries) || id.x >= arrayLength(&results)) { return; }
  let q = queries[id.x];
  results[id.x] = terrainTriangleBvhQuery(q.origin.xyz, q.direction.xyz,
    q.origin.w, q.direction.w, q.packet.x, q.packet.y, q.packet.z);
}`;

test('shared BVH query retains canonical triangle/AABB/normal helper calls and no world policy', () => {
  assert.match(TERRAIN_TRIANGLE_BVH_WGSL, /terrainIntersectTriangle\(/);
  assert.match(TERRAIN_TRIANGLE_BVH_WGSL, /clipTerrainRayAabb\(/);
  assert.match(TERRAIN_TRIANGLE_BVH_WGSL, /terrainTriangleNormalLocal\(/);
  assert.match(TERRAIN_TRIANGLE_BVH_WGSL, /t == bestT && triangle < bestTriangle/);
  assert.match(TERRAIN_TRIANGLE_BVH_WGSL, /out.nodeTests > nodeCount/);
  assert.doesNotMatch(TERRAIN_TRIANGLE_BVH_WGSL, /@group|globalRelief|uCamPos|characterTris|window\./);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('Naga validates shared terrain BVH query with actual canonical predicates', { skip: !validator }, () => {
  const result = spawnSync(validator, [], { input: helpers + TERRAIN_TRIANGLE_BVH_WGSL + entry,
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
