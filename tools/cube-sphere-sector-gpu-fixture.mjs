import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as geometry from '../engine/geometry/cube-sphere-sector.mjs';
import { CUBE_FACES, cubePoint } from '../engine/geometry/cube-sphere.mjs';

export const SECTOR_BYTES = 192;
export const RAY_BYTES = 48;
export const COMPLETION = 0x53454331;
// Only CPU f64 root/plane arithmetic slack, not an allowance for GPU f32 error.
export const CPU_TOLERANCE = 'min(1e-5, 64 * Number.EPSILON * max(1, abs(endpoint))) ray-parameter units; fixed before GPU execution';
const vec = a => ({ x: a[0], y: a[1], z: a[2] });
const arr = v => [v.x, v.y, v.z];
const zero = () => ({ x: 0, y: 0, z: 0 });
const scale = (a, s) => a.map(v => v * s);
const unit = a => scale(a, 1 / Math.hypot(...a));
const root = face => ({ face, level: 0, x: 0, y: 0 });

export function createCubeSphereSectorGpuCases() {
  const cases = [];
  function add(name, { cell = root('pz'), radius = 6371000, minimumHeight = -10,
    maximumHeight = 10, camera = zero(), bodyCenter = zero(), origin = [0, 0, 0],
    direction = [0, 0, 1], minT = 0, maxT = 20000000, mustMiss = false,
    mustInterval = false, malformed = null } = {}) {
    const sector = geometry.createCubeSphereSector({ cell, radius, minimumHeight, maximumHeight });
    cases.push({ name, sector, camera, bodyCenter, origin, direction, minT, maxT, mustMiss, mustInterval, malformed });
  }
  for (const face of CUBE_FACES) {
    for (const [u, v] of [[0, 0], [-1, 0], [1, 1]]) {
      add(`${face}-root-${u}-${v}`, { cell: root(face), direction: unit(cubePoint(face, u, v)),
        mustInterval: u === 0 && v === 0 });
    }
    for (const level of [8, 17, 30]) {
      const count = 2 ** level;
      // Exact dyadic shared edge at u=v=0 survives even a level-30 cell.
      add(`${face}-deep-edge-${level}`, { cell: { face, level, x: count / 2, y: count / 2 },
        camera: vec(scale(cubePoint(face, 0, 0), 6371000)),
        direction: scale(cubePoint(face, 0, 0), -2), maxT: 100 });
      const u = 1 / count, v = 1 / count;
      const p = unit(cubePoint(face, u, v));
      add(`${face}-deep-interior-${level}`, { cell: { face, level, x: count / 2, y: count / 2 },
        camera: vec(scale(p, 6371000)), direction: scale(p, -1), maxT: 100 });
    }
    const cell = { face, level: 30, x: 712345678, y: 612345678 };
    const p = unit(cubePoint(face, 2 * (cell.x + 0.5) / 2 ** 30 - 1,
      2 * (cell.y + 0.5) / 2 ** 30 - 1));
    add(`${face}-off-axis-interior-30`, { cell, camera: vec(scale(p, 6371001.125)),
      direction: scale(p, -2.5), maxT: 100, mustInterval: true });
  }
  add('near-Earth-camera', { camera: vec([0, 0, 6372000]), direction: [0, 0, -1], maxT: 2000, mustInterval: true });
  const bodyCenter = vec([1e12, -1e12, 1e12]);
  add('translated-1e12-camera-subtraction', { bodyCenter,
    camera: vec([1e12, -1e12, 1e12 + 6372000]), direction: [0, 0, -1], maxT: 2000, mustInterval: true });
  add('translated-1e12-sub-mm-ray-offsets', { bodyCenter,
    camera: vec([1e12, -1e12, 1e12 + 6372000]), origin: [0.00001, -0.00002, 0.00003],
    direction: [0, 0, -2.5], maxT: 1000, mustInterval: true });
  const lat = -2.3777278055135604 * Math.PI / 180;
  const lon = 177.62022210589387 * Math.PI / 180;
  const witnessDirection = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  const witnessCell = { face: 'nz', level: 8,
    x: Math.floor((witnessDirection[0] / witnessDirection[2] + 1) * 128),
    y: Math.floor((-witnessDirection[1] / witnessDirection[2] + 1) * 128) };
  // Historical 21860.9m planar-chord failure: the exact radial surface is ~1000m away.
  add('planar-21km-witness', { cell: witnessCell,
    camera: vec(scale(witnessDirection, 6372000)),
    direction: scale(witnessDirection, -1), maxT: 30000,
    minimumHeight: 0, maximumHeight: 0 });
  add('two-shell-intervals-nonunit', { radius: 4.5, minimumHeight: 0, maximumHeight: 0.5,
    origin: [-6, 0, 4], direction: [2, 0, 0], maxT: 6 });
  add('two-shell-intervals-clipped', { radius: 4.5, minimumHeight: 0, maximumHeight: 0.5,
    origin: [-6, 0, 4], direction: [1, 0, 0], minT: 3.25, maxT: 8.5 });
  add('far-outward-mustMiss', { radius: 10, minimumHeight: 0, maximumHeight: 1,
    origin: [100, 100, 100], direction: [1, 1, 1], maxT: 100, mustMiss: true });
  add('angular-miss-inside-curved-AABB', { radius: 1, minimumHeight: 0, maximumHeight: 9,
    origin: [6, 0, 5.9], direction: [0, 1, 0], maxT: 0.01, mustMiss: true });
  for (const malformed of ['tag', 'nan', 'negative-error']) {
    add(`malformed-${malformed}-hit`, { malformed });
    // Even an obvious AABB miss must validate ALL planes/errors first.
    add(`malformed-${malformed}-far`, { malformed, radius: 10, minimumHeight: 0,
      origin: [100, 100, 100], direction: [1, 1, 1], maxT: 100 });
  }
  return cases;
}

export function createCubeSphereSectorGpuWrapper(wgsl, { omitQuery = false } = {}) {
  if (typeof wgsl !== 'string' || !wgsl.trim()) throw TypeError('WGSL source required');
  return `${wgsl}
struct SectorFixtureRay { originMinT: vec4f, directionMaxT: vec4f, address: vec4u }
@group(0) @binding(0) var<storage, read> sectors: array<CubeSphereSectorGpu>;
@group(0) @binding(1) var<storage, read> rays: array<SectorFixtureRay>;
@group(0) @binding(2) var<storage, read_write> output: array<vec4u>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&rays)) { return; }
  let ray = rays[i];
  let sector = sectors[ray.address.x];
  ${omitQuery ? `// Deliberately omit the query, but keep all bindings active and complete.
  let tag = bitcast<u32>(sector.boundsMin.w);
  output[i] = vec4u(bitcast<u32>(ray.originMinT.w), bitcast<u32>(ray.directionMaxT.w),
    select(2u, 0u, tag == bitcast<u32>(1.0)), ${COMPLETION}u);` : `let result = intersectCubeSphereSectorGpu(sector, ray.originMinT.xyz,
    ray.directionMaxT.xyz, ray.originMinT.w, ray.directionMaxT.w);
  output[i] = vec4u(bitcast<u32>(result.enter), bitcast<u32>(result.exit), result.status, ${COMPLETION}u);`}
}
`;
}

export async function createCubeSphereSectorGpuFixture({ cases = createCubeSphereSectorGpuCases(),
  packSector = geometry.packCubeSphereSectorView, wgsl, omitQuery = false } = {}) {
  if (typeof packSector !== 'function') throw TypeError('packCubeSphereSectorView is not available');
  if (wgsl === undefined) wgsl = (await import('../shaders/webgpu/cube-sphere-sector.mjs')).createCubeSphereSectorWGSL();
  if (!Array.isArray(cases) || !cases.length || cases.length > 4096) throw RangeError('Fixture row budget 1..4096');
  const sectors = Buffer.alloc(cases.length * SECTOR_BYTES);
  const rays = Buffer.alloc(cases.length * RAY_BYTES);
  const rows = cases.map((c, i) => {
    const packed = packSector(c.sector, { camera: c.camera, bodyCenter: c.bodyCenter });
    if (!(packed instanceof Float32Array) || packed.length !== 48 || !packed.every(Number.isFinite)) {
      throw TypeError('Sector packing must be 48 finite f32 values');
    }
    packed.forEach((value, j) => sectors.writeFloatLE(value, i * SECTOR_BYTES + j * 4));
    if (c.malformed === 'tag') sectors.writeFloatLE(0, i * SECTOR_BYTES + 3 * 4);
    else if (c.malformed === 'nan') sectors.writeUInt32LE(0x7fc00000, i * SECTOR_BYTES + 27 * 4);
    else if (c.malformed === 'negative-error') sectors.writeFloatLE(-1, i * SECTOR_BYTES + 47 * 4);
    else if (c.malformed) throw TypeError('Unknown malformed descriptor control');
    [...c.origin, c.minT, ...c.direction, c.maxT].forEach((value, j) => rays.writeFloatLE(value, i * RAY_BYTES + j * 4));
    rays.writeUInt32LE(i, i * RAY_BYTES + 32);
    const decoded = Array.from({ length: 8 }, (_, j) => rays.readFloatLE(i * RAY_BYTES + j * 4));
    // Never reconstruct small ray offsets in 1e12 world space. Decode GPU bytes
    // first, then add the f64 camera-minus-body offset in the body's frame.
    const cameraBody = arr(c.camera).map((value, j) => value - arr(c.bodyCenter)[j]);
    const bodyOrigin = decoded.slice(0, 3).map((value, j) => value + cameraBody[j]);
    const direction = decoded.slice(4, 7);
    const intervals = geometry.intersectCubeSphereSector(c.sector, {
      origin: vec(bodyOrigin), direction: vec(direction), minT: decoded[3], maxT: decoded[7],
    });
    if (c.mustMiss && intervals.length) throw Error(`${c.name}: invalid mustMiss witness`);
    return { name: c.name, minT: decoded[3], maxT: decoded[7], bodyOrigin, direction,
      intervals, mustMiss: c.mustMiss, mustInterval: c.mustInterval, mustUnknown: Boolean(c.malformed) };
  });
  if (!rows.some(row => row.intervals.length)) throw Error('Fixture requires a real-hit omission discriminator');
  const descriptor = { schema: 1, entryPoint: 'main',
    code: createCubeSphereSectorGpuWrapper(wgsl, { omitQuery }),
    buffers: [{ id: 'sectors', path: 'sectors.bin', kind: 'storage' },
      { id: 'rays', path: 'rays.bin', kind: 'storage' },
      { id: 'output', size: rows.length * 16, kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'sectors' }, { binding: 1, buffer: 'rays' }, { binding: 2, buffer: 'output' }]],
    dispatch: [Math.ceil(rows.length / 64), 1, 1], output: 'output', outputBytes: rows.length * 16,
    completion: { strideWords: 4, offsetWords: 3, value: COMPLETION } };
  return { descriptor, sectors, rays, reference: { schema: 1, cpuTolerance: CPU_TOLERANCE, rows } };
}

export function verifyCubeSphereSectorGpuReport(report, reference) {
  const errors = [];
  const rows = reference?.rows;
  if (report?.schema !== 1 || report.status !== 'PASS' || !Array.isArray(report.errors) || report.errors.length) {
    errors.push('Native report schema/status/errors gate failed');
  }
  if (!Array.isArray(rows) || !rows.length || !rows.some(row => row.intervals?.length)) {
    return { ok: false, errors: [...errors, 'Missing real-hit CPU reference'], rows: 0 };
  }
  const words = report?.words;
  if (!Array.isArray(words) || words.length !== rows.length * 4 ||
    !words.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff) || report.completionRecords !== rows.length) {
    return { ok: false, errors: [...errors, 'Readback word/count gate failed'], rows: rows.length };
  }
  const bytes = new DataView(new ArrayBuffer(4));
  const float = word => { bytes.setUint32(0, word, true); return bytes.getFloat32(0, true); };
  rows.forEach((row, i) => {
    const [a, b, status, marker] = words.slice(i * 4, i * 4 + 4);
    const fail = reason => errors.push(`${i}/${row.name}: ${reason}`);
    if (marker !== COMPLETION) fail('completion marker');
    if (![0, 1, 2].includes(status)) { fail('invalid status'); return; }
    if (row.mustInterval && status !== 1) fail('simple radial witness must return INTERVAL');
    if (row.mustUnknown && status !== 2) fail('malformed descriptor must return UNKNOWN');
    if (row.mustMiss && status !== 0) fail('mustMiss was not rejected');
    if (status === 0) { if (row.intervals.length) fail('MISS omitted CPU interval'); return; }
    const enter = float(a), exit = float(b);
    if (!Number.isFinite(enter) || !Number.isFinite(exit) || enter > exit || enter < row.minT || exit > row.maxT) {
      fail('nonfinite/unordered/out-of-range interval'); return;
    }
    if (status === 2 && (enter !== row.minT || exit !== row.maxT)) fail('UNKNOWN must preserve original range');
    for (const [lo, hi] of row.intervals) {
      const tolerance = Math.min(1e-5, 64 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi)));
      if (enter > lo + tolerance || exit < hi - tolerance) fail('CPU interval not contained');
    }
  });
  return { ok: errors.length === 0, errors, rows: rows.length,
    trueIntervals: rows.reduce((n, row) => n + row.intervals.length, 0), cpuTolerance: CPU_TOLERANCE };
}

export async function writeCubeSphereSectorGpuFixture(directory, options = {}) {
  const fixture = await createCubeSphereSectorGpuFixture(options);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'sectors.bin'), fixture.sectors);
  await writeFile(path.join(directory, 'rays.bin'), fixture.rays);
  await writeFile(path.join(directory, 'fixture.json'), JSON.stringify(fixture.descriptor, null, 2) + '\n');
  await writeFile(path.join(directory, 'reference.json'), JSON.stringify(fixture.reference, null, 2) + '\n');
  return fixture;
}

async function readBoundedFixtureFile(filename, limit) {
  const file = await open(filename, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw Error(`${path.basename(filename)}: file byte budget`);
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > limit) throw Error(`${path.basename(filename)}: file byte budget`);
    return buffer.subarray(0, length);
  } finally { await file.close(); }
}

/** Rebind persisted evidence to the CURRENT built-in corpus, packer and shader.
 * Never use an unvalidated reference file as the authority for native output.
 * This checks supplied artifacts, not provenance of the runner's prior dispatch.
 */
export async function validateCubeSphereSectorGpuFixture(directory, { omitQuery = false } = {}) {
  const expected = await createCubeSphereSectorGpuFixture({ omitQuery });
  for (const [name, value] of [['fixture.json', expected.descriptor], ['reference.json', expected.reference]]) {
    const serialized = JSON.stringify(value, null, 2);
    const bytes = await readBoundedFixtureFile(path.join(directory, name), Buffer.byteLength(serialized) + 4096);
    let parsed;
    try { parsed = JSON.parse(bytes.toString('utf8')); }
    catch { throw Error(`${name}: invalid JSON`); }
    // JSON's canonical numeric representation includes normalizing negative zero.
    if (!isDeepStrictEqual(parsed, JSON.parse(serialized))) throw Error(`${name}: current built-in fixture mismatch`);
  }
  for (const [name, bytes] of [['sectors.bin', expected.sectors], ['rays.bin', expected.rays]]) {
    const actual = await readBoundedFixtureFile(path.join(directory, name), bytes.length);
    if (!actual.equals(bytes)) throw Error(`${name}: current built-in fixture byte mismatch`);
  }
  return expected;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [command, directory, reportPath] = process.argv.slice(2);
    if (command === 'generate' || command === 'generate-omitted') {
      const fixture = await writeCubeSphereSectorGpuFixture(path.resolve(directory), { omitQuery: command === 'generate-omitted' });
      console.log(`Staged ${fixture.reference.rows.length} rows; no GPU execution. CPU tolerance: ${CPU_TOLERANCE}`);
    } else if ((command === 'verify' || command === 'verify-omitted') && directory && reportPath) {
      const { reference } = await validateCubeSphereSectorGpuFixture(directory, { omitQuery: command === 'verify-omitted' });
      const result = verifyCubeSphereSectorGpuReport(JSON.parse(await readFile(reportPath, 'utf8')), reference);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    } else throw Error('Usage: generate|generate-omitted <directory> OR verify|verify-omitted <directory> <native-report.json>');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
