import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createOpticalTemporalBorrowedGuidesWGSL } from '../shaders/webgpu/optical-temporal-borrowed-guides.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function archive(name) {
  const base = new URL(name + '/', root), index = JSON.parse(await readFile(new URL('index.json', base)));
  const load = async key => {
    const pin = index.artifacts[key]; assert.ok(pin, key);
    const stored = await readFile(new URL(pin.file, base));
    assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
  };
  return { base, index, load, report: JSON.parse(await load('report.json')) };
}
test('borrowed guide graph preserves 105 actual readbacks and 74 fresh transport samples with 48B/pixel savings', async () => {
  const a = await archive('optical-borrowed-guides-20261108'), old = await archive('optical-live-graph-20261108');
  assert.equal(a.report.executionPassed, true); assert.deepEqual(a.report.errors, []);
  assert.equal(a.report.before.temporal.guideHistory, 'borrowed');
  assert.equal(old.report.before.budgetBytes - a.report.before.budgetBytes, 96 * 64 * 48);
  assert.deepEqual(a.report.baselineComparison, { byteExactReadbacks: 105, sampleFrames: 74,
    baselineArchive: 'optical-live-graph-20261108', savedBytes: 294912 });
  assert.equal(a.index.sharedArchive, 'optical-live-graph-20261108');
  for (const name of Object.keys(a.index.artifacts)) {
    const raw = await a.load(name);
    if (/^frame\d+-(sample|guide|normal|motion|mask|mean|display)\.bin$/.test(name)) assert.deepEqual(raw, await old.load(name));
  }
  for (let f = 0; f < 74; f++) assert.equal(a.report.records[f].sampleSha256, old.report.records[f].sampleSha256);
  for (const [path, pin] of Object.entries(a.index.sources)) {
    const bytes = await readFile(new URL(pin.file, a.base)); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), bytes);
  }
  assert.equal(normalize(await a.load('temporal-resolve.wgsl')), normalize(createOpticalTemporalBorrowedGuidesWGSL()));
  assert.equal(a.report.afterDispose.retainedBytes, 0);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(a.report[flag], false);
});
test('owned default requalification reproduces every prior GPU output including three in-flight packets and six cuts', async () => {
  const a = await archive('optical-owned-guides-requalification-20261108'), old = await archive('optical-temporal-owner-checked-20261108');
  assert.equal(a.report.executionPassed, true); assert.deepEqual(a.report.errors, []);
  assert.equal(a.report.beforeOff.guideHistory, 'owned'); assert.equal(a.report.uniformSlots, 3);
  assert.deepEqual(a.report.transitions.map(t => t.id), ['optics', 'scene', 'transport', 'origin', 'view', 'gap']);
  for (const name of Object.keys(a.index.artifacts).filter(name => name !== 'report.json')) assert.deepEqual(await a.load(name), await old.load(name));
  const pin = a.index.sources['rhi/webgpu-optical-temporal-owner.mjs'], bytes = await readFile(new URL(pin.file, a.base));
  assert.equal(sha(bytes), pin.sha256); assert.equal(normalize(bytes), normalize(await readFile(new URL('../rhi/webgpu-optical-temporal-owner.mjs', import.meta.url))));
  assert.equal(a.report.afterDispose.retainedBytes, 0);
});
