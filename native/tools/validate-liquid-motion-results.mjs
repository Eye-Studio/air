import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { queryVesselBoundary } from '../../engine/water/vessel.mjs';
import { createVesselMotion } from '../../engine/water/vessel-motion.mjs';

export function validateMotionResults(fixtures, results) {
  if (fixtures.length !== results.length) throw new Error('result count mismatch');
  let minClearance = Infinity, maxInwardSpeed = 0, activeContacts = 0;
  for (let index = 0; index < fixtures.length; index++) {
    const f = fixtures[index], r = results[index];
    const fail = message => { throw new Error(`${f.name}: ${message}`); };
    if (r.name !== f.name) fail('result order/name mismatch');
    if (!Array.isArray(r.actual) || r.actual.length !== f.expected.length
      || !r.actual.every(Number.isFinite)) fail('invalid particle output');
    if (!Array.isArray(r.status) || r.status.length !== 4
      || !r.status.every(n => Number.isInteger(n) && n >= 0)) fail('invalid status');
    const contactPasses = f.density ? f.density.iterations + 1 : 1;
    if (!Number.isInteger(contactPasses) || contactPasses < 1 || contactPasses > 5) fail('invalid contact pass bound');
    if (r.status[1] > f.limits[0] * f.limits[1] * contactPasses) fail('work budget exceeded');
    if (f.vesselState) {
      const state = r.vesselActual;
      if (!Array.isArray(state) || state.length !== 12 || !state.every(Number.isFinite)) fail('invalid vessel/time output');
      let input = f.vesselState;
      if (f.previousName) {
        if (index === 0 || results[index - 1].name !== f.previousName) fail('missing previous vessel frame');
        input = r.vesselInput;
        if (!Array.isArray(input) || input.length !== 12
          || input.some((v, i) => !Object.is(v, results[index - 1].vesselActual[i]))) fail('vessel input is not previous GPU state');
      }
      if (f.expectFailure || f.parameters[3] === 0) {
        if (state.some((value, i) => !Object.is(Math.fround(value), Math.fround(input[i])))) fail('partial vessel/time rollback');
      } else {
        const pose = [...f.parameters.slice(20, 23), f.vesselState[3], ...f.parameters.slice(24, 28)];
        if (pose.some((value, i) => !Object.is(Math.fround(state[i]), Math.fround(value)))) fail('vessel pose not committed');
        if (state[10] !== f.vesselState[10] || state[11] !== f.vesselState[11]) fail('clock reserved words changed');
        const expectedTime = input[8] + input[9] + f.parameters[3];
        const lowUlp = state[9] === 0 ? 2 ** -149 : Math.max(2 ** -149, 2 ** (Math.floor(Math.log2(Math.abs(state[9]))) - 23));
        if (Math.abs(state[8] + state[9] - expectedTime) > lowUlp * .5 + Math.abs(expectedTime) * Number.EPSILON * 2) fail('simulation clock did not advance');
      }
    }
    if (f.expectFailure || f.parameters[3] === 0) {
      if (f.expectFailure && !r.status[0]) fail('invalid step accepted');
      if (!f.expectFailure && r.status[0]) fail('paused step rejected');
      const frozen = f.previousName ? results[index - 1].actual : [...f.positions, ...f.velocities];
      if (r.actual.some((value, i) => Math.fround(value) !== Math.fround(frozen[i]))) fail('partial rollback');
      continue;
    }
    if (r.status[0] || r.status[2]) fail('valid step rejected');
    const motion = createVesselMotion(f.vesselFrame, f.parameters[3]);
    const radius = f.parameters[8], tolerance = f.parameters[9];
    for (let i = 0; i < f.limits[0]; i++) {
      const offset = i * 4, velocityOffset = f.positions.length + offset;
      if (r.actual[offset + 3] !== f.positions[offset + 3]
        || r.actual[velocityOffset + 3] !== f.velocities[offset + 3]) fail(`particle ${i} opaque w changed`);
      const position = { x: r.actual[offset], y: r.actual[offset + 1], z: r.actual[offset + 2] };
      const velocity = { x: r.actual[velocityOffset], y: r.actual[velocityOffset + 1], z: r.actual[velocityOffset + 2] };
      for (const feature of ['wall', 'bottom']) {
        const boundary = queryVesselBoundary(f.vesselFrame, position, feature);
        const clearance = boundary.distance - radius;
        minClearance = Math.min(minClearance, clearance);
        if (clearance < -tolerance) fail(`particle ${i} penetrates ${feature}: ${clearance}`);
        if (Math.abs(clearance) > tolerance * 8) continue;
        activeContacts++;
        const surfaceVelocity = motion.boundaryVelocity(boundary.surfacePoint, 1);
        const inward = -['x', 'y', 'z'].reduce((sum, k) =>
          sum + (velocity[k] - surfaceVelocity[k]) * boundary.normal[k], 0);
        maxInwardSpeed = Math.max(maxInwardSpeed, inward);
        // Allow f32 pose/velocity rounding, not millimeter-per-second leakage.
        if (inward > 1e-5) fail(`particle ${i} moves into ${feature}: ${inward}`);
      }
    }
  }
  return { cases: fixtures.length, minClearance: Number.isFinite(minClearance) ? minClearance : null,
    maxInwardSpeed, activeContacts };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2] || !process.argv[3]) throw new Error('fixture and result JSON paths required');
  console.log(JSON.stringify(validateMotionResults(JSON.parse(fs.readFileSync(process.argv[2])),
    JSON.parse(fs.readFileSync(process.argv[3])))));
}
