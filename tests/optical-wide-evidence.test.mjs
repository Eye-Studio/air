import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { createOpticalReactiveStepSupport } from '../shaders/webgpu/optical-reactive-steps.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';
const root = new URL('../docs/evidence/optical-wide-support-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root))), sha = data => createHash('sha256').update(data).digest('hex');
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
test('wide support authenticates actual full-size execution and shared source without ordinary image/FPS admission', async () => {
  assert.equal(index.mode, 'optical-wide-support'); assert.equal(index.ordinaryAccepted, false); assert.equal(index.qualityAccepted, false);
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const [path, name] of Object.entries(index.sources)) {
    const saved = await load(name), current = await readFile(new URL('../' + path, import.meta.url));
    if (path === 'tools/optical-live-budget-gpu.mjs') {
      const nextRoot = new URL('../docs/evidence/optical-primary-hoist-20261108/', import.meta.url);
      const nextIndex = JSON.parse(await readFile(new URL('index.json', nextRoot)));
      const pin = nextIndex.artifacts['candidate/source-tools__optical-live-budget-gpu.mjs.txt'];
      const stored = await readFile(new URL(pin.file, nextRoot));
      assert.equal(sha(stored), pin.storedSha256);
      const approved = pin.compressed ? gunzipSync(stored) : stored;
      assert.equal(approved.length, pin.bytes); assert.equal(sha(approved), pin.sha256);
      assert.equal(current.toString().replaceAll('\r\n', '\n'), approved.toString().replaceAll('\r\n', '\n'));
    } else await assertRequalifiedOpticalSource(path, current, saved);
  }
  const shaders = createOpticalReactiveStepSupport({ h: await loadRayTransport('glass') });
  for (const name of ['seed', 'step', 'finish']) assert.equal((await load(`masks/${name}.wgsl`)).toString(), shaders[name]);
});
test('every wide GPU mask pixel equals independent rectangle-union support including screen edges and final-only tile OR', async () => {
  const report = JSON.parse(await load(index.reports.masks)); assert.equal(report.records.length, 9);
  const [width, height] = report.size; assert.deepEqual(report.errors, []);
  for (const record of report.records) {
    const raw = await load(`masks/${record.id}-mask.bin`), tiles = await load(`masks/${record.id}-tiles.bin`);
    let pixels = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const active = record.full || record.points.some(([px, py]) => Math.abs(x - px) <= record.radii[0] && Math.abs(y - py) <= record.radii[1])
        || tiles.readUInt32LE((Math.floor(y / 8) * 120 + Math.floor(x / 8)) * 4) !== 0;
      assert.equal(raw[(y * width + x) * 4], active ? 255 : 0); pixels += !!active;
    }
    assert.equal(pixels, record.pixels);
  }
});
test('fresh 960x544 HDR converges to eleven independent physical samples, never unconditional FULL or retained radiance', async () => {
  const report = JSON.parse(await load(index.reports.convergence)), pixels = 960 * 544;
  assert.equal(report.executionPassed, true); assert.equal(report.expectedCount, 11); assert.equal(report.reactivePixels, 0); assert.equal(report.maxMotion, 0);
  assert.equal(report.staticAccumulationAccepted, true); assert.equal(report.freshTransport, true); assert.equal(report.retainedHdrInputs, false);
  assert.equal(report.afterDispose.retainedBytes, 0); assert.deepEqual(report.errors, []);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
  const reference = new Float64Array(pixels * 3);
  for (let frame = 2; frame <= 12; frame++) {
    const raw = await load(`convergence/${frame === 12 ? 'final-sample' : `frame${frame}-sample`}.bin`);
    for (let i = 0; i < pixels; i++) for (let c = 0; c < 3; c++) reference[i * 3 + c] += decodeHalf(raw.readUInt16LE(i * 8 + c * 2)) / 11;
  }
  const mean = await load('convergence/final-mean.bin'), retained = await load('convergence/fresh-reference-f64.bin'); let maximum = 0;
  for (let i = 0; i < pixels; i++) {
    assert.equal(mean.readFloatLE(i * 16 + 12), 11);
    for (let c = 0; c < 3; c++) {
      const expected = reference[i * 3 + c], error = Math.abs(mean.readFloatLE(i * 16 + c * 4) - expected);
      assert.equal(retained.readDoubleLE((i * 3 + c) * 8), expected);
      assert.ok(error <= 64 * 2 ** -23 * Math.max(1, expected)); maximum = Math.max(maximum, error);
    }
  }
  assert.equal(maximum, report.maxMeanError);
});
