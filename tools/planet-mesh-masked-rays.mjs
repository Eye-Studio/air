import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';
import { createPlanetMeshAggregateLayout, packPlanetMeshAggregateView } from '../rhi/planet-mesh-aggregate-layout.mjs';
import { createPlanetMeshAggregateWGSL } from '../shaders/webgpu/planet-mesh-aggregate.mjs';

const ROOT = resolve(import.meta.dirname, '..');
export const maskedRayHash = bytes => createHash('sha256').update(bytes).digest('hex');
const generation = 'authored-masked-planes-v1', extent = 4096;
const limits = 'Ten authored plane rays and controlled footprint callback only; not the real terrain mask sampler, source quality, full scene, FPS or host admission.';

// Analytic plane intersections and authored triangle barycentrics; no BVH or
// shared triangle predicate participates in this reference.
export function maskedPlaneReference(query, planes) {
  const { worldOrigin: ro, direction: rd, maxDist } = query;
  let best = maxDist, hit = [-1, 0, 0, -1, -1];
  if (rd[2] === 0) return hit;
  for (const plane of planes) {
    const t = (plane.z - ro[2]) / rd[2];
    const x = ro[0] + rd[0] * t, y = ro[1] + rd[1] * t;
    const v = (y + extent) / (2 * extent), u = (x + extent - extent * v) / (2 * extent);
    if (t <= .01 || t >= best || u < 0 || v < 0 || u + v > 1) continue;
    if (ro[1] > 9 || (plane.z < 1.5 && x > .125)) continue;
    best = t; hit = [t, u, v, plane.tri, plane.chunk];
  }
  return hit;
}

export async function buildPlanetMeshMaskedRays() {
  const scope = { window: {} };
  vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu/ray-character.js'), 'utf8'), scope);
  const code = createPlanetMeshAggregateWGSL(scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL(),
    { terrainFloats: 16, maskBody: true });
  const shader = `struct Query { relativeMax:vec4f, directionHeader:vec4f, worldOrigin:vec4f }
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(16) var<storage,read> terrainPatch:array<f32>;
fn gravityBodySphereRootMasked(ro:vec3f,rd:vec3f,t:f32)->bool {
 let p=ro+rd*t; return ro.y>9.0 || (p.z<1.5 && p.x>0.125);
}
${code}
@compute @workgroup_size(16) fn main(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&queries)){return;} let q=queries[id.x];
 let nearest=planetMeshAggregateQuery(q.relativeMax.xyz,q.directionHeader.xyz,q.relativeMax.w,i32(q.directionHeader.w),q.worldOrigin.xyz,false);
 let anyHit=planetMeshAggregateQuery(q.relativeMax.xyz,q.directionHeader.xyz,q.relativeMax.w,i32(q.directionHeader.w),q.worldOrigin.xyz,true);
 results[id.x*2u]=nearest.surface;
 results[id.x*2u+1u]=vec4f(f32(nearest.chunk),1234567.0,f32(id.x),select(0.0,1.0,anyHit.surface.x>0.0));
}
`;
  const buffers = new Map(), references = [], cases = [];
  const descriptor = (file, array) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice();
    buffers.set(file, bytes); return { file, bytes: bytes.length, sha256: maskedRayHash(bytes) };
  };
  const mesh = depths => ({ generation, anchor: { x: 0, y: 0, z: 0 },
    positions: Float32Array.from(depths.flatMap(z => [-extent, -extent, z, extent, -extent, z, 0, extent, z])),
    indices: Uint32Array.from({ length: depths.length * 3 }, (_, i) => i) });
  const cameras = [{ x: 0, y: 0, z: 0 }, { x: 2 ** 24, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  const groups = [
    { name: 'same-blas', depths: [[.005, .01, 1, 2]], rays: [
      ['self-skip', 0, -10, 0, 10, 1], ['masked-next-same-blas', .25, 0, 0, 10, 1],
      ['all-masked', 0, 10, 0, 10, 1], ['clip-masked', .25, 0, 2, 1.5, 1], ['any-hit-present', 0, -10, 2, 1.5, 1]] },
    { name: 'split-blas', depths: [[.005, .01, 1], [2]], rays: [
      ['original-origin-counterexample', .25, 0, 1, 10, 1], ['far-camera-unmasked', 0, -10, 1, 10, 1],
      ['far-camera-all-masked', 0, 10, 1, 10, 1], ['strict-max-distance', .25, 0, 2, 2, 1], ['backward-miss', 0, -10, 2, 10, -1]] },
  ];
  for (const group of groups) {
    const scene = createPlanetMeshRayScene({ generation, radius: 6371000, meshes: group.depths.map(mesh) });
    const layout = createPlanetMeshAggregateLayout({ terrainFloats: 16, geometryFloats: scene.data.length,
      chunkCount: scene.chunkCount, sourceGeneration: generation, viewSlots: 3 });
    const terrain = new Float32Array(layout.totalFloats); terrain[0] = 17; terrain[15] = -23;
    terrain.set(scene.data, layout.geometryBase);
    for (let slot = 0; slot < 3; slot++) {
      const packed = packPlanetMeshAggregateView(layout, scene.frame(cameras[slot]), { slot, generation: slot + 1 });
      terrain.set(packed.data, packed.headerOffset);
    }
    const planes = group.depths.flatMap((depths, chunk) => depths.map((z, tri) => ({ z, chunk, tri })));
    const queries = group.rays.map(([name, x, y, slot, maxDist, zDirection]) => ({ name, worldOrigin: [x, y, 0],
      direction: [0, 0, zDirection], maxDist, slot, camera: cameras[slot] }));
    const data = Float32Array.from(queries.flatMap(q => [
      Math.fround(q.worldOrigin[0] - q.camera.x), q.worldOrigin[1], 0, q.maxDist,
      ...q.direction, layout.viewOffsets[q.slot], ...q.worldOrigin, 0]));
    cases.push({ name: group.name, count: queries.length, chunkCount: scene.chunkCount,
      viewOffsets: [...layout.viewOffsets], geometryBase: layout.geometryBase, rayNames: queries.map(q => q.name),
      terrain: descriptor(group.name + '-terrain.bin', terrain), queries: descriptor(group.name + '-queries.bin', data) });
    references.push({ queries, planes, expected: queries.map(q => maskedPlaneReference(q, planes)) });
  }
  const fixture = { schema: 1, kind: 'planet-mesh-masked-rays', generation, shaderSha256: maskedRayHash(shader),
    count: 10, terrainFloats: 16, viewSlots: 3, distanceTolerance: 1e-5, barycentricTolerance: .001, cases, limits };
  return { fixture, shader, buffers, references };
}

export function analyzePlanetMeshMaskedRays(report, built) {
  const { fixture, references } = built, errors = [];
  if (report?.schema !== 1 || report?.status !== 'GPU_COMPLETE' || report?.phase !== 'disposed'
    || report?.fixtureSha256 !== maskedRayHash(JSON.stringify(fixture, null, 2))
    || report?.shaderSha256 !== fixture.shaderSha256 || !Array.isArray(report?.errors) || report.errors.length
    || report?.allocatedBuffers !== fixture.cases.length * 4 || report?.destroyedBuffers !== report?.allocatedBuffers
    || report?.deviceDestroyed !== true || report?.pipelineCount !== 1
    || !Array.isArray(report?.cases) || report.cases.length !== fixture.cases.length) errors.push('identity/completion/disposal');
  for (const [k, spec] of fixture.cases.entries()) {
    const row = report?.cases?.[k], expected = references[k].expected;
    if (row?.name !== spec.name || row?.count !== spec.count || row?.omittedNonfinite !== spec.count * 8
      || row?.terrainSha256 !== spec.terrain.sha256 || row?.queriesSha256 !== spec.queries.sha256
      || !['values', 'invalidHeaderValues'].every(key => Array.isArray(row?.[key])
        && row[key].length === spec.count * 8 && Array.from(row[key]).every(Number.isFinite))) {
      errors.push(spec.name + ' payload/poison'); continue;
    }
    for (let i = 0; i < spec.count; i++) {
      const hit = row.values.slice(i * 8, i * 8 + 8), invalid = row.invalidHeaderValues.slice(i * 8, i * 8 + 8), oracle = expected[i];
      if (invalid.some((v, at) => v !== [-1, 0, 0, -1, -1, 1234567, i, 0][at])) errors.push(spec.name + ' invalid-header ' + i);
      if (hit[5] !== 1234567 || hit[6] !== i || hit[7] !== Number(oracle[0] > 0)) errors.push(spec.name + ' markers/anyhit ' + i);
      if (oracle[0] < 0) {
        if (hit.slice(0, 5).some((v, at) => v !== [-1, 0, 0, -1, -1][at])) errors.push(spec.name + ' false-hit ' + i);
      } else if (Math.abs(hit[0] - oracle[0]) > fixture.distanceTolerance || hit[0] <= .01
        || hit[0] >= references[k].queries[i].maxDist || hit[3] !== oracle[3] || hit[4] !== oracle[4]
        || Math.abs(hit[1] - oracle[1]) > fixture.barycentricTolerance || Math.abs(hit[2] - oracle[2]) > fixture.barycentricTolerance
        || hit[1] < 0 || hit[2] < 0 || hit[1] + hit[2] > 1) errors.push(spec.name + ' nearest/attributes ' + i);
    }
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors, count: fixture.count, limits: fixture.limits };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, target, ...extra] = process.argv.slice(2);
  if (!target || extra.length || !['stage', 'analyze'].includes(command)) throw Error('Usage: planet-mesh-masked-rays.mjs stage <new-served-directory> | analyze <report.json>');
  const built = await buildPlanetMeshMaskedRays();
  if (command === 'stage') {
    await mkdir(target);
    for (const [file, bytes] of built.buffers) await writeFile(join(target, file), bytes, { flag: 'wx' });
    const json = JSON.stringify(built.fixture, null, 2), fixtureSha256 = maskedRayHash(json);
    await writeFile(join(target, 'fixture.json'), json, { flag: 'wx' });
    await writeFile(join(target, 'query.wgsl'), built.shader, { flag: 'wx' });
    const html = (await readFile(join(ROOT, 'tests/planet-mesh-masked-rays.html'), 'utf8')).replace('__FIXTURE_SHA256__', fixtureSha256);
    await writeFile(join(target, 'planet-mesh-masked-rays.html'), html, { flag: 'wx' });
    console.log(JSON.stringify({ fixtureSha256, shaderSha256: built.fixture.shaderSha256, count: built.fixture.count }));
  } else {
    const result = analyzePlanetMeshMaskedRays(JSON.parse(await readFile(target, 'utf8')), built);
    console.log(JSON.stringify(result, null, 2)); if (result.status !== 'PASS') process.exitCode = 1;
  }
}
