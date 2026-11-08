import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/optical-live-graph-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root));
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), pixels = 96 * 64;
test('fresh optical graph archive authenticates actual captures and scoped source without game acceptance', async () => {
  assert.equal(index.mode, 'optical-live');
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), saved);
  }
  assert.equal(report.executionPassed, true); assert.equal(report.freshTransport, true); assert.equal(report.retainedHdrInputs, false);
  assert.equal(report.frames, 74); assert.equal(report.characterTriangles, 94800); assert.deepEqual(report.errors, []);
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
  assert.equal(report.afterDispose.retainedBytes, 0);
});
test('fresh static HDR accumulation equals independently reconstructed F64 mean, not shifted copies', async () => {
  const samples = await load('static-samples.bin'), mean = await load('frame64-mean.bin');
  let maximum = 0;
  for (let i = 0; i < pixels; i++) {
    assert.equal(mean.readFloatLE(i * 16 + 12), 63);
    for (let c = 0; c < 3; c++) {
      let reference = 0;
      for (let f = 1; f < 64; f++) reference += decodeHalf(samples.readUInt16LE((f * pixels + i) * 8 + c * 2)) / 63;
      const error = Math.abs(mean.readFloatLE(i * 16 + c * 4) - reference);
      assert.ok(error <= 64 * 2 ** -23 * Math.max(1, reference)); maximum = Math.max(maximum, error);
    }
  }
  assert.equal(maximum, report.maxMeanError);
});
test('actual pose, sphere, camera and focus changes reject history while display preserves current alpha', async () => {
  for (const frame of [65, 67, 69, 71, 73]) {
    const mean = await load(`frame${frame}-mean.bin`), display = await load(`frame${frame}-display.bin`), sample = await load(`frame${frame}-sample.bin`);
    for (let i = 0; i < pixels; i++) {
      assert.equal(mean.readFloatLE(i * 16 + 12), 1);
      assert.equal(display.readUInt16LE(i * 8 + 6), sample.readUInt16LE(i * 8 + 6));
      for (let c = 0; c < 3; c++) assert.equal(mean.readFloatLE(i * 16 + c * 4), decodeHalf(sample.readUInt16LE(i * 8 + c * 2)));
    }
  }
});
