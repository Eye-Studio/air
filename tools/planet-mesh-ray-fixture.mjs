import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { hash, loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { buildSourceAlignedMeshCases } from './source-aligned-mesh-fixture.mjs';
import { createPlanetMeshRayPacket } from '../engine/terrain/planet-mesh-ray-packet.mjs';
import { createTriangleBvhQueryWGSL } from '../shaders/webgpu/triangle-bvh-query.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const bytes = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

// Independent f64 scan of packed vertices. No BVH nodes or generated WGSL are read.
export function meshTriangleReference(positions, indices, query, onlyTriangle) {
  const [ox, oy, oz, maxT, dx, dy, dz] = query;
  let best = maxT, winner = -1, bu = 0, bv = 0;
  const begin = onlyTriangle === undefined ? 0 : onlyTriangle * 3;
  const end = onlyTriangle === undefined ? indices.length : begin + 3;
  for (let i = begin; i < end; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ex = positions[b] - positions[a], ey = positions[b + 1] - positions[a + 1], ez = positions[b + 2] - positions[a + 2];
    const fx = positions[c] - positions[a], fy = positions[c + 1] - positions[a + 1], fz = positions[c + 2] - positions[a + 2];
    const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx;
    const determinant = ex * px + ey * py + ez * pz;
    if (Math.abs(determinant) < 1e-7) continue;
    const tx = ox - positions[a], ty = oy - positions[a + 1], tz = oz - positions[a + 2];
    const u = (tx * px + ty * py + tz * pz) / determinant;
    if (u < 0 || u > 1) continue;
    const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex;
    const v = (dx * qx + dy * qy + dz * qz) / determinant;
    if (v < 0 || u + v > 1) continue;
    const distance = (fx * qx + fy * qy + fz * qz) / determinant;
    if (distance > .001 && distance < best) { best = distance; winner = i / 3; bu = u; bv = v; }
  }
  return winner < 0 ? [-1, 0, 0, -1] : [best, bu, bv, winner];
}

export async function buildPlanetMeshRayFixture() {
  const context = { window: {} };
  vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu/ray-character.js'), 'utf8'), context);
  const code = context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
  const query = createTriangleBvhQueryWGSL(code);
  const shader = `struct Query { origin:vec4f, direction:vec4f }
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(2) var<uniform> settings:vec4u;
@group(0) @binding(3) var<storage,read> triangleData:array<f32>;
${query}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];
 results[id.x*2u]=triangleMeshQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),i32(settings.y),false);
 results[id.x*2u+1u]=vec4f(1234567.0,f32(id.x),q.origin.w,1.0);
}
`;
  const input = await buildSourceAlignedMeshCases(await loadPlanetMeshFixtureField());
  const cases = [], buffers = new Map(), references = [];
  for (let k = 0; k < input.meshes.length; k++) {
    const mesh = input.meshes[k], spec = input.fixture.cases[k], name = spec.name;
    const started = performance.now(), packet = createPlanetMeshRayPacket(mesh), cookMs = performance.now() - started;
    const camera = spec.camera, origin = ['x', 'y', 'z'].map(axis => Math.fround(camera.position[axis] - mesh.anchor[axis]));
    const queries = [];
    const scale = Math.tan(camera.fov * Math.PI / 360);
    for (let y = 24; y < 384; y += 48) for (let x = 32; x < 512; x += 64) {
      const u = (x + .5 - 256) / 384 * scale, v = -(y + .5 - 192) / 384 * scale;
      const d = ['x', 'y', 'z'].map(axis => camera.forward[axis] + u * camera.right[axis] + v * camera.up[axis]);
      const length = Math.hypot(...d);
      queries.push([...origin, 1e7, ...d.map(value => Math.fround(value / length)), 0]);
    }
    const nearest = queries.map(q => meshTriangleReference(mesh.positions, mesh.indices, q));
    const first = nearest.findIndex(hit => hit[0] > .01);
    if (first < 0) throw Error('Actual terrain ray fixture has no hits');
    // Same authentic ray with a shorter finite segment must no longer reach terrain.
    const clipped = queries[first].slice(); clipped[3] = Math.fround(nearest[first][0] * .5); queries.push(clipped);
    const reversed = queries[first].slice(); reversed.splice(4, 3, ...reversed.slice(4, 7).map(value => -value)); queries.push(reversed);
    const rays = Float32Array.from(queries.flat()), settings = new Uint32Array([packet.nodeCount, packet.triangleOffset, 0, 0]);
    const expected = queries.map(q => meshTriangleReference(mesh.positions, mesh.indices, q));
    const descriptor = (suffix, array) => {
      const file = name + '-' + suffix + '.bin', value = bytes(array);
      buffers.set(file, value); return { file, bytes: value.length, sha256: hash(value) };
    };
    cases.push({ name, count: queries.length, anchor: mesh.anchor, generation: mesh.generation,
      triangles: packet.triCount, nodeCount: packet.nodeCount,
      positionSha256: hash(bytes(mesh.positions)), indexSha256: hash(bytes(mesh.indices)),
      rays: descriptor('rays', rays), packet: descriptor('bvh', packet.data), settings: descriptor('settings', settings) });
    references.push({ mesh, queries, expected, cookMs });
  }
  const fixture = { schema: 1, source: input.fixture.source, shaderSha256: hash(shader), cases,
    gates: { distanceAbsoluteMeters: .005, distanceRelative: .000003, barycentricTolerance: .0001 },
    limits: 'Packed-triangle nearest-hit component only, not canonical field/global coverage/game FPS or ordinary admission.' };
  return { fixture, shader, buffers, references };
}

export function analyzePlanetMeshRayReport(report, expected) {
  const { fixture, references, shader } = expected;
  const errors = [], rows = [];
  const fail = message => errors.push(message);
  if (report?.schema !== 1 || report?.status !== 'GPU_COMPLETE' || report?.phase !== 'disposed'
    || !Array.isArray(report.errors) || report.errors.length) fail('Completion/disposal/GPU errors');
  if (report?.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2)) || report?.shaderSha256 !== hash(shader)
    || !isDeepStrictEqual(report?.source, fixture.source)) fail('Executed source/fixture identity');
  if (!Array.isArray(report?.cases) || report.cases.length !== fixture.cases.length) fail('Case count');
  for (let k = 0; k < fixture.cases.length; k++) {
    const spec = fixture.cases[k], row = report?.cases?.[k], ref = references[k];
    if (row?.name !== spec.name || row?.count !== spec.count || row?.omittedWords !== spec.count * 8
      || row?.omittedNonfinite !== spec.count * 8 || row?.packetSha256 !== spec.packet.sha256
      || row?.raysSha256 !== spec.rays.sha256 || row?.settingsSha256 !== spec.settings.sha256
      || !Array.isArray(row?.values) || row.values.length !== spec.count * 8 || !row.values.every(Number.isFinite)) {
      fail(spec.name + ' payload/controls'); continue;
    }
    let hits = 0, misses = 0, maxDistanceError = 0;
    for (let i = 0; i < spec.count; i++) {
      const [t, u, v, tri, marker, index, maxT, done] = row.values.slice(i * 8, i * 8 + 8);
      const oracle = ref.expected[i], query = ref.queries[i];
      if (marker !== 1234567 || index !== i || maxT !== query[3] || done !== 1) { fail(spec.name + ' marker ' + i); continue; }
      if (oracle[0] < 0) { misses++; if (t !== -1 || tri !== -1 || u !== 0 || v !== 0) fail(spec.name + ' false hit ' + i); continue; }
      hits++;
      const tolerance = fixture.gates.distanceAbsoluteMeters + oracle[0] * fixture.gates.distanceRelative;
      const delta = Math.abs(t - oracle[0]); maxDistanceError = Math.max(maxDistanceError, delta);
      if (!(t > .001 && t < maxT) || delta > tolerance || !Number.isInteger(tri) || tri < 0 || tri >= spec.triangles) {
        fail(spec.name + ' nearest hit ' + i); continue;
      }
      const baryTolerance = fixture.gates.barycentricTolerance;
      if (u < -baryTolerance || v < -baryTolerance || u + v > 1 + baryTolerance) fail(spec.name + ' barycentrics ' + i);
      const selected = meshTriangleReference(ref.mesh.positions, ref.mesh.indices, query, tri);
      if (selected[0] < 0 || Math.abs(selected[0] - t) > tolerance
        || Math.abs(selected[1] - u) > baryTolerance || Math.abs(selected[2] - v) > baryTolerance) fail(spec.name + ' selected triangle ' + i);
    }
    if (!hits || !misses) fail(spec.name + ' missing hit/miss witnesses');
    rows.push({ name: spec.name, hits, misses, maxDistanceError, triangles: spec.triangles, cookMs: ref.cookMs });
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors, cases: rows, limits: fixture.limits };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, destination] = process.argv.slice(2);
  const expected = await buildPlanetMeshRayFixture();
  if (command === 'stage') {
    await mkdir(resolve(destination), { recursive: true });
    for (const [file, value] of expected.buffers) await writeFile(join(destination, file), value);
    await writeFile(join(destination, 'fixture.json'), JSON.stringify(expected.fixture, null, 2));
    await writeFile(join(destination, 'query.wgsl'), expected.shader);
    await writeFile(join(destination, 'planet-mesh-ray-gpu.html'), await readFile(join(ROOT, 'tests/planet-mesh-ray-gpu.html')));
    console.log(JSON.stringify({ cases: expected.fixture.cases, shaderSha256: expected.fixture.shaderSha256 }));
  } else if (command === 'analyze') {
    const analysis = analyzePlanetMeshRayReport(JSON.parse(await readFile(resolve(destination), 'utf8')), expected);
    console.log(JSON.stringify(analysis, null, 2)); if (analysis.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Usage: planet-mesh-ray-fixture.mjs stage <served-dir> | analyze <report>');
}
