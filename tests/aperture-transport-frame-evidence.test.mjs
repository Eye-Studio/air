// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { imageError } from '../tools/aperture-frame-reference.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/aperture-transport-material-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const pin = index[kind][name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), prior = JSON.parse(await load('report.json', 'priorArtifacts'));
const [W, H] = report.size;
const hdr = b => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(b.readUInt16LE(i * 2)));

test('entry-v0 historical: whole-frame GPU inputs, source snapshots, prior images and native modules authenticate', async () => {
  assert.equal(index.mode, 'transport'); assert.equal(Object.keys(index.artifacts).length, 53);
  assert.equal(Object.keys(index.nativeArtifacts).length, 19); assert.equal(Object.keys(index.sources).length, 27); assert.equal(Object.keys(index.priorArtifacts).length, 11);
  for (const kind of ['artifacts', 'nativeArtifacts', 'priorArtifacts']) for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [name, pin] of Object.entries(report.pins)) assert.equal(sha(await load(name)), pin.sha256);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(sha(saved), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), saved);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts'));
  assert.equal(native.records.length, 18); assert.equal(native.nagaValidated, true); assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const r of native.records) { assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); assert.equal(r.validation.exitCode, 0); }
});

test('entry-v0 historical: current full transport WGSL exactly matches every actual executed stage', async () => {
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  assert.equal(normalize(graph.primary), normalize(await load('transport-primary.wgsl')));
  assert.equal(normalize(graph.centerPrimary), normalize(await load('transport-center.wgsl')));
  for (const role of graph.roles) for (const [name, source] of Object.entries(role.graph.files))
    assert.equal(normalize(source), normalize(await load(`transport-${role.id}-${name}.wgsl`)));
  assert.equal(report.transport.recordBytes, 4 * 64 * 64 * (16 + 384 + 1120));
  assert.equal(report.characterTriangles, 94800); assert.equal(report.beforeOff.recordBytes, 0); assert.deepEqual(report.beforeOff.stages, []);
});

async function verifyMean(raw, sharp, actual, count) {
  const expected = new Float64Array(W * H * 4), actualHdr = hdr(actual), sharpHdr = hdr(sharp);
  for (const [t, [ox, oy, width, height]] of report.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (oy + y) * W + ox + x;
    for (let s = 0; s < count; s++) for (let c = 0; c < 3; c++) expected[p * 4 + c] += decodeHalf(raw.readUInt16LE((t * count + s) * report.sampleBytes + y * report.sampleRow + x * 8 + c * 2)) / count;
    expected[p * 4 + 3] = sharpHdr[p * 4 + 3]; assert.equal(actualHdr[p * 4 + 3], sharpHdr[p * 4 + 3]);
  }
  assert.ok(actualHdr.every(Number.isFinite)); return { expected, actualHdr, sharpHdr };
}
test('entry-v0 historical: all serial/batch frames independently reproduce F64 HDR averaging and original alpha', async () => {
  for (const receipt of report.receipts) {
    const { expected, actualHdr, sharpHdr } = await verifyMean(await load(`samples-${receipt.mode}.bin`), await load(`sharp-${receipt.mode}.bin`), await load(`mean-${receipt.mode}.bin`), 16);
    const saved = await load(`reference-${receipt.mode}-f64.bin`);
    for (let i = 0; i < expected.length; i++) assert.equal(saved.readDoubleLE(i * 8), expected[i]);
    assert.deepEqual(imageError(actualHdr, expected), receipt.parity); assert.ok(receipt.parity.maximum <= .004);
    assert.deepEqual(imageError(actualHdr, sharpHdr), receipt.defocusDifference); assert.ok(receipt.defocusDifference.maximum > .01);
  }
  assert.deepEqual(await load('mean-batch.bin'), await load('mean-serial-a.bin')); assert.deepEqual(await load('mean-batch.bin'), await load('mean-serial-b.bin'));
  assert.deepEqual(await load('mean-batch.bin'), await load('mean16.bin', 'priorArtifacts'));
});

test('entry-v0 historical: prior4/16/64 images retain complete raw-sample averages, not fabricated previews', async () => {
  const sharp = await load('sharp64.bin', 'priorArtifacts'), images = new Map();
  for (const receipt of prior.receipts) {
    const { count } = receipt;
    const data = await verifyMean(await load(`samples${count}.bin`, 'priorArtifacts'), sharp, await load(`mean${count}.bin`, 'priorArtifacts'), count);
    const expectedRaw = await load(`reference${count}-f64.bin`, 'priorArtifacts');
    for (let i = 0; i < data.expected.length; i++) assert.equal(expectedRaw.readDoubleLE(i * 8), data.expected[i]);
    assert.deepEqual(imageError(data.actualHdr, data.expected), receipt.parity); images.set(count, data.actualHdr);
  }
  for (const e of prior.finiteReferenceErrors) assert.deepEqual(imageError(images.get(e.count), images.get(64)), e.error);
  assert.ok(prior.finiteReferenceErrors[1].error.mean < prior.finiteReferenceErrors[0].error.mean);
});

test('entry-v0 historical: raw timestamp counters reproduce the rejected A/B/A performance gate without claiming a gain', async () => {
  for (const r of report.receipts) {
    const b = await load(`timestamps-${r.mode}.bin`);
    assert.equal(Number(b.readBigUInt64LE(8) - b.readBigUInt64LE(0)) / 1e6, r.gpuMilliseconds);
  }
  const a = report.timing.serialA, b = report.timing.batch, c = report.timing.serialB;
  assert.equal(Math.abs(a - c) / ((a + c) / 2) * 100, report.timing.driftPercent);
  assert.equal((1 - b / Math.min(a, c)) * 100, report.timing.minimumGainPercent);
  assert.equal(report.speedGate, report.timing.driftPercent <= 5 && report.timing.minimumGainPercent >= 10);
  assert.equal(report.speedGate, false);
  for (const key of ['performanceAccepted', 'qualityAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
  assert.deepEqual(report.errors, []);
});
