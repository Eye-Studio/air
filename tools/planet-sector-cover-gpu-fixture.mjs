import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createPlanetSectorCover, packPlanetSectorCoverView } from '../engine/terrain/planet-sector-cover.mjs';
import { intersectCubeSphereSector } from '../engine/geometry/cube-sphere-sector.mjs';
import { cubePoint, CUBE_FACES } from '../engine/geometry/cube-sphere.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPlanetSectorCoverWGSL } from '../shaders/webgpu/planet-sector-cover.mjs';

const MARKER = 0x434f5631, SLOTS = 513, radius = 6371000;
const vec = values => Object.fromEntries(['x', 'y', 'z'].map((axis, i) => [axis, values[i]]));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function createPlanetSectorCoverGpuFixture({ omitQuery = false } = {}) {
  const values = Float32Array.from({ length: 64 * 32 }, (_, i) => 300 * Math.sin(i * .1));
  const packet = decodeGlobalRelief(encodeGlobalRelief(64, 32, values)).gpuPacket(radius);
  const cover = createPlanetSectorCover({ packet, radius, generation: 'gpu-cover-fixture',
    refine: [{ face: 'pz', level: 16, x: 32768, y: 32768 }] });
  const cases = [];
  for (const face of CUBE_FACES) for (const [u, v] of [[0, 0], [.43, -.27]]) {
    const raw = cubePoint(face, u, v), d = raw.map(value => value / Math.hypot(...raw));
    cases.push({ name: `${face}-${u}-${v}`, camera: vec(d.map(value => value * (radius + 1000))),
      bodyCenter: vec([0, 0, 0]), direction: vec(d.map(value => Math.fround(-2.5 * value))), maxT: 800 });
  }
  cases.push({ name: 'far-two-shell-sides', camera: vec([0, 0, radius + 1000]), bodyCenter: vec([0, 0, 0]),
    direction: vec([0, 0, -1]), maxT: 2 * radius + 2000 });
  cases.push({ name: 'translated-1e12', camera: vec([1e12, -1e12, 1e12 + radius + 1000]),
    bodyCenter: vec([1e12, -1e12, 1e12]), direction: vec([0, 0, -1]), maxT: 2000 });
  cases.push({ name: 'outward-miss', camera: vec([0, 0, radius + 1e8]), bodyCenter: vec([0, 0, 0]),
    direction: vec([0, 0, 1]), maxT: 2000, mustMiss: true });
  for (const malformed of ['header', 'root-escape']) cases.push({ ...cases[0], name: malformed, malformed });
  cases.push({ ...cases[8], name: 'internal-empty-subtree', malformed: 'internal-empty-subtree' });
  const banks = [], expected = [], rays = Buffer.alloc(cases.length * 48); let base = 0;
  cases.forEach((row, i) => {
    const bank = packPlanetSectorCoverView(cover, row), bytes = Buffer.from(bank.bytes);
    if (row.malformed === 'header') bytes.writeUInt32LE(0, 0);
    if (row.malformed === 'root-escape') bytes.writeUInt32LE(0, 32 + 36);
    if (row.malformed === 'internal-empty-subtree') {
      const node = cover.nodes.findIndex((value, i) => i > 0 && value.sectorIndex < 0);
      bytes.writeUInt32LE(node + 1, 32 + node * 48 + 36);
    }
    const offset = i * 48;
    [0, 0, 0, 0, row.direction.x, row.direction.y, row.direction.z, row.maxT].forEach((value, j) => rays.writeFloatLE(value, offset + j * 4));
    rays.writeUInt32LE(base, offset + 32); banks.push(bytes); base += bank.vec4Count;
    expected.push({ name: row.name, malformed: !!row.malformed, mustMiss: !!row.mustMiss, minT: 0, maxT: row.maxT,
      intervals: cover.sectors.map((sector, sectorIndex) => ({ sectorIndex, intervals: intersectCubeSphereSector(sector,
        { origin: row.camera, bodyCenter: row.bodyCenter, direction: row.direction, maxT: row.maxT }) })).filter(item => item.intervals.length) });
  });
  const bank = Buffer.concat(banks);
  const code = createPlanetSectorCoverWGSL() + `
struct CoverRay { originMin: vec4f, directionMax: vec4f, address: vec4u }
@group(0) @binding(0) var<storage, read> cubeCoverData: array<vec4u>;
@group(0) @binding(1) var<storage, read> coverRays: array<CoverRay>;
@group(0) @binding(2) var<storage, read_write> coverOutput: array<vec4u>;
@compute @workgroup_size(32)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&coverRays)) { return; }
  let ray = coverRays[id.x]; let first = id.x * ${SLOTS}u;
  var cursor = 0u; var count = 0u; var visits = 0u; var unknown = 0u;
  ${omitQuery ? `// Complete but deliberately omit traversal; retain every binding.
  visits = cubeCoverData[ray.address.x].y;` : `
  loop {
    if (count >= 512u) { unknown = 1u; break; }
    let result = cubeCoverNextCandidate(ray.address.x, cursor, ray.originMin.xyz,
      ray.directionMax.xyz, ray.originMin.w, ray.directionMax.w);
    visits += result.visitedNodes;
    if (result.status == CUBE_SECTOR_MISS) { break; }
    coverOutput[first + count] = vec4u(bitcast<u32>(result.enter), bitcast<u32>(result.exit), result.status, result.sectorIndex);
    count++;
    if (result.status == CUBE_SECTOR_UNKNOWN) { unknown = 1u; break; }
    cursor = result.nextNode;
  }`}
  coverOutput[first + 512u] = vec4u(count, visits, unknown, ${MARKER}u);
}
`;
  const fixture = { schema: 1, entryPoint: 'main', code,
    buffers: [{ id: 'bank', path: 'bank.bin', kind: 'storage' }, { id: 'rays', path: 'rays.bin', kind: 'storage' },
      { id: 'result', size: cases.length * SLOTS * 16, kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'bank' }, { binding: 1, buffer: 'rays' }, { binding: 2, buffer: 'result' }]],
    dispatch: [Math.ceil(cases.length / 32), 1, 1], output: 'result', outputBytes: cases.length * SLOTS * 16,
    completion: { strideWords: SLOTS * 4, offsetWords: SLOTS * 4 - 1, value: MARKER } };
  const reference = { expected, nodeCount: cover.nodes.length, sectorCount: cover.sectors.length,
    sha256: { bank: sha(bank), rays: sha(rays), code: sha(code) },
    tolerance: 'min(1e-5,64*EPS*max(1,abs(endpoint))) parameter units; unchanged before GPU run' };
  return { bank, rays, fixture, reference };
}

export function verifyPlanetSectorCoverGpuReport(report, reference) {
  const expected = reference.expected;
  if (report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== expected.length
    || !Array.isArray(report.words) || report.words.length !== expected.length * SLOTS * 4) throw Error('GPU report shape/completion');
  if (report.words.some(value => !Number.isInteger(value) || value < 0 || value > 0xffffffff)) throw Error('GPU report must contain u32 words');
  const bits = new DataView(new ArrayBuffer(4));
  const float = word => { bits.setUint32(0, word, true); return bits.getFloat32(0, true); };
  let contained = 0, candidates = 0, misses = 0, unknown = 0;
  expected.forEach((row, i) => {
    const start = i * SLOTS * 4, summary = report.words.slice(start + 2048, start + 2052), count = summary[0];
    if (summary[3] !== MARKER || !Number.isInteger(count) || count > 512) throw Error('GPU row completion');
    if (row.malformed) {
      if (summary[2] !== 1 || count !== 1 || report.words[start + 2] !== 2
        || report.words[start + 3] !== 0xffffffff || float(report.words[start]) !== row.minT
        || float(report.words[start + 1]) !== row.maxT) throw Error('Malformed input must retain full UNKNOWN range');
      unknown++; return;
    }
    if (summary[2] !== 0 || summary[1] > reference.nodeCount || summary[1] < 1) throw Error('Valid traversal must terminate without UNKNOWN');
    const found = new Map();
    for (let n = 0; n < count; n++) {
      const [a, b, status, sector] = report.words.slice(start + n * 4, start + n * 4 + 4), lo = float(a), hi = float(b);
      if (status !== 1 || !Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi || sector >= reference.sectorCount || found.has(sector)) throw Error('Invalid candidate');
      found.set(sector, [lo, hi]); candidates++;
    }
    for (const item of row.intervals) for (const [lo, hi] of item.intervals) {
      const range = found.get(item.sectorIndex), tolerance = value => Math.min(1e-5, 64 * Number.EPSILON * Math.max(1, Math.abs(value)));
      if (!range || range[0] > lo + tolerance(lo) || range[1] < hi - tolerance(hi)) throw Error(`GPU lost canonical interval ${row.name}/${item.sectorIndex}`);
      contained++;
    }
    if (row.mustMiss) { if (count !== 0) throw Error('Known outward miss became candidate'); misses++; }
  });
  if (!contained || !candidates || !misses || !unknown) throw Error('Nondiscriminating corpus');
  return { status: 'PASS', rows: expected.length, containedCpuIntervals: contained, candidates, misses, unknown,
    scope: 'Actual curved hierarchy candidate containment, not terrain roots, full shader compilation, ordinary image or FPS.' };
}

export async function executePlanetSectorCoverFixture(directory, executor, { omitQuery = false } = {}) {
  if (!isAbsolute(executor)) throw Error('Absolute GPU executor required');
  const dir = resolve(directory), data = createPlanetSectorCoverGpuFixture({ omitQuery });
  const paths = ['bank.bin', 'rays.bin', 'fixture.json', 'reference.json'];
  async function inputs() {
    const bytes = [];
    for (const name of paths) bytes.push(await readFile(join(dir, name)));
    if (!bytes[0].equals(data.bank) || !bytes[1].equals(data.rays)
      || !isDeepStrictEqual(JSON.parse(bytes[2]), data.fixture) || !isDeepStrictEqual(JSON.parse(bytes[3]), data.reference)) throw Error('Stale fixture inputs');
    return Object.fromEntries(paths.map((name, i) => [name, sha(bytes[i])]));
  }
  const before = await inputs(), executableHash = sha(await readFile(executor)), nonce = randomUUID();
  const reportPath = join(dir, `run-${nonce}.json`), started = new Date().toISOString();
  const result = spawnSync(executor, [join(dir, 'fixture.json'), reportPath], { windowsHide: true, timeout: 120000, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw Error(`GPU child failed without retry: ${result.error ?? result.stderr ?? result.status}`);
  if (!isDeepStrictEqual(before, await inputs()) || executableHash !== sha(await readFile(executor))) throw Error('Inputs/executor changed during GPU run');
  const reportBytes = await readFile(reportPath);
  const receipt = { schema: 1, nonce, report: reportPath, started, finished: new Date().toISOString(),
    executor, executorSHA256: executableHash, inputSHA256: before, reportSHA256: sha(reportBytes) };
  await writeFile(reportPath + '.execution.json', JSON.stringify(receipt, null, 2));
  return { reportPath, receipt };
}

export async function verifyPlanetSectorCoverExecution(directory, reportPath, data) {
  const dir = resolve(directory), path = resolve(reportPath);
  const receipt = JSON.parse(await readFile(path + '.execution.json'));
  if (receipt.schema !== 1 || receipt.report !== path || !isAbsolute(receipt.executor)
    || !/^[0-9a-f-]{36}$/.test(receipt.nonce) || !path.endsWith(`run-${receipt.nonce}.json`)) throw Error('GPU execution receipt identity');
  const reportBytes = await readFile(path);
  if (sha(reportBytes) !== receipt.reportSHA256) throw Error('GPU report changed after execution');
  for (const name of ['bank.bin', 'rays.bin', 'fixture.json', 'reference.json']) {
    const bytes = await readFile(join(dir, name));
    if (sha(bytes) !== receipt.inputSHA256[name]) throw Error('GPU execution input hash mismatch');
    const exact = name === 'bank.bin' ? bytes.equals(data.bank) : name === 'rays.bin' ? bytes.equals(data.rays)
      : isDeepStrictEqual(JSON.parse(bytes), name === 'fixture.json' ? data.fixture : data.reference);
    if (!exact) throw Error('GPU execution belongs to a different regenerated fixture');
  }
  if (sha(await readFile(receipt.executor)) !== receipt.executorSHA256) throw Error('GPU executor changed');
  return verifyPlanetSectorCoverGpuReport(JSON.parse(reportBytes), data.reference);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, directory, reportPath, ...extra] = process.argv.slice(2), omitQuery = mode?.endsWith('-omitted');
  if (!directory || extra.length || !['generate', 'generate-omitted', 'verify', 'verify-omitted', 'run', 'run-omitted'].includes(mode)) throw Error('Expected mode directory [report-or-executor]');
  const data = createPlanetSectorCoverGpuFixture({ omitQuery }), dir = resolve(directory);
  if (mode.startsWith('generate')) {
    await mkdir(dir, { recursive: true });
    for (const name of ['bank', 'rays']) await writeFile(join(dir, name + '.bin'), data[name]);
    await writeFile(join(dir, 'fixture.json'), JSON.stringify(data.fixture));
    await writeFile(join(dir, 'reference.json'), JSON.stringify(data.reference, null, 2));
    console.log(JSON.stringify({ rows: data.reference.expected.length, bankBytes: data.bank.length, codeBytes: data.fixture.code.length }));
  } else if (mode.startsWith('run')) {
    console.log(JSON.stringify(await executePlanetSectorCoverFixture(dir, reportPath, { omitQuery })));
  } else {
    for (const name of ['bank', 'rays']) if (!(await readFile(join(dir, name + '.bin'))).equals(data[name])) throw Error('Stale fixture bytes');
    for (const [name, value] of [['fixture', data.fixture], ['reference', data.reference]]) if (!isDeepStrictEqual(JSON.parse(await readFile(join(dir, name + '.json'))), value)) throw Error('Stale fixture/reference');
    console.log(JSON.stringify(await verifyPlanetSectorCoverExecution(dir, reportPath, data)));
  }
}
