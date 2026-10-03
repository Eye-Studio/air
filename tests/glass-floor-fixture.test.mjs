import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeGlassFloorFixtures,
  makeGlassFloorCoupledFixtures,
  makeGlassFloorEmptyRootFixtures,
  probeGlassFloorContracts,
  resolveFloorOnlyAnalytical,
} from '../native/tools/glass-floor-fixture.mjs';

test('glass-floor fixtures match liquid-motion-probe ABI', () => {
  const fixtures = makeGlassFloorFixtures();
  assert.equal(fixtures.length, 8);
  for (const f of fixtures) {
    assert.equal(f.parameters.length, 28);
    assert.equal(f.limits.length, 4);
    assert.equal(f.limits[0], f.positions.length / 4);
    assert.equal(f.expected.length, f.positions.length * 2);
    assert.ok([...f.parameters, ...f.positions, ...f.velocities, ...f.expected].every(Number.isFinite));
    if (f.name.includes('invalid-flag')) {
      assert.notEqual(f.parameters[15], f.parameters[23]);
    } else {
      assert.equal(f.parameters[15], f.parameters[23]);
      assert.ok(f.parameters[15] === 0 || f.parameters[15] === 1);
    }
    if (f.expectFailure) {
      assert.deepEqual(f.expected, [...f.positions, ...f.velocities]);
    }
  }
});

test('floor ABI encodes height in particle.w and exact matching flags', () => {
  const fixtures = makeGlassFloorFixtures();
  const enabled = fixtures.find(f => f.name === 'floor-fast-downward-ccd');
  assert.equal(enabled.parameters[11], Math.fround(0));
  assert.equal(enabled.parameters[15], 1);
  assert.equal(enabled.parameters[23], 1);
  const disabled = fixtures.find(f => f.name === 'floor-disabled-free-fall');
  assert.equal(disabled.parameters[15], 0);
  assert.equal(disabled.parameters[23], 0);
  const bad = fixtures.find(f => f.name === 'floor-invalid-flag-rollback');
  assert.equal(bad.parameters[15], 1);
  assert.equal(bad.parameters[23], 0);
  assert.equal(bad.expectFailure, true);
});

test('independent floor-only oracle matches fixture expected outputs numerically', () => {
  const fixtures = makeGlassFloorFixtures().filter(f => f.floorEnabled === 1 && !f.expectFailure);
  for (const f of fixtures) {
    const start = { x: f.positions[0], y: f.positions[1], z: f.positions[2] };
    const initial = { x: f.velocities[0], y: f.velocities[1], z: f.velocities[2] };
    const predicted = {
      x: initial.x + f.parameters[0] * f.parameters[3],
      y: initial.y + f.parameters[1] * f.parameters[3],
      z: initial.z + f.parameters[2] * f.parameters[3],
    };
    const again = resolveFloorOnlyAnalytical({
      start,
      velocity: predicted,
      dt: f.parameters[3],
      radius: f.parameters[8],
      tolerance: f.parameters[9],
      floorHeight: f.parameters[11],
    });
    assert.equal(again.ok, true, f.name);
    assert.ok(Math.abs(again.position.x - f.expected[0]) < 1e-6, f.name);
    assert.ok(Math.abs(again.position.y - f.expected[1]) < 1e-6, f.name);
    assert.ok(Math.abs(again.position.z - f.expected[2]) < 1e-6, f.name);
    assert.ok(Math.abs(again.velocity.x - f.expected[4]) < 1e-6, f.name);
    assert.ok(Math.abs(again.velocity.y - f.expected[5]) < 1e-6, f.name);
    assert.ok(Math.abs(again.velocity.z - f.expected[6]) < 1e-6, f.name);
  }
});

test('fast downward CCD, sliding, support and disabled free-fall numerical contracts', () => {
  const probe = probeGlassFloorContracts();
  assert.equal(probe.cases, 8);
  assert.equal(probe.failures, 2);
  assert.ok(probe.supportY > 0);
  assert.ok(probe.floorEnabled >= 3);

  const fixtures = makeGlassFloorFixtures();
  const fast = fixtures.find(f => f.name === 'floor-fast-downward-ccd');
  const support = fast.parameters[11] + fast.parameters[8];
  assert.ok(fast.positions[1] > support + 0.01);
  assert.ok(fast.expected[1] <= support + fast.parameters[9] * 8);
  assert.ok(fast.expected[1] >= support - fast.parameters[9]);
  assert.ok(fast.expected[5] >= -1e-6);

  const slide = fixtures.find(f => f.name === 'floor-sliding-tangent');
  assert.ok(Math.abs(slide.expected[4] - 0.5) < 1e-6);
  assert.ok(slide.expected[5] >= -1e-6);

  const disabled = fixtures.find(f => f.name === 'floor-disabled-free-fall');
  assert.ok(disabled.expected[1] < support);
  assert.ok(Math.abs(disabled.expected[5] - (disabled.velocities[1] + disabled.parameters[1] * disabled.parameters[3])) < 1e-6);
});

test('initial penetration oracle rejects beyond unchanged tolerance', () => {
  const f = makeGlassFloorFixtures().find(c => c.name === 'floor-initial-penetration-rollback');
  const start = { x: f.positions[0], y: f.positions[1], z: f.positions[2] };
  const result = resolveFloorOnlyAnalytical({
    start,
    velocity: { x: 0, y: 0, z: 0 },
    dt: f.parameters[3],
    radius: f.parameters[8],
    tolerance: f.parameters[9],
    floorHeight: f.parameters[11],
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'overlap');
});

test('coupled ordering oracle reaches two orthogonal stationary supports', () => {
  const cases = makeGlassFloorCoupledFixtures();
  for (const name of ['coupled-glass-first-then-floor', 'coupled-floor-first-then-glass']) {
    const f = cases.find(c => c.name === name), dt = f.parameters[3];
    const wallTime = (f.parameters[4] - f.parameters[8]) / f.velocities[0];
    const floorTime = (f.positions[1] - f.parameters[11] - f.parameters[8]) / -f.velocities[1];
    assert(wallTime > 0 && wallTime < dt && floorTime > 0 && floorTime < dt);
    assert.equal(wallTime < floorTime, name.includes('glass-first'));
    assert.deepEqual(f.expected.slice(4), [0, 0, 0, 0]);
  }
});

test('floor collision preserves full tangent displacement after oblique impact', () => {
  const f = makeGlassFloorFixtures().find(c => c.name === 'floor-oblique-downward-ccd');
  assert.ok(Math.abs(f.expected[0] - f.velocities[0] * f.parameters[3]) < 1e-8);
  assert.ok(Math.abs(f.expected[2] - f.velocities[2] * f.parameters[3]) < 1e-8);
});

test('empty root fixtures preserve authored early state but atomically roll back after bad floor metadata', () => {
  const [valid, first, late] = makeGlassFloorEmptyRootFixtures();
  assert.deepEqual(valid.positions, []);
  assert(valid.substeps.every(s => s.parameters[15] === 1 && s.parameters[23] === 1));
  assert.deepEqual(first.expectedFlags, [1, 1]);
  assert.deepEqual(late.expectedFlags, [0, 1]);
  for (const f of [first, late]) assert.deepEqual(f.expectedVessel, f.vesselState);
  assert.notDeepEqual(late.expectedVesselHistory[0], late.vesselState);
  assert.equal(late.substeps[1].parameters[3], 0);
});
