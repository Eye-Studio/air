import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { buildReliefCoreGridStage } from '../tools/relief-core-grid-stage.mjs';
import { createReliefCoreGridCases, analyzeReliefCoreGridReadback } from '../tools/relief-core-grid-cases.mjs';
const root = new URL('../docs/evidence/relief-core-grid-gpu-20261107/', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');
test('actual GPU grid consumption, bounded field lanes and negative controls independently replay', () => {
  const reportBytes = Buffer.from(readFileSync(new URL('report.json', root), 'utf8').replaceAll('\r\n', '\n'));
  assert.equal(sha(reportBytes), '31cd1eb65b4b3426226cf98c781e32770c6acee0dc801191bf03cc68f1972a65');
  const report = JSON.parse(reportBytes), artifacts = new Map();
  assert.equal(report.ok, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.adapterInfo.device, 'nvidia-geforce-rtx-3060-ti'); assert.equal(report.adapterInfo.isFallbackAdapter, false);
  for (const entry of report.artifacts) {
    assert.match(entry.name, /^[a-z-]+\.(bin|json)$/);
    const bytes = gunzipSync(readFileSync(new URL(entry.name + '.gz', root)), { maxOutputLength: 1024 * 1024 });
    assert.equal(bytes.length, entry.bytes); assert.equal(sha(bytes), entry.sha256); artifacts.set(entry.name, bytes);
  }
  assert.equal(artifacts.size, 12);
  const source = (name, pin) => {
    const b = gunzipSync(readFileSync(new URL('../docs/evidence/relief-geographic-observer-20261107/' + name + '.bin.gz', import.meta.url)),
      { maxOutputLength: 1024 * 1024 }); assert.equal(sha(b), pin); return b;
  };
  const cases = createReliefCoreGridCases(source('normal', 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'),
    source('changed', '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d'));
  assert.deepEqual(cases.bytes, artifacts.get('inputs.bin'));
  const table = name => {
    const bytes = artifacts.get(name), values = new Float32Array(bytes.length / 4);
    for (let i = 0; i < values.length; i++) values[i] = bytes.readFloatLE(i * 4);
    return { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] }, values };
  };
  const grid = table('grid.bin'), changedGrid = table('changed-grid.bin'), invalidGrid = table('invalid-grid.bin');
  assert.deepEqual(buildReliefCoreGridStage(grid), JSON.parse(artifacts.get('stage.json')));
  for (let i = 0; i < grid.values.length; i++) {
    const heightLane = i % 8 === 4 || i % 8 === 5;
    assert.equal(changedGrid.values[i], heightLane ? Math.fround(grid.values[i] + 128) : grid.values[i]);
    assert.equal(invalidGrid.values[i], i % 8 === 4 ? 40000 : i % 8 === 5 ? -40000 : grid.values[i]);
  }
  const analyze = (name, g = grid, input = cases.bytes, options = {}) => analyzeReliefCoreGridReadback(g, input, artifacts.get(name + '.bin'), cases.rows, options);
  assert.deepEqual(analyze('normal'), report.analysis.normal);
  assert.equal(report.analysis.normal.actualAccepted, 10274); assert.equal(report.analysis.normal.boundaryAccepted, 6);
  assert.deepEqual(artifacts.get('normal.bin'), artifacts.get('repeat.bin'));
  assert.deepEqual(analyze('changed', changedGrid, cases.bytes, { checkObserved: false }), report.analysis.changed);
  let changedFields = 0;
  for (let i = 0; i < cases.rows.length; i++) {
    for (const offset of [8, 12]) assert.equal(artifacts.get('normal.bin').readFloatLE(i * 32 + offset), artifacts.get('changed.bin').readFloatLE(i * 32 + offset));
    if (artifacts.get('normal.bin').readFloatLE(i * 32 + 12) === 1) {
      for (const offset of [16, 20]) assert.notEqual(artifacts.get('normal.bin').readFloatLE(i * 32 + offset), artifacts.get('changed.bin').readFloatLE(i * 32 + offset));
      changedFields++;
    }
  }
  assert.equal(changedFields, 10280); assert.equal(changedFields, report.analysis.changedFieldRecords);
  assert.deepEqual(analyze('invalid', grid, cases.bytes, { forceReject: true }), report.analysis.invalid);
  const outside = artifacts.get('outside-inputs.bin');
  for (let i = 0; i < cases.rows.length; i++) {
    assert.equal(outside.readFloatLE(i * 16), -1); assert.equal(outside.readFloatLE(i * 16 + 4), -1);
    assert.deepEqual(outside.subarray(i * 16 + 8, i * 16 + 16), cases.bytes.subarray(i * 16 + 8, i * 16 + 16));
  }
  assert.deepEqual(analyze('outside', grid, outside, { forceReject: true }), report.analysis.outside);
  assert.deepEqual(analyze('omitted', grid, cases.bytes, { omitted: true }), report.analysis.omitted);
  const guard = JSON.parse(readFileSync(new URL('guard.json', root)));
  assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  assert.equal(guard.diagnostic, 'relief-core-grid'); assert.equal(guard.clockPolicy, 'unaltered');
  for (const key of ['canRejectRay', 'performanceAccepted', 'timestamps']) assert.equal(report[key], false);
});
