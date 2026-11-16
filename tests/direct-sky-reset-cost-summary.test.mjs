import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSkyResetCost } from '../tools/helpers/direct-sky-reset-cost-summary.mjs';
const fixture = () => [0, .5, 1.5, 2, 2.5, 3, -1].flatMap(mode => ['baseline', 'candidate'].flatMap(name =>
  [0, 1, 2, 3].map(sample => ({ mode, name, sample, gpuMs: 2, exact: true, positive: 1000 }))));
test('every mode retains original canonical Direct budget and never certifies game acceptance', () => {
  assert.equal(summarizeSkyResetCost(fixture()).costAccepted, true);
  const rows = fixture();
  for (const row of rows) if (row.mode === .5 && row.name === 'candidate') row.gpuMs = 2.36;
  const result = summarizeSkyResetCost(rows);
  assert.equal(result.costAccepted, false); assert.equal(result.ordinaryAccepted, false);
  assert.equal(result.modes.find(row => row.mode === .5).passed, false);
});
test('missing, duplicate, nonfinite and nonexact samples reject rather than improve averages', () => {
  assert.throws(() => summarizeSkyResetCost(fixture().slice(1)));
  for (const patch of [{ gpuMs: 0 }, { gpuMs: NaN }, { exact: false }, { positive: 0 }, { mode: 9 }]) {
    const rows = fixture(); Object.assign(rows[0], patch); assert.throws(() => summarizeSkyResetCost(rows));
  }
  const rows = fixture(); rows[0] = rows[1]; assert.throws(() => summarizeSkyResetCost(rows));
});
