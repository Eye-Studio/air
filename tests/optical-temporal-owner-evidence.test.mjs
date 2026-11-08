import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/optical-temporal-owner-checked-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex'), normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const p = index[kind][name]; assert.ok(p, name); const stored = await readFile(new URL(p.file, root));
  assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
  const raw = p.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, p.bytes); assert.equal(sha(raw), p.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;

test('actual temporal owner/source/native receipts authenticate without claiming final game acceptance', async () => {
  assert.equal(index.mode, 'temporal-owner');
  for (const kind of ['artifacts', 'nativeArtifacts']) for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(sha(saved), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), saved);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts')); assert.equal(native.records.length, 2);
  assert.equal(native.nagaValidated, true); assert.equal(native.gpuExecuted, false); assert.equal(native.runtimeActivated, false);
  for (const r of native.records) { assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); assert.equal(r.validation.exitCode, 0); }
  assert.equal(normalize(createOpticalTemporalResolveWGSL()), normalize(await load('owner-resolve.wgsl')));
  assert.equal(normalize(createOpticalTemporalDisplayWGSL()), normalize(await load('owner-display.wgsl')));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('three in-flight uniform slots preserve retained physical HDR average and display alpha', async () => {
  const mean = await load('owner-mean64.bin'), reference = await load('input-temporal-input-reference64-f64.bin');
  const display = await load('owner-display64.bin'), raw = await load('input-temporal-input-samples64.bin');
  const source = JSON.parse(await load('input-temporal-input-report.json'));
  let maximum = 0, minimumCount = Infinity, maximumCount = 0, maximumDisplayQuantizationUnits = 0;
  for (const [t, [ox, oy, width, height]] of source.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (oy + y) * W + ox + x;
    const count = mean.readFloatLE(p * 16 + 12); assert.ok(Number.isFinite(count) && count >= 64 - 2 ** -17 && count <= 64);
    minimumCount = Math.min(minimumCount, count); maximumCount = Math.max(maximumCount, count);
    for (let c = 0; c < 3; c++) {
      const value = mean.readFloatLE(p * 16 + c * 4), shown = decodeHalf(display.readUInt16LE(p * 8 + c * 2));
      assert.ok(Number.isFinite(shown));
      const step = Math.max(2 ** -24, 2 ** (Math.floor(Math.log2(Math.max(Math.abs(value), 2 ** -24))) - 10));
      maximumDisplayQuantizationUnits = Math.max(maximumDisplayQuantizationUnits, Math.abs(value - shown) / step);
      maximum = Math.max(maximum, Math.abs(value - reference.readDoubleLE((p * 4 + c) * 8)));
    }
    assert.equal(display.readUInt16LE(p * 8 + 6), raw.readUInt16LE((t * 64 + 63) * source.sampleBytes + y * source.sampleRow + x * 8 + 6));
  }
  assert.equal(maximum, report.maximum); assert.equal(minimumCount, report.minimumCount);
  assert.equal(maximumCount, report.maximumCount); assert.equal(maximumDisplayQuantizationUnits, report.maximumDisplayQuantizationUnits); assert.ok(maximumDisplayQuantizationUnits <= 1);
  assert.ok(maximum < .0001 && minimumCount >= 64 - 2 ** -17); assert.equal(report.uniformSlots, 3);
  for (const [id, flag] of [[1, 0], [2, 1], [64, 1]]) {
    const packet = await load(`packet-${id}.bin`); assert.equal(packet.length, 32);
    assert.equal(packet.readUInt32LE(12), flag); assert.equal(packet.readUInt32LE(8), 64);
  }
});

test('all actual epoch/view/gap cuts contain only fresh color and one sample of history', async () => {
  assert.deepEqual(report.transitions.map(r => r.id), ['optics', 'scene', 'transport', 'origin', 'view', 'gap']);
  const raw = await load('input-temporal-input-samples64.bin'), source = JSON.parse(await load('input-temporal-input-report.json'));
  for (const { id } of report.transitions) {
    const mean = await load(`cut-${id}.bin`);
    for (const [t, [ox, oy, width, height]] of source.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (oy + y) * W + ox + x; assert.equal(mean.readFloatLE(p * 16 + 12), 1);
      for (let c = 0; c < 3; c++) assert.equal(mean.readFloatLE(p * 16 + c * 4), decodeHalf(raw.readUInt16LE(t * 64 * source.sampleBytes + y * source.sampleRow + x * 8 + c * 2)));
    }
  }
  assert.equal(report.staleAfterDiscardRejected, true);
});

test('owner accounting includes history/display/uniforms and releases all payload bytes on disable/dispose', () => {
  assert.equal(report.beforeOff.retainedBytes, W * H * 96 + 3 * 32);
  assert.equal(report.beforeOff.inFlight, 0); assert.equal(report.beforeOff.lastSubmittedGeneration, 73);
  assert.equal(report.afterDispose.retainedBytes, 0); assert.equal(report.afterDispose.closed, true);
  assert.equal(report.afterDispose.encoded, false); assert.equal(report.afterDispose.previousGeneration, null);
  for (const stage of report.beforeOff.stages) { assert.equal(stage.state, 'ready'); assert.ok(stage.milliseconds >= 0); }
  assert.deepEqual(report.afterDispose.stages, report.beforeOff.stages);
});
