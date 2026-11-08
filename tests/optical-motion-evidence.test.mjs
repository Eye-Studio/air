// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { motionHalfStep } from '../tools/optical-motion-reference.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalMotionPrimary } from '../shaders/webgpu/optical-primary-motion.mjs';
import { createOpticalFocusMotion } from '../shaders/webgpu/optical-focus-motion.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/optical-motion-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const p = index[kind][name]; assert.ok(p, name);
  const stored = await readFile(new URL(p.file, root));
  assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
  const raw = p.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, p.bytes); assert.equal(sha(raw), p.sha256); return raw;
}
const report = JSON.parse(await load('report.json'));
const priorBytes = await load('report.json', 'priorArtifacts'), prior = JSON.parse(priorBytes);
const pixels = report.size[0] * report.size[1];

test('entry-v0 historical: motion/focus GPU artifacts and six native modules authenticate without claiming game acceptance', async () => {
  assert.equal(index.mode, 'optical-motion'); assert.equal(sha(priorBytes), report.inputReportSha256);
  for (const kind of ['artifacts', 'priorArtifacts', 'nativeArtifacts'])
    for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(sha(saved), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), saved);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts'));
  assert.equal(native.records.length, 6); assert.equal(native.nagaValidated, true);
  assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const r of native.records) { assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); assert.equal(r.validation.exitCode, 0); }
  for (const r of [report, prior]) {
    assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
    for (const k of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(r[k], false);
  }
});

test('entry-v0 historical: current factories reproduce actual executed GPU sources', async () => {
  const base = await loadRayTransport('glass');
  const h = withApertureLensState(withCharacterBvhVisibility(base));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  assert.equal(normalize(createOpticalFocusMotion({ h: base, params })), normalize(await load('focus-motion.wgsl')));
  const names = Object.keys(prior.pins).filter(n => n.endsWith('.wgsl'));
  const source = normalize(createOpticalMotionPrimary({ h, params }));
  assert.ok((await Promise.all(names.map(n => load(n, 'priorArtifacts')))).some(b => normalize(b) === source));
});

test('entry-v0 historical: all actual focus pixels retain canonical CoC/depth and use explicit motion with local rejection', async () => {
  for (const c of report.receipts) {
    const actual = await load(`${c.id}-actual-focus.bin`), legacy = await load(`${c.id}-legacy-focus.bin`);
    const mask = await load(`${c.id}-actual-mask.bin`), motion = await load(`input-${c.id}-hit4.bin`);
    let unsafe = 0;
    for (let i = 0; i < pixels; i++) {
      assert.equal(actual.readUInt32LE(i * 8), legacy.readUInt32LE(i * 8), 'CoC/depth');
      const m = Array.from({ length: 4 }, (_, k) => decodeHalf(motion.readUInt16LE(i * 8 + k * 2)));
      const valid = m.every(Number.isFinite) && m[2] > .5, bad = !valid || m[3] > .5;
      for (let k = 0; k < 2; k++) assert.equal(decodeHalf(actual.readUInt16LE(i * 8 + 4 + k * 2)), valid ? m[k] : 0);
      assert.equal(mask.readUInt32LE(i * 4), bad ? 0xff0000ff : 0xff000000); unsafe += +bad;
    }
    assert.equal(unsafe, c.unsafe);
    for (let i = 0; i < 4; i++) assert.deepEqual(await load(`input-${c.id}-hit${i}.bin`), await load(`static-hit${i}.bin`, 'priorArtifacts'));
  }
  assert.equal(report.receipts.find(c => c.id === 'static').legacyStaticCharacterErrors, 371);
});

test('entry-v0 historical: independent CPU-reference rows remain within one F16 step plus F32 projection tolerance', async () => {
  const rows = JSON.parse(await load('reference-rows.json', 'priorArtifacts'));
  assert.equal(rows.length, 256);
  for (const row of rows) {
    const motion = await load(`${row.case}-hit4.bin`, 'priorArtifacts');
    for (let k = 0; k < 2; k++) {
      const actual = decodeHalf(motion.readUInt16LE(row.pixel * 8 + k * 2));
      assert.equal(actual, row.actual[k]); assert.ok(Math.abs(actual - row.expected[k]) <= .002 + motionHalfStep(row.expected[k]));
    }
  }
  assert.ok(prior.receipts.find(c => c.id === 'wrong-lens').wrongMaximum > 1);
  for (const id of ['disabled', 'frame-gap']) assert.equal(prior.receipts.find(c => c.id === id).valid, 0);
  for (const id of ['bad-generation', 'bad-topology']) {
    const c = prior.receipts.find(c => c.id === id); assert.equal(c.valid + c.characters + c.unprojectable, pixels);
  }
});
