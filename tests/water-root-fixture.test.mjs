import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRootFixtures } from '../native/tools/liquid-root-fixture.mjs';
import { validateRootResults } from '../native/tools/validate-liquid-root-results.mjs';

function oracleResults(fixtures) {
  return fixtures.map(f => {
    let previous = [...f.vesselState];
    const history = f.expectedVesselHistory.map((pose, i) => {
      const state = [...pose], dt = f.substeps[i].parameters[3];
      if (f.expectedFlags[i] || dt === 0) return [...previous];
      const seconds = previous[8] + previous[9] + dt;
      state[8] = Math.fround(seconds); state[9] = Math.fround(seconds - state[8]);
      previous = state;
      return state;
    });
    return { name: f.name, actual: [...f.expected], status: [f.expectFailure ? 1 : 0, f.substeps.some(s => s.injectWorkOverflow) ? 0xffffffff : 0, 0, 0],
      vesselActual: [...(f.expectFailure ? f.vesselState : history.at(-1))],
      substepFlags: [...f.expectedFlags], vesselHistory: history,
      particleHistory: structuredClone(f.expectedParticleHistory),
      particleInputHistory: f.expectedParticleHistory.map((_, i) => [...(i ? f.expectedParticleHistory[i - 1] : [...f.positions, ...f.velocities])]),
      densityFlagsBySubstep: f.substeps.map(s => Array.from({ length: s.density.iterations }, (_, i) =>
        s.failDensityIteration === i ? 1 : 0)),
      densityCountersBySubstep: f.substeps.map(s => Array.from({ length: s.density.iterations }, (_, i) =>
        [s.failDensityIteration === i ? 1 : 0, f.positions.length ? 1 : 0, f.positions.length ? 1 : 0, 0])) };
  });
}

test('root fixtures preserve authored continuity and include nontrivial progress and late failure', () => {
  const fixtures = makeRootFixtures();
  assert.equal(fixtures.length, 12);
  for (const f of fixtures) {
    for (let i = 1; i < f.substeps.length; i++) {
      if (f.name.startsWith('root-mismatched-previous-')) continue;
      assert.deepEqual(f.substeps[i].parameters.slice(12, 15), f.substeps[i - 1].parameters.slice(20, 23));
      assert.deepEqual(f.substeps[i].parameters.slice(16, 20), f.substeps[i - 1].parameters.slice(24, 28));
    }
  }
  const moving = fixtures.find(f => f.name === 'root-move-then-pause');
  assert.equal(moving.substeps.at(-1).parameters[3], 0);
  assert.notDeepEqual(moving.expected, [...moving.positions, ...moving.velocities]);
  assert.notDeepEqual(moving.expectedVessel, moving.vesselState);
  const failing = fixtures.find(f => f.name === 'root-late-failure-then-success');
  assert.deepEqual(failing.expectedFlags, [0, 1, 1]);
  assert.deepEqual(failing.expected, [...failing.positions, ...failing.velocities]);
  assert.notDeepEqual(failing.expectedVesselHistory[0], failing.vesselState);
  assert.equal(failing.substeps[1].failDensityIteration, 2);
});

test('root oracle accepts independent CPU references and rejects false acceptance', () => {
  const fixtures = makeRootFixtures(), expected = oracleResults(fixtures);
  assert.equal(validateRootResults(fixtures, expected).cases, 12);
  const bad = mutate => {
    const results = structuredClone(expected); mutate(results); return results;
  };
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[4].actual[0] += .001; })), /partial root/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[4].vesselActual = r[4].vesselHistory[0]; })), /partial root/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[4].substepFlags[2] = 0; })), /failure lost/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[4].densityCountersBySubstep[2][0][1] = 0; })), /did not execute/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[2].vesselActual = [...fixtures[2].vesselState]; })), /public vessel/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[0].vesselHistory[0][9] = fixtures[0].vesselState[9]; })), /clock/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[0].actual[0] += .01; })), /public particles/);
  assert.throws(() => validateRootResults(fixtures, bad(r => {
    r[0].vesselHistory.forEach(s => { s[8] = 0; s[9] = 2000000.25; });
  })), /clock representation/);
  assert.throws(() => validateRootResults(fixtures, bad(r => { r[2].particleHistory.at(-1)[0] += 1e-5; })), /particle rollback\/pause/);
  assert.throws(() => validateRootResults(fixtures, bad(r => {
    r[4].particleHistory = fixtures[4].substeps.map(() => [...fixtures[4].positions, ...fixtures[4].velocities]);
    r[4].particleInputHistory = structuredClone(r[4].particleHistory);
  })), /substep 0: CPU root/);
});
