import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDofImpulseResults } from '../tools/dof-impulse-acceptance.mjs';
import { buildDofImpulseCases } from '../tools/dof-impulse-gpu.mjs';

function passing() {
  return ['near-2', 'near-8', 'near-24', 'far-2', 'far-8', 'far-24', 'near-mixed'].flatMap(name => [1, 2, 3].map(mode =>
    ({ name, mode, frames: mode === 2 ? 16 : 1, inputMass: 8, metrics: { mass: 8, centroid: [30, 32], rmsRadius: name === 'near-mixed' ? 1.1 : 1 } })));
}
test('quality admission is complete and independent of a finite execution result', () => {
  assert.equal(assessDofImpulseResults({ results: passing(), center: [30, 32] }).passed, true);
  for (const patch of [{ mass: 7 }, { centroid: [32, 32] }, { rmsRadius: 9 }]) {
    const results = passing(); Object.assign(results.find(r => r.name === 'near-mixed').metrics, patch);
    assert.equal(assessDofImpulseResults({ results, center: [30, 32] }).passed, false);
  }
  assert.equal(assessDofImpulseResults({ results: [], center: [30, 32] }).passed, false);
  assert.equal(assessDofImpulseResults({ results: passing().slice(1), center: [30, 32] }).complete, false);
  const shortNoise = passing(); shortNoise.find(r => r.mode === 2).frames = 1;
  assert.equal(assessDofImpulseResults({ results: shortNoise, center: [30, 32] }).complete, false);
  assert.throws(() => assessDofImpulseResults({ results: [{ metrics: {}, inputMass: 8 }], center: [30, 32] }));
});
test('input impulses and mixed-radius neighbor remain distinct through independent fixture mips', () => {
  const fixture = buildDofImpulseCases();
  assert.equal(fixture.cases.length, 7);
  for (const spec of fixture.cases) for (const [level, planes] of spec.levels.entries()) {
    const size = 64 >> level, source = planes[spec.kind === 'near' ? 0 : 1];
    let red = 0, blue = 0;
    for (let p = 0; p < size * size; p++) { red += source[p * 4]; blue += source[p * 4 + 2]; }
    assert.equal(red * 4 ** level, 8);
    assert.equal(blue * 4 ** level, spec.mixed ? 8 : 0);
    assert.equal(planes[2].length, size * size * 4);
  }
});
