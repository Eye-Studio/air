import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';

const root = new URL('../docs/evidence/optical-temporal-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const pin = index[kind][name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(sha(stored), pin.storedSha256); assert.equal(stored.length, pin.storedBytes);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(sha(raw), pin.sha256); assert.equal(raw.length, pin.bytes); return raw;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;

test('temporal GPU/native receipts and exact sources authenticate without implying activation or FPS', async () => {
  assert.equal(index.mode, 'temporal');
  for (const kind of ['artifacts', 'nativeArtifacts']) for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [name, pin] of Object.entries(report.pins)) assert.equal(sha(await load(name)), pin.sha256);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(sha(saved), pin.sha256);
    assert.equal(normalize(await readFile(new URL('../' + path, import.meta.url))), normalize(saved), path);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts'));
  assert.equal(native.records.length, 2); assert.equal(native.nagaValidated, true); assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const r of native.records) { assert.equal(r.validation.exitCode, 0); assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); }
  assert.equal(normalize(createOpticalTemporalResolveWGSL()), normalize(await load('temporal.wgsl')));
  assert.equal(normalize(createOpticalTemporalDisplayWGSL()), normalize(await load('display.wgsl')));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('64 physical HDR samples independently reproduce F64 reference and actual F32 temporal mean', async () => {
  const raw = await load('input-samples64.bin'), reference = await load('input-reference64-f64.bin');
  const prior = JSON.parse(await load('input-report.json')), actual = await load('mean64-f32.bin');
  let maximum = 0;
  for (const [t, [ox, oy, width, height]] of prior.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = (oy + y) * W + ox + x;
    assert.equal(actual.readFloatLE(pixel * 16 + 12), 64);
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let s = 0; s < 64; s++) sum += decodeHalf(raw.readUInt16LE((t * 64 + s) * prior.sampleBytes + y * prior.sampleRow + x * 8 + c * 2)) / 64;
      assert.equal(sum, reference.readDoubleLE((pixel * 4 + c) * 8));
      maximum = Math.max(maximum, Math.abs(actual.readFloatLE(pixel * 16 + c * 4) - sum));
    }
  }
  assert.equal(maximum, report.maximumError); assert.ok(maximum < .0001);
});

test('all fifteen actual controls reproduce independent CPU means including fractional taps and tiny signs', async () => {
  assert.equal(report.controls.length, 15); assert.equal(new Set(report.controls).size, 15);
  assert.deepEqual(report.controlErrors.map(r => r.id), report.controls);
  for (const r of report.controlErrors) {
    const actual = await load(`control-${r.id}.bin`), expected = await load(`reference-${r.id}.bin`);
    let maximum = 0;
    for (let i = 0; i < W * H * 4; i++) maximum = Math.max(maximum, Math.abs(actual.readFloatLE(i * 4) - expected.readFloatLE(i * 4)));
    assert.equal(maximum, r.maximum); assert.ok(maximum < .0001);
  }
  for (const id of ['bilinear', 'local-depth', 'low-coverage', 'coc-tiny-sign']) assert.ok(report.controls.includes(id));
  const local = await load('control-local-depth.bin');
  for (let i = 0; i < W * H; i++) assert.equal(local.readFloatLE(i * 16 + 12), i % 2 === 0 ? 1 : 64);
});

test('display preserves final source alpha and preview pixels come from actual HDR mean', async () => {
  const image = PNG.sync.read(await load('preview.png')), mean = await load('mean64-f32.bin'), display = await load('display64-f16.bin');
  const raw = await load('input-samples64.bin'), prior = JSON.parse(await load('input-report.json'));
  assert.deepEqual([image.width, image.height], [W, H]);
  for (const [t, [ox, oy, width, height]] of prior.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (oy + y) * W + ox + x;
    assert.equal(display.readUInt16LE(p * 8 + 6), raw.readUInt16LE((t * 64 + 63) * prior.sampleBytes + y * prior.sampleRow + x * 8 + 6));
    for (let c = 0; c < 3; c++) { const v = Math.max(0, mean.readFloatLE(p * 16 + c * 4)); assert.equal(image.data[p * 4 + c], Math.round(255 * (v / (1 + v)) ** (1 / 2.2))); }
    assert.equal(image.data[p * 4 + 3], 255);
  }
});
