import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { hash } from './planet-mesh-seed-fixture.mjs';
import { buildPlanetMeshCoverFixture } from './planet-mesh-cover-fixture.mjs';
import { meshTriangleReference } from './planet-mesh-ray-fixture.mjs';
import { packPlanetSeedFrame } from '../rhi/planet-mesh-seed-pass.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';
import { createPlanetMeshRaySceneWGSL } from '../shaders/webgpu/planet-mesh-ray-scene.mjs';
const ROOT = resolve(import.meta.dirname, '..');
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

export function planetSceneReference(meshes, descriptors, query, onlyChunk, onlyTriangle) {
  let best = query[3], result = [-1, 0, 0, -1, -1];
  const begin = onlyChunk === undefined ? 0 : onlyChunk, end = onlyChunk === undefined ? meshes.length : begin + 1;
  for (let chunk = begin; chunk < end; chunk++) {
    const origin = query.slice(0, 3).map((v, k) => Math.fround(v - descriptors[chunk * 8 + k]));
    const hit = meshTriangleReference(meshes[chunk].positions, meshes[chunk].indices, [...origin, best, ...query.slice(4, 7)], onlyTriangle);
    if (hit[0] > 0) { best = hit[0]; result = [...hit, chunk]; }
  }
  return result;
}

export async function buildPlanetMeshSceneFixture() {
  const base = await buildPlanetMeshCoverFixture(), scope = { window: {} };
  vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu/ray-character.js'), 'utf8'), scope);
  const queryCode = createPlanetMeshRaySceneWGSL(scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL());
  const shader = `struct Query{origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(2) var<uniform> settings:vec4u;
@group(0) @binding(3) var<storage,read> planetRayNodes:array<f32>;
@group(0) @binding(4) var<storage,read> planetRayDescriptors:array<f32>;
@group(0) @binding(5) var<storage,read> planetRayGeometry:array<f32>;
${queryCode}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];
 let nearest=planetMeshSceneQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),false);
 let anyHit=planetMeshSceneQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),true);
 results[id.x*2u]=nearest.surface;
 results[id.x*2u+1u]=vec4f(f32(nearest.chunk),1234567.0,f32(id.x),select(0.0,1.0,anyHit.surface.x>0.0));
}
`;
  const start = performance.now(), scene = createPlanetMeshRayScene(base.cover), cookMs = performance.now() - start;
  const buffers = new Map(), references = [], cases = [];
  const descriptor = (file, data) => { const value = bytes(data); buffers.set(file, value); return { file, bytes: value.length, sha256: hash(value) }; };
  const geometry = descriptor('geometry.bin', scene.data);
  for (const spec of base.fixture.cases) {
    const frame = scene.frame(spec.camera.position), projection = packPlanetSeedFrame({ anchor: { x: 0, y: 0, z: 0 }, camera: spec.camera,
      viewport: { x: 0, y: 0, width: 192, height: 144 } });
    const queries = [];
    for (let y = 12; y < 144; y += 24) for (let x = 12; x < 192; x += 24) {
      const u = (x + .5 - 96) / 144 * projection[15], v = -(y + .5 - 72) / 144 * projection[15];
      const d = [0, 1, 2].map(k => projection[12 + k] + u * projection[4 + k] + v * projection[8 + k]);
      const length = Math.hypot(...d); queries.push([0, 0, 0, 1e9, ...d.map(v => Math.fround(v / length)), 0]);
    }
    // Exact center direction exercises the retained fine actor patch even when
    // its projection is far smaller than one raster pixel in the orbital view.
    queries.push([0, 0, 0, 1e9, ...[0, 1, 2].map(k => Math.fround(spec.camera.forward[['x', 'y', 'z'][k]])), 0]);
    const first = planetSceneReference(base.cover.meshes, frame.descriptors, queries[48]);
    if (first[0] < 0) throw Error('Scene center reference missed the complete cover');
    const short = queries[48].slice(); short[3] = Math.fround(first[0] * .5); queries.push(short);
    const reverse = queries[48].slice(); reverse.splice(4, 3, ...reverse.slice(4, 7).map(v => -v)); queries.push(reverse);
    const rays = Float32Array.from(queries.flat()), settings = new Uint32Array([frame.nodeCount, 0, 0, 0]);
    const expected = queries.map(q => planetSceneReference(base.cover.meshes, frame.descriptors, q));
    cases.push({ name: spec.name, count: queries.length, distanceTolerance: spec.distanceTolerance,
      rays: descriptor(spec.name + '-rays.bin', rays), settings: descriptor(spec.name + '-settings.bin', settings),
      nodes: descriptor(spec.name + '-nodes.bin', frame.tlas), descriptors: descriptor(spec.name + '-descriptors.bin', frame.descriptors) });
    references.push({ meshes: base.cover.meshes, descriptors: frame.descriptors, queries, expected });
  }
  return { fixture: { schema: 1, source: base.fixture.source, generation: scene.generation, chunkCount: scene.chunkCount,
    shaderSha256: hash(shader), geometry, cases, barycentricTolerance: .001,
    limits: 'Complete packed-geometry TLAS/BLAS queries only. Not canonical source approximation, game FPS or ordinary renderer admission.' },
    references, buffers, shader, cookMs };
}

export function analyzePlanetMeshSceneReport(report, built) {
  const { fixture, references } = built, errors = [], rows = [];
  if (report?.schema !== 1 || report?.status !== 'GPU_COMPLETE' || report?.phase !== 'disposed'
    || !Array.isArray(report?.errors) || report.errors.length || report?.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2))
    || report?.shaderSha256 !== fixture.shaderSha256 || report?.geometrySha256 !== fixture.geometry.sha256
    || !Array.isArray(report?.cases) || report.cases.length !== fixture.cases.length) errors.push('identity/completion/disposal');
  for (let k = 0; k < fixture.cases.length; k++) {
    const spec = fixture.cases[k], row = report?.cases?.[k], ref = references[k];
    if (row?.name !== spec.name || row?.count !== spec.count || row?.omittedNonfinite !== spec.count * 8
      || !Array.isArray(row?.values) || row.values.length !== spec.count * 8 || !row.values.every(Number.isFinite)
      || !['rays', 'settings', 'nodes', 'descriptors'].every(key => row[key + 'Sha256'] === spec[key].sha256)) {
      errors.push(spec.name + ' payload/controls'); continue;
    }
    let hits = 0, misses = 0, maxDistanceError = 0;
    for (let i = 0; i < spec.count; i++) {
      const [distance, u, v, tri, chunk, marker, index, anyHit] = row.values.slice(i * 8, i * 8 + 8), oracle = ref.expected[i];
      if (marker !== 1234567 || index !== i || anyHit !== Number(oracle[0] > 0)) errors.push(spec.name + ' markers/anyhit ' + i);
      if (oracle[0] < 0) { misses++; if (distance !== -1 || tri !== -1 || chunk !== -1 || u !== 0 || v !== 0) errors.push(spec.name + ' falsehit ' + i); continue; }
      hits++; maxDistanceError = Math.max(maxDistanceError, Math.abs(distance - oracle[0]));
      if (!(distance > .001 && distance < ref.queries[i][3]) || Math.abs(distance - oracle[0]) > spec.distanceTolerance
        || !Number.isInteger(chunk) || chunk < 0 || chunk >= fixture.chunkCount || !Number.isInteger(tri)
        || tri < 0 || tri >= ref.meshes[chunk].indices.length / 3) { errors.push(spec.name + ' nearest hit ' + i); continue; }
      const selected = planetSceneReference(ref.meshes, ref.descriptors, ref.queries[i], chunk, tri), b = fixture.barycentricTolerance;
      if (selected[0] < 0 || Math.abs(selected[0] - distance) > spec.distanceTolerance
        || Math.abs(selected[1] - u) > b || Math.abs(selected[2] - v) > b || u < -b || v < -b || u + v > 1 + b) errors.push(spec.name + ' triangle attributes ' + i);
    }
    if (!hits || !misses) errors.push(spec.name + ' missing hit/miss controls');
    rows.push({ name: spec.name, hits, misses, maxDistanceError });
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors, rows, chunkCount: fixture.chunkCount,
    geometryBytes: fixture.geometry.bytes, cookMs: built.cookMs, limits: fixture.limits };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, path] = process.argv.slice(2), built = await buildPlanetMeshSceneFixture();
  if (command === 'stage') {
    await mkdir(path, { recursive: true }); for (const [file, value] of built.buffers) await writeFile(join(path, file), value);
    await writeFile(join(path, 'fixture.json'), JSON.stringify(built.fixture, null, 2)); await writeFile(join(path, 'query.wgsl'), built.shader);
    await writeFile(join(path, 'planet-mesh-scene-gpu.html'), await readFile(join(ROOT, 'tests/planet-mesh-scene-gpu.html')));
    console.log(JSON.stringify({ chunks: built.fixture.chunkCount, geometryBytes: built.fixture.geometry.bytes, cookMs: built.cookMs }));
  } else if (command === 'analyze') {
    const result = analyzePlanetMeshSceneReport(JSON.parse(await readFile(path, 'utf8')), built); console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Usage: planet-mesh-scene-fixture.mjs stage <existing-HTTPS-dir> | analyze <GPU-report>');
}
