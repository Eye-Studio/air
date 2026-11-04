import test from 'node:test';
import assert from 'node:assert/strict';
import { reliefLodAdvance } from '../engine/terrain/relief-lod-advance.mjs';

const LIMIT = 2 ** 60;
const MIN_SPEED = 2 ** -20;
const UNIT = 2 ** -23;
const base = Object.freeze({
  radialHeightMinM: 100, radialHeightMaxM: 102, heightEstimateM: 10,
  heightErrorM: 2, fieldLipschitzUpperBound: 3, raySpeedUpperBound: 2,
  maxDistanceM: 1000, domainDistanceM: 1000,
});
const fields = Object.keys(base);

function checked(input) {
  const result = reliefLodAdvance(input);
  assert.ok(Object.isFrozen(result));
  assert.ok(['invalid', 'uncertain', 'advance'].includes(result.kind));
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason.length > 0);
  assert.ok(Number.isFinite(result.distanceM));
  if (result.kind !== 'invalid') {
    assert.equal(result.runtimeAdmitted, false);
    assert.ok(Number.isFinite(result.fieldLowerM));
    assert.ok(Number.isFinite(result.fieldUpperM));
    assert.ok(result.fieldLowerM <= result.fieldUpperM);
  }
  if (result.kind !== 'advance') assert.equal(result.distanceM, 0);
  else {
    assert.ok(result.distanceM > 0);
    assert.ok(result.distanceM <= input.maxDistanceM);
    assert.ok(result.distanceM <= input.domainDistanceM);
  }
  return result;
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('expanded field interval and contracted nonunit-ray advance follow the contract', () => {
  const input = Object.freeze({ ...base });
  const result = checked(input);
  const guard = 32 * UNIT * (100 + 102 + 10 + 2 + 1);
  assert.equal(result.kind, 'advance');
  assert.equal(result.fieldLowerM, 88 - guard);
  assert.equal(result.fieldUpperM, 94 + guard);
  assert.equal(result.distanceM, (88 - guard) / 6 * (1 - 64 * UNIT));
  assert.deepEqual(input, base);
});

test('touch, straddling uncertainty and wholly inside intervals never advance or classify hits', () => {
  for (const overrides of [
    { radialHeightMinM: 10, radialHeightMaxM: 10, heightErrorM: 0 },
    { radialHeightMinM: 9, radialHeightMaxM: 11, heightErrorM: 0 },
    { radialHeightMinM: -100, radialHeightMaxM: -90 },
    { radialHeightMinM: 11, radialHeightMaxM: 11, heightErrorM: 2 },
    { radialHeightMinM: 10 + 1e-6, radialHeightMaxM: 10 + 1e-6, heightErrorM: 0 },
  ]) {
    const result = checked({ ...base, ...overrides });
    assert.equal(result.kind, 'uncertain');
    assert.ok(result.fieldLowerM <= 0);
  }
  const inside = checked({ ...base, radialHeightMinM: -100, radialHeightMaxM: -90 });
  assert.ok(inside.fieldUpperM < 0, 'abs(field) must not turn an inside interval into progress');
});

test('maximum and domain independently cap progress; zero caps are uncertain', () => {
  for (const [maxDistanceM, domainDistanceM, expected] of [
    [1, 100, 1], [100, 2, 2], [3, 3, 3], [0, 10, 0], [10, 0, 0], [0, 0, 0],
  ]) {
    const result = checked({ ...base, maxDistanceM, domainDistanceM });
    assert.equal(result.distanceM, expected);
    assert.equal(result.kind, expected > 0 ? 'advance' : 'uncertain');
  }
});

test('positive subnormal caps fail closed for FTZ portability; the normal threshold is inclusive', () => {
  const minimumNormal = 2 ** -126;
  for (const field of ['maxDistanceM', 'domainDistanceM']) {
    for (const value of [Number.MIN_VALUE, 2 ** -149, minimumNormal * (1 - 2 ** -23)]) {
      const result = checked({ ...base, [field]: value });
      assert.equal(result.kind, 'uncertain', `${field}=${value}`);
      assert.equal(result.distanceM, 0);
    }
    for (const value of [minimumNormal, minimumNormal * (1 + 2 ** -23)]) {
      const result = checked({ ...base, [field]: value });
      assert.equal(result.kind, 'advance', `${field}=${value}`);
      assert.equal(result.distanceM, value);
    }
  }
});

test('required fields reject missing, nonnumeric, nonfinite and out-of-range values without throwing', () => {
  for (const input of [undefined, null, false, 1, 'input', [], {}]) {
    assert.equal(checked(input).kind, 'invalid');
  }
  assert.equal(reliefLodAdvance().kind, 'invalid');
  for (const field of fields) {
    const missing = { ...base };
    delete missing[field];
    assert.equal(checked(missing).kind, 'invalid', `missing ${field}`);
    for (const value of [undefined, null, NaN, Infinity, -Infinity, '1', true, 1n, {}]) {
      assert.equal(checked({ ...base, [field]: value }).kind, 'invalid', field);
    }
  }
  const outside = LIMIT * (1 + Number.EPSILON);
  for (const field of ['radialHeightMinM', 'radialHeightMaxM', 'heightEstimateM']) {
    for (const value of [-outside, outside]) {
      assert.equal(checked({ ...base, [field]: value }).kind, 'invalid', field);
    }
  }
  for (const field of ['heightErrorM', 'maxDistanceM', 'domainDistanceM']) {
    for (const value of [-Number.MIN_VALUE, outside]) {
      assert.equal(checked({ ...base, [field]: value }).kind, 'invalid', field);
    }
  }
  for (const value of [0, 1 - Number.EPSILON, 1e6 + 1]) {
    assert.equal(checked({ ...base, fieldLipschitzUpperBound: value }).kind, 'invalid');
  }
  for (const value of [0, MIN_SPEED * (1 - Number.EPSILON), 1e6 + 1]) {
    assert.equal(checked({ ...base, raySpeedUpperBound: value }).kind, 'invalid');
  }
  assert.equal(checked({ ...base, radialHeightMinM: 103 }).kind, 'invalid');
});

test('exact inclusive F32-power limits, zero error and signed zero are valid', () => {
  for (const value of [-LIMIT, LIMIT]) {
    for (const field of ['radialHeightMinM', 'radialHeightMaxM', 'heightEstimateM']) {
      const input = { ...base, [field]: value };
      if (field === 'radialHeightMinM') input.radialHeightMaxM = LIMIT;
      if (field === 'radialHeightMaxM') input.radialHeightMinM = -LIMIT;
      assert.notEqual(checked(input).kind, 'invalid', field);
    }
  }
  for (const field of ['heightErrorM', 'maxDistanceM', 'domainDistanceM']) {
    for (const value of [-0, 0, LIMIT]) {
      assert.notEqual(checked({ ...base, [field]: value }).kind, 'invalid', field);
    }
  }
  for (const fieldLipschitzUpperBound of [1, 1e6]) {
    for (const raySpeedUpperBound of [MIN_SPEED, 1e6]) {
      assert.equal(checked({ ...base, fieldLipschitzUpperBound, raySpeedUpperBound }).kind, 'advance');
    }
  }
});

test('all result statuses are immutable', () => {
  for (const input of [undefined, base, { ...base, maxDistanceM: 0 }]) {
    const result = checked(input);
    assert.throws(() => { result.distanceM = 99; }, TypeError);
    assert.throws(() => { result.kind = 'hit'; }, TypeError);
    assert.throws(() => { result.extra = true; }, TypeError);
  }
});

test('1200 seeded analytic spheres: progress stays strictly before the first positive root', () => {
  const random = seeded(0x51f3a9);
  for (let i = 0; i < 1200; i++) {
    const radius = 10 ** (1 + 6 * random());
    const clearance = radius * (.01 + random());
    const originZ = radius + clearance;
    const speed = 10 ** (-3 + 6 * random());
    const angle = Math.asin(radius / originZ) * .95 * random();
    const direction = [speed * Math.sin(angle), 0, -speed * Math.cos(angle)];
    const a = direction[0] ** 2 + direction[2] ** 2;
    const b = originZ * direction[2];
    const c = (originZ - radius) * (originZ + radius);
    // Stable smaller quadratic root, independently of the proposed step formula.
    const firstRoot = c / (-b + Math.sqrt(b * b - a * c));
    const error = clearance * random() * .1;
    const estimate = (2 * random() - 1) * error;
    const width = clearance * random() * .1;
    const result = checked({
      radialHeightMinM: clearance - width, radialHeightMaxM: clearance + width,
      heightEstimateM: estimate, heightErrorM: error,
      fieldLipschitzUpperBound: 1 + random() * 3,
      raySpeedUpperBound: Math.hypot(...direction) * (1 + random()),
      maxDistanceM: firstRoot * (.1 + 2 * random()),
      domainDistanceM: firstRoot * (.1 + 2 * random()),
    });
    assert.equal(result.kind, 'advance', `sphere ${i}`);
    assert.ok(result.fieldLowerM <= clearance && result.fieldUpperM >= clearance);
    assert.ok(result.distanceM < firstRoot, `sphere ${i}: crossed first root`);
    const z = originZ + direction[2] * result.distanceM;
    const x = direction[0] * result.distanceM;
    assert.ok(Math.hypot(x, z) > radius, `sphere ${i}: endpoint inside`);
  }
});

test('1200 seeded plane fields: bounded errors and nonunit directions cannot skip their first root', () => {
  const random = seeded(0x2e91b7);
  for (let i = 0; i < 1200; i++) {
    const slope = 1 + 999 * random();
    const normal = [Math.cos(i), Math.sin(i), 0];
    const speed = 10 ** (-3 + 6 * random());
    const inward = .1 + .9 * random();
    const tangent = Math.sqrt(1 - inward ** 2);
    const direction = [
      speed * (-inward * normal[0] - tangent * normal[1]),
      speed * (-inward * normal[1] + tangent * normal[0]), 0,
    ];
    const actualHeight = (random() - .5) * 10000;
    const fieldAtOrigin = 10 ** (1 + 5 * random());
    const radial = fieldAtOrigin + actualHeight;
    const error = fieldAtOrigin * .1 * random();
    const estimate = actualHeight + (2 * random() - 1) * error;
    const width = fieldAtOrigin * .1 * random();
    const derivative = slope * (normal[0] * direction[0] + normal[1] * direction[1]);
    const firstRoot = -fieldAtOrigin / derivative;
    const result = checked({
      radialHeightMinM: radial - width, radialHeightMaxM: radial + width,
      heightEstimateM: estimate, heightErrorM: error,
      fieldLipschitzUpperBound: slope * (1 + random()),
      raySpeedUpperBound: Math.hypot(...direction) * (1 + random()),
      maxDistanceM: firstRoot * (.1 + 2 * random()),
      domainDistanceM: firstRoot * (.1 + 2 * random()),
    });
    assert.equal(result.kind, 'advance', `plane ${i}`);
    assert.ok(result.fieldLowerM <= fieldAtOrigin && result.fieldUpperM >= fieldAtOrigin);
    assert.ok(result.distanceM < firstRoot, `plane ${i}: crossed first root`);
    assert.ok(fieldAtOrigin + derivative * result.distanceM > 0, `plane ${i}: endpoint inside`);
  }
});
