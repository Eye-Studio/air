import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose, vesselSignedDistance, queryVesselBoundary } from '../engine/water/vessel.mjs';
import { sweepVesselParticle } from '../engine/water/vessel-collision.mjs';
const base = { radius: 0.001, dt: 1 / 60 };
const sweep = (vessel, start, end, options = {}) => sweepVesselParticle(vessel, { ...base, start, end, ...options });

test('continuous contact catches crossing a thin wall with both endpoints in air', () => {
  const v = createGlassVessel();
  const hit = sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0.1, y: 0.06, z: 0 });
  assert.equal(hit.status, 'hit');
  assert.ok(Math.abs(hit.position.x - 0.039) < 2e-7);
  assert.ok(hit.normal.x < -0.999);
  const outside = sweep(v, { x: 0.1, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 0 });
  assert.equal(outside.status, 'hit');
  assert.ok(Math.abs(outside.position.x - 0.044) < 2e-7);
  assert.ok(outside.normal.x > 0.999);
});

test('real bottom blocks falling particles while the open mouth permits spilling', () => {
  const v = createGlassVessel();
  const bottom = sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0, y: -0.06, z: 0 });
  assert.equal(bottom.status, 'hit');
  assert.ok(Math.abs(bottom.position.y - 0.005) < 2e-7);
  assert.ok(bottom.normal.y > 0.999);
  const spill = sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.2, z: 0 });
  assert.equal(spill.status, 'clear');
});

test('moving vessel catches a stationary particle before a translating wall passes through it', () => {
  const v = createGlassVessel();
  advanceVesselPose(v, { linearVelocity: { x: 6, y: 0, z: 0 } }, base.dt);
  const hit = sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 0 });
  assert.equal(hit.status, 'hit');
  assert.ok(Math.abs(hit.fraction - 0.39) < 2e-6);
  assert.ok(hit.normal.x > 0.999);
  assert.equal(hit.boundaryVelocity.x, 6);
});

test('tilted contact works in a local particle frame at a 1e12 world anchor', () => {
  const anchor = { x: 1e12, y: -2e12, z: 3e12 };
  const v = createGlassVessel({ position: anchor, orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } });
  const hit = sweep(v, { x: -0.06, y: 0, z: 0 }, { x: -0.06, y: 0.1, z: 0 }, { origin: anchor });
  assert.equal(hit.status, 'hit');
  assert.ok(Math.abs(hit.position.y - 0.039) < 2e-7);
  assert.ok(hit.normal.y < -0.999);
});

test('rotating wall is detected between two clear endpoints', () => {
  const v = createGlassVessel();
  advanceVesselPose(v, { angularVelocity: { x: 0, y: 0, z: Math.PI / 2 } }, 1);
  const p = { x: 0, y: 0.08, z: 0 };
  const hit = sweep(v, p, p, { dt: 1 });
  assert.equal(hit.status, 'hit');
  const expected = Math.asin((v.innerRadius - base.radius) / p.y) / (Math.PI / 2);
  assert.ok(Math.abs(hit.fraction - expected) < 2e-6);
  assert.ok(hit.normal.x < -0.8 && hit.normal.y < -0.4);
  assert.ok(Number.isFinite(hit.boundaryVelocity.x));
});

test('sub-dot-precision rotation cannot be mistaken for a stationary boundary', () => {
  const v = createGlassVessel();
  const radius = 1e-6;
  const p = { x: v.innerRadius - radius - 4e-10, y: 0.08, z: 0 };
  advanceVesselPose(v, { angularVelocity: { x: 0, y: 0, z: 1e-8 } }, 1);
  assert.equal(2 * Math.acos(v.pose.orientation.w), 0, 'dot-angle negative control must lose this rotation');
  const hit = sweep(v, p, p, { radius, tolerance: 1e-12, dt: 1 });
  assert.equal(hit.status, 'hit');
  assert.ok(Math.abs(hit.fraction - 0.5) < 0.003);
});

test('iteration exhaustion and initial overlap are explicit, never a fabricated clear path', () => {
  const v = createGlassVessel();
  // Rim-crossing paths still use conservative iteration, not the certified
  // interior cylinder/plane roots that can solve an ordinary wall in one step.
  assert.equal(sweep(v, { x: 0, y: 0.125, z: 0 }, { x: 0.1, y: 0.06, z: 0 }, { maxIterations: 1 }).status, 'unresolved');
  assert.equal(sweep(v, { x: 0.041, y: 0.06, z: 0 }, { x: 0.1, y: 0.06, z: 0 }).status, 'overlap');
  assert.throws(() => sweep(v, { x: 0, y: 0.06, z: 0 }, { x: NaN, y: 0, z: 0 }), /finite/);
  advanceVesselPose(v, { angularVelocity: { x: 0, y: 0, z: Math.PI * 2 } }, 1);
  assert.throws(() => sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 0 }, { dt: 1 }), /substeps/);
});

test('overflowing orientation cannot fabricate a clear stationary sweep', () => {
  const v = createGlassVessel();
  const huge = { x: 1e308, y: 1e308, z: 1e308, w: 1e308 };
  v.pose.orientation = huge;
  v.previousPose.orientation = huge;
  assert.throws(() => sweep(v, { x: 0, y: 0.06, z: 0 }, { x: 0, y: 0.06, z: 0 }), /norm invalid/);
  assert.throws(() => createGlassVessel({ orientation: huge }), /norm/);
});

test('certified interior roots match an independent cylinder and floor oracle', () => {
  const vessel = createGlassVessel();
  for (let i = 0; i < 200; i++) {
    const start = { x: .015 * Math.sin(i * .71), y: .03 + .01 * Math.cos(i), z: .015 * Math.cos(i * .41) };
    const end = { x: .07 * Math.sin(i * .37), y: .001 + .08 * (i % 19) / 19, z: .07 * Math.cos(i * .53) };
    const dx = end.x - start.x, dz = end.z - start.z;
    const a = dx * dx + dz * dz;
    const b = 2 * (start.x * dx + start.z * dz);
    const c = start.x * start.x + start.z * start.z - .039 ** 2;
    const wall = a > 0 ? (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a) : Infinity;
    const bottom = end.y < start.y ? (start.y - .005) / (start.y - end.y) : Infinity;
    const fraction = Math.min(wall, bottom);
    const out = sweep(vessel, start, end, { maxIterations: 2 });
    if (fraction <= 1) {
      assert.equal(out.status, 'hit', `ray ${i}`);
      assert.ok(Math.abs(out.fraction - fraction) < 1e-9, `ray ${i}: ${out.fraction} vs ${fraction}`);
    } else assert.equal(out.status, 'clear', `ray ${i}`);
  }
});

test('analytic tangent tolerance and ill-conditioned huge rays cannot fabricate clear', () => {
  const vessel = createGlassVessel({ innerRadius: 1, wallThickness: .1, height: 2, bottomThickness: .1 });
  const options = { radius: .01, tolerance: 1e-7 };
  const tangent = sweep(vessel, { x: -1, y: 1, z: 1.11000005 },
    { x: 1, y: 1, z: 1.11000005 }, options);
  assert.equal(tangent.status, 'hit');
  const huge = sweep(vessel, { x: -996959541981.3434, y: 1, z: -77920932055.19485 },
    { x: 996959541981.1703, y: 1, z: 77920932057.40808 }, options);
  assert.equal(huge.status, 'unresolved');
  assert.match(huge.reason, /conditioning/);
  const capped = sweep(vessel, { x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 },
    { ...options, maxIterations: 1 });
  assert.equal(capped.status, 'unresolved');
  assert.equal(capped.iterations, 1);
});

test('wall-bottom tied contact selects an actual glass point for rotational boundary velocity', () => {
  const v = createGlassVessel();
  v.angularVelocity = { x: 0, y: 0, z: 1 };
  const p = { x: 0.039, y: 0.005, z: 0 };
  const contact = queryVesselBoundary(v, p);
  assert.ok(Math.abs(vesselSignedDistance(v, contact.surfacePoint)) < 1e-12);
  const hit = sweep(v, p, p);
  assert.equal(hit.status, 'hit');
  assert.ok(Math.abs(hit.boundaryVelocity.x + contact.surfacePoint.y) < 1e-12);
  assert.ok(Math.abs(hit.boundaryVelocity.y - contact.surfacePoint.x) < 1e-12);
});
