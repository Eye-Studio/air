import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createReliefWorldDomainCases } from '../tools/relief-world-domain-cases.mjs';
import { createReliefCoreRectangleCases, analyzeReliefCoreRectangleReadback } from '../tools/relief-core-rectangle-cases.mjs';
import { coreGridPoison } from '../tools/relief-core-grid-cases.mjs';
import { f32Sub } from '../tools/relief-f32-ops.mjs';
const base = new URL('../docs/evidence/', import.meta.url);
const load = path => gunzipSync(readFileSync(new URL(path, base)), { maxOutputLength: 2 * 1024 * 1024 });
const world = createReliefWorldDomainCases(JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz')));
const raw = load('relief-radial-domain-gpu-20261107/normal.bin.gz');
test('actual64B domain records are copied without CPU coordinate/radial substitution', () => {
  const result = createReliefCoreRectangleCases(raw, world);
  assert.equal(result.rows.length, 2304); assert.equal(result.actualCount, 2292);
  assert.deepEqual(result.bytes.subarray(0, world.count * 64), raw.subarray(0, world.count * 64));
  assert.equal(result.rows.filter(r => r.group === 'boundary' && !r.invalid).length, 5);
  result.bytes.fill(0); assert.notEqual(raw.readUInt32LE(0), 0);
  const sparse = { ...world, rows: world.rows.slice() }; delete sparse.rows[0];
  assert.throws(() => createReliefCoreRectangleCases(raw, sparse));
  const bad = Buffer.from(raw); bad.writeUInt32LE(0, world.count * 64 + 48);
  assert.throws(() => createReliefCoreRectangleCases(bad, world));
});
const grid = { width: 2, height: 2, coordinate: { x: [0, 2], y: [0, 2] }, values: Float32Array.from([
  0, 0, 1, 1, 10, 11, 0, 0, 1, 0, 2, 1, 20, 21, 0, 0,
  0, 1, 1, 2, 30, 31, 0, 0, 1, 1, 2, 2, 40, 41, 0, 0,
]) };
function fixture() {
  const input = Buffer.alloc(64); input.writeFloatLE(1, 12); input.writeFloatLE(1, 28);
  // Exactly on a shared corner: all four CLOSED cells participate.
  for (let k = 0; k < 4; k++) input.writeFloatLE(1, 32 + k * 4);
  input.writeFloatLE(100, 48); input.writeFloatLE(110, 52); input.writeFloatLE(1, 56);
  const out = coreGridPoison(160); [10, 41, 4, 1, ...f32Sub([100, 110], [10, 41]), 0, 0].forEach((v, k) => out.writeFloatLE(v, k * 4));
  return { input, out, rows: [{ group: 'normal' }] };
}
test('closed-cell union validates count and full radial-minus-height endpoints', () => {
  const { input, out, rows } = fixture(); const r = analyzeReliefCoreRectangleReadback(grid, input, out, rows);
  assert.equal(r.accepted, 1); assert.equal(r.multiCellAccepted, 1); assert.equal(r.selectedCells, 4);
  assert.deepEqual(r.rows[0].field, f32Sub([100, 110], [10, 41])); assert.equal(r.canRejectRay, false);
});
test('wrong union/count/status/field/padding/tail/invalid admission reject', () => {
  const { input, out, rows } = fixture();
  for (const [at, value] of [[0, 11], [4, 40], [8, 1], [12, 2], [16, 60], [20, 99], [24, 1], [32, 0]]) {
    const bad = Buffer.from(out); bad.writeFloatLE(value, at); assert.throws(() => analyzeReliefCoreRectangleReadback(grid, input, bad, rows));
  }
  assert.throws(() => analyzeReliefCoreRectangleReadback(grid, input, out, rows, { forceReject: true }));
  for (const [at, value] of [[0, NaN], [0, 1], [60, 1], [32, 2 ** -149]]) {
    const bad = Buffer.from(input); bad.writeFloatLE(value, at);
    assert.throws(() => analyzeReliefCoreRectangleReadback(grid, bad, out, rows));
  }
  const absent = Buffer.from(out); absent.fill(0, 0, 32);
  assert.equal(analyzeReliefCoreRectangleReadback(grid, input, absent, rows).accepted, 0);
  assert.throws(() => analyzeReliefCoreRectangleReadback(grid, input, absent, rows, { omitted: true }));
  assert.equal(analyzeReliefCoreRectangleReadback(grid, input, coreGridPoison(160), rows, { omitted: true }).omitted, true);
});
