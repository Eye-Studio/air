// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { imageError, opticalFrameScene as scene } from '../tools/aperture-frame-reference.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createLensStateGlossy } from '../shaders/webgpu/aperture-lens-glossy.mjs';

const root = new URL('../docs/evidence/aperture-glossy-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, native = false) {
  const pin = (native ? index.nativeArtifacts : index.artifacts)[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;
const hdr = b => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(b.readUInt16LE(i * 2)));

test('entry-v0 historical: staged optical Glossy artifacts, Naga exports and current source snapshots retain their exact pins', async () => {
  assert.equal(index.mode, 'glossy'); assert.equal(Object.keys(index.artifacts).length, 80);
  assert.equal(Object.keys(index.nativeArtifacts).length, 16); assert.equal(Object.keys(index.sources).length, 21);
  for (const [name, pin] of Object.entries(report.pins)) {
    const raw = await load(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
  }
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    // Glass-specific audit was added later. The next test still requires every
    // regenerated Glossy GPU module to match the executed artifact exactly.
    if (path !== 'shaders/webgpu/optical-stage-camera.mjs') assert.equal(normalize(current), normalize(saved), path);
  }
  const native = JSON.parse(await load('manifest.json', true));
  assert.equal(native.records.length, 15); assert.equal(native.nagaValidated, true);
  assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const pin of native.records) {
    const raw = await load(pin.file, true); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
    assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('entry-v0 historical: current five-stage WGSL matches the actual executed GPU modules without changing ordinary source', async () => {
  const base = await loadRayTransport('glass'), h = withApertureLensState(base);
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false, cloudTransport: false, primarySkyDeferred: false };
  const canonical = h.manifest.buildGlossyTransportWGSL(h.ray, params), before = JSON.stringify(canonical);
  const graph = createLensStateGlossy({ h, graph: canonical, params });
  for (const [file, code] of Object.entries(graph.files)) assert.equal(normalize(code), normalize(await load('actual-' + file)), file);
  assert.equal(JSON.stringify(canonical), before); assert.equal(graph.manifest.bytesPerPixel, 1120);
  assert.equal(report.fixtureRecordBytes.actual, W * H * 1120); assert.equal(report.stageCount, 5);
});

test('entry-v0 historical: active reflection parity and wrong-camera rejection reproduce from complete HDR readbacks', async () => {
  const actual = hdr(await load('actual-hdr.bin')), reference = hdr(await load('reference-hdr.bin'));
  const wrong = hdr(await load('wrong-hdr.bin')), direct = hdr(await load('specular-input-hdr.bin'));
  const referenceDirect = hdr(await load('reference-direct-hdr.bin'));
  const original = await load('original-hdr.bin');
  assert.deepEqual(original, await load('actual-hdr.bin'));
  const primaryDirect = hdr(await load('direct-hdr.bin'));
  assert.deepEqual(imageError(actual, reference), report.parity); assert.ok(report.parity.maximum <= .004);
  assert.deepEqual(imageError(primaryDirect, referenceDirect), report.directParity); assert.ok(report.directParity.maximum <= .004);
  assert.deepEqual(imageError(wrong, reference), report.wrongError); assert.ok(report.wrongError.maximum > .004);
  assert.deepEqual(imageError(actual, direct), report.contribution); assert.ok(report.contribution.maximum > .01);
  for (const data of [actual, reference, wrong, direct, referenceDirect]) assert.ok(data.every(Number.isFinite));
  // Effects alpha is packed atmospheric distance, not display opacity.
  for (let i = 3; i < actual.length; i += 4) assert.equal(actual[i], wrong[i]);
  for (const name of ['wrong-state.bin', 'direct-state.bin']) assert.deepEqual(await load(name), await load('actual-state.bin'));
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
});

test('entry-v0 historical: independent reference rays reconstruct every authoritative F16 lens point', async () => {
  const state = await load('actual-state.bin'), rays = await load('reference-rays.bin');
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, lens = [4, 6].map(c => decodeHalf(state.readUInt16LE(p * 8 + c)));
    assert.ok(lens.every(Number.isFinite) && Math.hypot(...lens) <= 1);
    const ray = cameraRay(x, y, lens, scene), values = [...ray.origin, 0, ...ray.direction, 0];
    values.forEach((v, c) => assert.equal(rays.readFloatLE((p * 8 + c) * 4), Math.fround(v)));
  }
});



test('entry-v0 historical: active compact records exercise all six rough-reflection lanes', async () => {
  const records = await load('actual-records.bin');
  let multiRayPixels = 0, maximumRays = 0;
  assert.equal(records.length, W * H * 1120);
  for (let p = 0; p < W * H; p++) {
    const isGlossy = records.readFloatLE(p * 1120), apply = records.readFloatLE(p * 1120 + 32);
    assert.ok(Number.isFinite(isGlossy) && Number.isFinite(apply));
    if (isGlossy < .5 || apply < .5) continue;
    const count = records.readFloatLE(p * 1120 + 16);
    assert.ok(Number.isInteger(count) && count >= 1 && count <= 6);
    maximumRays = Math.max(maximumRays, count); if (count > 1) multiRayPixels++;
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++)
      assert.ok(Number.isFinite(records.readFloatLE(p * 1120 + 256 + i * 144 + 128 + c * 4)));
  }
  assert.equal(maximumRays, 6); assert.equal(maximumRays, report.maximumRays);
  assert.equal(multiRayPixels, report.multiRayPixels); assert.ok(multiRayPixels > 0);
});

