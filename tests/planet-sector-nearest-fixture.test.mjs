import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePlanetSectorNearest } from '../tools/planet-sector-nearest-fixture.mjs';

function report() {
  const make = arm => {
    const words = new Uint32Array(24), f = new Float32Array(words.buffer);
    for (let row = 0; row < 2; row++) {
      const at = row * 12; f.set(row ? [-1, 0, 0, 0] : [10, .01, 1, 20], at);
      words.set(arm ? [3, 1, 0, row ? 0 : 1] : [0, 0, 0, 0], at + 4);
      words.set([row, 1, arm, 0x4e525431], at + 8);
    }
    return [...words];
  };
  return { status: 'PASS', errors: [], completionRecords: 2, words: make(0), comparisonWords: make(1),
    timing: { samples: 16, batch: 8, rawMs: [Array(16).fill(8), Array(16).fill(4)], medianPerDispatchMs: [1, .5] } };
}
const reference = { count: 2, scope: 'fixture' };
test('nearest analyzer separates component progress from image/nearest-root acceptance', () => {
  const r = analyzePlanetSectorNearest(report(), reference);
  assert.equal(r.status, 'COMPONENT_ONLY'); assert.equal(r.cost, 'PASS');
  assert.equal(r.sourcePathExecuted, true); assert.equal(r.classDifferences, 0);
  assert.match(r.quality, /UNACCEPTED/);
});
test('complete omission cannot pass through fast timestamps', () => {
  const r = report(), f = new Float32Array(Uint32Array.from(r.comparisonWords).buffer);
  f[0] = -1; r.comparisonWords[0] = new Uint32Array(f.buffer)[0];
  for (const at of [0, 12]) r.comparisonWords.fill(0, at + 4, at + 8);
  const out = analyzePlanetSectorNearest(r, reference);
  assert.equal(out.status, 'REJECT'); assert.equal(out.sourcePathExecuted, false);
  assert.equal(out.classDifferences, 1);
});
test('slow or all-fallback work is rejected even with equal geometry', () => {
  const slow = report(); slow.timing.rawMs[1].fill(9); slow.timing.medianPerDispatchMs[1] = 1.125;
  assert.equal(analyzePlanetSectorNearest(slow, reference).status, 'REJECT');
  const fallback = report(); fallback.comparisonWords[6] = fallback.comparisonWords[18] = 1;
  assert.equal(analyzePlanetSectorNearest(fallback, reference).status, 'REJECT');
  const mixed = report(); mixed.comparisonWords[6] = 1; mixed.comparisonWords[17] = 0;
  assert.equal(analyzePlanetSectorNearest(mixed, reference).sourcePathExecuted, false);
});
test('shape, finite words, actual counters and timing medians fail closed', () => {
  for (const mutate of [
    r => { r.completionRecords = 1; }, r => { r.comparisonWords[11] = 0; },
    r => { r.comparisonWords[4] = 2049; }, r => { r.comparisonWords[5] = 514; },
    r => { r.comparisonWords[6] = 2; }, r => { r.comparisonWords[7] = 3; },
    r => { r.comparisonWords[0] = 0x7fc00001; }, r => { r.words[9] = -1; },
    r => { delete r.timing.medianPerDispatchMs; }, r => { r.timing.rawMs[1][0] = NaN; },
    r => { r.timing.rawMs[1] = []; }, r => { r.timing.medianPerDispatchMs[1] = .75; },
  ]) { const r = report(); mutate(r); assert.throws(() => analyzePlanetSectorNearest(r, reference)); }
});
