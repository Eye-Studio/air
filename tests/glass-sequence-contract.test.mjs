import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGlassSnapshot, validateGlassSequence } from '../native/tools/glass-sequence-contract.mjs';

function sequence() {
  const vessel = [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0];
  const fixtures = [], results = [];
  for (let i = 0; i < 2; i++) {
    const parameters = Array(28).fill(0);
    parameters[3] = .125;
    parameters[19] = parameters[27] = 1;
    fixtures.push({ name: `frame${i}`, observeOnly: true, parameters, vesselState: [...vessel],
      density: { iterations: 4 }, ...(i ? { previousName: 'frame0' } : {}) });
    const input = i ? results[i - 1].vesselActual : vessel;
    const actualVessel = [...input]; actualVessel[8] += .125;
    results.push({ name: `frame${i}`, observeOnly: true, status: [0, 1, 0, 0], densityFlags: [0, 0, 0, 0],
      vesselInput: [...input], vesselActual: actualVessel, actual: [i * .001, .02, 0, 1, 0, 0, 0, 0] });
  }
  return { fixtures, results };
}

test('actual publication chain, authored pose and inter-frame movement', () => {
  const { fixtures, results } = sequence();
  assert.equal(validateGlassSequence(fixtures, results, 1).maxFrameDisplacement, .001);
});

test('snapshot rejects malformed pose, quaternion and status rather than NaN comparisons', () => {
  for (const mutate of [r => { r.vesselActual[4] = 'not-a-number'; },
    r => { r.vesselActual[8] = '0'; }, r => { r.vesselActual[7] = 2; },
    r => { r.status = []; }, r => { r.status[1] = .5; }, r => { r.status[0] = 1; }]) {
    const r = sequence().results[0]; mutate(r);
    assert.throws(() => validateGlassSnapshot(r, 1));
  }
});

test('rejects broken predecessor, frozen state, wrong authored pose and clock', () => {
  for (const mutate of [s => { delete s.fixtures[1].previousName; },
    s => { s.results[1].actual = [...s.results[0].actual]; },
    s => { s.results[1].vesselInput[8] = 0; },
    s => { s.results[1].vesselActual[0] = .001; },
    s => { s.results[1].vesselActual[8] = .3; },
    s => { s.results[1].densityFlags[0] = 1; }]) {
    const s = sequence(); mutate(s);
    assert.throws(() => validateGlassSequence(s.fixtures, s.results, 1));
  }
  assert.throws(() => validateGlassSequence([], [], 1));
});
