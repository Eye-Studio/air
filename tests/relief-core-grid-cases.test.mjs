import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefCoreGridCases, analyzeReliefCoreGridReadback as analyze, coreGridPoison as poison } from '../tools/relief-core-grid-cases.mjs';
const grid = { width: 1, height: 1, values: Float32Array.from([33, 33, 479, 479, 10, 20, 0, 0]) };
const rows = [{ group: 'normal', height: 15, weight: 1, field: 25 }, { group: 'boundary' }];
const queries = Buffer.alloc(32);
[256, 256, 40, 0, 32, 256, 40, 0].forEach((v, i) => queries.writeFloatLE(v, i * 4));
function output() {
  const bytes = poison((rows.length + 4) * 32);
  [10, 20, 0, 1, 20 - 2 ** -19, 30 + 2 ** -19, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0]
    .forEach((v, i) => bytes.writeFloatLE(v, i * 4));
  return bytes;
}
test('actual cells, field enclosures, fallback and omission are checked independently', () => {
  assert.deepEqual(analyze(grid, queries, output(), rows), { records: 2, accepted: 1, fallback: 1, actualAccepted: 1, boundaryAccepted: 0 });
  assert.equal(analyze(grid, queries, poison(192), rows, { omitted: true }).omitted, true);
  assert.throws(() => analyze(grid, queries, output(), rows, { omitted: true }));
  assert.throws(() => analyze(grid, queries, output(), rows, { forceReject: true }));
});
test('wrong membership, uploaded bounds, field, statuses, observed samples and tail cannot pass', () => {
  for (const [lane, value] of [[0, 11], [2, 1], [3, 2], [4, 20.1], [5, 29.9], [4, -1e30], [5, 1e30], [6, 1], [7, NaN], [16, 0], [10, 0]]) {
    const bytes = output(); bytes.writeFloatLE(value, lane * 4);
    assert.throws(() => analyze(grid, queries, bytes, rows));
  }
  const outside = Buffer.from(queries); outside.writeFloatLE(500, 0);
  assert.throws(() => analyze(grid, outside, output(), rows));
  assert.throws(() => analyze(grid, queries, output(), [{ ...rows[0], weight: .5 }, rows[1]]));
  assert.throws(() => analyze(grid, queries, output(), [{ ...rows[0], field: 50 }, rows[1]]));
  assert.throws(() => analyze(grid, queries, output().subarray(0, 160), rows));
});
test('case preparation preserves actual lanes and adds explicit finite/nonfinite boundary inputs', () => {
  const source = Buffer.alloc(5 * 80);
  for (const [offset, value] of [[16, 256], [20, 256], [72, 40], [68, 0], [32, 15], [36, 1], [12, 25]]) source.writeFloatLE(value, offset);
  const cases = createReliefCoreGridCases(source, source, { count: 1 });
  assert.equal(cases.rows.length, 16); assert.equal(cases.bytes.length, 256);
  assert.deepEqual(cases.rows[0].query, [256, 256, 40, 0]);
  assert.ok(cases.rows.some(r => r.query.some(v => !Number.isFinite(v))));
  assert.throws(() => createReliefCoreGridCases(source.subarray(0, 80), source, { count: 1 }));
  assert.throws(() => createReliefCoreGridCases(source, source, { count: 0 }));
  assert.throws(() => createReliefCoreGridCases(Buffer.from(new SharedArrayBuffer(400)), source, { count: 1 }));
});
