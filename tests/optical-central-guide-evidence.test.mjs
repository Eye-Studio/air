// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalCentralGuide } from '../shaders/webgpu/optical-central-guide.mjs';
import { createOpticalTemporalResolveWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { createOpticalGuideNormalWGSL } from '../shaders/webgpu/optical-guide-normal.mjs';
import { previousCharacterPoint, motionHalfStep } from '../tools/optical-motion-reference.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { opticalFrameScene as scene } from '../tools/aperture-frame-reference.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/optical-central-guide-normal-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex'), normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const pin = index[kind][name]; assert.ok(pin, name); const stored = await readFile(new URL(pin.file, root));
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;
const f32 = b => Float32Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));

test('entry-v0 historical: central-guide source/GPU receipts and four native modules authenticate', async () => {
  assert.equal(index.mode, 'central-guide');
  for (const kind of ['artifacts', 'nativeArtifacts']) for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(sha(saved), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), saved);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts')); assert.equal(native.records.length, 4);
  assert.equal(native.nagaValidated, true); assert.equal(native.runtimeActivated, false); assert.equal(native.gpuExecuted, false);
  for (const r of native.records) { assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); assert.equal(r.validation.exitCode, 0); }
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  assert.equal(normalize(createOpticalCentralGuide({ h, params })), normalize(await load('central-guide.wgsl')));
  assert.equal(normalize(createOpticalTemporalResolveWGSL()), normalize(await load('temporal-resolve.wgsl')));
  assert.equal(normalize(createOpticalGuideNormalWGSL()), normalize(await load('guide-normal.wgsl')));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  for (const k of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[k], false);
});

test('entry-v0 historical: actual F16 normal history ignores planetary-scale Hit0 distance in its alpha lane', async () => {
  const packed = await load('guide-normal-far-control.bin');
  for (let i = 0; i < W * H; i++) {
    assert.equal(packed.readUInt16LE(i * 8 + 6), 0);
    for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(decodeHalf(packed.readUInt16LE(i * 8 + c * 2))));
  }
});

test('entry-v0 historical: all actual central outputs are seed-invariant and differ from real sampled visibility', async () => {
  for (let i = 0; i < 6; i++) assert.deepEqual(await load(`static-hit${i}.bin`), await load(`seed-hit${i}.bin`));
  const sampled = await load('input-static-hit0.bin'), center = await load('static-hit0.bin'); let differences = 0;
  for (let i = 0; i < W * H; i++) differences += +(sampled.readFloatLE(i * 16 + 12) !== center.readFloatLE(i * 16 + 12));
  assert.equal(differences, report.sampledDepthDifferences); assert.ok(differences > 100);
  for (const c of report.receipts) {
    const lens = await load(`${c.id}-hit3.bin`), guide = await load(`${c.id}-hit5.bin`), material = await load(`${c.id}-hit2.bin`), hit = await load(`${c.id}-hit0.bin`);
    for (let i = 0; i < W * H; i++) {
      assert.equal(lens.readUInt32LE(i * 8 + 4), 0);
      const actor = !!(Math.round(decodeHalf(material.readUInt16LE(i * 8 + 4))) & 2), sphereId = decodeHalf(material.readUInt16LE(i * 8 + 6)), depth = hit.readFloatLE(i * 16 + 12);
      assert.equal(guide.readFloatLE(i * 16 + 12), depth <= 0 ? 0 : actor ? 1 : sphereId >= 0 ? 3 + sphereId : 2);
      if (c.id === 'disabled' || c.id === 'bad-topology' && actor) assert.equal(guide.readFloatLE(i * 16 + 4), 0);
    }
  }
  assert.equal(report.receipts.find(c => c.id === 'bad-topology').invalid, 386);
  assert.equal(report.receipts.find(c => c.id === 'disabled').invalid, W * H);
});

test('entry-v0 historical: actual full indexed previous-pose correspondence and CPU projection rows remain reproducible', async () => {
  const positions = f32(await load('input-current-positions.bin')), priorPositions = f32(await load('input-previous-positions.bin'));
  const ib = await load('input-indices.bin'), indices = Uint32Array.from({ length: ib.length / 4 }, (_, i) => ib.readUInt32LE(i * 4)), uvs = f32(await load('input-uv.bin'));
  const current = { positions, indices, uvs }, previous = { positions: priorPositions, indices, uvs };
  assert.equal(indices.length / 3, 94800);
  const rows = JSON.parse(await load('reference-rows.json')); assert.equal(rows.length, 320);
  const guides = new Map(), motions = new Map(), uniforms = new Map();
  for (const c of new Set(rows.map(r => r.case))) {
    guides.set(c, await load(`${c}-hit5.bin`)); motions.set(c, await load(`${c}-hit4.bin`)); uniforms.set(c, await load(`${c}-uniform.bin`));
  }
  for (const row of rows) {
    const g = guides.get(row.case), m = motions.get(row.case), at = row.pixel * 16;
    assert.deepEqual(Array.from({ length: 4 }, (_, k) => g.readFloatLE(at + k * 4)), row.guide);
    assert.ok(Math.abs(row.guide[0] - row.expectedDepth) < .0001 && Math.abs(row.guide[1] - row.expectedPreviousDepth) < .0001 && Math.abs(row.guide[2] - row.coc) < .0001);
    for (let k = 0; k < 2; k++) assert.ok(Math.abs(decodeHalf(m.readUInt16LE(row.pixel * 8 + k * 2)) - row.expectedMotion[k]) <= .002 + motionHalfStep(row.expectedMotion[k]));
    if (row.character) {
      const ray = cameraRay(row.pixel % W, Math.floor(row.pixel / W), [0, 0], scene);
      const prior = previousCharacterPoint(current, row.case === 'animated' ? previous : current, ray.origin, ray.direction); assert.ok(prior);
      const u = uniforms.get(row.case);
      const expected = prior.point.reduce((sum, v, k) => sum + (v - u.readFloatLE(432 + k * 4)) * u.readFloatLE(448 + k * 4), 0);
      // Retained oracle uses F64 camera literals; uploaded camera is F32.
      assert.ok(Math.abs(expected - row.expectedPreviousDepth) < 1e-7);
    }
  }
});

test('entry-v0 historical: actual central GPU guides feed the temporal kernel with bounded F32 error against retained HDR mean', async () => {
  const actual = await load('temporal-actual-central-mean64.bin'), reference = await load('temporal-input-reference64-f64.bin');
  let maximum = 0, minimumCount = Infinity;
  for (let i = 0; i < W * H; i++) {
    minimumCount = Math.min(minimumCount, actual.readFloatLE(i * 16 + 12));
    for (let c = 0; c < 3; c++) maximum = Math.max(maximum, Math.abs(actual.readFloatLE(i * 16 + c * 4) - reference.readDoubleLE((i * 4 + c) * 8)));
  }
  assert.equal(maximum, report.temporal.maximum); assert.equal(minimumCount, report.temporal.minimumCount);
  assert.ok(maximum < .0001); assert.ok(minimumCount >= 64 - 2 ** -17);
  assert.equal(report.temporal.movingAccepted, false); assert.equal(report.temporal.transport, 'retained-frozen-hdr');
});
