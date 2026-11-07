import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { imageError, opticalFrameScene as scene } from '../tools/aperture-frame-reference.mjs';
import { sampleAperturePixel } from '../engine/render/aperture-pixel-samples.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { APERTURE_LENS_STATE_ABI } from '../engine/render/aperture-lens-state-plan.mjs';

const root = new URL('../docs/evidence/aperture-lens-state-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(name, native = false) {
  const pin = (native ? index.nativeArtifacts : index.artifacts)[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const bytes = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;
const hdr = bytes => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(bytes.readUInt16LE(i * 2)));

test('lens-state receipts pin actual GPU data, native Naga sources and current source snapshots', async () => {
  assert.equal(index.mode, 'lens'); assert.equal(Object.keys(index.artifacts).length, 49);
  assert.equal(Object.keys(index.nativeArtifacts).length, 25); assert.equal(Object.keys(index.sources).length, 16);
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await load(name); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    assert.equal(saved.toString().replaceAll('\r\n', '\n'), current.toString().replaceAll('\r\n', '\n'), path);
  }
  const native = JSON.parse(await load('manifest.json', true));
  assert.equal(native.records.length, 24); assert.equal(native.nagaValidated, true);
  assert.equal(native.runtimeActivated, false); assert.equal(native.gpuExecuted, false);
  for (const pin of native.records) {
    const bytes = await load(pin.file, true); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('Direct and enabled Indirect match independent camera rays; wrong-lens controls strictly fail', async () => {
  const actual = hdr(await load('actual-hdr.bin')), reference = hdr(await load('reference-hdr.bin')), wrong = hdr(await load('wrong-hdr.bin'));
  const indirect = hdr(await load('indirect-actual-hdr.bin')), indirectReference = hdr(await load('indirect-reference-hdr.bin'));
  const indirectWrong = hdr(await load('indirect-wrong-hdr.bin'));
  assert.deepEqual(imageError(actual, reference), report.parity); assert.ok(report.parity.maximum <= .004);
  assert.deepEqual(imageError(wrong, reference), report.wrongError); assert.ok(report.wrongError.maximum > .004);
  assert.deepEqual(imageError(indirect, indirectReference), report.indirectParity); assert.ok(report.indirectParity.maximum <= .004);
  assert.deepEqual(imageError(indirectWrong, indirectReference), report.indirectWrongError); assert.ok(report.indirectWrongError.maximum > .004);
  assert.deepEqual(imageError(indirect, actual), report.indirectContribution); assert.ok(report.indirectContribution.maximum > .01);
  assert.deepEqual(await load('actual-hit3.bin'), await load('wrong-hit3.bin'), 'Wrong camera must not change primary state');
  for (const image of [actual, reference, wrong, indirect, indirectReference, indirectWrong]) {
    assert.ok(image.every(Number.isFinite)); for (let i = 3; i < image.length; i += 4) assert.equal(image[i], 1);
  }
});

test('stored F16 lens coordinates reconstruct captured CPU origins and directions without another sample', async () => {
  const state = await load('actual-hit3.bin'), rays = await load('cpu-rays-from-state.bin'); let maximum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, lens = [4, 6].map(c => decodeHalf(state.readUInt16LE(p * 8 + c)));
    assert.ok(lens.every(Number.isFinite) && Math.hypot(...lens) <= 1);
    const authored = sampleAperturePixel({ pixel: [x, y], ...report.sequence });
    maximum = Math.max(maximum, ...lens.map((v, c) => Math.abs(v - authored[c])));
    const ray = cameraRay(x, y, lens, scene), expected = [...ray.origin, 0, ...ray.direction, 0];
    expected.forEach((v, c) => assert.equal(rays.readFloatLE((p * 8 + c) * 4), Math.fround(v)));
  }
  assert.equal(maximum, report.maximumLensDelta); assert.ok(maximum <= .002);
  assert.deepEqual(report.stateABI, APERTURE_LENS_STATE_ABI);
  const plan = JSON.parse(await load('host-plan.json'));
  assert.equal(plan.additionalTextureBytes, 0); assert.equal(plan.requiresQuantizationBeforeTrace, true);
  assert.equal(plan.requiresExclusivePrimaryOwnership, true); assert.equal(plan.generationNotGpuProof, true);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});
