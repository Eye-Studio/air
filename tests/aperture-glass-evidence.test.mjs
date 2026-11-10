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
import { createLensStateGlass } from '../shaders/webgpu/aperture-lens-glass.mjs';
import { createGlassCpuCameraReference } from '../tools/helpers/glass-cpu-camera-reference.mjs';
import { hasRenderTickSourceRevision, restorePreRenderTickSource } from './helpers/render-tick-source-revision.mjs';
import {restorePreGlassCandidates} from './helpers/glass-candidate-source-revision.mjs';

const root = new URL('../docs/evidence/aperture-glass-20261108/', import.meta.url);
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

test('entry-v0 historical: Glass GPU inputs, pre-tick source reconstruction and Naga exports retain exact pins; not whole-frame requalification', async () => {
  assert.equal(index.mode, 'glass'); assert.equal(Object.keys(index.artifacts).length, 41);
  assert.equal(Object.keys(index.nativeArtifacts).length, 16); assert.equal(Object.keys(index.sources).length, 25);
  for (const [name, pin] of Object.entries(report.pins)) {
    const raw = await load(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
  }
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
    // Historical source reconstruction only; archived outputs/pins stay immutable.
    const restored=restorePreGlassCandidates(path,current);
    const historical = hasRenderTickSourceRevision(path) ? restorePreRenderTickSource(path, restored) : restored;
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256); assert.equal(historical, normalize(saved), path);
  }
  const native = JSON.parse(await load('manifest.json', true));
  assert.equal(native.records.length, 15); assert.equal(native.nagaValidated, true);
  assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const pin of native.records) {
    const raw = await load(pin.file, true); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
    assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('entry-v0 historical: regenerated optical and independent reference stages match the actual executed modules', async () => {
  const h = withApertureLensState(await loadRayTransport('glass'));
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false, cloudTransport: false, primarySkyDeferred: false };
  const canonical = h.manifest.buildGlassTransportWGSL(h.ray, params), before = JSON.stringify(canonical);
  for (const [kind, factory] of [['actual', createLensStateGlass], ['reference', createGlassCpuCameraReference]]) {
    const graph = factory({ h, graph: canonical, params });
    for (const [file, code] of Object.entries(graph.files)) assert.equal(normalize(code), normalize(await load(`${kind}-${file}.wgsl`)), file);
    assert.equal(graph.manifest.bytesPerPixel, 1104);
  }
  assert.equal(JSON.stringify(canonical), before); assert.equal(report.stageCount, 5);
});

test('entry-v0 historical: independent rays and real primary hits straddle the torus medium boundary', async () => {
  const state = await load('primary-state.bin'), flags = await load('primary-flags.bin'), rays = await load('reference-rays.bin');
  const uniform = await load('scene-uniform.bin');
  assert.deepEqual([0, 4, 8].map(n => uniform.readFloatLE(224 + n)), [0, Math.fround(-124.8), -201000]);
  assert.equal(uniform.readFloatLE(356), 1000);
  let ringPixels = 0, insideLenses = 0, outsideLenses = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, lens = [4, 6].map(c => decodeHalf(state.readUInt16LE(p * 8 + c)));
    assert.ok(lens.every(Number.isFinite) && Math.hypot(...lens) <= 1);
    const ray = cameraRay(x, y, lens, scene);
    [...ray.origin, 0, ...ray.direction, 0].forEach((v, c) => assert.equal(rays.readFloatLE((p * 8 + c) * 4), Math.fround(v)));
    if ((Math.round(decodeHalf(flags.readUInt16LE(p * 8 + 4))) & 4) === 0) continue;
    ringPixels++;
    const radial = Math.hypot(ray.origin[0], 201000) - 201000;
    if (Math.hypot(radial, ray.origin[1] + Math.fround(124.8)) < 125) insideLenses++; else outsideLenses++;
  }
  assert.equal(ringPixels, report.ringPixels); assert.equal(insideLenses, report.insideLenses); assert.equal(outsideLenses, report.outsideLenses);
  assert.ok(insideLenses > 0 && outsideLenses > 0);
});

test('entry-v0 historical: actual records prove three legs, changed transmission direction and nonzero transmitted radiance', async () => {
  const records = await load('actual-records.bin'), rays = await load('reference-rays.bin');
  assert.equal(records.length, W * H * 1104);
  let refractedPixels = 0, transmittedPixels = 0, threeLegPixels = 0;
  for (let p = 0; p < W * H; p++) {
    const base = p * 1104, active = records.readFloatLE(base); assert.ok(Number.isFinite(active)); if (active < .5) continue;
    assert.equal(records.readFloatLE(base + 4), 3); threeLegPixels++;
    const direction = [0, 1, 2].map(c => records.readFloatLE(base + 64 + c * 4));
    if (Math.hypot(...direction.map((v, c) => v - rays.readFloatLE((p * 8 + 4 + c) * 4))) > 1e-5) refractedPixels++;
    const weight = records.readFloatLE(base + 196), scale = records.readFloatLE(base + 200);
    const color = [0, 1, 2].map(c => records.readFloatLE(base + 704 + c * 4));
    assert.ok(direction.every(Number.isFinite) && color.every(Number.isFinite));
    if (weight * scale * Math.max(...color) > .001) transmittedPixels++;
  }
  assert.equal(threeLegPixels, report.threeLegPixels); assert.equal(refractedPixels, report.refractedPixels); assert.equal(transmittedPixels, report.transmittedPixels);
  assert.ok(refractedPixels > 0 && transmittedPixels > 0 && threeLegPixels > 0);
});

test('entry-v0 historical: Glass HDR reproduces CPU-ray parity and rejects the nominal-camera negative control', async () => {
  const actual = hdr(await load('actual-hdr.bin')), reference = hdr(await load('reference-hdr.bin'));
  const wrong = hdr(await load('wrong-hdr.bin')), direct = hdr(await load('direct-hdr.bin'));
  for (const data of [actual, reference, wrong, direct]) assert.ok(data.every(Number.isFinite));
  assert.deepEqual(imageError(actual, reference), report.parity); assert.ok(report.parity.maximum <= .004);
  assert.deepEqual(imageError(wrong, reference), report.wrongError); assert.ok(report.wrongError.maximum > .004);
  assert.deepEqual(imageError(actual, direct), report.contribution); assert.ok(report.contribution.maximum > .01);
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
  assert.deepEqual(report.errors, []);
});
