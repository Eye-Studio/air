import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalTransportAov } from '../shaders/webgpu/optical-transport-aov.mjs';

const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-transport-aov-20261108/', import.meta.url));
const load = name => archive.readArtifact(name);
const report = JSON.parse(await load('report.json'));
const tiles = JSON.parse(await load('tiles.json'));
const W = 512, H = 320, STEP = 8, STRIDE = 512, PROBES = W * H / 64;
const roles = ['specular', 'glossy'];
const sha = b => createHash('sha256').update(b).digest('hex');
const text = b => b.toString().replaceAll('\r\n', '\n');

test('every retained artifact and report pin authenticates; source pins are current and owners retire', async () => {
  for (const name of Object.keys(archive.index.artifacts)) await load(name);
  for (const [name, pin] of Object.entries(report.pins)) {
    const raw = await load(name);
    assert.equal(raw.length, pin.bytes, name); assert.equal(sha(raw), pin.sha256, name);
    for (const key of ['bytes', 'sha256', 'storedBytes', 'storedSha256'])
      assert.equal(archive.index.artifacts[name][key], pin[key], `${name}/${key}`);
    if (name.startsWith('source-')) {
      const path = name.slice(7, -4).replaceAll('__', '/');
      assert.equal(text(raw), text(await readFile(new URL('../' + path, import.meta.url))), path);
    }
  }
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.width, W); assert.equal(report.height, H);
  assert.equal(report.sampleStep, STEP); assert.equal(report.probeStride, STRIDE);
  for (const key of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[key], false);
  assert.match(report.scope, /not optical-depth assignment/);
  assert.equal(report.hostAfter.resources, 0); assert.equal(report.hostAfter.transport.recordBytes, 0);
  assert.equal(report.hostAfter.inputs.bytes, 0); assert.equal(report.hostAfter.pose.bytes, 0);
  assert.equal(report.transportAfter.recordBytes, 0);
  for (const status of [report.hostAfter.transport, report.transportAfter]) {
    assert.equal(status.failure, null);
    for (const key of ['ioBundles', 'opticalBundles', 'tileEntries', 'recordGroups']) assert.equal(status.bindingCache[key], 0);
  }
});

test('executed step1/step8 modules and packet schemas match the current factories exactly', async () => {
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
    cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
  for (const role of roles) for (const sampleStep of [1, 8]) {
    const aov = createOpticalTransportAov({ h, params, role, sampleStep });
    assert.equal((await load(`${role}-step${sampleStep}.wgsl`)).toString(), aov.code);
    assert.deepEqual(JSON.parse(await load(`${role}-step${sampleStep}-manifest.json`)), aov.manifest);
    assert.equal(aov.manifest.pathDistanceIsOpticalDepth, false);
    assert.equal(aov.manifest.fullHitExport, false);
  }
});

test('tile-local chunks cover the view once and six phases have the intended camera/sample identities', () => {
  const covered = new Uint8Array(PROBES); let offset = 0;
  for (const { tile: [x, y, w, h], probes, offset: at } of tiles) {
    assert.equal(at, offset); assert.equal(probes, Math.ceil(w / STEP) * Math.ceil(h / STEP));
    assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && w <= 128 && h <= 128 && x + w <= W && y + h <= H);
    for (let yy = y; yy < y + h; yy += STEP) for (let xx = x; xx < x + w; xx += STEP) {
      const p = yy / STEP * (W / STEP) + xx / STEP; assert.equal(covered[p], 0); covered[p] = 1;
    }
    offset += probes * STRIDE;
  }
  assert.equal(offset, PROBES * STRIDE); assert.ok(covered.every(v => v === 1));
  assert.deepEqual(report.records.map(r => [r.cameraCase, r.frame, r.phase, r.sampleIndex, r.center]),
    ['authored', 'downward'].flatMap(c => [['center', 0, true], ['sample0', 0, false], ['sample31', 31, false]]
      .map(([phase, sample, center]) => [c, c === 'authored' ? 16 : 64, phase, sample, center])));
});

for (const record of report.records) test(`${record.cameraCase}/${record.phase}: raw paths recompose HDR, preserve inputs and match primary probes`, async () => {
  const stem = `${record.cameraCase}-${record.phase}`, primary = await load(`${stem}-primary-probes.bin`);
  assert.equal(primary.length, PROBES * 32);
  const specular = await load(`${stem}-specular-before.bin`);
  for (const role of roles) {
    const aov = await load(`${stem}-${role}-aov.bin`), before = await load(`${stem}-${role}-before.bin`), after = await load(`${stem}-${role}-after.bin`);
    const stats = record.roles.find(r => r.role === role);
    assert.equal(aov.length, PROBES * STRIDE); assert.equal(before.length, W * H * 8); assert.deepEqual(after, before);
    assert.equal(sha(before), stats.beforeSha256); assert.equal(sha(after), stats.afterSha256);
    let active = 0, applied = 0, multiple = 0, maxComposeError = 0, maxOutputError = 0;
    for (const work of tiles) for (let q = 0; q < work.probes; q++) {
      const columns = Math.ceil(work.tile[2] / STEP), x = work.tile[0] + q % columns * STEP + 4;
      const y = work.tile[1] + Math.floor(q / columns) * STEP + 4, pixel = y * W + x;
      const at = work.offset + q * STRIDE, p = at / STRIDE * 32;
      const f = (row, c) => aov.readFloatLE(at + row * 16 + c * 4);
      for (let i = 0; i < 128; i++) assert.ok(Number.isFinite(aov.readFloatLE(at + i * 4)));
      const count = f(0, 3), mix = f(3, 3);
      assert.ok(Number.isInteger(count) && count >= 0 && count <= 6); assert.ok(mix >= 0 && mix <= 1);
      assert.ok([0, 1].includes(f(0, 0))); assert.ok([0, 1].includes(f(0, 2)));
      if (f(0, 0) === 0) { assert.ok(aov.subarray(at + 16, at + STRIDE).every(v => v === 0)); continue; }
      active++; applied += f(0, 2); multiple += count > 1;
      for (let c = 0; c < 4; c++) assert.equal(f(1, c), primary.readFloatLE(p + c * 4));
      assert.equal(f(2, 3), decodeHalf(primary.readUInt16LE(p + 16)));
      assert.equal(f(5, 3), decodeHalf(primary.readUInt16LE(p + 20)));
      assert.equal(f(6, 3), decodeHalf(primary.readUInt16LE(p + 22)));
      if (!f(0, 2)) { assert.equal(count, 0); assert.equal(mix, 0); }
      if (role === 'specular' && f(0, 2)) assert.equal(count, 1);
      const sums = [0, 0, 0]; let totalWeight = 0;
      for (let i = 0; i < 6; i++) {
        const row = 8 + i * 4;
        if (i >= count) { assert.ok(aov.subarray(at + row * 16, at + (row + 4) * 16).every(v => v === 0)); continue; }
        const weight = f(row, 3); assert.ok(weight >= 0); totalWeight += weight;
        for (let c = 0; c < 3; c++) sums[c] += f(row, c) * weight;
      }
      for (let c = 0; c < 3; c++) {
        const input = role === 'specular' ? decodeHalf(primary.readUInt16LE(p + 24 + c * 2)) : decodeHalf(specular.readUInt16LE(pixel * 8 + c * 2));
        assert.equal(f(4, c), input);
        const expected = input * (1 - mix) + sums[c] / Math.max(totalWeight, .001) * mix;
        const err = Math.abs(expected - f(5, c)); maxComposeError = Math.max(maxComposeError, err);
        assert.ok(err <= 2e-5 + Math.abs(expected) * 3e-6);
        const outputError = Math.abs(decodeHalf(after.readUInt16LE(pixel * 8 + c * 2)) - f(5, c));
        maxOutputError = Math.max(maxOutputError, outputError); assert.ok(outputError <= 2e-7 + Math.abs(f(5, c)) * .001);
      }
    }
    assert.deepEqual({ active, applied, multiple, maxComposeError, maxOutputError },
      Object.fromEntries(['active', 'applied', 'multiple', 'maxComposeError', 'maxOutputError'].map(k => [k, stats[k]])));
  }
});

test('default step1 agrees byte-exact with step8 at shared samples; live paths exist across capture, not every view', async () => {
  for (const role of roles) {
    const dense = await load(`authored-center-${role}-dense-tile.bin`), sparse = await load(`authored-center-${role}-aov.bin`);
    assert.equal(dense.length, 128 * 128 * STRIDE);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const d = ((y * 8 + 4) * 128 + x * 8 + 4) * STRIDE, s = (y * 16 + x) * STRIDE;
      assert.deepEqual(dense.subarray(d, d + STRIDE), sparse.subarray(s, s + STRIDE));
    }
    assert.ok(report.records.some(r => r.roles.find(s => s.role === role).applied > 0));
  }
  assert.ok(report.records.some(r => r.roles.find(s => s.role === 'glossy').multiple > 0));
  for (const r of report.records.filter(r => r.cameraCase === 'downward'))
    assert.equal(r.roles.find(s => s.role === 'glossy').applied, 0);
  // Only the first authored center tile has dense step1 retention. Path normals,
  // distances and colors are diagnostics, not a complete Hit or optical depth.
});
