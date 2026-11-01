import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createCubeSphereSector, intersectCubeSphereSector, packCubeSphereSectorView } from '../engine/geometry/cube-sphere-sector.mjs';
import { createCubeSphereSectorWGSL } from '../shaders/webgpu/cube-sphere-sector.mjs';
import { COMPLETION, CPU_TOLERANCE, SECTOR_BYTES, RAY_BYTES,
  createCubeSphereSectorGpuCases, createCubeSphereSectorGpuFixture,
  verifyCubeSphereSectorGpuReport, writeCubeSphereSectorGpuFixture, validateCubeSphereSectorGpuFixture,
} from '../tools/cube-sphere-sector-gpu-fixture.mjs';

// Use production sources for assembly/packing, without compiling or executing GPU code.
const packSector = packCubeSphereSectorView;
const options = { wgsl: createCubeSphereSectorWGSL(), packSector };
const bits = value => { const b = Buffer.alloc(4); b.writeFloatLE(value); return b.readUInt32LE(); };
function reportFor(reference, { allMiss = false } = {}) {
  return { schema: 1, status: 'PASS', errors: [], completionRecords: reference.rows.length,
    words: reference.rows.flatMap(row => [bits(row.minT), bits(row.maxT),
      allMiss || row.mustMiss ? 0 : row.mustInterval ? 1 : 2, COMPLETION]) };
}

test('schema1 descriptors and binary sizes match 192B sectors, 48B rays, 16B outputs', async () => {
  const fixture = await createCubeSphereSectorGpuFixture(options);
  const { descriptor: d, reference, sectors, rays } = fixture;
  const n = reference.rows.length;
  assert.equal(d.schema, 1);
  assert.equal(sectors.length, n * SECTOR_BYTES);
  assert.equal(rays.length, n * RAY_BYTES);
  assert.equal(d.outputBytes, n * 16);
  assert.deepEqual(d.dispatch, [Math.ceil(n / 64), 1, 1]);
  assert.deepEqual(d.completion, { strideWords: 4, offsetWords: 3, value: COMPLETION });
  assert.deepEqual(d.groups, [[{ binding: 0, buffer: 'sectors' },
    { binding: 1, buffer: 'rays' }, { binding: 2, buffer: 'output' }]]);
  assert.deepEqual(d.buffers, [{ id: 'sectors', path: 'sectors.bin', kind: 'storage' },
    { id: 'rays', path: 'rays.bin', kind: 'storage' }, { id: 'output', size: n * 16, kind: 'storage' }]);
  for (let i = 0; i < n; i++) {
    assert.equal(rays.readUInt32LE(i * RAY_BYTES + 32), i);
    assert.equal(rays.readUInt32LE(i * RAY_BYTES + 36), 0);
    assert.equal(rays.readUInt32LE(i * RAY_BYTES + 40), 0);
    assert.equal(rays.readUInt32LE(i * RAY_BYTES + 44), 0);
  }
  assert.match(d.code, /@workgroup_size\(64\)/);
  assert.match(d.code, /intersectCubeSphereSectorGpu\(sector, ray.originMinT.xyz/);
  assert.match(d.code, /address: vec4u/);
  assert.match(d.code, /sectors\[ray.address.x\]/);
  assert.doesNotMatch(d.code, /\bmeta\s*:|\bray\.meta\b/);
  assert.equal(reference.cpuTolerance, CPU_TOLERANCE);
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('full positive and omitted wrappers pass Naga; reserved-field regression fails', {
  skip: !process.env.AIR_WGSL_VALIDATOR && !existsSync(validator) ? 'Set AIR_WGSL_VALIDATOR to an existing Naga stdin helper; no build or GPU execution' : false,
}, async () => {
  for (const omitQuery of [false, true]) {
    const { descriptor } = await createCubeSphereSectorGpuFixture({ omitQuery });
    assert.doesNotMatch(descriptor.code, /\bmeta\s*:|\bray\.meta\b/);
    const validate = code => spawnSync(validator, [], { input: code, encoding: 'utf8',
      timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
    const valid = validate(descriptor.code);
    assert.ifError(valid.error);
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);
    assert.match(valid.stdout, /PASS Naga/);
    const reserved = validate(descriptor.code.replaceAll('address', 'meta'));
    assert.ifError(reserved.error);
    assert.notEqual(reserved.status, 0, 'Naga must reject the original reserved-field wrapper');
    assert.match(reserved.stderr, /reserved|keyword/i);
  }
});

test('corpus has all faces, exact deep-edge hits, two shell intervals and discriminating misses', async () => {
  const cases = createCubeSphereSectorGpuCases();
  const { reference } = await createCubeSphereSectorGpuFixture(options);
  assert.equal(new Set(cases.map(c => c.sector.cell.face)).size, 6);
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const row = reference.rows.find(r => r.name === `${face}-deep-edge-30`);
    assert.ok(row.intervals.length > 0);
    assert.equal(row.intervals[0][0], 0);
  }
  for (const name of ['two-shell-intervals-nonunit', 'two-shell-intervals-clipped']) {
    assert.equal(reference.rows.find(r => r.name === name).intervals.length, 2);
  }
  const planar = reference.rows.find(r => r.name === 'planar-21km-witness');
  assert.equal(planar.intervals.length, 1);
  assert.ok(Math.abs(planar.intervals[0][0] - 1000) < 0.001);
  const witness = cases.find(c => c.name === 'planar-21km-witness');
  assert.equal(witness.sector.cell.face, 'nz');
  assert.equal(witness.sector.cell.level, 8);
  assert.equal(witness.sector.minimumHeight, 0);
  assert.equal(witness.sector.maximumHeight, 0);
  const lat = -2.3777278055135604 * Math.PI / 180;
  const lon = 177.62022210589387 * Math.PI / 180;
  const d = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  assert.deepEqual(witness.direction, d.map(v => -v));
  assert.deepEqual(witness.camera, { x: d[0] * 6372000, y: d[1] * 6372000, z: d[2] * 6372000 });
  assert.ok(reference.rows.filter(r => r.mustMiss).every(r => r.intervals.length === 0));
  const angular = cases.find(c => c.name === 'angular-miss-inside-curved-AABB');
  for (const [i, axis] of ['x', 'y', 'z'].entries()) {
    assert.ok(angular.origin[i] > angular.sector.bounds.min[axis]);
    assert.ok(angular.origin[i] < angular.sector.bounds.max[axis]);
  }
  const near = reference.rows.find(r => r.name === 'near-Earth-camera');
  const translated = reference.rows.find(r => r.name === 'translated-1e12-camera-subtraction');
  assert.deepEqual(near.intervals, translated.intervals);
});

test('off-axis level30 interiors retain distinct intercepts despite collapsed f32 normals', async () => {
  const cases = createCubeSphereSectorGpuCases();
  const { sectors, rays, reference } = await createCubeSphereSectorGpuFixture();
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const i = cases.findIndex(c => c.name === `${face}-off-axis-interior-30`);
    assert.deepEqual(cases[i].sector.cell, { face, level: 30, x: 712345678, y: 612345678 });
    assert.equal(reference.rows[i].mustInterval, true);
    assert.ok(reference.rows[i].intervals.length > 0);
    assert.equal(reference.rows[i].intervals[0][0], 0);
    const f = index => sectors.readFloatLE(i * SECTOR_BYTES + index * 4);
    for (let axis = 0; axis < 3; axis++) assert.equal(f(8 + axis) + f(12 + axis), 0);
    assert.notEqual(f(11) + f(15), 0, 'translated plane intercepts must not collapse');
    const rd = [4, 5, 6].map(j => rays.readFloatLE(i * RAY_BYTES + j * 4));
    assert.ok(Math.abs(Math.hypot(...rd) - 2.5) < 1e-6);
  }
  const i = cases.findIndex(c => c.name === 'translated-1e12-sub-mm-ray-offsets');
  const row = reference.rows[i];
  assert.equal(row.mustInterval, true);
  assert.deepEqual(row.bodyOrigin, [Math.fround(0.00001), Math.fround(-0.00002), 6372000 + Math.fround(0.00003)]);
  assert.ok(row.intervals.length > 0);
});

test('oracle decodes f32 bytes before body-relative reconstruction, without adding tiny world offsets', async () => {
  const sector = createCubeSphereSector({ cell: { face: 'pz', level: 0, x: 0, y: 0 },
    radius: 6371000, minimumHeight: -1, maximumHeight: 1 });
  const c = { name: 'small-offset', sector, camera: { x: 1e12, y: -1e12, z: 1e12 + 6372000 },
    bodyCenter: { x: 1e12, y: -1e12, z: 1e12 }, origin: [0.00001, 0.00002, 0.00003],
    direction: [0.00000001, 0, -1.23456789], minT: 0.00001, maxT: 2000.1234567, mustMiss: false };
  let packOptions;
  const fixture = await createCubeSphereSectorGpuFixture({ ...options, cases: [c],
    packSector: (s, o) => { assert.equal(s, sector); packOptions = o; return packSector(s, o); } });
  assert.deepEqual(packOptions, { camera: c.camera, bodyCenter: c.bodyCenter });
  const [row] = fixture.reference.rows;
  assert.equal(row.bodyOrigin[0], Math.fround(c.origin[0]));
  assert.equal(row.bodyOrigin[2], 6372000 + Math.fround(c.origin[2]));
  assert.notEqual(row.bodyOrigin[2], (c.camera.z + Math.fround(c.origin[2])) - c.bodyCenter.z);
  const [x, y, z] = row.bodyOrigin;
  const [dx, dy, dz] = row.direction;
  assert.deepEqual(row.intervals, intersectCubeSphereSector(sector, {
    origin: { x, y, z }, direction: { x: dx, y: dy, z: dz }, minT: row.minT, maxT: row.maxT }));
  assert.equal(row.direction[2], Math.fround(c.direction[2]));
});

test('finite full-range UNKNOWN where allowed and hulls containing both shell intervals pass', async () => {
  const { reference } = await createCubeSphereSectorGpuFixture(options);
  const report = reportFor(reference);
  assert.equal(verifyCubeSphereSectorGpuReport(report, reference).ok, true);
  const i = reference.rows.findIndex(r => r.name === 'two-shell-intervals-nonunit');
  const row = reference.rows[i];
  assert.equal(row.intervals.length, 2);
  report.words.splice(i * 4, 4, bits(1.5), bits(4.5), 1, COMPLETION);
  assert.equal(verifyCubeSphereSectorGpuReport(report, reference).ok, true);
  report.words[i * 4 + 1] = bits(3);
  assert.match(verifyCubeSphereSectorGpuReport(report, reference).errors.join('\n'), /not contained/);
});

test('marker-completing allMISS omission fails numerics with active sector tag binding', async () => {
  const { reference, descriptor } = await createCubeSphereSectorGpuFixture({ ...options, omitQuery: true });
  assert.match(descriptor.code, /bitcast<u32>\(sector.boundsMin.w\)/);
  assert.match(descriptor.code, /select\(2u, 0u, tag == bitcast<u32>\(1.0\)\)/);
  assert.doesNotMatch(descriptor.code, /let result = intersectCubeSphereSectorGpu/);
  const control = reportFor(reference, { allMiss: true });
  const result = verifyCubeSphereSectorGpuReport(control, reference);
  assert.equal(result.ok, false);
  assert.ok(result.errors.length > 0);
  assert.ok(result.errors.every(e => e.includes('MISS omitted CPU interval') || e.includes('must return UNKNOWN')
    || e.includes('must return INTERVAL')));
});

test('marker-completing allUNKNOWN cannot replace valid simple radial INTERVAL results', async () => {
  const { reference } = await createCubeSphereSectorGpuFixture();
  assert.equal(reference.rows.filter(row => row.mustInterval).length, 15);
  assert.ok(reference.rows.filter(row => row.mustInterval).every(row => row.intervals.length > 0));
  const report = reportFor(reference);
  for (let i = 0; i < reference.rows.length; i++) report.words[i * 4 + 2] = 2;
  const result = verifyCubeSphereSectorGpuReport(report, reference);
  assert.equal(result.ok, false);
  assert.equal(result.errors.filter(e => e.includes('must return INTERVAL')).length, 15);
  // Isolate the anti-vacuity gate from the separate mustMISS requirement.
  for (let i = 0; i < reference.rows.length; i++) {
    if (reference.rows[i].mustMiss) report.words[i * 4 + 2] = 0;
  }
  const isolated = verifyCubeSphereSectorGpuReport(report, reference);
  assert.equal(isolated.ok, false);
  assert.ok(isolated.errors.every(e => e.includes('must return INTERVAL')));
});

test('malformed tag, NaN and late negative error require UNKNOWN even before geometric miss', async () => {
  const cases = createCubeSphereSectorGpuCases();
  const { sectors, reference } = await createCubeSphereSectorGpuFixture();
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    if (!c.malformed) continue;
    assert.equal(reference.rows[i].mustUnknown, true);
    if (c.malformed === 'tag') assert.equal(sectors.readFloatLE(i * SECTOR_BYTES + 12), 0);
    if (c.malformed === 'nan') assert.ok(Number.isNaN(sectors.readFloatLE(i * SECTOR_BYTES + 108)));
    if (c.malformed === 'negative-error') assert.equal(sectors.readFloatLE(i * SECTOR_BYTES + 188), -1);
    if (c.name.endsWith('-far')) assert.equal(reference.rows[i].intervals.length, 0);
    const report = reportFor(reference);
    report.words[i * 4 + 2] = 0;
    assert.match(verifyCubeSphereSectorGpuReport(report, reference).errors.join('\n'), /must return UNKNOWN/);
    report.words[i * 4 + 2] = 1;
    assert.match(verifyCubeSphereSectorGpuReport(report, reference).errors.join('\n'), /must return UNKNOWN/);
  }
});

test('verifier rejects report errors, incomplete/poisoned output, bad status and invalid ranges', async () => {
  const { reference } = await createCubeSphereSectorGpuFixture(options);
  const change = mutate => { const report = reportFor(reference); mutate(report);
    assert.equal(verifyCubeSphereSectorGpuReport(report, reference).ok, false); };
  change(r => { r.status = 'FAIL'; });
  change(r => { r.errors.push('validation error'); });
  change(r => { delete r.errors; });
  change(r => { r.words.pop(); });
  change(r => { r.completionRecords--; });
  change(r => { r.words[3] = 0xa5a5a5a5; });
  change(r => { r.words[2] = 3; });
  change(r => { r.words[0] = bits(NaN); });
  change(r => { r.words[1] = bits(Infinity); });
  change(r => { r.words[0] = bits(100); r.words[1] = bits(1); });
  change(r => { r.words[0] = bits(-1); });
  change(r => { r.words[1] = bits(reference.rows[0].maxT * 2); });
  change(r => { const i = reference.rows.findIndex(row => !row.mustInterval && !row.mustMiss && !row.mustUnknown);
    r.words[i * 4] = bits(reference.rows[i].minT + 1); }); // UNKNOWN must preserve the full range.
  change(r => { const i = reference.rows.findIndex(row => row.mustMiss); r.words[i * 4 + 2] = 2; });
  assert.equal(verifyCubeSphereSectorGpuReport(reportFor(reference), { rows: [] }).ok, false);
});

test('staging writes same-directory bounded native inputs without running a GPU', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'air-sector-fixture-'));
  try {
    const fixture = await writeCubeSphereSectorGpuFixture(directory, options);
    assert.deepEqual((await readdir(directory)).sort(), ['fixture.json', 'rays.bin', 'reference.json', 'sectors.bin']);
    assert.deepEqual(await readFile(path.join(directory, 'rays.bin')), fixture.rays);
    assert.deepEqual(await readFile(path.join(directory, 'sectors.bin')), fixture.sectors);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'fixture.json'), 'utf8')), fixture.descriptor);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('regenerated built-in validation rejects descriptor/reference/input tampering within bounded files', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'air-sector-tamper-'));
  try {
    const fixture = await writeCubeSphereSectorGpuFixture(directory);
    const validated = await validateCubeSphereSectorGpuFixture(directory);
    assert.deepEqual(validated.descriptor, fixture.descriptor);
    assert.deepEqual(validated.reference, fixture.reference);
    const originals = {};
    for (const name of ['fixture.json', 'reference.json', 'sectors.bin', 'rays.bin']) {
      originals[name] = await readFile(path.join(directory, name));
    }
    async function tamper(name, mutate, message) {
      const replacement = mutate(Buffer.from(originals[name]));
      await writeFile(path.join(directory, name), replacement);
      try { await assert.rejects(validateCubeSphereSectorGpuFixture(directory), message); }
      finally { await writeFile(path.join(directory, name), originals[name]); }
    }
    const jsonMutation = mutate => bytes => {
      const value = JSON.parse(bytes.toString('utf8'));
      mutate(value);
      return JSON.stringify(value);
    };
    for (const mutate of [
      d => { d.code += '\n// tampered'; },
      d => { d.dispatch[0]++; },
      d => { d.buffers.push({ id: 'extra', size: 16, kind: 'storage' }); },
      d => { d.buffers[0].path = '../sectors.bin'; },
      d => { d.groups[0][0].binding = 3; },
      d => { d.unexpected = true; },
    ]) await tamper('fixture.json', jsonMutation(mutate), /fixture.json: current built-in fixture mismatch/);
    for (const mutate of [
      r => { r.rows[0].intervals = []; },
      r => { r.rows[0].mustInterval = false; },
      r => { r.cpuTolerance = '1e10'; },
      r => { r.rows.pop(); },
    ]) await tamper('reference.json', jsonMutation(mutate), /reference.json: current built-in fixture mismatch/);
    for (const name of ['sectors.bin', 'rays.bin']) {
      await tamper(name, b => { b[0] ^= 1; return b; }, /byte mismatch/);
      await tamper(name, b => b.subarray(0, b.length - 4), /byte mismatch/);
      await tamper(name, b => Buffer.concat([b, Buffer.alloc(4)]), /file byte budget/);
    }
    await tamper('reference.json', () => '{', /invalid JSON/);
    await tamper('fixture.json', b => Buffer.concat([b, Buffer.alloc(8192, 32)]), /file byte budget/);
    // Parsed JSON comparison accepts formatting/key order, never semantic changes.
    await writeFile(path.join(directory, 'fixture.json'), JSON.stringify(fixture.descriptor));
    await validateCubeSphereSectorGpuFixture(directory);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('omitted-query evidence requires explicit validation mode and still fails the numerical gate', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'air-sector-omitted-'));
  try {
    await writeCubeSphereSectorGpuFixture(directory, { omitQuery: true });
    await assert.rejects(validateCubeSphereSectorGpuFixture(directory), /fixture.json: current built-in fixture mismatch/);
    const { reference } = await validateCubeSphereSectorGpuFixture(directory, { omitQuery: true });
    assert.equal(verifyCubeSphereSectorGpuReport(reportFor(reference, { allMiss: true }), reference).ok, false);
    await writeCubeSphereSectorGpuFixture(directory);
    await assert.rejects(validateCubeSphereSectorGpuFixture(directory, { omitQuery: true }), /fixture.json: current built-in fixture mismatch/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('rejects invalid pack sizes, missing hit discriminators and unbounded corpora', async () => {
  await assert.rejects(createCubeSphereSectorGpuFixture({ ...options, packSector: () => new Float32Array(47) }), /48 finite/);
  await assert.rejects(createCubeSphereSectorGpuFixture({ ...options, packSector: () => new Float32Array(48).fill(NaN) }), /48 finite/);
  await assert.rejects(createCubeSphereSectorGpuFixture({ ...options, cases: [] }), /budget/);
  await assert.rejects(createCubeSphereSectorGpuFixture({ ...options, cases: Array(4097) }), /budget/);
  const miss = createCubeSphereSectorGpuCases().filter(c => c.mustMiss);
  await assert.rejects(createCubeSphereSectorGpuFixture({ ...options, cases: miss }), /real-hit/);
});
