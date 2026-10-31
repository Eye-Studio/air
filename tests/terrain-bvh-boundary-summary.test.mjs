import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTerrainBoundaryRecords } from '../tools/terrain-bvh-boundary-summary.mjs';
const bits = x => new Uint32Array(new Float32Array([x]).buffer)[0];
function fixture() {
  return { traceLayout: { rowsPerStep: 3, marker: 0xdda01234 }, records: [{
    originalIndex: 4096, label: 'edge', different: true, dda: [2, 0, 1, 0], bvh: [2, 0.1, 1, 0],
    ddaTriangle: 10, bvhTriangle: 8,
    traceRows: [[1, 1, 0, 10], [0, 0, 0, 0], [1, 1, 0, 0xdda01234]],
    accepted: [{ triangle: 10, t: 2, tBits: bits(2), cell: [1, 1], outsideNominal: false },
      { triangle: 8, t: 2, tBits: bits(2), cell: [1, 0], outsideNominal: true }],
  }] };
}
test('classifies exact ties, visited-cell exclusion and guard-only acceptance separately', () => {
  const s = summarizeTerrainBoundaryRecords(fixture());
  assert.equal(s.counts.equalT, 1);
  assert.equal(s.counts.bvhCellNotVisited, 1);
  assert.equal(s.counts.bvhGuardOnly, 1);
  assert.match(s.decision, /remains failed/);
  const f = fixture(); f.records[0].bvh[0] = 1.5;
  Object.assign(f.records[0].accepted[1], { t: 1.5, tBits: bits(1.5), cell: [1, 1] });
  const t = summarizeTerrainBoundaryRecords(f);
  assert.equal(t.counts.unequalT, 1);
  assert.equal(t.counts.bvhCellVisited, 1);
});
test('rejects missing/duplicate winners, stale steps, nonfinite values and inconsistent distances', () => {
  for (const alter of [f => f.records[0].accepted.pop(),
    f => f.records[0].accepted.push(f.records[0].accepted[0]),
    f => f.records[0].traceRows[2][3] = 0xa5a5a5a5,
    f => f.records[0].bvh[0] = NaN,
    f => f.records[0].accepted[1].tBits = bits(1),
    f => f.records[0].different = false]) {
    const f = fixture(); alter(f); assert.throws(() => summarizeTerrainBoundaryRecords(f));
  }
});
