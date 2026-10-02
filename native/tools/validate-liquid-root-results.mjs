import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { rootVessel } from './liquid-root-fixture.mjs';
import { validateMotionResults } from './validate-liquid-motion-results.mjs';

const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(Math.fround(v), Math.fround(b[i])));
const finite = (a, size) => Array.isArray(a) && a.length === size && a.every(Number.isFinite);
const words = (a, size) => finite(a, size) && a.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff);
const ulp32 = value => value === 0 ? 2 ** -149 : Math.max(2 ** -149, 2 ** (Math.floor(Math.log2(Math.abs(value))) - 23));

export function validateRootResults(fixtures, results) {
  if (!fixtures.length || fixtures.length !== results.length) throw new Error('root result count mismatch');
  let contacts = 0, minClearance = Infinity, maxInwardSpeed = 0;
  for (let index = 0; index < fixtures.length; index++) {
    const f = fixtures[index], r = results[index];
    const fail = message => { throw new Error(`${f.name}: ${message}`); };
    const count = f.positions.length / 4;
    const compareParticles = (actual, expected, label) => {
      if (!finite(expected, count * 8)) fail('missing independent CPU particle reference');
      for (let i = 0; i < actual.length; i++) {
        const pos = i < f.positions.length, want = expected[i];
        if (i % 4 === 3) {
          if (!Object.is(actual[i], want)) fail(`${label}: opaque particle word changed`);
        } else {
          // Same CPU/f32 tolerance used by the existing combined substep oracle.
          const tolerance = (pos ? 2e-5 : 1e-3) + Math.abs(want) * (pos ? 2e-4 : 3e-4);
          if (Math.abs(actual[i] - want) > tolerance) fail(`${label}: CPU root oracle mismatch at component ${i}`);
        }
      }
    };
    if (r.name !== f.name) fail('root name/order mismatch');
    if (!finite(r.actual, count * 8) || !finite(r.vesselActual, 12) || !words(r.status, 4)) fail('invalid root output');
    if (!words(r.substepFlags, f.substeps.length)
      || r.substepFlags.some((v, i) => Boolean(v) !== Boolean(f.expectedFlags[i]))) fail('root failure lost or raised unexpectedly');
    if (!Array.isArray(r.vesselHistory) || r.vesselHistory.length !== f.substeps.length
      || !Array.isArray(r.densityFlagsBySubstep) || r.densityFlagsBySubstep.length !== f.substeps.length
      || !Array.isArray(r.densityCountersBySubstep) || r.densityCountersBySubstep.length !== f.substeps.length
      || !Array.isArray(r.particleHistory) || r.particleHistory.length !== f.substeps.length
      || !Array.isArray(r.particleInputHistory) || r.particleInputHistory.length !== f.substeps.length) fail('missing root history');
    let previous = f.vesselState;
    let previousParticles = [...f.positions, ...f.velocities];
    let maxWork = 0;
    for (let i = 0; i < f.substeps.length; i++) {
      const s = f.substeps[i], state = r.vesselHistory[i], flags = r.densityFlagsBySubstep[i];
      if (!finite(state, 12) || !words(flags, s.density.iterations)) fail(`invalid history at substep ${i}`);
      const counters = r.densityCountersBySubstep[i], particles = r.particleHistory[i], input = r.particleInputHistory[i];
      if (!Array.isArray(counters) || counters.length !== s.density.iterations
        || !finite(particles, count * 8) || !finite(input, count * 8) || !same(input, previousParticles)) fail('invalid particle input/history provenance');
      for (let k = 0; k < counters.length; k++) {
        if (!words(counters[k], 4) || counters[k][0] !== flags[k]) fail('invalid density execution counters');
        if (!flags[k] && count > 0 && (counters[k][1] === 0 || counters[k][2] === 0)) fail('healthy density dispatch did not execute');
      }
      maxWork += count * s.limits[1] * (s.density.iterations + 1);
      if (s.failDensityIteration != null) {
        if (flags[s.failDensityIteration] === 0 || flags.some((v, k) => k !== s.failDensityIteration && v !== 0)) {
          fail('late density failure witness did not execute intended stages');
        }
      } else if (flags.some(v => v !== 0)) fail(`healthy density stage failed at substep ${i}`);
      if (r.substepFlags[i] || s.parameters[3] === 0) {
        if (!same(state, previous)) fail(`partial private vessel rollback/pause at substep ${i}`);
        if (!same(particles, input)) fail(`partial private particle rollback/pause at substep ${i}`);
      } else {
        compareParticles(particles, f.expectedParticleHistory?.[i], `substep ${i}`);
        const pose = [...s.parameters.slice(20, 23), f.vesselState[3], ...s.parameters.slice(24, 28)];
        if (!same(state.slice(0, 8), pose) || !same(state.slice(10), f.vesselState.slice(10))) fail('private vessel pose/reserved words changed');
        const expected = previous[8] + previous[9] + s.parameters[3];
        if (state[8] + state[9] < 0 || Math.abs(state[9]) > ulp32(state[8]) / 2 + ulp32(state[9]) * 2) fail('invalid compensated clock representation');
        if (same(state.slice(8, 10), previous.slice(8, 10))) fail('private clock did not advance');
        const lowUlp = ulp32(state[9]);
        if (Math.abs(state[8] + state[9] - expected) > lowUlp / 2 + Math.abs(expected) * Number.EPSILON * 2) fail('private clock did not advance');
      }
      previous = state;
      previousParticles = particles;
    }
    if (f.substeps.some(s => s.injectWorkOverflow)) {
      if (r.status[1] !== 0xffffffff || !r.status[0]) fail('root counter overflow was not saturated/rejected');
    } else if (r.status[1] > maxWork) fail('root contact work exceeded authored bound');
    if (Boolean(r.status[0]) !== f.expectFailure) fail('root acceptance flag mismatch');
    if (f.expectFailure) {
      if (!same(r.actual, [...f.positions, ...f.velocities]) || !same(r.vesselActual, f.vesselState)) fail('partial root publication on failure');
      continue;
    }
    if (!same(r.vesselActual, previous)) fail('public vessel differs from final private state');
    if (!same(r.actual, previousParticles)) fail('public particles differ from final private state');
    if (r.status[2]) fail('unresolved root contact');
    compareParticles(r.actual, f.expected, 'publication');
    const lastMoving = f.substeps.findLast(s => s.parameters[3] > 0);
    if (count && lastMoving) {
      const check = validateMotionResults([{ name: f.name, parameters: lastMoving.parameters,
        limits: lastMoving.limits, density: lastMoving.density, expected: f.expected,
        positions: f.positions, velocities: f.velocities, vesselFrame: rootVessel(lastMoving.parameters) }],
      [{ name: f.name, actual: r.actual, status: [0, 0, 0, 0] }]);
      contacts += check.activeContacts;
      if (check.minClearance != null) minClearance = Math.min(minClearance, check.minClearance);
      maxInwardSpeed = Math.max(maxInwardSpeed, check.maxInwardSpeed);
    } else if (count && !same(r.actual, [...f.positions, ...f.velocities])) fail('paused root changed particles');
  }
  return { cases: fixtures.length, activeContacts: contacts,
    minClearance: Number.isFinite(minClearance) ? minClearance : null, maxInwardSpeed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2] || !process.argv[3]) throw new Error('root fixture/result JSON required');
  console.log(JSON.stringify(validateRootResults(JSON.parse(fs.readFileSync(process.argv[2])),
    JSON.parse(fs.readFileSync(process.argv[3])))));
}
