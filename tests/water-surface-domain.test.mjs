import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidSurfaceSpec, reconstructLiquidSurfaceReference } from '../engine/water/surface-field.mjs';
import { fitLiquidSurfaceDomain, planLiquidSurfaceGrowth } from '../engine/water/surface-domain.mjs';

const f32 = Math.fround;
const defaults = {
  min: [-.2, -.2, -.2],
  step: [.04, .04, .04],
  dimensions: [11, 11, 11],
  support: .08,
  particleVolume: .000512,
  isoLevel: .5,
  bucketCount: 4096,
  maxVisits: 4096,
};
const spec = () => createLiquidSurfaceSpec(defaults);

function pack(points) {
  const out = new Float32Array(points.length * 4);
  for (let i = 0; i < points.length; i++) {
    out.set(points[i], i * 4);
    out[i * 4 + 3] = 1;
  }
  return out;
}

function assertSupportContained(positions, fitted) {
  const count = positions.length >> 2;
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const p = positions[i * 4 + k];
      assert.ok(p - fitted.support >= fitted.min[k]);
      assert.ok(p + fitted.support <= fitted.max[k]);
    }
  }
}

test('empty positions retain the original canonical specification', () => {
  const s = spec();
  assert.equal(fitLiquidSurfaceDomain(new Float32Array(), s), s);
  assert.deepEqual(s.step, defaults.step.map(Math.fround));
});

test('uses an unsnapped origin when support fits exactly and rounds extrema outward', () => {
  const tight = createLiquidSurfaceSpec({ ...defaults, min: [0,0,0], step: [.125,.125,.125], dimensions: [3,3,3], support: .125 });
  const fitted = fitLiquidSurfaceDomain(pack([[.0625,.0625,.0625]]), tight);
  assert.deepEqual(fitted.min, [-.0625,-.0625,-.0625]);
  assertSupportContained(pack([[.0625,.0625,.0625]]), fitted);
  const rounded = createLiquidSurfaceSpec({ ...defaults, support: Math.fround(.1250000149011612), step: [.125,.125,.125], dimensions: [5,5,5] });
  const other = fitLiquidSurfaceDomain(pack([[1,1,1]]), rounded);
  assertSupportContained(pack([[1,1,1]]), other);
});

test('translation several meters recenters without adding an f64 world origin', () => {
  const s = spec();
  const offset = [3.2, -4.6, 5.1];
  const positions = pack([[offset[0], offset[1], offset[2]], [offset[0] + .05, offset[1] - .03, offset[2] + .02]]);
  const fitted = fitLiquidSurfaceDomain(positions, s);
  assert.deepEqual(fitted.step, s.step);
  assert.deepEqual(fitted.dimensions, s.dimensions);
  assert.equal(fitted.support, s.support);
  assert.equal(fitted.particleVolume, s.particleVolume);
  assert.equal(fitted.isoLevel, s.isoLevel);
  assert.equal(fitted.bucketCount, s.bucketCount);
  assert.equal(fitted.maxVisits, s.maxVisits);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(fitted.min[k] - offset[k]) < 1);
    assert.ok(Math.abs(fitted.min[k]) < 64);
    assert.ok(Math.abs(fitted.max[k]) < 64);
  }
  assertSupportContained(positions, fitted);
  reconstructLiquidSurfaceReference(positions, fitted);
});

test('exact step and resolution are preserved; overflow never coarsens', () => {
  const s = spec();
  const ok = pack([[0, 0, 0], [.05, -.04, .03]]);
  const fitted = fitLiquidSurfaceDomain(ok, s);
  assert.deepEqual(fitted.step, s.step);
  assert.deepEqual(fitted.dimensions, s.dimensions);
  assert.notEqual(fitted, s);

  const overflow = pack([[-.15, 0, 0], [.35, 0, 0]]);
  assert.throws(() => fitLiquidSurfaceDomain(overflow, s), /capacity/);
  assert.deepEqual(s.step, defaults.step.map(Math.fround));
});

test('support containment holds after f32 rounding on snapped gridMin', () => {
  const s = createLiquidSurfaceSpec({
    ...defaults,
    min: [0, 0, 0],
    step: [.1, .1, .1],
    dimensions: [9, 9, 9],
    support: .07,
  });
  // Values chosen so f32(p±support) and floor(lower/step)*step disagree in double.
  const positions = pack([[.13, -.17, .19], [.11, -.15, .21]]);
  const fitted = fitLiquidSurfaceDomain(positions, s);
  assert.deepEqual(fitted.step, s.step);
  assertSupportContained(positions, fitted);
  for (let k = 0; k < 3; k++) {
    let lower = Infinity;
    for (let i = 0; i < 2; i++) lower = Math.min(lower, f32(positions[i * 4 + k] - s.support));
    assert.ok(fitted.min[k] <= lower);
  }
});

test('rejects nonfinite, sparse-length and malformed packed inputs', () => {
  const s = spec();
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, 0]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, 0, 1, 2]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, NaN, 1]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, Infinity, 0, 1]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array(8193 * 4), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain([0, 0, 0, 1], s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(pack([[0, 0, 0]]), { ...s }), /canonical/);
});

test('rejects unrepresentable local or hash range after recentering', () => {
  const s = createLiquidSurfaceSpec({
    ...defaults,
    min: [0, 0, 0],
    step: [1, 1, 1],
    dimensions: [3, 3, 3],
    support: .5,
  });
  const far = pack([[4000, 0, 0]]);
  assert.throws(() => fitLiquidSurfaceDomain(far, s), /local|hash|range|capacity/);
});

test('spill growth preserves pitch and covers support beyond legacy axis limits', () => {
  const s = createLiquidSurfaceSpec({ ...defaults, step: [.008,.008,.008], support: .016 });
  const points = pack([[-1.95,-.0064,-1.51], [.40,-.0064,1.18]]);
  assert.throws(() => fitLiquidSurfaceDomain(points, s), /capacity/);
  const plan = planLiquidSurfaceGrowth(points, s);
  assert.deepEqual(plan.step, s.step);
  assert.ok(plan.dimensions[0] > 64 && plan.dimensions[2] > 64);
  assert.ok(plan.dimensions[1] < 8);
  assertSupportContained(points, { ...plan, support: s.support });
  assert.ok(plan.nodeCount <= plan.nodeCapacity);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.dimensions));
  assert.deepEqual(s.dimensions, defaults.dimensions);
});

test('growth rejects memory and axis overflow rather than coarsening or clipping', () => {
  const s = spec(), points = pack([[-.7,0,0],[.7,0,0]]);
  assert.throws(() => planLiquidSurfaceGrowth(points, s, { nodeCapacity: 8 }), /capacity/);
  assert.throws(() => planLiquidSurfaceGrowth(points, s, { maxAxis: 4 }), /capacity/);
  for (const nodeCapacity of [0, 7, 1048577, 32.5, Infinity]) {
    assert.throws(() => planLiquidSurfaceGrowth(points, s, { nodeCapacity }), /capacity/);
  }
  assert.throws(() => planLiquidSurfaceGrowth(points, s, { maxAxis: 1025 }), /capacity/);
  assert.deepEqual(s.step, defaults.step.map(f32));
});

test('growth uses outward support bounds across signed f32 rounding cases', () => {
  const s = createLiquidSurfaceSpec({ ...defaults, step: [.1,.1,.1], support: .07 });
  for (const sign of [-1,1]) for (let i = 1; i <= 32; i++) {
    const points = pack([[sign * i * .13,-i * .17,i * .19], [sign * i * .11,-i * .15,i * .21]]);
    const plan = planLiquidSurfaceGrowth(points, s);
    assertSupportContained(points, { ...plan, support: s.support });
  }
});

test('growth validates canonical inputs and empty-grid capacity', () => {
  const s = spec();
  assert.deepEqual(planLiquidSurfaceGrowth(new Float32Array(), s).dimensions, s.dimensions);
  assert.throws(() => planLiquidSurfaceGrowth(new Float32Array(), s, { nodeCapacity: 8 }), /capacity/);
  assert.throws(() => planLiquidSurfaceGrowth(pack([[0,0,0]]), { ...s }), /canonical/);
  assert.throws(() => planLiquidSurfaceGrowth(new Float32Array([0,0,NaN,1]), s), /finite/);
  assert.throws(() => planLiquidSurfaceGrowth(pack([[4000,0,0]]), s), /hash range/);
});

test('growth retries unsnapped support before rejecting exact capacity', () => {
  const s = createLiquidSurfaceSpec({ ...defaults, step: [.125,.125,.125], dimensions: [3,3,3], support: .125 });
  const points = pack([[.0625,.0625,.0625]]);
  for (const limits of [{ maxAxis: 3 }, { nodeCapacity: 27 }]) {
    const plan = planLiquidSurfaceGrowth(points, s, limits);
    assert.deepEqual(plan.min, [-.0625,-.0625,-.0625]);
    assert.deepEqual(plan.dimensions, [3,3,3]);
    assertSupportContained(points, { ...plan, support: s.support });
  }
});

test('growth capacity follows the rounded f32 endpoint rather than f64 ceil', () => {
  const s = createLiquidSurfaceSpec({ ...defaults, step: [.1,.1,.1], dimensions: [3,3,3], support: .1 });
  const points = pack([[.2,.2,.2]]);
  const plan = planLiquidSurfaceGrowth(points, s, { maxAxis: 3, nodeCapacity: 27 });
  assert.deepEqual(plan.dimensions, [3,3,3]);
  assertSupportContained(points, { ...plan, support: s.support });
});

test('growth retries unsnapped support when snapping exceeds local range', () => {
  const s = createLiquidSurfaceSpec({ ...defaults, min: [0,0,0], step: [.3,.3,.3], dimensions: [8,8,8], support: 1 });
  const points = pack([[-4095,0,0]]);
  const plan = planLiquidSurfaceGrowth(points, s);
  assert.equal(plan.min[0], -4096);
  assertSupportContained(points, { ...plan, support: s.support });
});
