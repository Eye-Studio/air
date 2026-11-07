import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createReliefWorldDomainCases } from '../tools/relief-world-domain-cases.mjs';
import { createReliefCoreRectangleCases, analyzeReliefCoreRectangleReadback } from '../tools/relief-core-rectangle-cases.mjs';
import { buildReliefCoreRectangleStage } from '../tools/relief-core-rectangle-stage.mjs';
import { probeReliefCoreRectangle } from '../tools/probe-relief-core-rectangle.mjs';
const base = new URL('../docs/evidence/', import.meta.url), root = new URL('relief-core-rectangle-gpu-20261107/', base);
const unzip = url => gunzipSync(readFileSync(url), { maxOutputLength: 4 * 1024 * 1024 });
const load = name => unzip(new URL(name + '.gz', root));
const sha = b => createHash('sha256').update(b).digest('hex');
test('actual whole-rectangle GPU consumer and all controls independently replay', () => {
  const reportBytes = load('report.json'); assert.equal(sha(reportBytes), 'c176b28d2356b64d9ac63bdfbe7cee728f6ce1859eb35e4b293b8879034b25a2');
  const report = JSON.parse(reportBytes);
  assert.equal(report.ok, true); assert.equal(report.rectangleMode, true);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.adapterInfo.isFallbackAdapter, false);
  assert.equal(report.artifacts.length, 12);
  for (const a of report.artifacts) { const bytes = load(a.name); assert.equal(bytes.length, a.bytes); assert.equal(sha(bytes), a.sha256); }
  const raw = unzip(new URL('relief-radial-domain-gpu-20261107/normal.bin.gz', base));
  assert.equal(sha(raw), 'b3880effc63d24af72d250d3d02daa2bd6ba115e4b4d670d50d07ad2d5000ca8');
  const prepared = createReliefCoreRectangleCases(raw, createReliefWorldDomainCases(JSON.parse(unzip(new URL('relief-segment-cover-20261106/cohort.json.gz', base)))));
  assert.deepEqual(prepared.bytes, load('inputs.bin'));
  const table = load('grid.bin'); assert.equal(sha(table), '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5');
  const grid = { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] },
    values: Float32Array.from({ length: table.length / 4 }, (_, i) => table.readFloatLE(i * 4)) };
  assert.deepEqual(buildReliefCoreRectangleStage(grid), JSON.parse(load('stage.json')));
  const normal = load('normal.bin'); assert.deepEqual(normal, load('repeat.bin'));
  const analysis = analyzeReliefCoreRectangleReadback(grid, prepared.bytes, normal, prepared.rows);
  assert.deepEqual(analysis, report.analysis.normal);
  assert.equal(analysis.accepted, 2133); assert.equal(analysis.actualAccepted, 2128); assert.equal(analysis.boundaryAccepted, 5);
  assert.equal(analysis.multiCellAccepted, 96); assert.equal(analysis.selectedCells, 3085);
  const changedTable = load('changed-grid.bin'), changedGrid = { ...grid, values: grid.values.slice() };
  for (let i = 0; i < grid.values.length; i++) {
    const expected = [4, 5].includes(i % 8) ? Math.fround(grid.values[i] + 128) : grid.values[i];
    assert.equal(changedTable.readFloatLE(i * 4), expected); changedGrid.values[i] = expected;
  }
  const changed = load('changed.bin');
  assert.deepEqual(analyzeReliefCoreRectangleReadback(changedGrid, prepared.bytes, changed, prepared.rows), report.analysis.changed);
  let mutations = 0;
  for (let i = 0; i < prepared.rows.length; i++) {
    assert.deepEqual(normal.subarray(i * 32 + 8, i * 32 + 16), changed.subarray(i * 32 + 8, i * 32 + 16));
    if (normal.readFloatLE(i * 32 + 12) === 1) {
      assert.notEqual(normal.readFloatLE(i * 32 + 16), changed.readFloatLE(i * 32 + 16));
      assert.notEqual(normal.readFloatLE(i * 32 + 20), changed.readFloatLE(i * 32 + 20)); mutations++;
    }
  }
  assert.equal(mutations, report.analysis.changedFieldRecords);
  for (const name of ['invalid', 'outside']) {
    const input = name === 'outside' ? load('outside-inputs.bin') : prepared.bytes;
    assert.deepEqual(analyzeReliefCoreRectangleReadback(grid, input, load(name + '.bin'), prepared.rows, { forceReject: true }), report.analysis[name]);
  }
  assert.deepEqual(analyzeReliefCoreRectangleReadback(grid, prepared.bytes, load('omitted.bin'), prepared.rows, { omitted: true }), report.analysis.omitted);
  const guard = JSON.parse(readFileSync(new URL('guard.json', root)));
  assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.equal(guard.clockPolicy, 'unaltered');
  assert.deepEqual(guard.cleanupErrors, []); assert.equal(guard.performanceAccepted, false);
});
test('GPU source-field composition retains canonical observations without claiming skipping', () => {
  const result = probeReliefCoreRectangle(fileURLToPath(root));
  assert.deepEqual(result, JSON.parse(load('field.json')));
  assert.equal(result.ok, true); assert.equal(result.model.normal.positiveIntervals, 21);
  assert.equal(result.model.normal.positiveRootIntervals, 0); assert.equal(result.model.normal.positivePoints, 0);
  assert.equal(result.overlap.positiveEvents, 1066); assert.equal(result.stepFieldEscapes, 0);
  assert.equal(result.performanceAccepted, false);
});
