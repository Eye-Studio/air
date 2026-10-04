import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { createGlassBoundaryQuadrature as quad } from '../engine/water/glass-boundary-quadrature.mjs';

// Documented f32 relative tolerance on summed f32 cell volumes vs f64 analytic solid.
const F32_REL = 2e-6;

function analyticSolid(inner, outer, bottom, height) {
  return Math.PI * outer * outer * bottom
    + Math.PI * (outer * outer - inner * inner) * (height - bottom);
}

function rectangleDistance(r, y, r0, r1, y0, y1) {
  const dr = Math.abs(r - (r0 + r1) * 0.5) - (r1 - r0) * 0.5;
  const dy = Math.abs(y - (y0 + y1) * 0.5) - (y1 - y0) * 0.5;
  return Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
}

function solidDistance(v, x, y, z) {
  const r = Math.hypot(x, z);
  const wall = rectangleDistance(r, y, v.innerRadius, v.outerRadius, v.bottomThickness, v.height);
  const dr = r - v.outerRadius;
  const dy = Math.abs(y - v.bottomThickness * 0.5) - v.bottomThickness * 0.5;
  const disk = Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
  return Math.min(wall, disk);
}

function independentCount(inner, outer, bottom, height, maxStep) {
  const nrB = Math.ceil(outer / maxStep);
  const nyB = Math.ceil(bottom / maxStep);
  const nrW = Math.ceil((outer - inner) / maxStep);
  const nyW = Math.ceil((height - bottom) / maxStep);
  let n = 0;
  let exact = 0;
  for (let ir = 0; ir < nrB; ir++) {
    const r0 = outer * ir / nrB;
    const r1 = outer * (ir + 1) / nrB;
    const nt = Math.ceil(2 * Math.PI * r1 / maxStep);
    const dy = bottom / nyB;
    n += nt * nyB;
    exact += Math.PI * (r1 * r1 - r0 * r0) * bottom;
  }
  for (let ir = 0; ir < nrW; ir++) {
    const span = outer - inner;
    const r0 = inner + span * ir / nrW;
    const r1 = inner + span * (ir + 1) / nrW;
    const nt = Math.ceil(2 * Math.PI * r1 / maxStep);
    n += nt * nyW;
    exact += Math.PI * (r1 * r1 - r0 * r0) * (height - bottom);
  }
  return { n, exact };
}

function inspect(result, vessel) {
  const { positions, volumes, sampleCount } = result;
  assert.equal(positions.length, sampleCount * 4);
  assert.equal(volumes.length, sampleCount);
  assert.ok(positions instanceof Float32Array);
  assert.ok(volumes instanceof Float32Array);
  let represented = 0;
  for (let i = 0; i < sampleCount; i++) {
    const x = positions[i * 4], y = positions[i * 4 + 1], z = positions[i * 4 + 2], w = positions[i * 4 + 3];
    const vol = volumes[i];
    assert.equal(w, 0);
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
    assert.ok(Number.isFinite(vol) && vol > 0 && vol >= 1.1754943508222875e-38);
    assert.ok(solidDistance(vessel, x, y, z) < 0, `sample ${i} not in glass`);
    const r = Math.hypot(x, z);
    assert.ok(y >= 0 && y <= vessel.height);
    assert.ok(r <= vessel.outerRadius);
    const inCavity = y > vessel.bottomThickness && r < vessel.innerRadius;
    assert.ok(!inCavity, `cavity sample r=${r} y=${y}`);
    const aboveRim = y > vessel.height;
    assert.ok(!aboveRim);
    represented += vol;
  }
  return represented;
}

test('default 3mm wall matches independent analytic solid volume', () => {
  const v = createGlassVessel();
  assert.ok(Math.abs((v.outerRadius - v.innerRadius) - 0.003) < 1e-15);
  const q = quad(v);
  const truth = analyticSolid(v.innerRadius, v.outerRadius, v.bottomThickness, v.height);
  const { n, exact } = independentCount(v.innerRadius, v.outerRadius, v.bottomThickness, v.height, 0.008);
  assert.equal(q.sampleCount, n);
  assert.equal(q.analyticVolume, truth);
  assert.ok(Math.abs(exact - truth) <= 32 * Number.EPSILON * truth, `partition ${exact} vs ${truth}`);
  inspect(q, v);
  assert.ok(q.volumeError / truth <= F32_REL, `rel ${q.volumeError / truth}`);
  assert.ok(Math.abs(q.representedVolume - truth) / truth <= F32_REL);
});

test('refinement keeps analytic identity within the documented f32 relative tolerance', () => {
  const v = createGlassVessel();
  const coarse = quad(v, { maxStep: 0.008 });
  const fine = quad(v, { maxStep: 0.004 });
  assert.ok(fine.sampleCount > coarse.sampleCount);
  const truth = coarse.analyticVolume;
  assert.equal(fine.analyticVolume, truth);
  inspect(coarse, v);
  inspect(fine, v);
  assert.ok(coarse.volumeError / truth <= F32_REL);
  assert.ok(fine.volumeError / truth <= F32_REL);
});

test('thin wall is admitted when f32 midpoints stay in glass, otherwise precision-rejected', () => {
  const admitted = createGlassVessel({ wallThickness: 5e-5, innerRadius: 0.04, height: 0.12, bottomThickness: 0.004 });
  const q = quad(admitted, { maxStep: 0.008 });
  inspect(q, admitted);
  assert.ok(q.volumeError / q.analyticVolume <= F32_REL);
  for (let i = 0; i < q.sampleCount; i++) {
    const y = q.positions[i * 4 + 1];
    if (y > admitted.bottomThickness) {
      assert.ok(Math.hypot(q.positions[i * 4], q.positions[i * 4 + 2]) >= admitted.innerRadius);
    }
  }
  const unsafe = {
    innerRadius: 0.04,
    outerRadius: 0.04 + 1e-20,
    height: 0.12,
    bottomThickness: 0.004,
  };
  assert.throws(() => quad(unsafe, { maxStep: 0.008 }), /glass boundary/);
});

test('cavity and open top contain no samples; padding w stays zero', () => {
  const v = createGlassVessel();
  const q = quad(v);
  let maxY = -Infinity, minWallR = Infinity, maxR = -Infinity;
  for (let i = 0; i < q.sampleCount; i++) {
    const x = q.positions[i * 4], y = q.positions[i * 4 + 1], z = q.positions[i * 4 + 2];
    const r = Math.hypot(x, z);
    maxY = Math.max(maxY, y);
    maxR = Math.max(maxR, r);
    if (y > v.bottomThickness) minWallR = Math.min(minWallR, r);
    assert.equal(q.positions[i * 4 + 3], 0);
  }
  assert.ok(maxY < v.height);
  assert.ok(minWallR >= v.innerRadius);
  assert.ok(maxR <= v.outerRadius);
  const axis = { x: 0, y: (v.bottomThickness + v.height) * 0.5, z: 0 };
  assert.ok(solidDistance(v, axis.x, axis.y, axis.z) > 0);
});

test('inputs are not mutated and local samples ignore pose padding', () => {
  const v = createGlassVessel({
    position: { x: 1e6, y: -6371000, z: 2e6 },
    orientation: { x: 0, y: 0.2, z: 0, w: 0.979795897 },
  });
  const before = structuredClone(v);
  const options = { maxStep: 0.008, maxSamples: 65536 };
  const q1 = quad(v, options);
  assert.deepEqual(v, before);
  options.maxStep = 1;
  options.maxSamples = 1;
  v.pose.position.x = 0;
  v.innerRadius = 0.01;
  const restored = createGlassVessel({
    position: { x: 1e6, y: -6371000, z: 2e6 },
    orientation: { x: 0, y: 0.2, z: 0, w: 0.979795897 },
  });
  const q2 = quad(restored, { maxStep: 0.008 });
  assert.deepEqual(q1.positions, q2.positions);
  assert.deepEqual(q1.volumes, q2.volumes);
});

test('limits, pathological dimensions and budgets fail closed without truncation', () => {
  const v = createGlassVessel();
  const n = quad(v).sampleCount;
  assert.throws(() => quad(v, { maxSamples: n - 1 }), /sample budget/);
  assert.equal(quad(v, { maxSamples: n }).sampleCount, n);
  assert.throws(() => quad(v, { maxSamples: 0 }));
  assert.throws(() => quad(v, { maxSamples: 65537 }));
  assert.throws(() => quad(v, { maxSamples: 1.5 }));
  assert.throws(() => quad(v, { maxStep: 0 }));
  assert.throws(() => quad(v, { maxStep: -0.008 }));
  assert.throws(() => quad(v, { maxStep: Number.POSITIVE_INFINITY }));
  assert.throws(() => quad(v, { maxStep: Number.NaN }));
  assert.throws(() => quad(v, { maxStep: 1e100 }), /representable/);
  assert.throws(() => quad(v, { maxStep: 1e-45 }), /maxStep|overflow|budget/);
  assert.throws(() => quad(null));
  assert.throws(() => quad({
    innerRadius: 0.04, outerRadius: 0.04, height: 0.12, bottomThickness: 0.004,
  }));
  assert.throws(() => quad({
    innerRadius: 0.04, outerRadius: 0.043, height: 0.003, bottomThickness: 0.004,
  }));
  assert.throws(() => quad({
    innerRadius: 0.04, outerRadius: 0.043, height: 0.12, bottomThickness: 0,
  }));
  assert.throws(() => quad({
    innerRadius: Infinity, outerRadius: Infinity, height: 0.12, bottomThickness: 0.004,
  }));
  const huge = {
    innerRadius: 0.04, outerRadius: 4000, height: 4000, bottomThickness: 0.004,
  };
  assert.throws(() => quad(huge, { maxStep: 0.008, maxSamples: 65536 }), /budget|overflow|local/);
});
