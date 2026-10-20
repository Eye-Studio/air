import test from 'node:test';
import assert from 'node:assert/strict';
import {
  referenceOrbitalGlobalFirst as first,
  orbitalGlobalTubeResidual as residual,
} from '../tools/orbital-global-first-reference.mjs';

const M = 6571000;
const INNER = 125;
const OUTER = Math.fround(125 + Math.fround(0.08));
const base = {
  origin: [124.9, 0, 0],
  direction: [1, 0, 0],
  majorRadius: M,
  innerRadius: INNER,
  outerRadius: OUTER,
  tMin: 0.0005,
  tMax: 8192,
};

const close = (a, b, tol = 2e-11) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);

const unit = (d) => {
  const len = Math.hypot(...d);
  return d.map((v) => v / len);
};

function assertHitGeometry(hit, origin, direction, radius, tol = 1e-9) {
  assert.ok(hit);
  hit.point.forEach((v, i) => close(v, origin[i] + direction[i] * hit.t, 1e-12));
  assert.ok(Math.abs(residual(hit.point, M, radius)) <= tol,
    `geometric residual ${residual(hit.point, M, radius)}`);
}

test('radial cavity hits nearest inner; outside hits nearest outer', () => {
  const cavity = first({ ...base, origin: [124.9, 0, 0], direction: [1, 0, 0] });
  assert.equal(cavity.feature, 1);
  close(cavity.t, INNER - 124.9);
  assertHitGeometry(cavity, [124.9, 0, 0], [1, 0, 0], INNER);

  const outside = first({ ...base, origin: [125.2, 0, 0], direction: [-1, 0, 0] });
  assert.equal(outside.feature, 2);
  close(outside.t, 125.2 - OUTER);
  assertHitGeometry(outside, [125.2, 0, 0], [-1, 0, 0], OUTER);
});

test('oblique radial/pole entries select nearest of both radii', () => {
  const out = first({
    ...base,
    origin: [124.9, 0, 0],
    direction: unit([1, 0.4, 0.3]),
  });
  assert.equal(out.feature, 1);
  assertHitGeometry(out, [124.9, 0, 0], unit([1, 0.4, 0.3]), INNER, 2e-9);

  const inn = first({
    ...base,
    origin: [125.2, 0, 0],
    direction: unit([-1, 0.4, 0.3]),
  });
  assert.equal(inn.feature, 2);
  assertHitGeometry(inn, [125.2, 0, 0], unit([-1, 0.4, 0.3]), OUTER, 2e-9);

  const pole = first({
    ...base,
    origin: [0, 124.9, 0],
    direction: unit([0.6, 0.8, 0]),
  });
  assert.equal(pole.feature, 1);
  assertHitGeometry(pole, [0, 124.9, 0], unit([0.6, 0.8, 0]), INNER, 2e-9);
});

test('clipping the first surface exposes the next without medium guess', () => {
  const through = first({
    ...base,
    origin: [124.9, 0, 0],
    direction: [1, 0, 0],
    tMin: 0.12,
  });
  assert.equal(through.feature, 2);
  close(through.t, OUTER - 124.9);
  assertHitGeometry(through, [124.9, 0, 0], [1, 0, 0], OUTER);

  const reverse = first({
    ...base,
    origin: [125.2, 0, 0],
    direction: [-1, 0, 0],
    tMin: 0.15,
  });
  assert.equal(reverse.feature, 1);
  close(reverse.t, 125.2 - INNER);
  assertHitGeometry(reverse, [125.2, 0, 0], [-1, 0, 0], INNER);
});

test('inside-inside short pair (.00001 offset) keeps both roots; clip selects second', () => {
  const origin = [INNER - 0.00001, -0.2, 0];
  const direction = [0, 1, 0];
  const half = Math.sqrt((INNER - origin[0]) * (INNER + origin[0]));
  const t0 = -origin[1] - half;
  const t1 = -origin[1] + half;

  const firstHit = first({ ...base, origin, direction, tMin: 0 });
  assert.equal(firstHit.feature, 1);
  close(firstHit.t, t0, 2e-9);
  assertHitGeometry(firstHit, origin, direction, INNER, 2e-9);

  const second = first({ ...base, origin, direction, tMin: 0.2 });
  assert.equal(second.feature, 1);
  close(second.t, t1, 2e-9);
  assertHitGeometry(second, origin, direction, INNER, 2e-9);

  assert.equal(first({ ...base, origin, direction, tMin: 0.18, tMax: 0.22 }), null);
});

test('near-tangent pair is found numerically; exact tangent classified in scope', () => {
  const nearOrigin = [OUTER - 0.00001, -0.2, 0];
  const near = first({
    ...base,
    origin: nearOrigin,
    direction: [0, 1, 0],
    tMin: 0.0005,
  });
  assert.equal(near.feature, 2);
  assertHitGeometry(near, nearOrigin, [0, 1, 0], OUTER, 5e-7);

  assert.throws(()=>first({
    ...base,
    origin: [INNER, -0.25, 0],
    direction: [0, 1, 0],
    tMin: 0,
  }),{code:'ORBITAL_ROOT_UNCERTAIN'});
  assert.throws(()=>first({...base,origin:[124.46963500976562,-4000,2832.24169921875],direction:[0,1,0]}),
    {code:'ORBITAL_ROOT_UNCERTAIN'});
});

test('misses: away ray and fully clipped interval', () => {
  assert.equal(first({
    ...base,
    origin: [125.2, 0, 0],
    direction: [1, 0, 0],
  }), null);
  assert.equal(first({
    ...base,
    origin: [124.9, 0, 0],
    direction: [1, 0, 0],
    tMin: 0,
    tMax: 0.05,
  }), null);
  assert.equal(first({
    ...base,
    origin: [125.2, 0, 0],
    direction: [-1, 0, 0],
    tMin: 0.25,
    tMax: 0.5,
  }), null);
  const far=first({...base,origin:[125.2,0,0],direction:[-1,0,0],tMin:.25});
  assert.equal(far.feature,1);close(far.t,250.2,1e-9);
});

test('both radii compete; glass interval does not invent a medium', () => {
  const outward = first({ ...base, origin: [125.04, 0, 0], direction: [1, 0, 0] });
  assert.equal(outward.feature, 2);
  close(outward.t, OUTER - 125.04);
  const inward = first({ ...base, origin: [125.04, 0, 0], direction: [-1, 0, 0] });
  assert.equal(inward.feature, 1);
  close(inward.t, 125.04 - INNER);
});

test('invalid domain inputs fail explicitly', () => {
  for (const patch of [
    { majorRadius: 9999 },
    { majorRadius: 1e8 + 1 },
    { majorRadius: 32 * OUTER },
    { innerRadius: 7 },
    { outerRadius: 2049 },
    { outerRadius: INNER },
    { tMin: -1e-9 },
    { tMax: 8192.1 },
    { tMin: 2, tMax: 1 },
    { origin: [4097, 0, 0] },
    { origin: [NaN, 0, 0] },
    { direction: [0, 0, 0] },
    { direction: [2, 0, 0] },
  ]) {
    assert.throws(() => first({ ...base, ...patch }));
  }
});

test('defaults match the shallow ORIGINAL-ray contract', () => {
  const hit = first({ origin: [124.9, 0, 0], direction: [1, 0, 0] });
  assert.equal(hit.feature, 1);
  close(hit.t, 0.1);
  assert.equal(OUTER, Math.fround(125 + Math.fround(0.08)));
});

test('oracle does not mutate inputs', () => {
  const origin = [124.9, 0, 0];
  const direction = [1, 0, 0];
  const snap = structuredClone({ origin, direction });
  first({ ...base, origin, direction });
  assert.deepEqual({ origin, direction }, snap);
  const typedOrigin=new Float32Array([124.9,.001,0]),typedDirection=new Float32Array([1,0,0]);
  const typed=first({...base,origin:typedOrigin,direction:typedDirection});
  assert.ok(Array.isArray(typed.point),'oracle point remains binary64 for typed inputs');
  assertHitGeometry(typed,Array.from(typedOrigin),Array.from(typedDirection),INNER);
});
