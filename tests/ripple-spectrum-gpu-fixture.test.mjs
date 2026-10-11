import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRippleSpectrumGpuFixture } from '../tools/ripple-spectrum-gpu-fixture.mjs';

test('ripple GPU fixtures exercise actual emission and retain the analytic physical oracle', () => {
  const positive = buildRippleSpectrumGpuFixture({ anchored: true });
  const negative = buildRippleSpectrumGpuFixture({ anchored: true, negative: true });
  assert.deepEqual(positive.fixture, negative.fixture);
  assert.match(positive.shader, /airRippleSampleWithPhases\(p.xy, p.z, p.w, phases\)/);
  assert.match(positive.shader, /var phases: array<f32, 6>/);
  assert.equal(positive.fixture.cases[0].expected.length, 80);
  assert.equal(positive.fixture.cases[0].bindings[0].length, 200);
  assert.match(negative.shader, /result.y \+= -d \* qx/);
  assert.equal(positive.fixture.absolute_tolerance, 1e-6);
});

test('unrebased wide-phase witness remains available rather than widening its error gate', () => {
  const wide = buildRippleSpectrumGpuFixture({ wide: true });
  assert.equal(wide.fixture.absolute_tolerance, 1e-6);
  assert.equal(wide.fixture.cases[0].name, 'ripple-wide-phase-precision-witness');
  assert.equal(wide.fixture.cases[0].expected.length, 80);
});
